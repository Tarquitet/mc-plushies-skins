import JSZip from 'jszip';
import type { Addon, AddonOverrides, PartDef, Pose, SoundEntry, UVEditMap, Vec3, VersionProfile } from '../types';
import { editRegion, effectivePose, overlayUVs, resolvePose, type ResolvedPart } from './model-builder';
import type { SkinAsset } from './skin-loader';

export interface ExportOptions {
  version: VersionProfile;
  rpFormat: number;
  dpFormat: number;
  carrier: string;
  includeDatapack: boolean;
  skins: SkinAsset[];
  poses: Pose[];
  parts: PartDef[];
  sounds: SoundEntry[];
  activeSoundIndex: number;
  addons?: Addon[];
  activeAddonIds?: string[];
  overrides?: AddonOverrides;
  uvEdits?: UVEditMap;
  secondLayer?: boolean;
  family?: string;
  addonScale?: number;
}

const NS = 'custom_plushies';
const DPNS = 'plushie_pack';
const ALLOWED_ANGLES = [-45, -22.5, 0, 22.5, 45];
const CELL = 4;

const san = (s: string): string => s.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 32) || 'skin';
const cmdFor = (si: number, pi: number): number => (si + 1) * 100 + (pi + 1);
const num = (n: number): number => Number(n.toFixed(3));

const DISPLAY = {
  thirdperson_righthand: { rotation: [0, 0, 0], translation: [0, 1.5, 0], scale: [0.55, 0.55, 0.55] },
  thirdperson_lefthand: { rotation: [0, 0, 0], translation: [0, 1.5, 0], scale: [0.55, 0.55, 0.55] },
  firstperson_righthand: { rotation: [0, 180, 0], translation: [0, 1, 0], scale: [0.5, 0.5, 0.5] },
  firstperson_lefthand: { rotation: [0, 180, 0], translation: [0, 1, 0], scale: [0.5, 0.5, 0.5] },
  gui: { rotation: [30, 225, 0], translation: [0, -0.5, 0], scale: [0.9, 0.9, 0.9] },
  ground: { translation: [0, 2, 0], scale: [0.4, 0.4, 0.4] },
  fixed: { rotation: [0, 180, 0], translation: [0, -0.5, 0], scale: [0.9, 0.9, 0.9] },
  head: { translation: [0, 4.5, 0] },
};

function scaleUV(r: [number, number, number, number], w: number, h: number): [number, number, number, number] {
  const fx = w / 64, fy = h / 64;
  return [num(r[0] * fx), num(r[1] * fy), num((r[0] + r[2]) * fx), num((r[1] + r[3]) * fy)];
}

function exportRotation(rot: Vec3 | undefined, pivot: Vec3): { origin: Vec3; axis: 'x' | 'y' | 'z'; angle: number } | undefined {
  if (!rot) return undefined;
  const abs = [Math.abs(rot[0]), Math.abs(rot[1]), Math.abs(rot[2])];
  const max = Math.max(...abs);
  if (max === 0) return undefined;
  const idx = abs.indexOf(max);
  const axis = (['x', 'y', 'z'] as const)[idx];
  const angle = ALLOWED_ANGLES.reduce((a, b) => (Math.abs(b - rot[idx]) < Math.abs(a - rot[idx]) ? b : a), 0);
  if (angle === 0) return undefined;
  return { origin: pivot, axis, angle };
}

const cellRect = (i: number): [number, number, number, number] => [(i % 16) * CELL, Math.floor(i / 16) * CELL, CELL, CELL];

async function buildAtlasBlob(colors: string[], w: number, h: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas-2d-unavailable');
  const fx = w / 64, fy = h / 64;
  colors.forEach((color, i) => {
    const [x, y] = cellRect(i);
    ctx.fillStyle = color;
    ctx.fillRect(x * fx, y * fy, CELL * fx, CELL * fy);
  });
  return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('atlas-failed'))), 'image/png'));
}

function buildAddonElements(resolved: ResolvedPart[], opts: ExportOptions, entryIndex: (a: string, p: string) => number): Record<string, unknown>[] {
  const addons = (opts.addons ?? []).filter((a) => (opts.activeAddonIds ?? []).includes(a.id));
  const overrides = opts.overrides ?? {};
  const scale = opts.addonScale ?? 1;
  const elements: Record<string, unknown>[] = [];
  for (const addon of addons) {
    const host = resolved.find((p) => p.id === addon.attachTo);
    if (!host) continue;
    const anchor = host.anchorPoints?.[addon.anchor] ?? [0, 0, 0];
    for (const ap of addon.parts) {
      const ov = overrides[addon.id]?.[ap.id];
      const center: Vec3 = [
        host.position[0] + anchor[0] + ap.position[0] * scale + (ov?.offset?.[0] ?? 0),
        host.position[1] + anchor[1] + ap.position[1] * scale + (ov?.offset?.[1] ?? 0),
        host.position[2] + anchor[2] + ap.position[2] * scale + (ov?.offset?.[2] ?? 0),
      ];
      const size: Vec3 = [ap.size[0] * scale, ap.size[1] * scale, ap.size[2] * scale];
      const faces: Record<string, unknown> = {};
      for (const f of ['north', 'south', 'east', 'west', 'up', 'down']) {
        faces[f] = { uv: cellRect(entryIndex(addon.id, ap.id)), texture: '#atlas' };
      }
      const el: Record<string, unknown> = {
        name: `${addon.id}_${ap.id}`,
        from: center.map((c, i) => num(c - size[i] / 2)),
        to: center.map((c, i) => num(c + size[i] / 2)),
        faces,
      };
      const rotation = exportRotation(ov?.rotation, center);
      if (rotation) el.rotation = rotation;
      elements.push(el);
    }
  }
  return elements;
}

function buildModelJson(resolved: ResolvedPart[], pose: Pose, skin: SkinAsset, safeName: string, addonElements: Record<string, unknown>[], uvEdits: UVEditMap, secondLayer: boolean): object {
  const elements = resolved.map((p) => {
    const tr = pose.transforms[p.id];
    const faces: Record<string, unknown> = {};
    for (const [face, region] of Object.entries(p.uv ?? {})) {
      faces[face] = { uv: scaleUV(editRegion(region, uvEdits[p.id]), skin.width, skin.height), texture: '#skin' };
    }
    const el: Record<string, unknown> = { name: p.id, from: p.from.map(num), to: p.to.map(num), faces };
    const rotation = exportRotation(tr?.rotation, p.pivot ?? p.position);
    if (rotation) el.rotation = rotation;
    return el;
  });
  if (secondLayer) {
    for (const p of resolved) {
      const ouv = overlayUVs(p);
      if (!ouv) continue;
      const faces: Record<string, unknown> = {};
      for (const [face, region] of Object.entries(ouv)) {
        faces[face] = { uv: scaleUV(region, skin.width, skin.height), texture: '#skin' };
      }
      const c: Vec3 = [(p.from[0] + p.to[0]) / 2, (p.from[1] + p.to[1]) / 2, (p.from[2] + p.to[2]) / 2];
      const s: Vec3 = [(p.to[0] - p.from[0]) * 1.125, (p.to[1] - p.from[1]) * 1.125, (p.to[2] - p.from[2]) * 1.125];
      elements.push({ name: `${p.id}_overlay`, from: c.map((v, i) => num(v - s[i] / 2)), to: c.map((v, i) => num(v + s[i] / 2)), faces });
    }
  }
  const textures: Record<string, string> = { particle: `${NS}:plushie/${safeName}`, skin: `${NS}:plushie/${safeName}` };
  if (addonElements.length > 0) textures.atlas = `${NS}:plushie/addons_${safeName}`;
  return { credit: 'Generado con Plushie Forge', texture_size: [skin.width, skin.height], textures, elements: [...elements, ...addonElements], display: DISPLAY };
}

function giveCommand(v: VersionProfile, carrier: string, cmd: number): string {
  if (!v.usesComponents) return `/give @p ${carrier}{CustomModelData:${cmd}} 1`;
  if (v.usesItemDefinitions) return `/give @p ${carrier}[minecraft:custom_model_data={floats:[${cmd}]}] 1`;
  return `/give @p ${carrier}[minecraft:custom_model_data=${cmd}] 1`;
}

function downloadBlob(blob: Blob, filename: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export async function exportPacks(opts: ExportOptions): Promise<void> {
  const { version: v, skins, poses, parts, sounds } = opts;
  const uvEdits = opts.uvEdits ?? {};
  const family = opts.family ?? 'chibi';
  const [carNs, carPath] = opts.carrier.includes(':') ? opts.carrier.split(':') : ['minecraft', opts.carrier];
  const fd = v.singularFolders ? 'function' : 'functions';
  const ad = v.singularFolders ? 'advancement' : 'advancements';
  const rd = v.singularFolders ? 'recipe' : 'recipes';

  const activeAddons = (opts.addons ?? []).filter((a) => (opts.activeAddonIds ?? []).includes(a.id));
  const colorEntries = activeAddons.flatMap((a) => a.parts.map((p) => ({ addon: a, part: p })));
  const colors = colorEntries.map((e) => opts.overrides?.[e.addon.id]?.[e.part.id]?.color ?? e.part.color ?? '#cccccc');
  const entryIndex = (addonId: string, partId: string): number =>
    colorEntries.findIndex((e) => e.addon.id === addonId && e.part.id === partId);

  const rp = new JSZip();
  rp.file('pack.mcmeta', JSON.stringify({ pack: { pack_format: opts.rpFormat, description: `§dPlushie Forge §7· ${skins.length} skins · ${poses.length} poses` } }, null, 2));

  for (const skin of skins) {
    const safe = san(skin.name);
    rp.file(`assets/${NS}/textures/plushie/${safe}.png`, skin.blob);
    if (colors.length > 0) {
      rp.file(`assets/${NS}/textures/plushie/addons_${safe}.png`, await buildAtlasBlob(colors, skin.width, skin.height));
    }
    for (const pose of poses) {
      const eff = effectivePose(pose, family);
      const resolved = resolvePose(parts, eff);
      const addonElements = buildAddonElements(resolved, opts, entryIndex);
      rp.file(`assets/${NS}/models/plushie/${safe}_${pose.id}.json`, JSON.stringify(buildModelJson(resolved, eff, skin, safe, addonElements, uvEdits, opts.secondLayer ?? false), null, 2));
    }
  }

  const modelRef = (si: number, pi: number) => `${NS}:plushie/${san(skins[si].name)}_${poses[pi].id}`;
  const fallbackModel = `${carNs}:item/${carPath}`;
  if (v.usesItemDefinitions) {
    const cases: object[] = [];
    skins.forEach((_, si) => poses.forEach((_, pi) => {
      cases.push({ when: cmdFor(si, pi), model: { type: 'minecraft:model', model: modelRef(si, pi) } });
    }));
    rp.file(`assets/${carNs}/items/${carPath}.json`, JSON.stringify({
      model: { type: 'minecraft:select', property: 'minecraft:custom_model_data', index: 0, fallback: { type: 'minecraft:model', model: fallbackModel }, cases },
    }, null, 2));
  } else {
    const overrides: object[] = [];
    skins.forEach((_, si) => poses.forEach((_, pi) => {
      overrides.push({ predicate: { custom_model_data: cmdFor(si, pi) }, model: modelRef(si, pi) });
    }));
    const fallbackTex = carNs === 'minecraft' ? `minecraft:item/${carPath}` : `${NS}:plushie/${san(skins[0].name)}`;
    rp.file(`assets/${carNs}/models/item/${carPath}.json`, JSON.stringify({
      parent: 'minecraft:item/generated', textures: { layer0: fallbackTex }, overrides,
    }, null, 2));
  }

  let activeSoundName: string | null = null;
  if (sounds.length > 0) {
    sounds.forEach((s, i) => rp.file(`assets/${NS}/sounds/${s.name}_${i}.ogg`, s.file));
    rp.file(`assets/${NS}/sounds.json`, JSON.stringify(Object.fromEntries(sounds.map((s, i) => [
      s.name, { category: 'master', sounds: [{ name: `${NS}:${s.name}_${i}`, stream: false }] },
    ])), null, 2));
    activeSoundName = sounds[Math.max(0, opts.activeSoundIndex)]?.name ?? sounds[0].name;
  }

  const dp = new JSZip();
  let recipeCount = 0;
  if (opts.includeDatapack) {
    dp.file('pack.mcmeta', JSON.stringify({ pack: { pack_format: opts.dpFormat, description: 'Plushie Forge Data Pack' } }, null, 2));
    if (v.usesComponents) {
      skins.forEach((skin, si) => poses.forEach((p1, pi) => poses.forEach((p2, pj) => {
        if (pi === pj) return;
        const from = cmdFor(si, pi);
        const to = cmdFor(si, pj);
        const recipe = v.usesItemDefinitions
          ? { type: 'minecraft:stonecutting', ingredient: { items: [opts.carrier], components: { 'minecraft:custom_model_data': { floats: [from] } }, strict: true }, result: { id: opts.carrier, count: 1, components: { 'minecraft:custom_model_data': { floats: [to] } } } }
          : { type: 'minecraft:stonecutting', ingredient: { items: [opts.carrier], components: { 'minecraft:custom_model_data': from }, strict: true }, result: { id: opts.carrier, count: 1, components: { 'minecraft:custom_model_data': to } } };
        dp.file(`data/${DPNS}/${rd}/${san(skin.name)}_${p1.id}_to_${p2.id}.json`, JSON.stringify(recipe, null, 2));
        recipeCount++;
      })));
    }
    if (activeSoundName) {
      dp.file(`data/${DPNS}/${ad}/plushie_use.json`, JSON.stringify({
        criteria: { use: { trigger: 'minecraft:item_used_on_block', conditions: { item: v.usesComponents ? { items: [opts.carrier] } : { item: opts.carrier } } } },
        rewards: { function: `${DPNS}:play_sound` },
      }, null, 2));
      dp.file(`data/${DPNS}/${fd}/play_sound.mcfunction`,
        `playsound ${NS}:${activeSoundName} master @s ~ ~ ~ 1 1\nadvancement revoke @s only ${DPNS}:plushie_use\n`);
    }
  }

  let readme = `=== PLUSHIE FORGE ===\nGenerado: ${new Date().toLocaleString('es')}\nVersion: ${v.label}\npack_format RP: ${opts.rpFormat} | DP: ${opts.dpFormat}${v.estimated ? ' (ESTIMADO)' : ''}\nItem portador: ${opts.carrier}\n\n--- INSTALACION ---\n1. PlushieResourcePack.zip -> .minecraft/resourcepacks/\n2. PlushieDataPack.zip -> <mundo>/datapacks/\n3. /reload\n\n--- OBTENER PELUCHES (CMD = skinN x100 + poseN) ---\n`;
  skins.forEach((skin, si) => poses.forEach((pose, pi) => {
    readme += `${skin.name} / ${pose.id}:  ${giveCommand(v, opts.carrier, cmdFor(si, pi))}\n`;
  }));
  readme += `\n--- CAMBIAR POSE ---\n${recipeCount > 0 ? `Pon el peluche en un CORTAPIEDRAS: veras las otras poses de ESA misma skin (${recipeCount} recetas).` : 'En esta version el cortapiedras no puede filtrar componentes: usa los /give de arriba.'}\n\n--- SONIDO ---\n${activeSoundName ? `Al usar el peluche sobre un BLOQUE suena "${activeSoundName}". Item frames NO lo disparan. Solo .ogg Vorbis.` : 'Sin sonidos.'}\n\n--- NOTAS ---\n* UVs 1:1 px-por-unidad + ediciones del editor UV aplicadas al export.\n* Addons horneados al mismo modelo via atlas addons_<skin>.png.\n* Segunda capa: ${opts.secondLayer ? 'INCLUIDA' : 'no incluida'}.\n`;

  const outer = new JSZip();
  outer.file('PlushieResourcePack.zip', await rp.generateAsync({ type: 'blob' }));
  if (opts.includeDatapack) outer.file('PlushieDataPack.zip', await dp.generateAsync({ type: 'blob' }));
  outer.file('LEEME.txt', readme);
  downloadBlob(await outer.generateAsync({ type: 'blob' }), `plushie_packs_${v.id}.zip`);
}