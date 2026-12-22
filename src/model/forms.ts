// 요소 → 커널 형상 목록 (요소 기준면 = 레벨 + 기준 간격띄우기에서 높이 mm).
// 일반 익스트루전은 솔리드 하나, 모델 인플레이스는 익스트루전·회전·스윕의 솔리드·보이드 여러 개. 화면·스냅·IFC·커널이 함께 쓴다.
import type { ExtrusionSolid, SolidForm } from '../geometry/kernel';
import { pathLoop, planeFrame, sweepProfileFrame, toWorld, type Vec3 } from '../geometry/workPlane';
import type { ParameterRegistry } from './parameters';
import {
  bulgeOf,
  canCloseLoop,
  profileHoleLoops,
  profileToLoop,
  tessellateLoop,
  transformPoint,
  transformProfile,
  type PlaneTransform,
  type ProfileProblem,
} from './profile';
import type { Element, ExtrusionForm, InPlaceForm, Point2, Profile, SweepPath, WorkPlane } from './types';
import { roundInput } from './units';

export function elementForms(el: Element, registry: ParameterRegistry): SolidForm[] {
  const r = el.recipe;
  if (r.kind === 'extrusion') return [{ void: false, profile: r.profile, z0: 0, z1: Number(registry.valueOf(el.params, 'height')) }];
  return r.forms.map(solidForm);
}

export const isExtrusionForm = (f: InPlaceForm): f is ExtrusionForm => f.kind === undefined;
export const isExtrusionSolid = (f: SolidForm): f is ExtrusionSolid => f.kind === undefined;

/** 저장한 형상 → 커널 형상 */
export function solidForm(f: InPlaceForm): SolidForm {
  const base = { void: !!f.void, profile: f.profile };
  if (f.kind === 'revolve') return { ...base, kind: 'revolve', plane: f.plane, axis: f.axis, angle0: Math.min(f.startAngle, f.endAngle), angle1: Math.max(f.startAngle, f.endAngle) };
  if (f.kind === 'sweep') return { ...base, kind: 'sweep', plane: f.plane, path: f.path };
  return { ...base, ...formSpan(f) };
}

/** 형상의 아래·위 높이: 끝이 시작보다 낮으면(아래로 압출) 뒤집어서 */
export const formSpan = (f: { readonly start: number; readonly end: number }): { z0: number; z1: number } => ({ z0: Math.min(f.start, f.end), z1: Math.max(f.start, f.end) });

/** 형상 커널을 거쳐야 하는가 (불리언, 회전, 스윕) */
export const needsKernel = (el: Element): boolean =>
  el.recipe.kind === 'inPlace' && (el.recipe.forms.length > 1 || !!el.recipe.forms[0]?.void || el.recipe.forms.some((f) => !isExtrusionForm(f)));

/** 회전·스윕의 스냅용 3D 점 (요소 기준면 좌표): 단면 꼭짓점, 회전축 양 끝, 경로 점 */
export function formKeyPoints(f: SolidForm): Vec3[] {
  if (isExtrusionSolid(f)) return [];
  const pf = planeFrame(f.plane);
  const profile = [profileToLoop(f.profile), ...profileHoleLoops(f.profile)].flat();
  if (f.kind === 'revolve') return [...f.axis, ...profile].map((p) => toWorld(pf, p));
  const sf = sweepProfileFrame(f.plane, f.path);
  return [...f.path.points.map((p) => toWorld(pf, p)), ...profile.map((p) => toWorld(sf, p))];
}

// ───────── 이동 · 대칭 ─────────
/** 형상 하나를 평면 변환 (id 유지). 수직 작업면은 면의 선만 옮기면 안의 좌표는 그대로다 */
export function transformForm(f: InPlaceForm, T: PlaneTransform): InPlaceForm {
  if (isExtrusionForm(f)) return { ...f, profile: transformProfile(f.profile, T) };
  const flip = T.kind === 'mirror';
  const rp = (p: Point2): Point2 => {
    const q = transformPoint(p, T);
    return [roundInput(q[0]), roundInput(q[1])];
  };
  const horizontal = 'z' in f.plane;
  const plane: WorkPlane = 'z' in f.plane ? f.plane : { line: [rp(f.plane.line[0]), rp(f.plane.line[1])] };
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
  return { ...f, plane, path, profile: flip ? transformProfile(f.profile, { kind: 'mirror', a: [0, 0], b: [0, 1] }) : f.profile };
}

// ───────── 검사 ─────────
export function checkPlane(plane: WorkPlane): ProfileProblem | null {
  if (plane && 'z' in plane) return Number.isFinite(plane.z) ? null : ['inPlace.plane', '작업면 높이가 유한한 숫자가 아님'];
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
