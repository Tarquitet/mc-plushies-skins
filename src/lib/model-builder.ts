import * as THREE from 'three';
import type { Addon, AddonOverrides, Face, PartDef, Pose, UVEdit, UVEditMap, UVRegion, Vec3 } from '../types';

export interface AssembledModel { group: THREE.Group; pivots: Map<string, THREE.Group>; }
export interface ResolvedPart extends PartDef { from: Vec3; to: Vec3; }

const rad = (d: number): number => (d * Math.PI) / 180;
const toWorld = (v: Vec3): THREE.Vector3 => new THREE.Vector3(v[0] - 8, v[1] - 8, v[2] - 8);
const BOX_FACE_ORDER: Face[] = ['east', 'west', 'up', 'down', 'south', 'north'];
const OVERLAY_SCALE = 1.125;

export function editRegion(r: UVRegion, e?: UVEdit): UVRegion {
  if (!e) return r;
  let [x, y, w, h] = r;
  const s = e.scale ?? 1;
  const nw = w * s, nh = h * s;
  x += (w - nw) / 2; y += (h - nh) / 2; w = nw; h = nh;
  const rot = e.rotation ?? 0;
  if (rot === 90 || rot === 270) {
    const cx = x + w / 2, cy = y + h / 2, tmp = w;
    w = h; h = tmp; x = cx - w / 2; y = cy - h / 2;
  }
  x += e.offset?.[0] ?? 0; y += e.offset?.[1] ?? 0;
  return [x, y, w, h];
}

export function effectivePose(pose: Pose, family: string): Pose {
  const v = pose.byFamily?.[family];
  if (!v) return pose;
  return { ...pose, transforms: { ...pose.transforms, ...v.transforms }, layout: { ...pose.layout, ...v.layout } };
}

export function resolvePose(parts: PartDef[], pose: Pose): ResolvedPart[] {
  return parts.map((part) => {
    const lay = pose.layout?.[part.id];
    const size = lay?.size ?? part.size;
    const position = lay?.position ?? part.position;
    const uv = lay?.uv ? { ...part.uv, ...lay.uv } : part.uv;
    return {
      ...part, size, position, uv,
      from: [position[0] - size[0] / 2, position[1] - size[1] / 2, position[2] - size[2] / 2],
      to: [position[0] + size[0] / 2, position[1] + size[1] / 2, position[2] + size[2] / 2],
    };
  });
}

function applySkinUVs(geometry: THREE.BoxGeometry, uv: Partial<Record<Face, UVRegion>>): void {
  const attr = geometry.attributes.uv;
  BOX_FACE_ORDER.forEach((face, i) => {
    const region = uv[face];
    if (!region) return;
    const [x, y, w, h] = region;
    const u0 = x / 64, u1 = (x + w) / 64;
    const v1 = 1 - y / 64, v0 = 1 - (y + h) / 64;
    const b = i * 4;
    if (face === 'up') {
      attr.setXY(b, u0, v0);     attr.setXY(b + 1, u1, v0);
      attr.setXY(b + 2, u0, v1); attr.setXY(b + 3, u1, v1);
    } else {
      attr.setXY(b, u0, v1);     attr.setXY(b + 1, u1, v1);
      attr.setXY(b + 2, u0, v0); attr.setXY(b + 3, u1, v0);
    }
  });
  attr.needsUpdate = true;
}

export function overlayUVs(part: PartDef): Partial<Record<Face, UVRegion>> | undefined {
  if (!part.overlayDelta || !part.uv) return undefined;
  const [dx, dy] = part.overlayDelta;
  return Object.fromEntries(
    Object.entries(part.uv).map(([f, r]) => [f, [r[0] + dx, r[1] + dy, r[2], r[3]]]),
  ) as Partial<Record<Face, UVRegion>>;
}

function materialFor(part: PartDef, texture: THREE.Texture | null, colorOverride?: string): THREE.MeshLambertMaterial {
  if (texture && part.uv) return new THREE.MeshLambertMaterial({ map: texture, alphaTest: 0.1 });
  return new THREE.MeshLambertMaterial({ color: colorOverride ?? part.color ?? '#c9c9c9' });
}

export interface AssembleOptions {
  texture?: THREE.Texture | null;
  overrides?: AddonOverrides;
  uvEdits?: UVEditMap;
  secondLayer?: boolean;
  addonScale?: number;
}

export function assembleModel(
  parts: PartDef[],
  addons: Addon[],
  activeAddonIds: string[],
  pose: Pose,
  opts: AssembleOptions = {},
): AssembledModel {
  const { texture = null, overrides = {}, uvEdits = {}, secondLayer = false, addonScale = 1 } = opts;
  const activeAddons = addons.filter((a) => activeAddonIds.includes(a.id));
  const hidden = new Set(activeAddons.flatMap((a) => a.hideParts ?? []));
  const resolved = resolvePose(parts, pose).filter((p) => !hidden.has(p.id));

  const group = new THREE.Group();
  const pivots = new Map<string, THREE.Group>();
  const basePivotPos = new Map<string, THREE.Vector3>();

  for (const part of resolved) {
    const pivotPos = toWorld(part.pivot ?? part.position);
    basePivotPos.set(part.id, pivotPos.clone());
    const pivot = new THREE.Group();
    pivot.position.copy(pivotPos);

    const edited = part.uv
      ? (Object.fromEntries(Object.entries(part.uv).map(([f, r]) => [f, editRegion(r, uvEdits[part.id])])) as Partial<Record<Face, UVRegion>>)
      : undefined;
    const geometry = new THREE.BoxGeometry(...part.size);
    if (texture && edited) applySkinUVs(geometry, edited);
    const mesh = new THREE.Mesh(geometry, materialFor(part, texture));
    mesh.position.copy(toWorld(part.position).sub(pivotPos));
    pivot.add(mesh);

    if (secondLayer && texture) {
      const ouv = overlayUVs(part);
      if (ouv) {
        const ogeo = new THREE.BoxGeometry(part.size[0] * OVERLAY_SCALE, part.size[1] * OVERLAY_SCALE, part.size[2] * OVERLAY_SCALE);
        applySkinUVs(ogeo, ouv);
        const omesh = new THREE.Mesh(ogeo, new THREE.MeshLambertMaterial({ map: texture, alphaTest: 0.1, transparent: true }));
        omesh.position.copy(mesh.position);
        pivot.add(omesh);
      }
    }

    const tr = pose.transforms[part.id];
    if (tr) {
      if (tr.rotation) pivot.rotation.set(rad(tr.rotation[0]), rad(tr.rotation[1]), rad(tr.rotation[2]));
      if (tr.translation) pivot.position.add(new THREE.Vector3(...tr.translation));
      if (tr.scale) mesh.scale.setScalar(tr.scale);
    }
    group.add(pivot);
    pivots.set(part.id, pivot);
  }

  for (const addon of activeAddons) {
    const host = resolved.find((p) => p.id === addon.attachTo);
    const hostPivot = pivots.get(addon.attachTo);
    const hostBase = basePivotPos.get(addon.attachTo);
    if (!host || !hostPivot || !hostBase) continue;
    const anchorOffset = host.anchorPoints?.[addon.anchor] ?? [0, 0, 0];
    const anchorLocal = toWorld(host.position).add(new THREE.Vector3(...anchorOffset)).sub(hostBase);
    for (const ap of addon.parts) {
      const ov = overrides[addon.id]?.[ap.id];
      const size: Vec3 = [ap.size[0] * addonScale, ap.size[1] * addonScale, ap.size[2] * addonScale];
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), materialFor(ap, texture, ov?.color));
      const pos = anchorLocal.clone().add(new THREE.Vector3(ap.position[0] * addonScale, ap.position[1] * addonScale, ap.position[2] * addonScale));
      if (ov?.offset) pos.add(new THREE.Vector3(...ov.offset));
      mesh.position.copy(pos);
      if (ov?.rotation) mesh.rotation.set(rad(ov.rotation[0]), rad(ov.rotation[1]), rad(ov.rotation[2]));
      hostPivot.add(mesh);
    }
  }

  return { group, pivots };
}

export function disposeModel(model: AssembledModel): void {
  model.group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
  });
}