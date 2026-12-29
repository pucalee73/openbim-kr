// 스케치 세션 상태 (모델 밖, 변경 불가 값) 와 [완료] 때 실행할 명령 만들기
import { CommandError, type CommandCall } from '../../commands/types';
import type { GlobalId } from '../../model/globalId';
import { polygonInside, polygonsTouch } from '../../model/geometry2d';
import { canCloseLoop, expandLoop, isSimpleLoop, loopArea, loopToProfile, reverseLoop, splineOf, tessellateLoop, withSpline, xy, type Loop, type LoopVertex } from '../../model/profile';
import type { PartRole, Point2 } from '../../model/types';
import { joinOpens, samePoint } from '../../geometry/sketch2d';

export interface SketchState {
  /** 닫힌 루프들 */
  readonly loops: readonly Loop[];
  /** 끝낸 열린 선들 (우클릭·Esc로 끊은 체인, 선 선택). 끝점이 이어지면 자동으로 합치고, 닫히면 루프가 된다 */
  readonly opens: readonly Loop[];
  /** 그리는 중인 선·호 체인 (열린 루프) */
  readonly chain: Loop;
  /** 직사각형 첫 모서리 */
  readonly rectStart: Point2 | null;
  /** 호: 끝점까지 찍고 통과점을 기다리는 중 */
  readonly arcEnd: Point2 | null;
  /** 원·정다각형·중심-끝 호의 중심 */
  readonly center: Point2 | null;
  /** 중심-끝 호: 시작점 */
  readonly arcStart: Point2 | null;
  /** 스플라인: 체인의 마지막 점 다음으로 찍은 점들 */
  readonly spline: readonly Point2[];
  /** 회전 형상 스케치의 회전축 */
  readonly axis: readonly [Point2, Point2] | null;
  /** 회전축 첫 점 */
  readonly axisStart: Point2 | null;
  /** 선 선택이 작업면을 옮겼으면 그 전후 (실행 취소·다시 실행 때 작업면도 함께 되돌린다) */
  readonly lift?: { readonly from: PlaneHeight; readonly to: PlaneHeight };
}

/** 수평 작업면의 절대 높이와 익스트루전 시작 */
export interface PlaneHeight {
  readonly z: number;
  readonly baseOffset: number;
}

export const EMPTY_SKETCH: SketchState = { loops: [], opens: [], chain: [], rectStart: null, arcEnd: null, center: null, arcStart: null, spline: [], axis: null, axisStart: null };

/** 진행 중인 입력(체인·첫 모서리·중심 등)을 비운 상태 */
export const clearPending = (s: SketchState, keepChain = false): SketchState => ({
  ...s,
  chain: keepChain ? s.chain : [],
  rectStart: null,
  arcEnd: null,
  center: null,
  arcStart: null,
  spline: [],
  axisStart: null,
});

export const hasPending = (s: SketchState) => s.chain.length > 0 || !!s.rectStart || !!s.arcEnd || !!s.center || !!s.arcStart || s.spline.length > 0 || !!s.axisStart;

/** 열린 선을 더하고 끝점이 맞닿은 것끼리 잇는다 (닫히면 루프로) */
export function withOpens(s: SketchState, added: readonly Loop[]): SketchState {
  const j = joinOpens(s.loops, [...s.opens, ...added]);
  return { ...s, loops: j.loops, opens: j.opens };
}

/** 그리던 스플라인을 체인의 변으로 만든다. 점 하나만 더 찍었으면 직선 */
export function commitSpline(s: SketchState): SketchState {
  if (!s.spline.length || !s.chain.length) return s;
  const last = xy(s.chain[s.chain.length - 1]!);
  const points = s.spline.slice(0, -1);
  return { ...s, chain: [...s.chain.slice(0, -1), points.length ? withSpline(last, { points }) : last, s.spline[s.spline.length - 1]!], spline: [] };
}

/** 스플라인으로 시작점까지 닫는다. 스플라인 하나뿐이면 시작점에서도 매끄럽게 이어진다. 닫을 수 없으면 null */
export function closeSpline(s: SketchState): SketchState | null {
  if (!s.chain.length || s.spline.length < (s.chain.length === 1 ? 2 : 1)) return null;
  const last = xy(s.chain[s.chain.length - 1]!);
  const loop = [...s.chain.slice(0, -1), withSpline(last, { points: s.spline, ...(s.chain.length === 1 ? { closed: true as const } : {}) })];
  return { ...s, loops: [...s.loops, loop], chain: [], spline: [] };
}

/** 그리던 체인을 끝낸다(우클릭·Esc): 그린 선은 열린 선으로 남기고, 이어지면 합친다 */
export function endChain(state: SketchState): SketchState {
  const s = commitSpline(state);
  const rest = clearPending(s);
  return s.chain.length >= 2 ? withOpens(rest, [s.chain]) : rest;
}

/** 체인을 닫아 루프로 */
export function closeChain(state: SketchState): SketchState {
  const s = commitSpline(state);
  return { ...s, loops: [...s.loops, s.chain], chain: [], arcEnd: null };
}

/** 열린 선 하나를 바꾼 뒤 다시 잇기 */
export function replaceOpen(s: SketchState, i: number, next: Loop | null): SketchState {
  const opens = s.opens.filter((_, k) => k !== i);
  return withOpens({ ...s, opens }, next ? [next] : []);
}

/** 겹친 점을 빼고 반시계로 맞춘 루프. 쓸 수 없으면 CommandError */
export function cleanLoop(l0: Loop): LoopVertex[] {
  const l = l0.filter((p, i) => splineOf(p) || !samePoint(p, l0[(i + 1) % l0.length]!));
  const zero = () => new CommandError('sketch.zeroArea', '면적이 0인 루프가 있음');
  if (!canCloseLoop(l)) throw zero();
  // 모든 점이 한 직선 위면 "면적 0", 아니면 꼬인 루프(나비넥타이처럼 면적이 상쇄되는 경우 포함)는 "자기 교차"
  if (!isSimpleLoop(l)) throw collinear(l) ? zero() : new CommandError('sketch.selfIntersect', '자기 교차하는 루프가 있음');
  if (Math.abs(loopArea(l)) < 1) throw zero();
  return loopArea(l) < 0 ? reverseLoop(l) : l.slice();
}

/** 바깥 경계 하나와 그 안의 구멍들 */
export interface NestedLoops {
  readonly outer: LoopVertex[];
  readonly holes: LoopVertex[][];
}

/**
 * 닫힌 루프들을 바깥 경계와 구멍으로 묶는다. 다른 루프 몇 개 안에 들어 있는지(깊이)로 정한다:
 * 깊이 짝수(0, 2, …) = 바깥 경계, 홀수 = 바로 바깥 루프의 구멍. 그래서 구멍 안의 루프(섬)는 따로 요소가 된다.
 * 루프끼리 닿거나 겹치면 sketch.loopsTouch. 입력 루프는 cleanLoop을 거친 것(반시계).
 */
export function nestLoops(loops: readonly LoopVertex[][]): NestedLoops[] {
  const polys = loops.map((l) => tessellateLoop(l));
  const n = loops.length;
  const inside: boolean[][] = polys.map(() => Array<boolean>(n).fill(false)); // inside[j][i]: j가 i 안
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (polygonsTouch(polys[i]!, polys[j]!)) throw new CommandError('sketch.loopsTouch', '닫힌 루프끼리 닿거나 겹침');
      inside[j]![i] = polygonInside(polys[j]!, polys[i]!);
      inside[i]![j] = polygonInside(polys[i]!, polys[j]!);
    }
  }
  const depth = inside.map((row) => row.filter(Boolean).length);
  const out = new Map<number, NestedLoops>();
  loops.forEach((l, i) => {
    if (depth[i]! % 2 === 0) out.set(i, { outer: l, holes: [] });
  });
  loops.forEach((l, j) => {
    if (depth[j]! % 2 === 0) return;
    // 바로 바깥 루프 = 자기를 품은 루프 중 깊이가 하나 작은 것
    const parent = inside[j]!.findIndex((isIn, i) => isIn && depth[i] === depth[j]! - 1);
    out.get(parent)!.holes.push(l);
  });
  return [...out.values()];
}

export interface FinishContext {
  readonly levelId: GlobalId;
  readonly typeId?: GlobalId;
  readonly editingId: GlobalId | null;
  readonly height: number;
  readonly baseOffset: number;
  /** 새 요소의 구성 */
  readonly part?: PartRole;
  /** 바닥 스케치: 새 바닥의 유형 */
  readonly floor?: GlobalId;
  /** 천장 스케치: floor가 천장 유형이고 baseOffset은 천장고 */
  readonly ceiling?: boolean;
  /** 노출 측면을 켠 바닥·천장: 맨 위(천장은 맨 아래) 재료의 경계 */
  readonly top?: boolean;
}

/** [완료] 명령: 새로 만들기(루프마다 요소 하나, 명령 1회) 또는 편집(루프 정확히 하나) */
export function finishCommand(state: SketchState, ctx: FinishContext): CommandCall {
  // 그리던 체인: 닫을 수 있으면 닫고(STEP 01 동작), 아니면 열린 선으로 넘겨 이어 본다
  const s = canCloseLoop(commitSpline(state).chain) && !state.opens.length ? closeChain(state) : endChain(state);
  if (s.opens.length) throw new CommandError('sketch.openLines', `닫히지 않은 선이 ${s.opens.length}개 있음`);
  const pending = s.loops;
  if (!pending.length) throw new CommandError('sketch.noLoop', '닫힌 스케치 루프가 없음');
  if (!(ctx.height > 0)) throw new CommandError('sketch.height', '높이는 0보다 커야 함');
  // 루프 안의 루프는 구멍: 바깥 경계마다 요소 하나
  const profiles = nestLoops(pending.map(cleanLoop)).map((g) => {
    const input = (l: Loop) => {
      const r = loopToProfile(l);
      return { profile: r.outer, ...(r.arcs ? { arcs: r.arcs } : {}), ...(r.splines ? { splines: r.splines } : {}) };
    };
    const holes = g.holes.map(input);
    return { ...input(g.outer), ...(holes.length ? { holes } : {}) };
  });
  if (ctx.editingId) {
    if (profiles.length !== 1) throw new CommandError('sketch.editLoops', `편집 중엔 바깥 경계가 하나여야 함 (${profiles.length}개)`);
    const p = profiles[0]!;
    if (ctx.top) return { command: 'plate.setFace', args: { elementId: ctx.editingId, ...p, holes: p.holes ?? [] } };
    if (ctx.ceiling) return { command: 'ceiling.edit', args: { elementId: ctx.editingId, ...p, holes: p.holes ?? [], height: ctx.baseOffset } };
    if (ctx.floor) return { command: 'floor.edit', args: { elementId: ctx.editingId, ...p, holes: p.holes ?? [], baseOffset: ctx.baseOffset } };
    return {
      command: 'extrusion.edit',
      // 편집은 구멍을 늘 함께 넘긴다(없으면 [] = 구멍 모두 없앰)
      args: { elementId: ctx.editingId, ...p, holes: p.holes ?? [], height: ctx.height, baseOffset: ctx.baseOffset },
    };
  }
  if (ctx.floor && ctx.ceiling) return { command: 'ceiling.create', args: { levelId: ctx.levelId, typeId: ctx.floor, profiles, height: ctx.baseOffset } };
  if (ctx.floor) return { command: 'floor.create', args: { levelId: ctx.levelId, typeId: ctx.floor, profiles, ...(ctx.baseOffset ? { baseOffset: ctx.baseOffset } : {}) } };
  return {
    command: 'extrusion.createMany',
    args: {
      levelId: ctx.levelId,
      ...(ctx.typeId ? { typeId: ctx.typeId } : {}),
      profiles,
      height: ctx.height,
      ...(ctx.baseOffset ? { baseOffset: ctx.baseOffset } : {}),
      ...(ctx.part ? { part: ctx.part } : {}),
    },
  };
}

function collinear(loop: Loop): boolean {
  const l = expandLoop(loop);
  if (l.length < 2) return true;
  if (l.some((v) => (v[2] ?? 0) !== 0)) return false;
  const [a, b] = [l[0]!, l[1]!];
  return l.every((p) => Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) < 1e-6 * (1 + Math.hypot(b[0] - a[0], b[1] - a[1]) ** 2));
}
