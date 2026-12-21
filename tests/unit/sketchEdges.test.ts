import { describe, expect, it } from 'vitest';
import {
  copyEdges,
  cornerTrim,
  deleteEdges,
  edgeJoined,
  findCorner,
  findEdge,
  pushEdgeBy,
  transformEdges,
  type Curves,
} from '../../src/geometry/sketchEdges';
import { arcInfo, loopArea, type LoopVertex } from '../../src/model/profile';

const rect = (x0: number, y0: number, x1: number, y1: number): LoopVertex[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
const C = (loops: LoopVertex[][], opens: LoopVertex[][] = []): Curves => ({ loops, opens });
const sorted = (l: readonly LoopVertex[]) => l.map((v) => `${v[0]},${v[1]}`).sort();

describe('선분 단위 편집 — 지우기', () => {
  it('직사각형의 변 하나를 지우면 ㄷ자 열린 선 하나', () => {
    const r = deleteEdges(C([rect(0, 0, 4000, 3000)]), [{ set: 'loops', i: 0, ei: 0 }]);
    expect(r.loops).toHaveLength(0);
    expect(r.opens).toHaveLength(1);
    expect(r.opens[0]).toHaveLength(4);
    expect(sorted(r.opens[0]!)).toEqual(sorted(rect(0, 0, 4000, 3000)));
  });

  it('마주 보는 두 변을 지우면 열린 선 두 개, 네 변 다 지우면 아무것도 없음', () => {
    const c = C([rect(0, 0, 4000, 3000)]);
    expect(deleteEdges(c, [{ set: 'loops', i: 0, ei: 0 }, { set: 'loops', i: 0, ei: 2 }]).opens).toHaveLength(2);
    const all = deleteEdges(c, [0, 1, 2, 3].map((ei) => ({ set: 'loops' as const, i: 0, ei })));
    expect(all.loops.length + all.opens.length).toBe(0);
  });

  it('열린 선 가운데 변을 지우면 둘로 나뉜다', () => {
    const r = deleteEdges(C([], [[[0, 0], [1000, 0], [2000, 0], [3000, 0]]]), [{ set: 'opens', i: 0, ei: 1 }]);
    expect(r.opens).toHaveLength(2);
  });
});

describe('선분 단위 편집 — 밀고 당기기', () => {
  it('직사각형 오른쪽 변을 바깥으로 500: 위·아래 변이 늘어난다 (루프 유지)', () => {
    const r = pushEdgeBy(C([rect(0, 0, 4000, 3000)]), { set: 'loops', i: 0, ei: 1 }, 500)!;
    expect(r.loops).toHaveLength(1);
    expect(sorted(r.loops[0]!)).toEqual(sorted(rect(0, 0, 4500, 3000)));
  });

  it('안쪽으로(음수) 당기면 줄어든다, 넘치면 null', () => {
    const c = C([rect(0, 0, 4000, 3000)]);
    expect(Math.abs(loopArea(pushEdgeBy(c, { set: 'loops', i: 0, ei: 1 }, -1000)!.loops[0]!))).toBeCloseTo(3000 * 3000);
    expect(pushEdgeBy(c, { set: 'loops', i: 0, ei: 1 }, -4000)).toBeNull();
  });

  it('비스듬한 이웃 변도 방향을 유지한 채 교점까지 늘어난다', () => {
    // 사다리꼴: 왼쪽 변이 기울어짐
    const trap: LoopVertex[] = [[0, 0], [4000, 0], [4000, 3000], [1000, 3000]];
    const r = pushEdgeBy(C([trap]), { set: 'loops', i: 0, ei: 2 }, 1000)!; // 윗변을 위로
    const pts = sorted(r.loops[0]!);
    expect(pts).toContain('4000,4000');
    expect(pts).toContain('1333.33,4000'); // 기울기 3:1 유지
  });

  it('다른 곡선이 같은 꼭짓점에 닿아 있으면 그 끝도 따라간다', () => {
    // 직사각형 오른쪽 위 모서리에서 위로 뻗은 선
    const c = C([rect(0, 0, 4000, 3000)], [[[4000, 3000], [4000, 5000]]]);
    const r = pushEdgeBy(c, { set: 'loops', i: 0, ei: 1 }, 500)!;
    // 모서리에 두 이웃(윗변, 세로선) → 같은 만큼 평행 이동
    expect(r.opens.flat().some((v) => v[0] === 4500 && v[1] === 3000)).toBe(true);
  });

  it('호 변은 같은 중심으로 반지름이 커진다', () => {
    const l: LoopVertex[] = [[0, 0], [2000, 0, 1], [2000, 2000], [0, 2000]]; // 오른쪽이 반원
    const r = pushEdgeBy(C([l]), { set: 'loops', i: 0, ei: 1 }, 500)!;
    const arc = r.loops[0]!.find((v) => v[2])!;
    const k = r.loops[0]!.indexOf(arc);
    const nx = r.loops[0]![(k + 1) % r.loops[0]!.length]!;
    expect(arcInfo(arc, nx, arc[2]!).radius).toBeCloseTo(1500, 1);
  });

  it('이어진 데가 없는 선은 edgeJoined = false', () => {
    const c = C([], [[[0, 0], [1000, 0]]]);
    expect(edgeJoined(c, { set: 'opens', i: 0, ei: 0 })).toBe(false);
    expect(edgeJoined(C([rect(0, 0, 1, 1)]), { set: 'loops', i: 0, ei: 0 })).toBe(true);
  });
});

describe('선분 단위 편집 — 이동·복사·대칭', () => {
  it('변 하나 이동: 이웃 변은 늘어나 따라온다', () => {
    const r = transformEdges(C([rect(0, 0, 4000, 3000)]), [{ set: 'loops', i: 0, ei: 2 }], { kind: 'move', d: [0, 1000] })!;
    expect(sorted(r.loops[0]!)).toEqual(sorted(rect(0, 0, 4000, 4000)));
  });

  it('변 복사: 복사본은 따로 열린 선', () => {
    const r = copyEdges(C([rect(0, 0, 4000, 3000)]), [{ set: 'loops', i: 0, ei: 0 }], [{ kind: 'move', d: [0, -1000] }]);
    expect(r.loops).toHaveLength(1);
    expect(r.opens).toEqual([[[0, -1000], [4000, -1000]]]);
  });

  it('루프 전체 대칭은 모양 유지', () => {
    const l: LoopVertex[] = [[0, 0], [2000, 0, 0.5], [2000, 2000], [0, 2000]];
    const edges = [0, 1, 2, 3].map((ei) => ({ set: 'loops' as const, i: 0, ei }));
    const r = transformEdges(C([l]), edges, { kind: 'mirror', a: [0, 0], b: [0, 1] })!;
    expect(Math.abs(loopArea(r.loops[0]!))).toBeCloseTo(Math.abs(loopArea(l)), 3);
  });
});

describe('선분 단위 편집 — 코너 자르기', () => {
  it('직사각형을 가로지르는 선과 직사각형 변 사이도 코너로 자를 수 있다', () => {
    // 직사각형 0..4000 × 0..3000, 세로선 x=2000이 위아래로 뚫고 지나감
    const c = C([rect(0, 0, 4000, 3000)], [[[2000, -1000], [2000, 4000]]]);
    const r = cornerTrim(c, { set: 'loops', i: 0, ei: 2, click: [500, 3000] }, { set: 'opens', i: 0, ei: 0, click: [2000, 1000] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.X).toEqual([2000, 3000]);
    // 윗변은 왼쪽 반만, 세로선은 아래쪽만 남아 (2000,3000)에서 이어진다
    const corner = findCorner(r.curves, r.X, r.keepA, r.keepB);
    expect(corner).not.toBeNull();
  });

  it('늘이기: 떨어진 두 선을 교점까지', () => {
    const c = C([], [[[0, 0], [1000, 0]], [[2000, 500], [2000, 3000]]]);
    const r = cornerTrim(c, { set: 'opens', i: 0, ei: 0 }, { set: 'opens', i: 1, ei: 0 });
    expect(r.ok && r.curves.opens).toEqual([[[0, 0], [2000, 0], [2000, 3000]]]);
  });

  it('이미 만난 두 변 → already, 평행 → parallel', () => {
    const c = C([rect(0, 0, 4000, 3000)]);
    expect(cornerTrim(c, { set: 'loops', i: 0, ei: 0 }, { set: 'loops', i: 0, ei: 1 })).toEqual({ ok: false, reason: 'already' });
    expect(cornerTrim(c, { set: 'loops', i: 0, ei: 0 }, { set: 'loops', i: 0, ei: 2 })).toEqual({ ok: false, reason: 'parallel' });
  });

  it('findEdge는 방향과 관계없이 찾는다', () => {
    const c = C([rect(0, 0, 4000, 3000)]);
    expect(findEdge(c, [4000, 3000], [4000, 0])).toEqual({ set: 'loops', i: 0, ei: 1 });
  });
});
