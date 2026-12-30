// 요소 → 커널 형상 목록 (요소 기준면 = 레벨 + 기준 간격띄우기에서 높이 mm).
// 일반 익스트루전은 솔리드 하나, 모델 인플레이스는 익스트루전·회전·스윕의 솔리드·보이드 여러 개. 화면·스냅·IFC·커널이 함께 쓴다.
import { regionOf } from '../geometry/clip';
import { endFrame } from '../geometry/blend';
import type { ExtrusionSolid, PrismSolid, SolidForm, SolidResult, Sweep3DSolid, SweepSolid } from '../geometry/kernel';
import { level, prismResult, prismVolume, zAt, type Prism } from '../geometry/prism';
import { path3dStartFrame, pathEdges } from '../geometry/path3d';
import { cross3, dot3, pathLoop, planeFrame, sweepPath3d, sweepProfileFrame, toWorld, type Frame, type Vec3 } from '../geometry/workPlane';
import type { ParameterRegistry } from './parameters';
import {
  bulgeOf,
  canCloseLoop,
  profileArea,
  profileKeyPoints,
  profileHoleLoops,
  profileToLoop,
  tessellateLoop,
  transformPoint,
  transformProfile,
  type PlaneTransform,
  type ProfileProblem,
} from './profile';
import { orderedParts } from './parts';
import type { PartRole } from './types';
import { meshKeyPoints } from '../geometry/meshSolid';
import type { MeshForm } from './types';
import type { Element, ExtrusionForm, InPlaceForm, Path3D, Point2, Point3, Profile, Sweep3DForm, SweepForm, SweepPath, TiltedPlane, WorkPlane } from './types';
import type { ModelQuery } from './query';
import type { GlobalId } from './globalId';
import { roundInput } from './units';
import { isLayered } from './floor';
import { FloorJoins } from './floorJoin';
import { Families, isFamily } from './family';

export function elementForms(el: Element, registry: ParameterRegistry, q: ModelQuery): SolidForm[] {
  const r = el.recipe;
  if (isLayered(el)) return elementParts(el, registry, q).flatMap((p) => p.forms);
  if (r.kind === 'wall' || r.kind === 'floor' || r.kind === 'ceiling') return [];
  if (r.kind === 'family') return elementParts(el, registry, q).flatMap((p) => p.forms);
  if (r.kind === 'extrusion') return [{ void: false, profile: r.profile, z0: 0, z1: Number(registry.valueOf(el.params, 'height')) }];
  return r.forms.map(solidForm);
}

/** 한 요소 안에서 요소 구분, 재료, 마감색이 같은 것끼리 묶은 형상 */
export interface PartJob {
  readonly part: PartRole;
  readonly material: GlobalId | null;
  /** 마감색. 없으면 재료의 기본색 */
  readonly finish?: GlobalId;
  readonly forms: readonly SolidForm[];
}

export const elementPart = (el: Element, registry: ParameterRegistry): PartRole => registry.valueOf(el.params, 'part') as PartRole;

/** 요소의 재료: 직접 정한 것, 없으면 구분의 기본 재료 (벽은 레이어마다라 쓰지 않는다) */
export const elementMaterial = (el: Element, registry: ParameterRegistry, q: ModelQuery): GlobalId | null =>
  (registry.valueOf(el.params, 'material') as GlobalId | null) ?? q.defaultMaterial(elementPart(el, registry));

/** 요소 → 구분·재료마다의 형상. 하나뿐이면 묶음 하나(elementForms와 같음) */
export function elementParts(el: Element, registry: ParameterRegistry, q: ModelQuery): PartJob[] {
  if (isLayered(el)) {
    // 벽·바닥·천장: 레이어마다 압출 (접합에서 나뉘면 여러 개. 서로 맞닿기만 하고 겹치지 않아 커널이 필요 없다)
    const solids = FloorJoins.of(q, registry).shape(el.id)?.solids ?? [];
    return grouped(solids.map((b) => ({ part: b.part, material: b.material, finish: b.finish, of: b }))).map((g) => ({
      ...keyOf(g),
      forms: g.items.map((b): SolidForm => (b.lo && b.hi ? { void: false, kind: 'prism', profile: b.profile, lo: b.lo, hi: b.hi } : { void: false, profile: b.profile, z0: b.z0, z1: b.z1 })),
    }));
  }
  if (isFamily(el)) return grouped((Families.of(q, registry).shape(el)?.solids ?? []).map((s) => ({ part: s.part, material: s.material ?? q.defaultMaterial(s.part), finish: s.finish, of: s.solid }))).map((g) => ({ ...keyOf(g), forms: g.items }));
  const base: PartBase = { part: elementPart(el, registry), material: elementMaterial(el, registry, q), ...withFinish(registry.valueOf(el.params, 'finish') as GlobalId | null), defaults: (p) => q.defaultMaterial(p) };
  return el.recipe.kind === 'inPlace' ? partJobs(el.recipe.forms, base) : [{ ...keyOf(base), forms: elementForms(el, registry, q) }];
}

/** 구분 순서(구조 먼저), 같은 구분 안에서는 나온 순서로 묶는다 */
type Key = Pick<PartJob, 'part' | 'material' | 'finish'>;
const withFinish = (finish: GlobalId | null | undefined): Pick<PartJob, 'finish'> => (finish ? { finish } : {});
const keyOf = (x: Key): Key => ({ part: x.part, material: x.material, ...withFinish(x.finish) });
function grouped<T>(list: readonly { part: PartRole; material: GlobalId | null; finish?: GlobalId | undefined; of: T }[]): (Key & { items: T[] })[] {
  return orderedParts(list.map((x) => x.part)).flatMap((part) => {
    const own = list.filter((x) => x.part === part);
    const out: (Key & { items: T[] })[] = [];
    for (const x of own) {
      const g = out.find((o) => o.material === x.material && o.finish === x.finish);
      if (g) g.items.push(x.of);
      else out.push({ part, material: x.material, ...withFinish(x.finish), items: [x.of] });
    }
    return out;
  });
}

/** 솔리드가 따를 요소의 값 */
export interface PartBase {
  readonly part: PartRole;
  readonly material: GlobalId | null;
  readonly finish?: GlobalId;
  defaults(part: PartRole): GlobalId | null;
}

export const formMaterial = (f: InPlaceForm, base: PartBase): GlobalId | null => f.material ?? (f.part && f.part !== base.part ? base.defaults(f.part) : base.material);
/** 솔리드의 마감색: 재료까지 요소를 따를 때만 요소의 마감색을 따른다 */
export const formFinish = (f: InPlaceForm, base: PartBase): GlobalId | undefined => f.finish ?? (f.material || (f.part && f.part !== base.part) ? undefined : base.finish);

/**
 * 인플레이스 형상들을 구분·재료·마감색별로 나눈다.
 * - 보이드는 모두 자른다. 구분을 정한 보이드는 그 구분만.
 * - 보이드의 uncut에 있는 솔리드는 그 보이드가 자르지 않는다.
 * - 다른 묶음의 솔리드와 겹치면 앞선 것(구조 > 내부마감 > 외부마감 > 창호 > 가구 > 사이트 > 안투라지 > 구분없음, 같은 구분이면 먼저 그린 재료)이 이긴다: 뒤의 것을 파낸다 — 물량이 겹치지 않게.
 */
export function partJobs(forms: readonly InPlaceForm[], base: PartBase): PartJob[] {
  const groups = grouped(forms.filter((f) => !f.void).map((f) => ({ part: f.part ?? base.part, material: formMaterial(f, base), finish: formFinish(f, base), of: f })));
  return groups.map((g, i) => {
    const { part, items } = g;
    const own = forms.filter((f) => (f.void ? !f.part || f.part === part : items.includes(f)));
    const mine = own.map((f): SolidForm => {
      const skip = f.void && f.uncut ? own.flatMap((s, k) => (!s.void && f.uncut!.includes(s.id) ? [k] : [])) : [];
      return { ...solidForm(f), ...(skip.length ? { skip } : {}) };
    });
    const cut = groups.slice(0, i).flatMap((w) =>
      w.items.flatMap((s): SolidForm[] => {
        // 면 덩어리는 자르지도 잘리지도 않는다
        if (s.kind === 'mesh' || items.every((o) => o.kind === 'mesh')) return [];
        const tool = solidForm(s);
        if (!mine.some((o) => !o.void && mayOverlap(o, tool))) return [];
        // 앞선 솔리드를 뚫은 보이드가 여기의 솔리드는 자르지 않으면, 그 뚫린 자리는 남긴다 (구멍을 메우는 솔리드)
        const carve = forms.filter((v) => v.void && (!v.part || v.part === w.part) && !v.uncut?.includes(s.id) && items.some((o) => v.uncut?.includes(o.id))).map((v) => ({ ...solidForm(v), void: false }));
        return [{ ...tool, void: true, ...(carve.length ? { carve } : {}) }];
      }),
    );
    return { ...keyOf(g), forms: [...mine, ...cut] };
  });
}

/** 보이드의 uncut에서 없어졌거나 솔리드가 아닌 것을 뺀다. 솔리드에 남은 uncut도 지운다 */
export function cleanUncut<F extends { readonly id: GlobalId; readonly void?: boolean; readonly uncut?: readonly GlobalId[] }>(forms: readonly F[]): F[] {
  const solids = new Set(forms.filter((f) => !f.void).map((f) => f.id));
  return forms.map((f) => {
    if (!f.uncut) return f;
    const { uncut, ...rest } = f;
    const left = f.void ? [...new Set(uncut)].filter((id) => solids.has(id)) : [];
    return (left.length ? { ...rest, uncut: left } : rest) as F;
  });
}

/** 두 형상이 겹칠 수 있는가: 수직 압출끼리는 범위 상자로 (맞닿기만 하면 아님), 나머지는 겹칠 수 있다고 본다 */
function mayOverlap(a: SolidForm, b: SolidForm): boolean {
  if (!isExtrusionSolid(a) || !isExtrusionSolid(b)) return true;
  const box = (f: ExtrusionSolid) => {
    const pts = tessellateLoop(profileToLoop(f.profile));
    const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), f.z0, f.z1] as const;
  };
  const [p, q] = [box(a), box(b)];
  return [0, 2, 4].every((k) => p[k]! < q[k + 1]! - 0.01 && q[k]! < p[k + 1]! - 0.01);
}

export const isExtrusionForm = (f: InPlaceForm): f is ExtrusionForm => f.kind === undefined;
export const isExtrusionSolid = (f: SolidForm): f is ExtrusionSolid => f.kind === undefined;

const endOf = (f: { readonly endProfile?: Profile }) => (f.endProfile ? { endProfile: f.endProfile } : {});

/** 저장한 형상 → 커널 형상 */
export function solidForm(f: InPlaceForm): SolidForm {
  if (f.kind === 'mesh') return { kind: 'mesh', void: false, points: f.points, triangles: f.triangles };
  const base = { void: !!f.void, profile: f.profile };
  if (f.kind === 'extrude') return { ...base, kind: 'extrude', plane: f.plane, ...formSpan(f) };
  if (f.kind === 'revolve') return { ...base, kind: 'revolve', plane: f.plane, axis: f.axis, angle0: Math.min(f.startAngle, f.endAngle), angle1: Math.max(f.startAngle, f.endAngle) };
  if (f.kind === 'sweep') return { ...base, kind: 'sweep', plane: f.plane, path: f.path, ...endOf(f) };
  if (f.kind === 'sweep3d') return { ...base, kind: 'sweep3d', path: f.path, ...endOf(f) };
  return { ...base, ...formSpan(f) };
}

/** 형상의 아래·위 높이: 끝이 시작보다 낮으면(아래로 압출) 뒤집어서 */
export const formSpan = (f: { readonly start: number; readonly end: number }): { z0: number; z1: number } => ({ z0: Math.min(f.start, f.end), z1: Math.max(f.start, f.end) });

/** 형상 커널을 거쳐야 하는가 (불리언, 회전, 스윕, 문·창) */
export const needsKernel = (el: Element): boolean =>
  el.recipe.kind === 'family' ||
  (el.recipe.kind === 'inPlace' && (el.recipe.forms.length > 1 || !!el.recipe.forms[0]?.void || el.recipe.forms.some((f) => !isExtrusionForm(f))));

/** 회전·스윕의 스냅용 3D 점 (요소 기준면 좌표): 단면 꼭짓점, 회전축 양 끝, 경로 점 */
export function formKeyPoints(f: SolidForm): Vec3[] {
  if (isExtrusionSolid(f)) return [];
  if (f.kind === 'mesh') return meshKeyPoints(f);
  if (f.kind === 'prism') return [f.lo, f.hi].flatMap((h) => regionPoints(f.profile).map((p): Vec3 => [p[0], p[1], zAt(h, p[0], p[1])]));
  const profile = profileKeyPoints(f.profile);
  if (f.kind === 'sweep3d') {
    const sf = path3dStartFrame(f.path);
    return [...f.path.points, ...profile.map((p) => toWorld(sf, p)), ...endPoints(f)];
  }
  const pf = planeFrame(f.plane);
  if (f.kind === 'extrude') return [f.z0, f.z1].flatMap((z) => profile.map((p) => toWorld(pf, p, z)));
  if (f.kind === 'revolve') return [...f.axis, ...profile].map((p) => toWorld(pf, p));
  const sf = sweepProfileFrame(f.plane, f.path);
  return [...f.path.points.map((p) => toWorld(pf, p)), ...profile.map((p) => toWorld(sf, p)), ...endPoints(f)];
}
/** 끝 단면의 꼭짓점. 끝 단면이 따로 없으면 없음 */
const endPoints = (f: SweepSolid | Sweep3DSolid): Vec3[] => {
  if (!f.endProfile) return [];
  const ef = sweepEndFrame(f);
  return profileKeyPoints(f.endProfile).map((p) => toWorld(ef, p));
};

/** 스윕의 끝 단면을 그리는 면 (요소 기준면 좌표) */
export function sweepEndFrame(f: Pick<SweepSolid, 'kind' | 'plane' | 'path'> | Pick<Sweep3DSolid, 'kind' | 'path'>): Frame {
  if (f.kind === 'sweep3d') return endFrame(f.path);
  const { path, dirs } = sweepPath3d(f.plane, f.path);
  return endFrame(path, dirs);
}

/** 면 덩어리의 점을 옮긴다. 대칭이면 겉과 속이 바뀌지 않게 삼각형의 순서를 뒤집는다 */
function mappedMesh(f: MeshForm, at: (x: number, y: number, z: number) => readonly number[], flip = false): MeshForm {
  const points: number[] = [];
  for (let i = 0; i + 2 < f.points.length; i += 3) for (const v of at(f.points[i]!, f.points[i + 1]!, f.points[i + 2]!)) points.push(roundInput(v));
  return { ...f, points, ...(flip ? { triangles: f.triangles.map((v, i) => f.triangles[i % 3 === 1 ? i + 1 : i % 3 === 2 ? i - 1 : i]!) } : {}) };
}

/** 점은 셋씩, 삼각형은 있는 점 번호를 셋씩 */
export function checkMesh(f: Pick<MeshForm, 'points' | 'triangles'>): ProfileProblem | null {
  const n = f.points?.length / 3;
  if (!Array.isArray(f.points) || !Number.isInteger(n) || n < 3 || !f.points.every(Number.isFinite)) return ['mesh.points', '면 덩어리의 점이 모자라거나 숫자가 아님'];
  if (!Array.isArray(f.triangles) || !f.triangles.length || f.triangles.length % 3 || !f.triangles.every((i) => Number.isInteger(i) && i >= 0 && i < n)) return ['mesh.triangles', '면 덩어리의 삼각형이 없는 점을 가리킴'];
  return null;
}

// ───────── 이동 · 대칭 ─────────
/** 형상 하나를 평면 변환 (id 유지). 수직·경사 작업면은 면만 옮기면 안의 좌표는 그대로다 */
export function transformForm(f: InPlaceForm, T: PlaneTransform): InPlaceForm {
  if (T.kind === 'scale') return scaleForm(f, T.c, T.k, T.z ?? 0);
  if (isExtrusionForm(f)) return { ...f, profile: transformProfile(f.profile, T) };
  if (f.kind === 'mesh') return mappedMesh(f, (x, y, z) => [...transformPoint([x, y], T), z], T.kind === 'mirror');
  const flip = T.kind === 'mirror';
  const rp = (p: Point2): Point2 => {
    const q = transformPoint(p, T);
    return [roundInput(q[0]), roundInput(q[1])];
  };
  if (f.kind === 'sweep3d') return transform3d(f, T);
  const horizontal = 'z' in f.plane;
  const plane: WorkPlane = 'z' in f.plane ? f.plane : 'origin' in f.plane ? movedTilted(f.plane, T) : { line: T.kind === 'rotate' ? turnedLine(f.plane.line, T, rp) : [rp(f.plane.line[0]), rp(f.plane.line[1])] };
  if (f.kind === 'extrude') return { ...f, plane, profile: horizontal ? transformProfile(f.profile, T) : f.profile, ...(flip && !horizontal ? { start: -f.start || 0, end: -f.end || 0 } : {}) }; // 대칭한 수직·경사면은 법선이 뒤집힌다
  if (f.kind === 'revolve') {
    const [a, b]: readonly [Point2, Point2] = horizontal ? [rp(f.axis[0]), rp(f.axis[1])] : f.axis;
    // 대칭이면 도는 방향이 뒤집힌다 — 축의 두 끝을 바꾸면 각도는 그대로 둘 수 있다
    const axis: readonly [Point2, Point2] = flip ? [b, a] : [a, b];
    return { ...f, plane, axis, profile: horizontal ? transformProfile(f.profile, T) : f.profile };
  }
  const path: SweepPath = horizontal
    ? { ...f.path, points: f.path.points.map(rp), ...(f.path.arcs ? { arcs: f.path.arcs.map((x) => ({ edge: x.edge, mid: transformPoint(x.mid, T) })) } : {}) }
    : f.path;
  // 단면의 x는 "진행 방향의 오른쪽"이라 대칭이면 좌우가 바뀐다
  return { ...f, plane, path, ...(flip ? turnSections(f, { kind: 'mirror', a: [0, 0], b: [0, 1] }) : {}) };
}

/**
 * 형상을 가로·세로·높이 모두 k배로 (id 유지). c와 높이 z(요소 기준면에서)는 제자리에 남는다.
 * 배율을 따로 저장하지 않고 치수를 다시 계산한다: 스케일한 뒤에도 치수와 프로파일을 그대로 고칠 수 있고 IFC와 물량이 맞는다
 */
export function scaleForm(f: InPlaceForm, c: Point2, k: number, z: number): InPlaceForm {
  const T: PlaneTransform = { kind: 'scale', c, k };
  const up = (h: number) => z + (h - z) * k;
  const len = (v: number) => roundInput(v * k);
  if (isExtrusionForm(f)) return { ...f, profile: transformProfile(f.profile, T), start: roundInput(up(f.start)), end: roundInput(up(f.end)) };
  if (f.kind === 'mesh') return mappedMesh(f, (x, y, h) => [...transformPoint([x, y], T), up(h)]);
  // 단면은 경로의 시작점이 원점
  const O: PlaneTransform = { kind: 'scale', c: [0, 0], k };
  if (f.kind === 'sweep3d') {
    const at = (p: Point3): Point3 => [...transformPoint([p[0], p[1]], T), up(p[2])] as unknown as Point3;
    const round = (p: Point3): Point3 => [roundInput(p[0]), roundInput(p[1]), roundInput(p[2])];
    return { ...f, path: { ...f.path, points: f.path.points.map((p) => round(at(p))), ...(f.path.arcs ? { arcs: f.path.arcs.map((a) => ({ edge: a.edge, mid: at(a.mid) })) } : {}) }, ...turnSections(f, O) };
  }
  // 면 안의 좌표에서 제자리에 남는 점: 수평면은 모델 좌표, 수직면은 선의 첫 점과 높이, 경사면은 원점
  const rp = (p: Point2, by = T): Point2 => {
    const q = transformPoint(p, by);
    return [roundInput(q[0]), roundInput(q[1])];
  };
  let plane: WorkPlane;
  let S: PlaneTransform;
  if ('z' in f.plane) [plane, S] = [{ z: roundInput(up(f.plane.z)) }, T];
  else if ('origin' in f.plane) {
    const { origin } = f.plane;
    plane = { ...f.plane, origin: [...transformPoint([origin[0], origin[1]], T), up(origin[2])] as unknown as Point3 };
    S = O;
  } else {
    // 둘째 점은 방향만 뜻한다: 첫 점과 함께 평행하게 옮겨, 줄여도 각도가 틀어지지 않게
    const [a, b] = f.plane.line;
    const a2 = rp(a);
    plane = { line: [a2, [roundInput(b[0] + a2[0] - a[0]), roundInput(b[1] + a2[1] - a[1])]] };
    S = { kind: 'scale', c: [0, z], k };
  }
  if (f.kind === 'extrude') return { ...f, plane, profile: transformProfile(f.profile, S), start: len(f.start), end: len(f.end) };
  if (f.kind === 'revolve') return { ...f, plane, axis: [rp(f.axis[0], S), rp(f.axis[1], S)] as const, profile: transformProfile(f.profile, S) };
  return { ...f, plane, path: { ...f.path, points: f.path.points.map((p) => rp(p, S)), ...(f.path.arcs ? { arcs: f.path.arcs.map((a) => ({ edge: a.edge, mid: transformPoint(a.mid, S) })) } : {}) }, ...turnSections(f, O) };
}

/** 경사 작업면을 평면 변환. 대칭이면 면 안의 좌표가 그대로이도록 법선을 뒤집는다(수직면과 같은 규칙) */
function movedTilted(p: TiltedPlane, T: PlaneTransform): TiltedPlane {
  const o = transformPoint([0, 0], T);
  const dir = (d: Point3, s = 1): Point3 => {
    const q = transformPoint([d[0], d[1]], T);
    return [s * (q[0] - o[0]) || 0, s * (q[1] - o[1]) || 0, s * d[2] || 0];
  };
  const [x, y] = transformPoint([p.origin[0], p.origin[1]], T);
  return { origin: [x, y, p.origin[2]], normal: dir(p.normal, T.kind === 'mirror' ? -1 : 1), xDir: dir(p.xDir) };
}

/** 돌린 작업면의 선. 둘째 점은 방향만 뜻하므로 멀리 잡아 0.01 반올림으로 각도가 틀어지지 않게 한다 */
function turnedLine(line: readonly [Point2, Point2], T: PlaneTransform, rp: (p: Point2) => Point2): readonly [Point2, Point2] {
  const [a, b] = line;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const k = Math.max(L, 10_000) / L;
  return [rp(a), rp([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k])];
}

/** 형상 하나를 높이로 옮김 (id 유지). 수직 작업면은 세로가 높이라 면 안의 좌표를 올린다. 스윕 단면은 경로 기준이라 그대로 */
export function raiseForm(f: InPlaceForm, dz: number): InPlaceForm {
  if (!dz) return f;
  if (isExtrusionForm(f)) return { ...f, start: roundInput(f.start + dz), end: roundInput(f.end + dz) };
  if (f.kind === 'mesh') return mappedMesh(f, (x, y, z) => [x, y, z + dz]);
  if (f.kind === 'sweep3d') {
    const up = (p: Point3): Point3 => [p[0], p[1], roundInput(p[2] + dz)];
    return { ...f, path: { ...f.path, points: f.path.points.map(up), ...(f.path.arcs ? { arcs: f.path.arcs.map((a) => ({ edge: a.edge, mid: [a.mid[0], a.mid[1], a.mid[2] + dz] as const })) } : {}) } };
  }
  if ('z' in f.plane) return { ...f, plane: { z: roundInput(f.plane.z + dz) } };
  if ('origin' in f.plane) return { ...f, plane: { ...f.plane, origin: [f.plane.origin[0], f.plane.origin[1], f.plane.origin[2] + dz] as const } };
  const up = (p: Point2): Point2 => [p[0], roundInput(p[1] + dz)];
  if (f.kind === 'extrude') return { ...f, profile: transformProfile(f.profile, { kind: 'move', d: [0, dz] }) };
  if (f.kind === 'revolve') return { ...f, axis: [up(f.axis[0]), up(f.axis[1])] as const, profile: transformProfile(f.profile, { kind: 'move', d: [0, dz] }) };
  return { ...f, path: { ...f.path, points: f.path.points.map(up), ...(f.path.arcs ? { arcs: f.path.arcs.map((a) => ({ edge: a.edge, mid: [a.mid[0], a.mid[1] + dz] as const })) } : {}) } };
}

function transform3d(f: Sweep3DForm, T: PlaneTransform): Sweep3DForm {
  const raw = (p: Point3): Point3 => {
    const [x, y] = transformPoint([p[0], p[1]], T);
    return [x, y, p[2]];
  };
  const round = (p: Point3): Point3 => [roundInput(p[0]), roundInput(p[1]), p[2]];
  const path: Path3D = { ...f.path, points: f.path.points.map((p) => round(raw(p))), ...(f.path.arcs ? { arcs: f.path.arcs.map((a) => ({ edge: a.edge, mid: raw(a.mid) })) } : {}) };
  if (T.kind === 'move') return { ...f, path };
  // 대칭한 단면을 새 시작 면의 좌표로: 원점을 지나는 축에 대한 대칭이 된다 (보통은 좌우 뒤집기)
  const from = path3dStartFrame(f.path);
  const to = path3dStartFrame(path);
  const o = raw([0, 0, 0]);
  const ux = raw(from.u as Point3);
  const m: Vec3 = [ux[0] - o[0], ux[1] - o[1], ux[2]];
  const turn = Math.atan2(dot3(m, to.v), dot3(m, to.u));
  if (T.kind === 'rotate') {
    // 수직으로 시작하는 경로는 시작 면의 방향이 경로를 따라 돌지 않으므로 단면을 그만큼 돌린다
    return { ...f, path, ...(Math.abs(turn) < 1e-4 ? {} : turnSections(f, { kind: 'rotate', c: [0, 0], angle: (turn * 180) / Math.PI })) };
  }
  const half = turn / 2;
  return { ...f, path, ...turnSections(f, { kind: 'mirror', a: [0, 0], b: [Math.cos(half), Math.sin(half)] }) };
}
/** 스윕의 시작·끝 단면을 함께 변환 */
const turnSections = (f: SweepForm | Sweep3DForm, T: PlaneTransform) => ({ profile: transformProfile(f.profile, T), ...(f.endProfile ? { endProfile: transformProfile(f.endProfile, T) } : {}) });

// ───────── 검사 ─────────
export function checkPlane(plane: WorkPlane): ProfileProblem | null {
  if (plane && 'z' in plane) return Number.isFinite(plane.z) ? null : ['inPlace.plane', '작업면 높이가 유한한 숫자가 아님'];
  if (plane && 'origin' in plane) {
    const { origin, normal, xDir } = plane;
    const ok = [origin, normal, xDir].every((p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite));
    if (!ok || Math.abs(Math.hypot(...normal) - 1) > 1e-6 || Math.abs(Math.hypot(...xDir) - 1) > 1e-6 || Math.abs(dot3(normal, xDir)) > 1e-6)
      return ['inPlace.plane', '작업면의 법선과 X축은 서로 수직인 단위 벡터여야 함'];
    return null;
  }
  const l = plane?.line;
  if (!Array.isArray(l) || l.length !== 2 || !l.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) return ['inPlace.plane', '작업면이 잘못됨'];
  return Math.hypot(l[1]![0] - l[0]![0], l[1]![1] - l[0]![1]) < 0.01 ? ['inPlace.plane', '작업면 선의 두 점이 같음'] : null;
}

/** 회전: 축 길이, 각도 범위, 단면이 축 한쪽에만 있는지(축에 닿는 것은 됨) */
export function checkRevolve(profile: Profile, axis: readonly [Point2, Point2], startAngle: number, endAngle: number): ProfileProblem | null {
  const [a, b] = axis;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L = Math.hypot(dx, dy);
  if (!(L >= 0.01)) return ['revolve.axis', '회전축의 두 점이 같음'];
  const span = Math.abs(endAngle - startAngle);
  if (!(span > 1e-6) || span > 360 + 1e-9) return ['revolve.angle', '회전 각도는 0보다 크고 360 이하여야 함'];
  const side = tessellateLoop(profileToLoop(profile)).map((p) => (dx * (p[1] - a[1]) - dy * (p[0] - a[0])) / L);
  if (Math.min(...side) < -0.01 && Math.max(...side) > 0.01) return ['revolve.cross', '단면이 회전축을 가로지름'];
  return null;
}

export function checkPath(path: SweepPath): ProfileProblem | null {
  const pts = path?.points;
  if (!Array.isArray(pts) || pts.length < 2 || !pts.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) return ['sweep.path', '경로 점이 2개 미만이거나 숫자가 아님'];
  const edges = path.closed ? pts.length : pts.length - 1;
  if ((path.arcs ?? []).some((a) => !Number.isInteger(a.edge) || a.edge < 0 || a.edge >= edges || !Array.isArray(a.mid) || !a.mid.every(Number.isFinite))) return ['sweep.path', '경로의 호가 없는 변을 가리킴'];
  const loop = pathLoop(path);
  if ((path.arcs ?? []).some((a) => !bulgeOf(loop[a.edge]!))) return ['sweep.path', '경로의 호 세 점이 한 직선 위에 있음'];
  if (path.closed && !canCloseLoop(loop)) return ['sweep.path', '닫힌 경로의 점이 모자람'];
  for (let i = 0; i < edges; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.01) return ['sweep.path', '경로에 겹친 점이 있음'];
  }
  return null;
}

export function checkPath3d(path: Path3D): ProfileProblem | null {
  const pts = path?.points;
  const ok = (p: unknown): p is Point3 => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
  if (!Array.isArray(pts) || pts.length < 2 || !pts.every(ok)) return ['sweep.path', '경로 점이 2개 미만이거나 숫자가 아님'];
  const n = path.closed ? pts.length : pts.length - 1;
  if (path.closed && pts.length < 3 && !path.arcs?.length) return ['sweep.path', '닫힌 경로의 점이 모자람'];
  const len = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  for (let i = 0; i < n; i++) if (len(pts[i]!, pts[(i + 1) % pts.length]!) < 0.01) return ['sweep.path', '경로에 겹친 점이 있음'];
  for (const a of path.arcs ?? []) {
    if (!Number.isInteger(a.edge) || a.edge < 0 || a.edge >= n || !ok(a.mid)) return ['sweep.path', '경로의 호가 없는 변을 가리킴'];
    const [p, q] = [pts[a.edge]!, pts[(a.edge + 1) % pts.length]!];
    const x = cross3([a.mid[0] - p[0], a.mid[1] - p[1], a.mid[2] - p[2]], [q[0] - p[0], q[1] - p[1], q[2] - p[2]]);
    if (Math.hypot(...x) < 1e-4 * len(p, q) ** 2) return ['sweep.path', '경로의 호 세 점이 한 직선 위에 있음'];
  }
  const e = pathEdges(path);
  // 거의 되돌아가는 꺾임은 마이터가 끝없이 길어진다
  if (e.some((x, i) => (path.closed || i < n - 1) && dot3(x.t1, e[(i + 1) % n]!.t0) < -0.999)) return ['sweep.reverse', '경로가 왔던 길로 되돌아감'];
  return null;
}

/** 끝 단면: 열린 경로만, 구멍의 수가 시작과 같아야 이을 수 있다 (단면 자체는 checkProfile로 따로) */
export function checkEndProfile(f: { readonly profile: Profile; readonly endProfile?: Profile; readonly path: { readonly closed?: true } }): ProfileProblem | null {
  if (!f.endProfile) return null;
  if (f.path.closed) return ['sweep.endClosed', '닫힌 경로에는 끝 단면을 따로 둘 수 없음'];
  if ((f.endProfile.holes?.length ?? 0) !== (f.profile.holes?.length ?? 0)) return ['sweep.endHoles', '시작 단면과 끝 단면의 구멍 수가 다름'];
  return null;
}

const regionPoints = (p: Profile): Point2[] => [profileToLoop(p), ...profileHoleLoops(p)].flat().map((v) => [v[0], v[1]]);

/** 형상 하나의 체적: 압출과 기둥 조각. 나머지는 형상 커널이 계산한다(0) */
export function simpleVolume(f: SolidForm): number {
  if (isExtrusionSolid(f)) return Math.abs(profileArea(f.profile)) * (f.z1 - f.z0);
  return f.kind === 'prism' ? prismVolume(formPrism(f)) : 0;
}
export const formPrism = (f: PrismSolid | ExtrusionSolid): Prism => (f.kind === 'prism' ? { region: regionOf(f.profile), lo: f.lo, hi: f.hi } : { region: regionOf(f.profile), lo: level(f.z0), hi: level(f.z1) });
/** 커널이 다루지 않는 기운 조각들이면 바로 만든 결과, 아니면 null */
export const prismForms = (forms: readonly SolidForm[]): SolidResult | null =>
  forms.some((f) => f.kind === 'prism') ? prismResult(forms.filter((f): f is PrismSolid | ExtrusionSolid => f.kind === 'prism' || f.kind === undefined).map(formPrism)) : null;
