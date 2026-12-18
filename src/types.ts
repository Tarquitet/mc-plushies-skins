export type Face = 'north' | 'south' | 'east' | 'west' | 'up' | 'down';
export type UVRegion = [number, number, number, number];
export type Vec3 = [number, number, number];

export interface PartDef {
  id: string;
  size: Vec3;
  position: Vec3;
  pivot?: Vec3;
  uv?: Partial<Record<Face, UVRegion>>;
  color?: string;
  colorable?: boolean;
  overlayDelta?: [number, number];
  anchorPoints?: Record<string, Vec3>;
}

export interface PartTransform {
  rotation?: Vec3;
  translation?: Vec3;
  scale?: number;
}

export interface PartLayout {
  position?: Vec3;
  size?: Vec3;
  uv?: Partial<Record<Face, UVRegion>>;
}

export type AnimationKind = 'none' | 'spin' | 'nod' | 'tilt' | 'float';

export interface PoseVariant {
  transforms?: Record<string, PartTransform>;
  layout?: Record<string, PartLayout>;
}

export interface Pose {
  id: string;
  nameKey: string;
  icon: string;
  order?: number;
  transforms: Record<string, PartTransform>;
  layout?: Record<string, PartLayout>;
  byFamily?: Record<string, PoseVariant>;
  animation?: AnimationKind;
}

export interface ModelDef {
  id: string;
  nameKey: string;
  icon: string;
  order?: number;
  family?: string;
  addonScale?: number;
  parts: PartDef[];
}

export interface Addon {
  id: string;
  nameKey: string;
  icon: string;
  order?: number;
  attachTo: string;
  anchor: string;
  hideParts?: string[];
  parts: PartDef[];
}

export interface PartOverride {
  color?: string;
  offset?: Vec3;
  rotation?: Vec3;
}
export type AddonOverrides = Record<string, Record<string, PartOverride>>;

export interface UVEdit {
  offset?: [number, number];
  scale?: number;
  rotation?: 0 | 90 | 180 | 270;
}
export type UVEditMap = Record<string, UVEdit>;

export interface VersionProfile {
  id: string;
  label: string;
  resourcePackFormat: number;
  dataPackFormat: number;
  singularFolders: boolean;
  usesComponents: boolean;
  usesItemDefinitions: boolean;
  estimated: boolean;
}

export interface SoundEntry {
  id: string;
  name: string;
  file: Blob;
  isOgg: boolean;
  url: string;
}