import { describe, expect, it } from 'vitest';
import { CommandError } from '../../src/commands/types';
import {
  bulgeTangent,
  centerArc,
  endTangent,
  filletAt,
  joinOpens,
  prepareTwoLineFillet,
  reverseChain,
} from '../../src/geometry/sketch2d';
import { arcInfo, loopArea, type LoopVertex } from '../../src/model/profile';
import { EMPTY_SKETCH, endChain, finishCommand, withOpens } from '../../src/ui/sketch/sketchState';

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);
const ctx = { levelId: 'L' as never, editingId: null, height: 3000, baseOffset: 0 };

describe('열린 선 잇기', () => {
  it('끝점이 맞닿은 선 네 개(방향 섞임) → 닫힌 루프 하나', () => {
    const segs: LoopVertex[][] = [
      [[0, 0], [4000, 0]],
      [[4000, 3000], [4000, 0]], // 거꾸로
      [[4000, 3000], [0, 3000]],
      [[0, 0], [0, 3000]], // 거꾸로
    ];
    const r = joinOpens([], segs);
    expect(r.opens).toHaveLength(0);
    expect(r.loops).toHaveLength(1);
    close(Math.abs(loopArea(r.loops[0]!)), 12e6);
  });

  it('호가 섞여도 방향을 뒤집으면 벌지 부호가 맞다', () => {
    const d: LoopVertex[][] = [
      [[0, 0], [4000, 0]],
      [[4000, 3000, -0.5], [4000, 0]], // 거꾸로 그린 호
      [[4000, 3000], [0, 3000], [0, 0]],
    ];
    const r = joinOpens([], d);
    expect(r.loops).toHaveLength(1);
    close(Math.abs(loopArea(r.loops[0]!)), Math.abs(loopArea([[0, 0], [4000, 0, 0.5], [4000, 3000], [0, 3000]])), 1e-3);
    expect(reverseChain(reverseChain(d[1]!))).toEqual(d[1]);
  });

  it('체인 끝내기(우클릭): 그린 선은 열린 선, 점 하나면 버림. [완료] 때 열린 선이 남으면 거부', () => {
    const s1 = endChain({ ...EMPTY_SKETCH, chain: [[0, 0], [1000, 0], [1000, 1000]] });
    expect(s1.opens).toHaveLength(1);
    expect(s1.chain).toHaveLength(0);
    expect(endChain({ ...EMPTY_SKETCH, chain: [[0, 0]] }).opens).toHaveLength(0);
    expect(() => finishCommand({ ...s1, chain: [] }, ctx)).toThrow(CommandError);
    // 마지막 선을 이어 그리면 닫힘
    const s2 = withOpens(s1, [[[1000, 1000], [0, 0]]]);
    expect(s2.opens).toHaveLength(0);
    expect(s2.loops).toHaveLength(1);
    expect(finishCommand(s2, ctx).command).toBe('extrusion.createMany');
  });
});

describe('접선 끝 호 · 중심-끝 호', () => {
  it('직선 끝에서 접하는 반원', () => {
    const chain: LoopVertex[] = [[0, 0], [1000, 0]];
    const t = endTangent(chain)!;
    expect(t).toEqual([1, 0]);
    const b = bulgeTangent([1000, 0], t, [1000, 1000]); // 위로 돌아 반원
    close(b, 1);
    const ai = arcInfo([1000, 0], [1000, 1000], b);
    close(ai.radius, 500);
    // 호 끝의 접선은 진행 방향이 반대(−x)
    const t2 = endTangent([[1000, 0, b], [1000, 1000]])!;
    close(t2[0], -1);
    close(t2[1], 0);
  });

  it('중심-끝 호: 180°를 넘으면 두 호로 나누고, 끝점이 원 위에 있다', () => {
    const a = centerArc([0, 0], [1000, 0], Math.PI / 2);
    expect(a).toHaveLength(2);
    expect(a[1]).toEqual([0, 1000]);
    const big = centerArc([0, 0], [1000, 0], -1.5 * Math.PI); // 시계 270°
    expect(big).toHaveLength(3);
    expect(big[2]).toEqual([0, 1000]);
    expect(big[0]![2]!).toBeLessThan(0);
  });
});

describe('모깎기 호 (두 선)', () => {
  it('이웃한 두 변 → 공유 꼭짓점', () => {
    const rect: LoopVertex[] = [[0, 0], [4000, 0], [4000, 3000], [0, 3000]];
    const r = prepareTwoLineFillet({ pts: rect, closed: true, ei: 1 }, { pts: rect, closed: true, ei: 2 }, true);
    expect(r).toEqual({ ok: true, kind: 'adjacent', vi: 2 });
    const r2 = prepareTwoLineFillet({ pts: rect, closed: true, ei: 3 }, { pts: rect, closed: true, ei: 0 }, true);
    expect(r2).toEqual({ ok: true, kind: 'adjacent', vi: 0 });
    expect(prepareTwoLineFillet({ pts: rect, closed: true, ei: 0 }, { pts: rect, closed: true, ei: 2 }, true)).toMatchObject({ ok: false });
  });

  it('떨어진 두 열린 선 → 교점까지 늘여 잇고 모깎기', () => {
    const A: LoopVertex[] = [[0, 0], [3000, 0]]; // 오른쪽으로 가다 끊김
    const B: LoopVertex[] = [[4000, 1000], [4000, 4000]]; // 위쪽에서 시작
    const r = prepareTwoLineFillet({ pts: A, closed: false, ei: 0 }, { pts: B, closed: false, ei: 0 }, false);
    expect(r.ok).toBe(true);
    if (!r.ok || r.kind !== 'ends') return;
    expect(r.chain).toEqual([[0, 0], [4000, 0], [4000, 4000]]);
    const f = filletAt(r.chain, r.vi, 500, r.closed);
    expect(f.ok).toBe(true);
    if (f.ok) expect(f.loop).toEqual([[0, 0], [3500, 0, Math.tan(Math.PI / 8)], [4000, 500], [4000, 4000]]);
  });

  it('같은 열린 선의 처음·마지막 변 → 닫힌 루프', () => {
    const U: LoopVertex[] = [[0, 500], [0, 3000], [4000, 3000], [4000, 0], [500, 0]];
    const r = prepareTwoLineFillet({ pts: U, closed: false, ei: 0 }, { pts: U, closed: false, ei: 3 }, true);
    expect(r).toMatchObject({ ok: true, kind: 'ends', closed: true });
    if (!r.ok || r.kind !== 'ends') return;
    close(Math.abs(loopArea(r.chain)), 12e6);
  });

  it('평행선·뒤집힘은 거부, 열린 선 끝점 꼭짓점은 거부', () => {
    const A: LoopVertex[] = [[0, 0], [1000, 0]];
    const B: LoopVertex[] = [[0, 500], [1000, 500]];
    expect(prepareTwoLineFillet({ pts: A, closed: false, ei: 0 }, { pts: B, closed: false, ei: 0 }, false)).toMatchObject({ ok: false, reason: 'parallel' });
    expect(filletAt([[0, 0], [1000, 0], [1000, 1000]], 0, 100, false)).toMatchObject({ ok: false, reason: 'endpoint' });
  });
});

describe('모깎기 호 반지름 드래그 · 코너 자르기', () => {
  it('직각 모서리: 커서가 이등분선 위 s만큼이면 R = s / (√2 − 1), 접점은 꼭짓점에서 R', async () => {
    const { filletCorner, filletRadiusAt } = await import('../../src/geometry/sketch2d');
    const L: LoopVertex[] = [[0, 0], [4000, 0], [4000, 3000], [0, 3000]];
    const c = filletCorner(L, 2, true)!; // (4000,3000), 안쪽은 (-x,-y)
    close(c.bis[0], -Math.SQRT1_2);
    close(c.bis[1], -Math.SQRT1_2);
    close(c.maxR, 2999.99);
    // 호 가운데가 커서 투영점에 오는 반지름
    const s = 200;
    const R = filletRadiusAt(c, [4000 - s * Math.SQRT1_2, 3000 - s * Math.SQRT1_2]);
    close(R, s / (Math.SQRT2 - 1), 1e-6);
    const f = filletAt(L, 2, 500, true);
    expect(f.ok && f.loop[2]).toEqual([4000, 2500, Math.tan(Math.PI / 8)]);
    // 바깥쪽 커서 → 음수 반지름 (UI가 거부)
    expect(filletRadiusAt(c, [5000, 4000])).toBeLessThan(0);
    // 끝점·직선 꼭짓점은 모서리 아님
    expect(filletCorner([[0, 0], [1000, 0], [2000, 0]], 1, false)).toBeNull();
    expect(filletCorner([[0, 0], [1000, 0], [1000, 1000]], 0, false)).toBeNull();
  });

  it('코너 자르기: 교점을 지나친 선은 클릭한 쪽을 남기고, 모자란 선은 늘인다', () => {
    const A: LoopVertex[] = [[0, 0], [5000, 0]]; // 세로선 x=3000을 지나침
    const B: LoopVertex[] = [[3000, 1000], [3000, 4000]]; // 아래로 모자람
    // 왼쪽을 클릭 → 왼쪽 남김
    const left = prepareTwoLineFillet({ pts: A, closed: false, ei: 0, click: [1000, 0] }, { pts: B, closed: false, ei: 0, click: [3000, 2000] }, false);
    expect(left).toMatchObject({ ok: true, kind: 'ends', chain: [[0, 0], [3000, 0], [3000, 4000]] });
    // 오른쪽을 클릭 → 오른쪽 남김
    const right = prepareTwoLineFillet({ pts: A, closed: false, ei: 0, click: [4500, 0] }, { pts: B, closed: false, ei: 0, click: [3000, 2000] }, false);
    expect(right).toMatchObject({ ok: true, kind: 'ends' });
    if (right.ok && right.kind === 'ends') {
      expect(right.chain[0]).toEqual([5000, 0]);
      expect(right.chain[1]).toEqual([3000, 0]);
    }
  });
});
