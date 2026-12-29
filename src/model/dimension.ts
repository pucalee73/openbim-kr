// 치수 (결정사항 2026-12-29 (3)): 뷰에 붙는 주석. 재는 자리(refs)만 저장하고 숫자와 모양은 늘 모델에서 계산한다.
// 뷰의 2D 좌표: 평면도는 [x, y], 단면도·입면도는 [화면 오른쪽 방향의 거리, 높이]. 모두 절대 좌표 mm.
import { elevationFrame, sectionFrame, type SideFrame } from '../geometry/viewPlane';
import { cross3, dot3, refPlaneNormal, type Vec3 } from '../geometry/workPlane';
import { Families, isFamily, isFloorFamily } from './family';
import { isCeiling, isPlate } from './floor';
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import type { ModelQuery } from './query';
import type { Transaction } from './store';
import type { Profile, Dimension, DimensionRef, DimensionType, Element, Point2, View } from './types';
import { coreSpan, isWall, locationDepth, typeLayers, WALL_LOCATIONS, wallEdge, wallHeight, wallPlan, wallWidth, type WallLocation } from './wall';

export const DEFAULT_SCALE = 100;
export const viewScale = (v: Pick<View, 'scale'> | undefined): number => v?.scale ?? DEFAULT_SCALE;
export const TICKS = ['slash', 'dot', 'arrow'] as const;
export const DIMENSION_DEFAULTS = { textSize: 2.5, widthFactor: 1, tick: 'slash', decimals: 1 } as const satisfies Partial<DimensionType>;

export type DrawingView = Exclude<View, { viewType: '3d' }>;
export const isDrawing = (v: View | undefined): v is DrawingView => !!v && v.viewType !== '3d';

/** 단면도·입면도의 면. 평면도면 null */
export const sideOf = (v: DrawingView): SideFrame | null => (v.viewType === 'section' ? sectionFrame(v.line) : v.viewType === 'elevation' ? elevationFrame(v.angle) : null);

const dot = (a: Point2, b: Point2) => a[0] * b[0] + a[1] * b[1];
const PARALLEL = 1e-3;

/** 재는 자리가 뷰에서 보이는 모양 */
export interface DimensionMark {
  /** 자리를 지나는 한 점 */
  readonly p: Point2;
  /** 선이면 그 방향(단위 벡터), 점이면 null */
  readonly dir: Point2 | null;
  /** 화면에 보이는 범위 */
  readonly seg: readonly [Point2, Point2];
}
const mark = (a: Point2, b: Point2): DimensionMark | null => {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return L < 1e-6 ? null : { p: a, dir: [(b[0] - a[0]) / L, (b[1] - a[1]) / L], seg: [a, b] };
};

const PLATE_FACES = ['top', 'slabTop', 'slabBottom', 'bottom'] as const;

/** 평평한 바닥·천장의 면 높이들. 기울었으면 null */
function plateFaces(el: Element, q: ModelQuery, registry: ParameterRegistry): Partial<Record<(typeof PLATE_FACES)[number], number>> | null {
  const base = q.baseZ(el, registry);
  if (isCeiling(el)) return { bottom: base };
  if (el.recipe.kind !== 'floor' || el.recipe.slope || el.recipe.points?.length) return null;
  const layers = typeLayers(q.typeOf(el.id));
  const [c0, c1] = coreSpan(layers);
  return { top: base, bottom: base - wallWidth(layers), ...(layers.some((l) => l.part === 'structure') ? { slabTop: base - c0, slabBottom: base - c1 } : {}) };
}

/** 재는 자리를 뷰에서 찾는다. 그 뷰에서 선이나 점으로 보이지 않거나 가리키는 것이 없으면 null */
export function resolveRef(ref: DimensionRef, view: DrawingView, q: ModelQuery, registry: ParameterRegistry): DimensionMark | null {
  const side = sideOf(view);
  if (ref.kind === 'point') return { p: ref.at, dir: null, seg: [ref.at, ref.at] };
  const on = (p: Point2) => dot(p, side!.u);
  if (ref.kind === 'level') {
    const l = q.get(ref.id, 'level');
    return l && side ? { p: [0, l.elevation], dir: [1, 0], seg: [[0, l.elevation], [0, l.elevation]] } : null;
  }
  if (ref.kind === 'refPlane') {
    const r = q.get(ref.id, 'refPlane');
    if (!r) return null;
    const look: Vec3 = side ? [side.look[0], side.look[1], 0] : [0, 0, -1];
    const n = refPlaneNormal(r);
    if (Math.abs(dot3(n, look)) > PARALLEL) return null;
    const to = (p: Vec3): Point2 => (side ? [p[0] * side.u[0] + p[1] * side.u[1], p[2]] : [p[0], p[1]]);
    const d = to(cross3(n, look));
    const L = Math.hypot(...d);
    const p = to(r.line[0]);
    return { p, dir: [d[0] / L, d[1] / L], seg: [p, to(r.line[1])] };
  }
  const el = q.get(ref.id, 'element');
  if (!el || !q.levelOf(el.id)) return null;
  const base = q.baseZ(el, registry);
  if (ref.kind === 'edge') {
    // 바닥이나 익스트루전의 경계 한 변. 변의 수가 달라지면 어느 변인지 알 수 없다
    if (side || el.recipe.kind === 'wall' || !('profile' in el.recipe)) return null;
    const { outer, arcs } = edgeProfile(el.recipe);
    const [i, n] = ref.at.split('/').map(Number) as [number, number];
    if (outer.length !== n || arcs?.some((a) => a.edge === i)) return null;
    return mark(outer[i]!, outer[(i + 1) % n]!);
  }
  if (ref.kind === 'plate') {
    const z = side && plateFaces(el, q, registry)?.[ref.at];
    if (z === null || z === undefined || !isPlate(el)) return null;
    const us = el.recipe.profile.outer.map(on);
    return mark([Math.min(...us), z], [Math.max(...us), z]);
  }
  if (ref.kind === 'opening') {
    if (!isFamily(el) || isFloorFamily(el)) return null;
    const all = Families.of(q, registry);
    const [f, s] = [all.frame(el), all.shape(el)];
    if (!f || !s) return null;
    const at = (x: number, y: number): Point2 => [f.origin[0] + f.x[0] * x + f.y[0] * y, f.origin[1] + f.x[1] * x + f.y[1] * y];
    const w = s.width / 2;
    if (ref.at === 'top' || ref.at === 'bottom') {
      if (!side) return null;
      const z = base + (ref.at === 'top' ? s.height : 0);
      return mark([on(at(-w, 0)), z], [on(at(w, 0)), z]);
    }
    const x = ref.at === 'left' ? -w : ref.at === 'right' ? w : 0;
    if (!side) return mark(at(x, f.wallIn), at(x, f.wallOut));
    return Math.abs(dot(f.x, side.look)) > PARALLEL ? null : mark([on(at(x, 0)), base], [on(at(x, 0)), base + s.height]);
  }
  if (!isWall(el)) return null;
  const w = wallPlan(el, q, registry);
  const width = wallWidth(w.layers);
  const z1 = base + wallHeight(el, q, registry);
  if (ref.kind === 'wallZ') {
    if (!side) return null;
    const us = [w.line.a, w.line.b].map(on);
    const z = ref.at === 'top' ? z1 : base;
    return mark([Math.min(...us) - (us[0] === us[1] ? 1 : 0), z], [Math.max(...us) + (us[0] === us[1] ? 1 : 0), z]);
  }
  if (ref.kind === 'wallEnd') {
    const i = ref.at === 'a' ? 0 : 1;
    const [p, r] = [wallEdge(w, 0)?.[i], wallEdge(w, width)?.[i]];
    if (!p || !r) return null;
    if (!side) return mark([p[0], p[1]], [r[0], r[1]]);
    const u = on([p[0], p[1]]);
    return Math.abs(u - on([r[0], r[1]])) > 0.01 ? null : mark([u, base], [u, z1]);
  }
  if (w.line.mid) return null; // 휜 벽의 면은 재는 선이 되지 않는다
  const e = wallEdge(w, locationDepth(w.layers, ref.at));
  if (!e) return null;
  const [a, b]: [Point2, Point2] = [[e[0]![0], e[0]![1]], [e[1]![0], e[1]![1]]];
  if (!side) return mark(a, b);
  return Math.abs(on(a) - on(b)) > 0.01 ? null : mark([on(a), base], [on(a), z1]);
}

export interface DimensionLayout {
  /** 재는 방향 (단위 벡터) */
  readonly dir: Point2;
  /** 재는 방향의 자리가 작은 것부터. foot = 치수선 위의 점, from = 치수보조선이 시작하는 점 */
  readonly marks: readonly { readonly s: number; readonly foot: Point2; readonly from: Point2 }[];
  /** 이웃한 자리 사이의 거리 (marks보다 하나 적다) */
  readonly values: readonly number[];
}

/** 재는 방향: 첫 선에 수직. 선이 없으면 주어진 방향. 선끼리 나란하지 않으면 null */
export function measureDir(marks: readonly DimensionMark[], hint: Point2): Point2 | null {
  const line = marks.find((m) => m.dir)?.dir;
  if (!line) return hint;
  if (marks.some((m) => m.dir && Math.abs(m.dir[0] * line[1] - m.dir[1] * line[0]) > PARALLEL)) return null;
  const n: Point2 = [-line[1] || 0, line[0] || 0];
  return dot(n, hint) < 0 ? [-n[0] || 0, -n[1] || 0] : n;
}

export function layoutMarks(marks: readonly DimensionMark[], hint: Point2, through: Point2): DimensionLayout | null {
  const dir = measureDir(marks, hint);
  if (!dir) return null;
  const across: Point2 = [-dir[1], dir[0]];
  const t = dot(through, across);
  const at = (s: number, k: number): Point2 => [dir[0] * s + across[0] * k, dir[1] * s + across[1] * k];
  const list = marks
    .map((m) => {
      const s = dot(m.p, dir);
      const ts = m.seg.map((p) => dot(p, across));
      return { s, foot: at(s, t), from: at(s, Math.min(Math.max(t, Math.min(...ts)), Math.max(...ts))) };
    })
    .sort((a, b) => a.s - b.s);
  const kept = list.filter((m, i) => !i || m.s - list[i - 1]!.s > 0.01);
  return kept.length < 2 ? null : { dir, marks: kept, values: kept.slice(1).map((m, i) => m.s - kept[i]!.s) };
}

/** 저장된 치수의 모양. 재는 자리를 찾지 못하거나 나란하지 않게 되었으면 null */
export function dimensionLayout(d: Pick<Dimension, 'viewId' | 'refs' | 'dir' | 'through'>, q: ModelQuery, registry: ParameterRegistry): DimensionLayout | null {
  const view = q.get(d.viewId, 'view');
  if (!isDrawing(view)) return null;
  const marks = d.refs.map((r) => resolveRef(r, view, q, registry));
  if (view.viewType !== 'plan') {
    // 레벨은 끝이 없는 선: 치수선에서 바로 시작한다
    const u = d.through[0];
    d.refs.forEach((r, i) => r.kind === 'level' && marks[i] && (marks[i] = { ...marks[i]!, seg: [[u, marks[i]!.p[1]], [u, marks[i]!.p[1]]] }));
  }
  return marks.some((m) => !m) ? null : layoutMarks(marks as DimensionMark[], d.dir, d.through);
}

/** 치수 글자: 소수는 유형이 정한 자리까지, 끝의 0은 뺀다 */
export function dimensionText(v: number, type: Pick<DimensionType, 'decimals' | 'comma'>): string {
  const [whole, frac] = String(Number(v.toFixed(type.decimals))).split('.');
  return (type.comma === false ? whole! : whole!.replace(/\B(?=(\d{3})+$)/g, ',')) + (frac ? `.${frac}` : '');
}

// ───────── 고를 수 있는 자리 ─────────
export interface DimensionCandidate {
  readonly ref: DimensionRef;
  readonly mark: DimensionMark;
  /** 뷰가 자른 요소이거나 평면도에 보이는 것. false면 뒤에 보이는 것이라 마우스 아래에 있을 때만 고른다 */
  readonly near: boolean;
}

/** 그 뷰에서 잴 수 있는 자리 전부 */
export function dimensionCandidates(view: DrawingView, q: ModelQuery, registry: ParameterRegistry, shown: (id: GlobalId) => boolean): DimensionCandidate[] {
  const side = sideOf(view);
  const out: DimensionCandidate[] = [];
  const put = (ref: DimensionRef, near = true) => {
    const m = resolveRef(ref, view, q, registry);
    // 같은 요소의 같은 자리(마감이 없는 벽의 구조면과 마감면)는 하나만
    const twin = m && ref.kind !== 'point' && out.some((o) => 'id' in o.ref && o.ref.id === ref.id && !!o.mark.dir && !!m.dir && Math.abs(o.mark.dir[0] * m.dir[1] - o.mark.dir[1] * m.dir[0]) < PARALLEL && Math.abs((o.mark.p[0] - m.p[0]) * m.dir[1] - (o.mark.p[1] - m.p[1]) * m.dir[0]) < 0.01);
    if (m && !twin) out.push({ ref, mark: m, near });
  };
  if (side) for (const l of q.levels()) put({ kind: 'level', id: l.id });
  for (const r of q.refPlanes()) put({ kind: 'refPlane', id: r.id });
  const level = view.viewType === 'plan' ? q.get(view.levelId, 'level') : undefined;
  const order: readonly WallLocation[] = ['coreExterior', 'coreInterior', 'finishExterior', 'finishInterior', 'coreCenter', 'wallCenter'] satisfies readonly (typeof WALL_LOCATIONS)[number][];
  for (const el of q.all('element')) {
    if (!shown(el.id) || !q.levelOf(el.id)) continue;
    const base = q.baseZ(el, registry);
    let pts: Point2[] = [];
    let [z0, z1] = [base, base];
    if (isWall(el)) {
      const w = wallPlan(el, q, registry);
      pts = [0, wallWidth(w.layers)].flatMap((d) => (wallEdge(w, d) ?? []).map((p): Point2 => [p[0], p[1]]));
      z1 = base + wallHeight(el, q, registry);
    } else if (isFamily(el) && !isFloorFamily(el)) {
      const all = Families.of(q, registry);
      const [f, s] = [all.frame(el), all.shape(el)];
      if (!f || !s) continue;
      pts = [-s.width / 2, s.width / 2].flatMap((x) => [f.wallIn, f.wallOut].map((y): Point2 => [f.origin[0] + f.x[0] * x + f.y[0] * y, f.origin[1] + f.x[1] * x + f.y[1] * y]));
      z1 = base + s.height;
    } else if (el.recipe.kind !== 'wall' && 'profile' in el.recipe) pts = [...el.recipe.profile.outer];
    if (!pts.length) continue;
    let near = true;
    if (level && view.viewType === 'plan') {
      // 평면도의 범위에 걸치는 것만. 바닥은 레벨 조금 아래까지 보인다
      if (z0 > level.elevation + view.cutHeight || z1 < level.elevation + Math.min(view.viewDepth, 0) - (isPlate(el) ? 1220 : 1) || (!isPlate(el) && z1 <= level.elevation + view.viewDepth)) continue;
    } else if (view.viewType === 'section' && side) {
      const o = dot(view.line[0], side.look);
      const f = pts.map((p) => dot(p, side.look) - o);
      const us = pts.map((p) => dot(p, side.u));
      const [u0, u1] = [dot(view.line[0], side.u), dot(view.line[1], side.u)];
      if (Math.max(...f) < 0 || Math.min(...f) > view.depth || Math.max(...us) < u0 || Math.min(...us) > u1) continue;
      near = Math.min(...f) <= 0;
    } else near = false;
    if (isWall(el)) {
      for (const at of order) put({ kind: 'wall', id: el.id, at }, near);
      for (const at of ['a', 'b'] as const) put({ kind: 'wallEnd', id: el.id, at }, near);
      if (side) for (const at of ['top', 'bottom'] as const) put({ kind: 'wallZ', id: el.id, at }, near);
    } else if (isFamily(el)) for (const at of ['left', 'right', 'center', 'bottom', 'top'] as const) put({ kind: 'opening', id: el.id, at }, near);
    else if (side && isPlate(el)) for (const at of PLATE_FACES) put({ kind: 'plate', id: el.id, at }, near);
    else if (!side && el.recipe.kind !== 'wall' && 'profile' in el.recipe) for (let i = 0, n = edgeProfile(el.recipe).outer.length; i < n && n > 2; i++) put({ kind: 'edge', id: el.id, at: `${i}/${n}` }, near);
  }
  return out;
}

/** 평면에서 보이는 경계: 노출 측면을 켠 바닥은 맨 위 재료의 것 */
const edgeProfile = (r: { readonly profile: Profile; readonly face?: Profile }): Profile => r.face ?? r.profile;

export const refKey = (r: DimensionRef): string => JSON.stringify(r.kind === 'point' ? r.at : [r.kind, r.id, 'at' in r ? r.at : '']);
export const refTarget = (r: DimensionRef): GlobalId | null => (r.kind === 'point' ? null : r.id);
const targetKind = (r: DimensionRef) => (r.kind === 'level' ? 'level' : r.kind === 'refPlane' ? 'refPlane' : 'element');
export const refAlive = (r: DimensionRef, q: ModelQuery): boolean => r.kind === 'point' || !!q.get(r.id, targetKind(r));

/** 명령이 지운 것에 붙은 치수를 정리한다: 없어진 자리는 빼고, 잴 것이 하나만 남거나 뷰가 없어지면 치수도 지운다 */
export function syncDimensions(tx: Transaction): void {
  if (!tx.patches().some((p) => !p.after)) return;
  const q = tx.query();
  for (const d of q.all('dimension')) {
    const refs = d.refs.filter((r) => refAlive(r, q));
    if (refs.length < 2 || !q.get(d.viewId, 'view')) tx.remove(d.id);
    else if (refs.length < d.refs.length) tx.put({ ...d, refs });
  }
}
