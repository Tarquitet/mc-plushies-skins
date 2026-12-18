import type { Addon, ModelDef, Pose, VersionProfile } from '../types';

const load = <T,>(glob: Record<string, unknown>): T[] =>
  (Object.values(glob) as (T & { order?: number })[]).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));

export const POSES = load<Pose>(import.meta.glob('../data/poses/*.json', { eager: true, import: 'default' }));
export const MODELS = load<ModelDef>(import.meta.glob('../data/models/*.json', { eager: true, import: 'default' }));
export const ADDONS = load<Addon>(import.meta.glob('../data/addons/*.json', { eager: true, import: 'default' }));

const versionsFile = (Object.values(
  import.meta.glob('../data/versions.json', { eager: true, import: 'default' }),
)[0] ?? { defaultVersionId: '1.21.1', versions: [] }) as { defaultVersionId: string; versions: VersionProfile[] };

export const VERSIONS: VersionProfile[] = versionsFile.versions;
export const DEFAULT_VERSION_ID: string = versionsFile.defaultVersionId;

export const DEFAULT_POSE_ID = POSES[0]?.id ?? 'standing';
export const DEFAULT_MODEL_ID = MODELS[0]?.id ?? 'chibi';

export const getPose = (id: string): Pose => POSES.find((p) => p.id === id) ?? POSES[0];
export const getModel = (id: string): ModelDef => MODELS.find((m) => m.id === id) ?? MODELS[0];
export const getVersion = (id: string): VersionProfile =>
  VERSIONS.find((v) => v.id === id) ?? VERSIONS.find((v) => v.id === DEFAULT_VERSION_ID)!;