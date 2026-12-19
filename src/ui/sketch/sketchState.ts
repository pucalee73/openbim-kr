// 스케치 세션 상태 (모델 밖, 변경 불가 값) 와 [완료] 때 실행할 명령 만들기
import { CommandError, type CommandCall } from '../../commands/types';
import type { GlobalId } from '../../model/globalId';
import { canCloseLoop, isSimpleLoop, loopArea, loopToProfile, reverseLoop, type Loop, type LoopVertex } from '../../model/profile';
import type { Point2 } from '../../model/types';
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
}

export const EMPTY_SKETCH: SketchState = { loops: [], opens: [], chain: [], rectStart: null, arcEnd: null, center: null, arcStart: null };

/** 진행 중인 입력(체인·첫 모서리·중심 등)을 비운 상태 */
export const clearPending = (s: SketchState, keepChain = false): SketchState => ({
  ...s,
  chain: keepChain ? s.chain : [],
  rectStart: null,
  arcEnd: null,
  center: null,
  arcStart: null,
});

export const hasPending = (s: SketchState) => s.chain.length > 0 || !!s.rectStart || !!s.arcEnd || !!s.center || !!s.arcStart;

/** 열린 선을 더하고 끝점이 맞닿은 것끼리 잇는다 (닫히면 루프로) */
export function withOpens(s: SketchState, added: readonly Loop[]): SketchState {
  const j = joinOpens(s.loops, [...s.opens, ...added]);
  return { ...s, loops: j.loops, opens: j.opens };
}

/** 그리던 체인을 끝낸다(우클릭·Esc): 그린 선은 열린 선으로 남기고, 이어지면 합친다 */
export function endChain(s: SketchState): SketchState {
  const rest = clearPending(s);
  return s.chain.length >= 2 ? withOpens(rest, [s.chain]) : rest;
}

/** 체인을 닫아 루프로 */
export function closeChain(s: SketchState): SketchState {
  return { ...s, loops: [...s.loops, s.chain], chain: [], arcEnd: null };
}

/** 열린 선 하나를 바꾼 뒤 다시 잇기 */
export function replaceOpen(s: SketchState, i: number, next: Loop | null): SketchState {
  const opens = s.opens.filter((_, k) => k !== i);
  return withOpens({ ...s, opens }, next ? [next] : []);
}

/** 겹친 점을 빼고 반시계로 맞춘 루프. 쓸 수 없으면 CommandError */
export function cleanLoop(l0: Loop): LoopVertex[] {
  const l = l0.filter((p, i) => !samePoint(p, l0[(i + 1) % l0.length]!));
  const zero = () => new CommandError('sketch.zeroArea', '면적이 0인 루프가 있음');
  if (!canCloseLoop(l)) throw zero();
  // 모든 점이 한 직선 위면 "면적 0", 아니면 꼬인 루프(나비넥타이처럼 면적이 상쇄되는 경우 포함)는 "자기 교차"
  if (!isSimpleLoop(l)) throw collinear(l) ? zero() : new CommandError('sketch.selfIntersect', '자기 교차하는 루프가 있음');
  if (Math.abs(loopArea(l)) < 1) throw zero();
  return loopArea(l) < 0 ? reverseLoop(l) : l.slice();
}

export interface FinishContext {
  readonly levelId: GlobalId;
  readonly typeId?: GlobalId;
  readonly editingId: GlobalId | null;
  readonly height: number;
  readonly baseOffset: number;
}

/** [완료] 명령: 새로 만들기(루프마다 요소 하나, 명령 1회) 또는 편집(루프 정확히 하나) */
export function finishCommand(state: SketchState, ctx: FinishContext): CommandCall {
  // 그리던 체인: 닫을 수 있으면 닫고(STEP 01 동작), 아니면 열린 선으로 넘겨 이어 본다
  const s = canCloseLoop(state.chain) && !state.opens.length ? closeChain(state) : endChain(state);
  if (s.opens.length) throw new CommandError('sketch.openLines', `닫히지 않은 선이 ${s.opens.length}개 있음`);
  const pending = s.loops;
  if (!pending.length) throw new CommandError('sketch.noLoop', '닫힌 스케치 루프가 없음');
  if (!(ctx.height > 0)) throw new CommandError('sketch.height', '높이는 0보다 커야 함');
  const profiles = pending.map((l) => loopToProfile(cleanLoop(l)));
  if (ctx.editingId) {
    if (profiles.length !== 1) throw new CommandError('sketch.editLoops', `편집 중엔 닫힌 루프가 하나여야 함 (${profiles.length}개)`);
    const p = profiles[0]!;
    return {
      command: 'extrusion.edit',
      args: { elementId: ctx.editingId, profile: p.outer, ...(p.arcs ? { arcs: p.arcs } : {}), height: ctx.height, baseOffset: ctx.baseOffset },
    };
  }
  return {
    command: 'extrusion.createMany',
    args: {
      levelId: ctx.levelId,
      ...(ctx.typeId ? { typeId: ctx.typeId } : {}),
      profiles: profiles.map((p) => ({ profile: p.outer, ...(p.arcs ? { arcs: p.arcs } : {}) })),
      height: ctx.height,
      ...(ctx.baseOffset ? { baseOffset: ctx.baseOffset } : {}),
    },
  };
}

function collinear(l: Loop): boolean {
  if (l.some((v) => (v[2] ?? 0) !== 0)) return false;
  const [a, b] = [l[0]!, l[1]!];
  return l.every((p) => Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) < 1e-6 * (1 + Math.hypot(b[0] - a[0], b[1] - a[1]) ** 2));
}
