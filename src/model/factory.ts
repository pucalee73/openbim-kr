// 모델과 객체를 만드는 함수들. 모두 순수 함수이며 새 객체를 돌려준다.
// 실제 편집 경로는 명령(src/commands)이 맡고, 여기서는 초기 모델 생성과 테스트·이행용 도구를 제공한다.
import { DIMENSION_DEFAULTS } from './dimension';
import { refPlaneNormal } from '../geometry/workPlane';
import { stored as t, storedf as tf } from '../i18n';
import { normalizeProfile, type HoleInput } from './profile';
import { newGlobalId, type GlobalId } from './globalId';
import {
  MODEL_FORMAT,
  MODEL_VERSION,
  type CutHatch,
  isHollow,
  type Building,
  type DimensionType,
  type Element,
  type InPlaceForm,
  type SweepPath,
  type Path3D,
  type Point3,
  type WorkPlane,
  type RefPlane,
  type PlanView,
  type ElevationView,
  type ElementType,
  type Entity,
  type Level,
  type ModelDoc,
  type ParamValues,
  type Point2,
  type ProfileArc,
  type ProfileSpline,
  type Project,
  type Relation,
  type RelationType,
  type Site,
  type BuiltinPart,
  type PartRole,
  type WallLayer,
  type Finish,
  type Material,
  type SurfacePattern,
  type WallLine,
} from './types';
import { FLOOR_PRESETS } from './floor';
import { CEILING_HEIGHT, CEILING_PRESETS } from './ceiling';
import { presetFamilies } from './family';
import { DEFAULT_MATERIALS, MATERIAL_PRESETS, PRESET_COLORS, PRESET_TRANSPARENCY, roundLine, WALL_PRESETS, type MaterialPreset, type WallLocation } from './wall';
import { roundInput } from './units';
import { cleanHatch, hatchByName } from '../geometry/hatch';

/** 새 GlobalId를 내주는 함수. 명령 재생 때는 기록된 id를 차례로 돌려주는 함수로 바꿔 끼운다. */
export type IdSource = () => GlobalId;

export function relation(relType: RelationType, relating: GlobalId, related: GlobalId, newId: IdSource = newGlobalId): Relation {
  return { kind: 'relation', id: newId(), relType, relating, related };
}

/** 엔티티를 더한 새 모델. 같은 id가 이미 있으면 오류 */
export function addEntities(doc: ModelDoc, entities: readonly Entity[]): ModelDoc {
  const next: Record<string, Entity> = { ...doc.entities };
  for (const e of entities) {
    if (Object.hasOwn(next, e.id)) throw new Error(`이미 있는 GlobalId: ${e.id}`);
    next[e.id] = e;
  }
  return { ...doc, entities: next };
}

export interface EmptyModelOptions {
  projectName?: string;
}

/** 새 프로젝트: 프로젝트 → 대지 → 건물 → 레벨 1(0 mm), 익스트루전 기본 유형 하나 */
export function createEmptyModel(options: EmptyModelOptions = {}): ModelDoc {
  const lib = defaultLibrary();
  const project: Project = {
    kind: 'project',
    ifcClass: 'IfcProject',
    id: newGlobalId(),
    name: options.projectName ?? t('default.projectName'),
    lengthUnit: 'mm',
    defaultMaterials: lib.defaults,
  };
  const site: Site = { kind: 'site', ifcClass: 'IfcSite', id: newGlobalId(), name: t('spatial.site') };
  const building: Building = { kind: 'building', ifcClass: 'IfcBuilding', id: newGlobalId(), name: t('spatial.building') };
  const level: Level = {
    kind: 'level',
    ifcClass: 'IfcBuildingStorey',
    id: newGlobalId(),
    name: t('default.levelName'),
    elevation: 0,
  };
  const type: ElementType = {
    kind: 'type',
    ifcClass: 'IfcBuildingElementProxyType',
    id: newGlobalId(),
    name: t('default.typeName'),
    params: {},
  };
  const doc: ModelDoc = { format: MODEL_FORMAT, version: MODEL_VERSION, projectId: project.id, entities: {} };
  return addEntities(doc, [
    project,
    site,
    building,
    level,
    type,
    ...lib.entities,
    defaultDimensionType(),
    relation('aggregates', project.id, site.id),
    relation('aggregates', site.id, building.id),
    relation('aggregates', building.id, level.id),
    // 뷰: 3D 뷰 하나 + 레벨 평면도
    { kind: 'view', viewType: '3d', id: newGlobalId(), name: t('view.default3d') },
    newPlanView(level),
    ...defaultElevations(),
  ]);
}

/** 처음 들어 있는 치수 유형 */
export const defaultDimensionType = (newId: IdSource = newGlobalId): DimensionType => ({ kind: 'dimensionType', id: newId(), name: '기본 치수', ...DIMENSION_DEFAULTS });

/** 처음 들어 있는 재료·벽 유형·기본 재료 */
export function defaultLibrary(newId: IdSource = newGlobalId): { entities: Entity[]; defaults: Partial<Record<BuiltinPart, GlobalId>> } {
  const materials = (Object.entries(MATERIAL_PRESETS) as [MaterialPreset, number][]).map(([name, cutWeight]) => newMaterial({ name, cutWeight, transparency: PRESET_TRANSPARENCY[name], color: PRESET_COLORS[name], ...(name === '벽돌' ? { surface: BRICK_SURFACE } : {}) }, newId));
  const id = (name: MaterialPreset) => materials.find((m) => m.name === name)!.id;
  const types = WALL_PRESETS.map((p) => newWallType({ name: p.name, layers: p.layers.map((l) => ({ ...l, material: id(l.material) })) }, newId));
  types.push(...FLOOR_PRESETS.map((p) => newWallType({ name: p.name, layers: p.layers.map((l) => ({ ...l, material: id(l.material) })) }, newId, 'IfcSlabType')));
  types.push(...CEILING_PRESETS.map((p) => newWallType({ name: p.name, layers: p.layers.map((l) => ({ ...l, material: id(l.material) })) }, newId, 'IfcCoveringType')));
  return { entities: [...materials, ...types, ...presetFamilies((n) => id(n as MaterialPreset), newId)], defaults: { structure: id(DEFAULT_MATERIALS.structure), interior: id(DEFAULT_MATERIALS.interior), exterior: id(DEFAULT_MATERIALS.exterior) } };
}

export const newMaterial = (input: { name: string; cutWeight: number; transparency?: number; color?: string; surface?: SurfacePattern; hatch?: CutHatch | null }, newId: IdSource = newGlobalId): Material => {
  // 정하지 않으면 이름으로 짐작한다
  const hatch = input.hatch === undefined ? hatchByName(input.name) : input.hatch;
  return ({
  kind: 'material',
  ifcClass: 'IfcMaterial',
  id: newId(),
  name: input.name.trim(),
  cutWeight: roundInput(input.cutWeight),
  ...(input.transparency ? { transparency: roundInput(input.transparency) } : {}),
  ...(input.color ? { color: input.color.toLowerCase() } : {}),
  ...(input.surface ? { surface: cleanSurface(input.surface) } : {}),
  ...(hatch ? { hatch: cleanHatch(hatch) } : {}),
  });
};

/** 줄눈이 없는 방향의 등분은 뺀다 */
const fitOf = (s: SurfacePattern): Pick<SurfacePattern, 'fit'> => {
  const [w, h] = [!!s.width && !!s.fit && s.fit !== 'height', !!s.height && !!s.fit && s.fit !== 'width'];
  return w || h ? { fit: w && h ? 'both' : w ? 'width' : 'height' } : {};
};
/** 표준 벽돌 190 × 57, 줄눈 10, 반 장씩 어긋난 길이쌓기 */
export const BRICK_SURFACE: SurfacePattern = { width: 190, height: 57, joint: 10, shift: 0.5 };
export const cleanSurface = (s: SurfacePattern): SurfacePattern => ({
  ...fitOf(s), width: roundInput(s.width), height: roundInput(s.height), joint: roundInput(s.joint), shift: Math.round(s.shift * 1e4) / 1e4, ...(s.color ? { color: s.color.toLowerCase() } : {}),
});

export const newFinish = (input: { name: string; color: string }, newId: IdSource = newGlobalId): Finish => ({ kind: 'finish', ifcClass: 'IfcSurfaceStyle', id: newId(), name: input.name.trim(), color: input.color.toLowerCase() });

/** 레이어를 갖는 유형 */
export type LayeredTypeClass = 'IfcWallType' | 'IfcSlabType' | 'IfcCoveringType';

export function newWallType(input: { name: string; layers: readonly WallLayer[] }, newId: IdSource = newGlobalId, ifcClass: LayeredTypeClass = 'IfcWallType'): ElementType {
  return { kind: 'type', ifcClass, id: newId(), name: input.name.trim(), layers: normalizeLayers(input.layers), params: {} };
}

export const normalizeLayers = (layers: readonly WallLayer[]): WallLayer[] =>
  layers.map((l) => ({ ...(l.material ? { material: l.material } : {}), ...(l.finish && !isHollow(l) ? { finish: l.finish } : {}), thickness: roundInput(l.thickness), part: l.part, ...(l.gap ? { gap: true as const } : l.air ? { air: true as const } : {}), ...(l.variable ? { variable: true as const } : {}), ...(l.afterWalls ? { afterWalls: true as const } : {}) }));

export interface NewWallInput {
  levelId: GlobalId;
  typeId: GlobalId;
  line: WallLine;
  locationLine?: WallLocation;
  flipped?: boolean;
  baseOffset?: number;
  topLevelId?: GlobalId;
  topOffset?: number;
  /** 상단 구속이 없을 때의 높이 (기본 3000) */
  height?: number;
  capTop?: boolean;
  name?: string;
}

/** 벽 하나와 관계(레벨 포함, 유형 지정) */
export function newWall(input: NewWallInput, newId: IdSource = newGlobalId): Entity[] {
  const params: Record<string, number | string | boolean> = { height: roundInput(input.height ?? 3000) };
  if (input.baseOffset) params.baseOffset = roundInput(input.baseOffset);
  if (input.topLevelId) params.topLevel = input.topLevelId;
  if (input.topOffset) params.topOffset = roundInput(input.topOffset);
  if (input.locationLine && input.locationLine !== 'coreCenter') params.locationLine = input.locationLine;
  if (input.flipped) params.flipped = true;
  if (input.capTop) params.capTop = true;
  const el: Element = { kind: 'element', ifcClass: 'IfcWall', id: newId(), name: input.name ?? t('element.wall'), recipe: { kind: 'wall', line: roundLine(input.line) }, params };
  return [el, relation('contains', input.levelId, el.id, newId), relation('definesByType', input.typeId, el.id, newId)];
}

export interface NewFloorInput {
  levelId: GlobalId;
  typeId: GlobalId;
  profile: readonly Point2[];
  arcs?: readonly ProfileArc[];
  holes?: readonly HoleInput[];
  baseOffset?: number;
  /** 벽과 만나지 않는 옆면을 막기 */
  closeSides?: boolean;
  name?: string;
}

/** 바닥 하나와 관계(레벨 포함, 유형 지정) */
export function newFloor(input: NewFloorInput, newId: IdSource = newGlobalId): Entity[] {
  const params: ParamValues = { ...(input.baseOffset ? { baseOffset: roundInput(input.baseOffset) } : {}), ...(input.closeSides ? { closeSides: true } : {}) };
  const el: Element = { kind: 'element', ifcClass: 'IfcSlab', id: newId(), name: input.name ?? t('element.floor'), recipe: { kind: 'floor', profile: normalizeProfile(input.profile, input.arcs, input.holes) }, params };
  return [el, relation('contains', input.levelId, el.id, newId), relation('definesByType', input.typeId, el.id, newId)];
}

export interface NewCeilingInput extends Omit<NewFloorInput, 'baseOffset'> {
  /** 천장고: 레벨에서 천장 밑면까지 (기본 2400) */
  height?: number;
  closeEdges?: boolean;
}

/** 천장 하나와 관계(레벨 포함, 유형 지정) */
export function newCeiling(input: NewCeilingInput, newId: IdSource = newGlobalId): Entity[] {
  const params: ParamValues = { baseOffset: roundInput(input.height ?? CEILING_HEIGHT), ...(input.closeEdges === false ? { closeEdges: false } : {}) };
  const el: Element = { kind: 'element', ifcClass: 'IfcCovering', id: newId(), name: input.name ?? t('element.ceiling'), recipe: { kind: 'ceiling', profile: normalizeProfile(input.profile, input.arcs, input.holes) }, params };
  return [el, relation('contains', input.levelId, el.id, newId), relation('definesByType', input.typeId, el.id, newId)];
}

/** 평면도 기본값: 절단면 1200, 뷰 깊이 0 (레빗 기본 뷰 범위와 같은 생각) */
export const PLAN_DEFAULTS = { cutHeight: 1200, viewDepth: 0 } as const;

/** 레벨의 평면도 (이름 = 레벨 이름) */
export function newPlanView(level: Pick<Level, 'id' | 'name'>, newId: IdSource = newGlobalId): PlanView {
  return { kind: 'view', viewType: 'plan', id: newId(), name: level.name, levelId: level.id, ...PLAN_DEFAULTS };
}

/** 기본 입면도 넷. 이름은 도북(+Y) 기준: 정면도는 −Y 쪽에서 바라본 것 (뷰큐브의 "앞") */
export function defaultElevations(newId: IdSource = newGlobalId): ElevationView[] {
  return ([['view.elevation.front', 90], ['view.elevation.back', 270], ['view.elevation.left', 0], ['view.elevation.right', 180]] as const).map(([key, angle]) => ({
    kind: 'view', viewType: 'elevation', id: newId(), name: t(key), angle,
  }));
}

/** 단면도 이름: 순번 대신 자리로 — "단면 Y 1500"(X 방향 선), "단면 X 2000", 비스듬하면 "단면 30° (1200, 800)" */
export function defaultSectionName([a, b]: readonly [Point2, Point2]): string {
  if (a[1] === b[1]) return tf('view.sectionName', { at: `Y ${roundInput(a[1])}` });
  if (a[0] === b[0]) return tf('view.sectionName', { at: `X ${roundInput(a[0])}` });
  const deg = ((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI + 180) % 180;
  return tf('view.sectionName', { at: `${Math.round(deg * 10) / 10}° (${Math.round((a[0] + b[0]) / 2)}, ${Math.round((a[1] + b[1]) / 2)})` });
}

/** 참조 평면 이름: 순번 대신 자리로 — "참조 평면 X 3000", "참조 평면 Z 2400", 비스듬하면 각도 */
export function defaultRefPlaneName(r: Pick<RefPlane, 'line' | 'dir'>): string {
  const [a, b] = r.line;
  const n = refPlaneNormal(r);
  const axis = (['X', 'Y', 'Z'] as const).find((_, i) => Math.abs(n[i]!) > 1 - 1e-9);
  if (axis) return tf('refPlane.name', { at: `${axis} ${roundInput(a['XYZ'.indexOf(axis)]!)}` });
  const tilt = Math.round((Math.acos(Math.min(1, Math.abs(n[2]))) * 1800) / Math.PI) / 10;
  if (tilt < 89.95) return tf('refPlane.nameTilted', { a: tilt });
  const deg = ((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI + 180) % 180;
  return tf('refPlane.name', { at: `${Math.round(deg * 10) / 10}°` });
}

export interface NewLevelInput {
  buildingId: GlobalId;
  name: string;
  elevation: number;
}

export function newLevel(input: NewLevelInput, newId: IdSource = newGlobalId): Entity[] {
  const level: Level = {
    kind: 'level',
    ifcClass: 'IfcBuildingStorey',
    id: newId(),
    name: input.name,
    elevation: roundInput(input.elevation),
  };
  return [level, relation('aggregates', input.buildingId, level.id, newId)];
}

/** 이름을 정하지 않은 새 레벨의 이름: 순번 대신 높이로 (예: "레벨 +3600", "레벨 -3000") */
export function defaultLevelName(elevation: number): string {
  const e = roundInput(elevation);
  return tf('level.defaultName', { e: `${e > 0 ? '+' : ''}${e}` });
}

export interface NewExtrusionInput {
  levelId: GlobalId;
  typeId?: GlobalId;
  /** 레벨 평면 좌표 (mm). 방향은 자동으로 반시계로 맞춘다. */
  profile: readonly Point2[];
  /** 호 변 (선택) */
  arcs?: readonly ProfileArc[];
  /** 구멍 (선택): 바깥 경계 안의 닫힌 선들. 방향은 자동으로 맞춘다 */
  holes?: readonly HoleInput[];
  height: number;
  baseOffset?: number;
  name?: string;
  part?: PartRole;
  params?: ParamValues;
}

export { normalizeProfile };

/** 익스트루전 요소와 그 관계(레벨 포함, 유형 지정). 입력값은 0.01 mm로 반올림한다. */
export function newExtrusion(input: NewExtrusionInput, newId: IdSource = newGlobalId): Entity[] {
  const profile = normalizeProfile(input.profile, input.arcs, input.holes);
  const params: Record<string, number | string | boolean | null> = { ...input.params, height: roundInput(input.height) };
  if (input.baseOffset !== undefined && input.baseOffset !== 0) params.baseOffset = roundInput(input.baseOffset);
  if (input.part && input.part !== 'none') params.part = input.part;
  const element: Element = {
    kind: 'element',
    ifcClass: 'IfcBuildingElementProxy',
    id: newId(),
    name: input.name ?? t('element.genericExtrusion'),
    recipe: { kind: 'extrusion', profile },
    params,
  };
  const out: Entity[] = [element, relation('contains', input.levelId, element.id, newId)];
  if (input.typeId) out.push(relation('definesByType', input.typeId, element.id, newId));
  return out;
}

/** 모델 인플레이스 형상 입력 (명령 인자와 같은 모양) */
export type InPlaceFormInput = ExtrusionFormInput | PlaneExtrusionFormInput | RevolveFormInput | SweepFormInput | Sweep3DFormInput | MeshFormInput;

interface FormInputBase {
  /** 있으면 그대로(편집 때 형상을 이어 가리킴), 없으면 새로 */
  id?: GlobalId;
  void?: boolean;
  /** 구성. 빼면 솔리드는 요소를 따르고, 보이드는 모두 자른다 */
  part?: PartRole;
  /** (보이드) 자르지 않을 솔리드의 id. 빼면 모두 자른다 */
  uncut?: readonly GlobalId[];
  /** 재료. 빼면 구분의 기본 재료나 요소의 재료 */
  material?: GlobalId;
  finish?: GlobalId;
  profile: readonly Point2[];
  arcs?: readonly ProfileArc[];
  splines?: readonly ProfileSpline[];
  holes?: readonly HoleInput[];
}
/** 가져온 면 덩어리 (치수로 만들 수 없는 모양) */
export interface MeshFormInput extends Omit<FormInputBase, 'profile' | 'arcs' | 'splines' | 'holes'> {
  kind: 'mesh';
  points: readonly number[];
  triangles: readonly number[];
}
export interface ExtrusionFormInput extends FormInputBase {
  kind?: undefined;
  /** 익스트루전 시작·끝 (mm, 요소 기준면에서). 시작 기본 0 */
  start?: number;
  end: number;
}
/** 작업면 입력: 경사면의 normal은 단위 벡터가 아니어도 되고, xDir을 빼면 면 안의 수평 방향 */
export type WorkPlaneInput = { readonly z: number } | { readonly line: readonly [Point2, Point2] } | { readonly origin: Point3; readonly normal: Point3; readonly xDir?: Point3 };
export interface PlaneExtrusionFormInput extends FormInputBase {
  kind: 'extrude';
  plane: WorkPlaneInput;
  /** 작업면에서 법선 방향으로. 시작 기본 0 */
  start?: number;
  end: number;
}
export interface RevolveFormInput extends FormInputBase {
  kind: 'revolve';
  plane: WorkPlaneInput;
  axis: readonly [Point2, Point2];
  /** 도. 기본 0 → 360 */
  startAngle?: number;
  endAngle?: number;
}
export interface SweepFormInput extends FormInputBase {
  kind: 'sweep';
  plane: WorkPlaneInput;
  path: SweepPath;
  /** 끝의 단면이 다르면 그것 */
  endProfile?: HoleInput & { holes?: readonly HoleInput[] };
}

export interface NewInPlaceInput {
  levelId: GlobalId;
  forms: readonly InPlaceFormInput[];
  baseOffset?: number;
  name?: string;
  part?: PartRole;
}

export interface Sweep3DFormInput extends FormInputBase {
  kind: 'sweep3d';
  path: Path3D;
  endProfile?: HoleInput & { holes?: readonly HoleInput[] };
}

const rp = (p: Point2): Point2 => [roundInput(p[0]), roundInput(p[1])];
function normalizePlane(p: WorkPlaneInput): WorkPlane {
  if ('z' in p) return { z: roundInput(p.z) };
  if ('line' in p) return { line: [rp(p.line[0]), rp(p.line[1])] };
  const unit = (v: Point3): Point3 => {
    const l = Math.hypot(...v);
    return Math.abs(l - 1) < 1e-12 || !l ? v : [v[0] / l, v[1] / l, v[2] / l];
  };
  const normal = unit(p.normal);
  const [nx, ny, nz] = normal;
  const across: Point3 = Math.hypot(nx, ny) < 1e-9 ? [1, 0, 0] : [-ny, nx, 0];
  let x = p.xDir ?? across;
  const d = x[0] * nx + x[1] * ny + x[2] * nz;
  if (Math.abs(d) > 1e-12) x = [x[0] - d * nx, x[1] - d * ny, x[2] - d * nz];
  return { origin: [p.origin[0], p.origin[1], p.origin[2]], normal, xDir: unit(x) };
}

const end = (p: SweepFormInput['endProfile']) => (p ? { endProfile: normalizeProfile(p.profile, p.arcs ?? [], p.holes ?? [], p.splines ?? []) } : {});

/** 형상 입력 → 저장 형식 (프로파일 정리, 0.01 mm 반올림. 호 중간점은 작도점이라 그대로) */
export function normalizeForms(forms: readonly InPlaceFormInput[], newId: IdSource = newGlobalId): InPlaceForm[] {
  return forms.map((f): InPlaceForm => {
    if (f.kind === 'mesh') return { id: f.id ?? newId(), kind: 'mesh', ...(f.part ? { part: f.part } : {}), ...(f.material ? { material: f.material } : {}), ...(f.finish ? { finish: f.finish } : {}), points: f.points.map(roundInput), triangles: [...f.triangles] };
    const base = { id: f.id ?? newId(), ...(f.void ? { void: true as const } : {}), ...(f.void && f.uncut?.length ? { uncut: [...f.uncut] } : {}), ...(f.part ? { part: f.part } : {}), ...(f.material ? { material: f.material } : {}), ...(f.finish ? { finish: f.finish } : {}), profile: normalizeProfile(f.profile, f.arcs, f.holes, f.splines) };
    if (f.kind === 'extrude') {
      const plane = normalizePlane(f.plane);
      const [start, end] = [roundInput(f.start ?? 0), roundInput(f.end)];
      // 수평면이면 보통 익스트루전과 같다
      return 'z' in plane ? { ...base, start: roundInput(start + plane.z), end: roundInput(end + plane.z) } : { ...base, kind: 'extrude', plane, start, end };
    }
    if (f.kind === 'revolve')
      return { ...base, kind: 'revolve', plane: normalizePlane(f.plane), axis: [rp(f.axis[0]), rp(f.axis[1])], startAngle: roundInput(f.startAngle ?? 0), endAngle: roundInput(f.endAngle ?? 360) };
    if (f.kind === 'sweep') {
      const { points, arcs, closed } = f.path;
      return { ...base, kind: 'sweep', plane: normalizePlane(f.plane), path: { points: points.map(rp), ...(arcs?.length ? { arcs: [...arcs] } : {}), ...(closed ? { closed: true as const } : {}) }, ...end(f.endProfile) };
    }
    if (f.kind === 'sweep3d') {
      const { points, arcs, closed } = f.path;
      return { ...base, kind: 'sweep3d', path: { points: points.map((p): Point3 => [roundInput(p[0]), roundInput(p[1]), roundInput(p[2])]), ...(arcs?.length ? { arcs: [...arcs] } : {}), ...(closed ? { closed: true as const } : {}) }, ...end(f.endProfile) };
    }
    return { ...base, start: roundInput(f.start ?? 0), end: roundInput(f.end) };
  });
}

/** 모델 인플레이스 요소(레빗 "모델 인플레이스", 일반 모델)와 레벨 포함 관계 */
export function newInPlace(input: NewInPlaceInput, newId: IdSource = newGlobalId): Entity[] {
  const params: Record<string, number | string> = {};
  if (input.baseOffset !== undefined && input.baseOffset !== 0) params.baseOffset = roundInput(input.baseOffset);
  if (input.part && input.part !== 'none') params.part = input.part;
  const element: Element = {
    kind: 'element',
    ifcClass: 'IfcBuildingElementProxy',
    id: newId(),
    name: input.name ?? t('element.inPlace'),
    recipe: { kind: 'inPlace', forms: normalizeForms(input.forms, newId) },
    params,
  };
  return [element, relation('contains', input.levelId, element.id, newId)];
}
