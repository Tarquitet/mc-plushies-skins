import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { MODELS, POSES, ADDONS, VERSIONS, DEFAULT_MODEL_ID, DEFAULT_POSE_ID, DEFAULT_VERSION_ID, getModel, getVersion } from './data-loader';
import { assembleModel, disposeModel, effectivePose, type AssembledModel } from './model-builder';
import { loadSkinFromName, loadSkinFromFile, type SkinAsset } from './skin-loader';
import { exportPacks } from './pack-exporter';
import { dictionaries, defaultLocale, type Locale } from '../i18n';
import type { AddonOverrides, PartLayout, PartTransform, Pose, SoundEntry, UVEditMap, Vec3 } from '../types';

type Category = 'skin' | 'model' | 'pose' | 'addons' | 'sounds' | 'export';
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const state = {
  locale: defaultLocale as Locale,
  category: 'skin' as Category,
  skins: [] as SkinAsset[],
  activeSkinId: null as string | null,
  activeModelId: DEFAULT_MODEL_ID,
  poses: clone(POSES) as Pose[],
  originals: clone(POSES) as Pose[],
  activePoseId: DEFAULT_POSE_ID,
  activeAddons: [] as string[],
  overrides: {} as AddonOverrides,
  uvEdits: {} as UVEditMap,
  secondLayer: false,
  sounds: [] as SoundEntry[],
  activeSoundIndex: 0,
  versionId: DEFAULT_VERSION_ID,
  rpFmt: 0,
  dpFmt: 0,
};

const $ = (s: string): HTMLElement | null => document.querySelector(s);
const t = (k: string): string => dictionaries[state.locale]?.[k] ?? dictionaries[defaultLocale]?.[k] ?? k;
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const num3 = (v: number | undefined): number => v ?? 0;
const activeModel = () => getModel(state.activeModelId);
const familyOf = (): string => activeModel().family ?? 'chibi';
const activePose = (): Pose => state.poses.find((p) => p.id === state.activePoseId) ?? state.poses[0];
const poseView = (): Pose => effectivePose(activePose(), familyOf());
const activeSkin = (): SkinAsset | null => state.skins.find((s) => s.id === state.activeSkinId) ?? null;

/** Capa de escritura del editor: base en chibi, byFamily en humanoid/slim. */
type PoseLayer = { transforms: Record<string, PartTransform>; layout?: Record<string, PartLayout> };

function poseWriteLayer(): PoseLayer {
  const pose = activePose();
  const fam = familyOf();
  // En la familia base (chibi) se edita directamente la pose.
  if (fam === 'chibi') return pose;
  // En humanoid/slim se edita (y se crea si no existe) su variante byFamily,
  // construyendo un objeto cuyo tipo coincide EXACTAMENTE con el de retorno.
  pose.byFamily = pose.byFamily ?? {};
  const existing = pose.byFamily[fam] ?? {};
  const layer: PoseLayer = {
    transforms: existing.transforms ?? {},
    layout: existing.layout,
  };
  pose.byFamily[fam] = layer;
  return layer;
}

const CATS: { id: Category; icon: string; key: string }[] = [
  { id: 'skin', icon: '🎨', key: 'cat.skin' },
  { id: 'model', icon: '🧸', key: 'cat.model' },
  { id: 'pose', icon: '🕺', key: 'cat.pose' },
  { id: 'addons', icon: '🐱', key: 'cat.addons' },
  { id: 'sounds', icon: '🔊', key: 'cat.sounds' },
  { id: 'export', icon: '📦', key: 'cat.export' },
];

function applyLocale(loc: Locale): void {
  state.locale = loc;
  localStorage.setItem('pf-locale', loc);
  document.documentElement.lang = loc;
  renderRail(); renderInspector(); renderCarousel();
}

// ---------- Visor 3D ----------
let scene: THREE.Scene, camera: THREE.PerspectiveCamera, renderer: THREE.WebGLRenderer, controls: OrbitControls;
let model: AssembledModel | null = null;
const clock = new THREE.Clock();

function initViewer(): void {
  const container = $('#viewer');
  if (!container) return;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(38, container.clientWidth / container.clientHeight, 0.1, 100);
  camera.position.set(0, 3, 26);
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.setPixelRatio(window.devicePixelRatio);
  container.appendChild(renderer.domElement);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.07;
  controls.autoRotate = true; controls.autoRotateSpeed = 1.1;
  scene.add(new THREE.AmbientLight(0xffffff, 0.72));
  const key = new THREE.DirectionalLight(0xffffff, 0.9); key.position.set(8, 18, 10); scene.add(key);
  const rim = new THREE.DirectionalLight(0xa78bfa, 0.35); rim.position.set(-10, 8, -10); scene.add(rim);
  const grid = new THREE.GridHelper(30, 30, 0x5eead4, 0x26334d);
  grid.position.y = -9; scene.add(grid);
  window.addEventListener('resize', () => {
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
  });
  rebuildModel();
  renderer.setAnimationLoop(animate);
}

function rebuildModel(): void {
  if (!scene) return;
  if (model) { disposeModel(model); scene.remove(model.group); }
  const m = activeModel();
  model = assembleModel(m.parts, ADDONS, state.activeAddons, poseView(), {
    texture: activeSkin()?.texture ?? null,
    overrides: state.overrides,
    uvEdits: state.uvEdits,
    secondLayer: state.secondLayer,
    addonScale: m.addonScale ?? 1,
  });
  model.group.rotation.y = Math.PI;
  scene.add(model.group);
}

function animate(): void {
  const e = clock.getElapsedTime();
  const pose = poseView();
  if (model) {
    const anim = pose.animation ?? 'none';
    if (anim === 'spin') model.group.rotation.y += 0.02;
    if (anim === 'float') model.group.position.y = Math.sin(e * 2) * 0.6; else model.group.position.y = 0;
    const head = model.pivots.get('head');
    if (head) {
      const bx = THREE.MathUtils.degToRad(pose.transforms['head']?.rotation?.[0] ?? 0);
      const bz = THREE.MathUtils.degToRad(pose.transforms['head']?.rotation?.[2] ?? 0);
      if (anim === 'nod') head.rotation.x = bx + Math.sin(e * 4) * 0.18;
      if (anim === 'tilt') head.rotation.z = bz + Math.sin(e * 3) * 0.2;
    }
  }
  controls.update();
  renderer.render(scene, camera);
}

// ---------- Render UI ----------
function renderRail(): void {
  const rail = $('#rail');
  if (!rail) return;
  rail.innerHTML = CATS.map((c) =>
    `<button class="rail-btn ${c.id === state.category ? 'act' : ''}" data-cat="${c.id}"><span class="ico">${c.icon}</span><span>${t(c.key)}</span></button>`).join('');
}

function renderCarousel(): void {
  const el = $('#carousel');
  if (!el) return;
  el.innerHTML = state.poses.map((p) =>
    `<button class="pcard ${p.id === state.activePoseId ? 'act' : ''}" data-pose="${p.id}"><span>${p.icon}</span><span>${t(p.nameKey)}</span></button>`).join('');
}

function renderLangs(): void {
  const el = $('#lang-switch');
  if (!el) return;
  el.innerHTML = Object.keys(dictionaries).map((l) =>
    `<button class="lang-btn ${l === state.locale ? 'act' : ''}" data-locale="${l}">${l.toUpperCase()}</button>`).join('');
}

function renderInspector(): void {
  const ins = $('#inspector');
  if (!ins) return;
  if (state.category === 'skin') ins.innerHTML = viewSkins();
  else if (state.category === 'model') ins.innerHTML = viewModels();
  else if (state.category === 'pose') ins.innerHTML = viewPose();
  else if (state.category === 'addons') ins.innerHTML = viewAddons();
  else if (state.category === 'sounds') ins.innerHTML = viewSounds();
  else { ins.innerHTML = viewExport(); syncVersionFields(); }
}

function sliderCell(attrs: string, val: number, min: number, max: number, step: number): string {
  return `<span class="slcell">
    <input type="range" min="${min}" max="${max}" step="${step}" value="${val}" ${attrs}>
    <input type="number" min="${min}" max="${max}" step="${step}" value="${val}" ${attrs}>
  </span>`;
}

function axisRow(partId: string, kind: 'rotation' | 'offset', label: string, vals: Vec3): string {
  const [min, max, step] = kind === 'rotation' ? [-90, 90, 22.5] : [-8, 8, 0.5];
  return `<div class="edrow"><span>${label}</span>
    ${[0, 1, 2].map((i) => sliderCell(`data-part="${partId}" data-kind="${kind}" data-axis="${i}"`, num3(vals[i]), min, max, step)).join('')}
  </div>`;
}

function axisRow2(addonId: string, partId: string, prop: 'offset' | 'rotation', label: string, vals: Vec3): string {
  const [min, max, step] = prop === 'rotation' ? [-90, 90, 22.5] : [-8, 8, 0.5];
  return `<div class="edrow"><span>${label}</span>
    ${[0, 1, 2].map((i) => sliderCell(`data-addon="${addonId}" data-apart="${partId}" data-prop="${prop}" data-axis="${i}"`, num3(vals[i]), min, max, step)).join('')}
  </div>`;
}

function viewSkins(): string {
  return `<div class="panel"><h2>${t('players.title')}</h2>
    <div class="row"><input type="text" id="player-name" placeholder="${esc(t('players.placeholder'))}"></div>
    <div class="row" style="margin-top:.5rem"><button class="btn" id="player-add">${t('players.add')}</button></div>
    <div style="margin-top:.6rem"><input type="file" id="skin-file" accept="image/png"></div>
    <ul class="list" style="margin-top:.8rem">${state.skins.length ? state.skins.map((s) =>
      `<li class="${s.id === state.activeSkinId ? 'sel' : ''}" data-select="${s.id}">
        <span class="li-main"><img class="thumb" src="${s.url}"><span>👤 ${esc(s.name)}</span></span>
        <button class="btn-danger" data-remove="${s.id}">${t('common.remove')}</button></li>`).join('')
      : `<li class="empty">${t('players.empty')}</li>`}</ul></div>`;
}

function viewModels(): string {
  return `<div class="panel"><h2>${t('model.title')}</h2>${MODELS.map((m) =>
    `<div class="model-card ${m.id === state.activeModelId ? 'act' : ''}" data-model="${m.id}">
      <span class="ico">${m.icon}</span><div><b>${t(m.nameKey)}</b><span>${m.parts.length} parts</span></div></div>`).join('')}
    <label class="chk" style="margin-top:.6rem"><input type="checkbox" id="second-layer" ${state.secondLayer ? 'checked' : ''}><span>${t('model.secondlayer')}</span></label></div>
    <div class="panel"><h2>${t('model.uv.title')}</h2><p class="hint">${t('model.uv.hint')}</p>
      ${activeModel().parts.map((p) => {
        const e = state.uvEdits[p.id] ?? {};
        return `<h3>${p.id}</h3>
          <div class="edrow"><span>${t('model.uv.offset')}</span>
            ${sliderCell(`data-uv="${p.id}" data-prop="ou"`, e.offset?.[0] ?? 0, -16, 16, 1)}
            ${sliderCell(`data-uv="${p.id}" data-prop="ov"`, e.offset?.[1] ?? 0, -16, 16, 1)}<span></span></div>
          <div class="edrow"><span>${t('model.uv.scale')}</span>
            ${sliderCell(`data-uv="${p.id}" data-prop="scale"`, Math.round((e.scale ?? 1) * 100), 25, 200, 5)}<span></span><span></span></div>
          <div class="edrow"><span>${t('model.uv.rot')}</span>
            <select data-uv="${p.id}" data-prop="rot">${[0, 90, 180, 270].map((r) => `<option value="${r}" ${(e.rotation ?? 0) === r ? 'selected' : ''}>${r}°</option>`).join('')}</select>
            <span></span><span></span></div>`;
      }).join('')}</div>`;
}

function viewPose(): string {
  const pose = poseView();
  const others = state.poses.filter((p) => p.id !== pose.id);
  return `
  <div class="panel"><h2>${t('poses.stonecutter')}</h2>
    <div class="sc"><div class="slotin">${pose.icon}</div><span class="arrow">➜</span>
      <div class="outs">${others.map((p) => `<div class="out" data-pose="${p.id}" title="${esc(t(p.nameKey))}">${p.icon}</div>`).join('')}</div>
    </div></div>
  <div class="panel"><h2>${t('editor.title')}</h2><p class="hint">${t('editor.hint')}</p>
    ${activeModel().parts.map((p) => {
      const tr = pose.transforms[p.id] ?? {};
      return `<h3>${p.id}</h3>
        ${axisRow(p.id, 'rotation', t('editor.rotation'), tr.rotation ?? [0, 0, 0])}
        ${axisRow(p.id, 'offset', t('editor.offset'), tr.translation ?? [0, 0, 0])}`;
    }).join('')}
    <div class="row" style="margin-top:.7rem">
      <button class="btn" id="pose-copy">${t('editor.copy')}</button>
      <button class="btn" id="pose-download">${t('editor.download')}</button>
    </div>
    <div class="row" style="margin-top:.5rem"><button class="btn" id="pose-restore">${t('editor.restore')}</button></div>
  </div>`;
}

function viewAddons(): string {
  const active = ADDONS.filter((a) => state.activeAddons.includes(a.id));
  return `<div class="panel"><h2>${t('addons.title')}</h2>
    <div class="slots">${ADDONS.map((a) =>
      `<div class="slot ${state.activeAddons.includes(a.id) ? 'on' : ''}" data-addon="${a.id}" title="${esc(t(a.nameKey))}">${a.icon}${state.activeAddons.includes(a.id) ? '<span class="tick">✓</span>' : ''}</div>`).join('')}</div></div>
    ${active.map((a) => `<div class="panel"><h3>${a.icon} ${t(a.nameKey)} — ${t('addons.editor')}</h3>
      ${a.parts.map((ap) => {
        const ov = state.overrides[a.id]?.[ap.id] ?? {};
        return `<h3 style="margin-top:.6rem">${ap.id}</h3>
          <div class="edrow"><span>${t('addons.color')}</span><input type="color" data-addon="${a.id}" data-apart="${ap.id}" data-prop="color" value="${ov.color ?? ap.color ?? '#cccccc'}"><span></span><span></span></div>
          ${axisRow2(a.id, ap.id, 'offset', t('addons.offset'), ov.offset ?? [0, 0, 0])}
          ${axisRow2(a.id, ap.id, 'rotation', t('addons.rotation'), ov.rotation ?? [0, 0, 0])}`;
      }).join('')}</div>`).join('')}`;
}

function viewSounds(): string {
  return `<div class="panel"><h2>${t('sounds.title')}</h2><p class="hint">${t('sounds.hint')}</p>
    <div class="row"><input type="text" id="sound-name" placeholder="${esc(t('sounds.placeholder'))}"></div>
    <div style="margin:.5rem 0"><input type="file" id="sound-file" accept="audio/*"></div>
    <button class="btn" id="sound-add">${t('sounds.add')}</button>
    <ul class="list" style="margin-top:.8rem">${state.sounds.length ? state.sounds.map((s, i) =>
      `<li class="${i === state.activeSoundIndex ? 'sel' : ''}" data-sound="${i}">
        <span class="li-main"><span>${i === state.activeSoundIndex ? '🔊' : '🔈'} ${esc(s.name)}${s.isOgg ? '' : ' ⚠️'}</span></span>
        <span style="display:flex;gap:.4rem"><button class="btn" data-play="${i}">▶</button>
        <button class="btn-danger" data-sremove="${i}">${t('common.remove')}</button></span></li>`).join('')
      : `<li class="empty">${t('sounds.empty')}</li>`}</ul></div>`;
}

function viewExport(): string {
  return `<div class="panel"><h2>${t('export.title')}</h2>
    <div class="stats">
      <div class="st"><b>${state.skins.length}</b><span>skins</span></div>
      <div class="st"><b>${state.poses.length}</b><span>poses</span></div>
      <div class="st"><b>${state.skins.length * state.poses.length}</b><span>modelos</span></div>
      <div class="st"><b>${state.activeAddons.length}</b><span>addons</span></div>
    </div>
    <label>${t('export.version')}</label>
    <select id="version-select">${VERSIONS.map((ver) =>
      `<option value="${ver.id}" ${ver.id === state.versionId ? 'selected' : ''}>${ver.label}${ver.estimated ? ' ⚠️' : ''}</option>`).join('')}</select>
    <div class="row" style="margin-top:.5rem">
      <div><label>${t('export.rpformat')}</label><input type="number" id="fmt-rp" value="${state.rpFmt || ''}"></div>
      <div><label>${t('export.dpformat')}</label><input type="number" id="fmt-dp" value="${state.dpFmt || ''}"></div>
    </div>
    <p class="hint hide" id="version-warn" style="margin-top:.4rem">${t('export.warn')}</p>
    <label style="margin-top:.6rem">${t('export.carrier')}</label>
    <select id="carrier-select">
      <option value="minecraft:paper">${t('export.carrier.vanilla')}</option>
      <option value="custom">${t('export.carrier.custom')}</option>
    </select>
    <input type="text" id="carrier-custom" class="hide" style="margin-top:.4rem" placeholder="${esc(t('export.carrier.ph'))}">
    <label class="chk" style="margin-top:.6rem"><input type="checkbox" id="include-dp" checked><span>${t('export.incldp')}</span></label>
    <button class="btn btn-glow" id="generate-btn" style="width:100%;margin-top:.8rem">${t('export.button')}</button>
  </div>`;
}

function syncVersionFields(): void {
  const v = getVersion(state.versionId);
  if (!state.rpFmt) state.rpFmt = v.resourcePackFormat;
  if (!state.dpFmt) state.dpFmt = v.dataPackFormat;
  const rp = $('#fmt-rp') as HTMLInputElement | null;
  const dp = $('#fmt-dp') as HTMLInputElement | null;
  if (rp) rp.value = String(state.rpFmt);
  if (dp) dp.value = String(state.dpFmt);
  $('#version-warn')?.classList.toggle('hide', !v.estimated);
}

function setCategory(c: Category): void {
  state.category = c;
  renderRail();
  renderInspector();
}

// ---------- Skins / sonidos ----------
function pushSkin(asset: SkinAsset): void {
  state.skins.push(asset);
  state.activeSkinId = asset.id;
  renderInspector(); rebuildModel();
}
async function addSkinByName(): Promise<void> {
  const input = $('#player-name') as HTMLInputElement | null;
  const name = input?.value.trim();
  if (!name) return;
  try { pushSkin(await loadSkinFromName(name)); if (input) input.value = ''; }
  catch { alert(t('players.error')); }
}
async function addSkinByFile(file: File): Promise<void> {
  try { pushSkin(await loadSkinFromFile(file)); } catch { alert(t('players.error')); }
}

// ---------- Export ----------
async function runExport(): Promise<void> {
  if (state.skins.length === 0) { alert(t('export.noskins')); setCategory('export'); return; }
  const version = getVersion(state.versionId);
  const carrierSel = ($('#carrier-select') as HTMLSelectElement | null)?.value ?? 'minecraft:paper';
  const carrier = carrierSel === 'custom' ? (($('#carrier-custom') as HTMLInputElement | null)?.value.trim() || 'minecraft:paper') : carrierSel;
  const btns = [$('#generate-btn'), $('#top-export')];
  btns.forEach((b) => { if (b instanceof HTMLButtonElement) { b.disabled = true; b.textContent = t('export.loading'); } });
  try {
    await exportPacks({
      version,
      rpFormat: state.rpFmt || version.resourcePackFormat,
      dpFormat: state.dpFmt || version.dataPackFormat,
      carrier,
      includeDatapack: ($('#include-dp') as HTMLInputElement | null)?.checked ?? true,
      skins: state.skins,
      poses: state.poses,
      parts: activeModel().parts,
      sounds: state.sounds,
      activeSoundIndex: state.activeSoundIndex,
      addons: ADDONS,
      activeAddonIds: state.activeAddons,
      overrides: state.overrides,
      uvEdits: state.uvEdits,
      secondLayer: state.secondLayer,
      family: familyOf(),
      addonScale: activeModel().addonScale ?? 1,
    });
  } catch (err) { alert(t('export.error') + (err as Error).message); }
  finally { btns.forEach((b) => { if (b instanceof HTMLButtonElement) { b.disabled = false; b.textContent = t('export.button'); } }); }
}

function poseJson(): string { return JSON.stringify(poseView(), null, 2); }
function downloadText(text: string, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function syncTwin(el: HTMLInputElement): void {
  const sib = el.parentElement?.querySelector(el.type === 'range' ? 'input[type=number]' : 'input[type=range]');
  if (sib) (sib as HTMLInputElement).value = el.value;
}

// ---------- Cableado ----------
function wire(): void {
  document.addEventListener('click', (ev) => {
    const el = ev.target as HTMLElement;
    const lang = el.closest('[data-locale]');
    if (lang) { applyLocale(lang.getAttribute('data-locale') ?? defaultLocale); renderLangs(); return; }
    const cat = el.closest('[data-cat]');
    if (cat) { setCategory(cat.getAttribute('data-cat') as Category); return; }
    const poseBtn = el.closest('[data-pose]');
    if (poseBtn) { state.activePoseId = poseBtn.getAttribute('data-pose') ?? state.activePoseId; renderCarousel(); renderInspector(); rebuildModel(); return; }
    const modelCard = el.closest('[data-model]');
    if (modelCard) { state.activeModelId = modelCard.getAttribute('data-model') ?? state.activeModelId; renderInspector(); rebuildModel(); return; }
    const slot = el.closest('.slot[data-addon]');
    if (slot) {
      const id = slot.getAttribute('data-addon') ?? '';
      state.activeAddons = state.activeAddons.includes(id) ? state.activeAddons.filter((a) => a !== id) : [...state.activeAddons, id];
      renderInspector(); rebuildModel(); return;
    }
    const skinLi = el.closest('[data-select]');
    if (skinLi) { state.activeSkinId = skinLi.getAttribute('data-select'); renderInspector(); rebuildModel(); return; }
    const skinRm = el.closest('[data-remove]');
    if (skinRm) {
      const id = skinRm.getAttribute('data-remove') ?? '';
      const sk = state.skins.find((s) => s.id === id); if (sk) sk.texture.dispose();
      state.skins = state.skins.filter((s) => s.id !== id);
      if (state.activeSkinId === id) state.activeSkinId = state.skins[0]?.id ?? null;
      renderInspector(); rebuildModel(); return;
    }
    const play = el.closest('[data-play]');
    if (play) { const s = state.sounds[Number(play.getAttribute('data-play'))]; if (s) void new Audio(s.url).play(); return; }
    const sRm = el.closest('[data-sremove]');
    if (sRm) { state.sounds.splice(Number(sRm.getAttribute('data-sremove')), 1); if (state.activeSoundIndex >= state.sounds.length) state.activeSoundIndex = Math.max(0, state.sounds.length - 1); renderInspector(); return; }
    const sndLi = el.closest('[data-sound]');
    if (sndLi) { state.activeSoundIndex = Number(sndLi.getAttribute('data-sound')); renderInspector(); return; }
    if (el.closest('#player-add')) { void addSkinByName(); return; }
    if (el.closest('#sound-add')) {
      const f = ($('#sound-file') as HTMLInputElement | null)?.files?.[0];
      if (!f) return;
      const raw = ($('#sound-name') as HTMLInputElement | null)?.value.trim() || f.name.replace(/\.[^.]+$/, '');
      const isOgg = /\.ogg$/i.test(f.name) || f.type.includes('ogg');
      state.sounds.push({ id: `${raw}-${Date.now()}`, name: raw.toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'sound', file: f, isOgg, url: URL.createObjectURL(f) });
      if (!isOgg) alert(t('sounds.warnogg'));
      renderInspector(); return;
    }
    if (el.closest('#pose-copy')) { void navigator.clipboard.writeText(poseJson()).then(() => alert(t('editor.copied'))); return; }
    if (el.closest('#pose-download')) { downloadText(poseJson(), `${activePose().id}.json`); return; }
    if (el.closest('#pose-restore')) {
      const orig = state.originals.find((p) => p.id === state.activePoseId);
      if (orig) state.poses = state.poses.map((p) => (p.id === orig.id ? clone(orig) : p));
      renderInspector(); rebuildModel(); return;
    }
    if (el.closest('#generate-btn') || el.closest('#top-export')) { void runExport(); return; }
  });

  document.addEventListener('change', (ev) => {
    const el = ev.target as HTMLElement;
    if (el.id === 'skin-file') {
      const f = (el as HTMLInputElement).files?.[0];
      if (f) void addSkinByFile(f);
      (el as HTMLInputElement).value = ''; return;
    }
    if (el.id === 'version-select') {
      state.versionId = (el as HTMLSelectElement).value;
      const v = getVersion(state.versionId);
      state.rpFmt = v.resourcePackFormat; state.dpFmt = v.dataPackFormat;
      syncVersionFields(); return;
    }
    if (el.id === 'carrier-select') { $('#carrier-custom')?.classList.toggle('hide', (el as HTMLSelectElement).value !== 'custom'); return; }
    if (el.id === 'second-layer') { state.secondLayer = (el as HTMLInputElement).checked; rebuildModel(); return; }
    const color = el.closest('input[data-prop="color"]') as HTMLInputElement | null;
    if (color) {
      const a = color.getAttribute('data-addon') ?? '', p = color.getAttribute('data-apart') ?? '';
      state.overrides[a] = state.overrides[a] ?? {};
      state.overrides[a][p] = { ...state.overrides[a][p], color: color.value };
      rebuildModel(); return;
    }
    const uvSel = el.closest('select[data-uv]') as HTMLSelectElement | null;
    if (uvSel) {
      const part = uvSel.getAttribute('data-uv') ?? '';
      state.uvEdits[part] = state.uvEdits[part] ?? {};
      state.uvEdits[part].rotation = (Number(uvSel.value) || 0) as 0 | 90 | 180 | 270;
      rebuildModel(); return;
    }
  });

  document.addEventListener('input', (ev) => {
    const el = ev.target as HTMLInputElement;
    if (el.id === 'fmt-rp') { state.rpFmt = Number(el.value) || 0; return; }
    if (el.id === 'fmt-dp') { state.dpFmt = Number(el.value) || 0; return; }
    if (el.matches('[data-uv]')) {
      const part = el.getAttribute('data-uv') ?? '';
      const prop = el.getAttribute('data-prop') ?? '';
      const v = Number(el.value) || 0;
      state.uvEdits[part] = state.uvEdits[part] ?? {};
      if (prop === 'ou') state.uvEdits[part].offset = [v, state.uvEdits[part].offset?.[1] ?? 0];
      if (prop === 'ov') state.uvEdits[part].offset = [state.uvEdits[part].offset?.[0] ?? 0, v];
      if (prop === 'scale') state.uvEdits[part].scale = v / 100;
      syncTwin(el); rebuildModel(); return;
    }
    if (el.matches('[data-kind]')) {
      const part = el.getAttribute('data-part') ?? '';
      const kind = el.getAttribute('data-kind') as 'rotation' | 'offset';
      const axis = Number(el.getAttribute('data-axis'));
      const layer = poseWriteLayer();
      const tr = (layer.transforms[part] = layer.transforms[part] ?? {});
      const target = kind === 'rotation' ? 'rotation' : 'translation';
      const arr = [...(tr[target] ?? [0, 0, 0])] as Vec3;
      arr[axis] = Number(el.value) || 0;
      tr[target] = arr;
      syncTwin(el); rebuildModel(); return;
    }
    if (el.matches('input[data-prop="offset"], input[data-prop="rotation"]')) {
      const a = el.getAttribute('data-addon') ?? '', p = el.getAttribute('data-apart') ?? '';
      const prop = el.getAttribute('data-prop') as 'offset' | 'rotation';
      const axis = Number(el.getAttribute('data-axis'));
      state.overrides[a] = state.overrides[a] ?? {};
      state.overrides[a][p] = state.overrides[a][p] ?? {};
      const arr = [...(state.overrides[a][p][prop] ?? [0, 0, 0])] as Vec3;
      arr[axis] = Number(el.value) || 0;
      state.overrides[a][p][prop] = arr;
      syncTwin(el); rebuildModel(); return;
    }
  });

  document.addEventListener('keydown', (ev) => {
    if ((ev as KeyboardEvent).key === 'Enter' && (ev.target as HTMLElement).id === 'player-name') void addSkinByName();
  });
}

export function initApp(): void {
  const saved = localStorage.getItem('pf-locale');
  if (saved && dictionaries[saved]) state.locale = saved;
  document.documentElement.lang = state.locale;
  const v0 = getVersion(state.versionId);
  state.rpFmt = v0.resourcePackFormat;
  state.dpFmt = v0.dataPackFormat;
  renderLangs(); renderRail(); renderCarousel(); renderInspector();
  wire();
  initViewer();
}