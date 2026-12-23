import { describe, expect, it } from 'vitest';
import {
  copyEdges,
  cornerTrim,
  cutBetween,
  deleteEdges,
  edgeJoined,
  findCorner,
  findEdge,
  pushEdgeBy,
  splitEdge,
  arcTangentCandidates,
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

  it('안쪽으로(음수) 당기면 줄어든다. 길이 0이면 null, 더 당기면 반대편으로 다시 길어진다', () => {
    const c = C([rect(0, 0, 4000, 3000)]);
    expect(Math.abs(loopArea(pushEdgeBy(c, { set: 'loops', i: 0, ei: 1 }, -1000)!.loops[0]!))).toBeCloseTo(3000 * 3000);
    expect(pushEdgeBy(c, { set: 'loops', i: 0, ei: 1 }, -4000)).toBeNull();
    expect(sorted(pushEdgeBy(c, { set: 'loops', i: 0, ei: 1 }, -5500)!.loops[0]!)).toEqual(sorted(rect(-1500, 0, 0, 3000)));
    // 열린 선: 가운데 선을 밀면 한쪽 이웃만 뒤집혀도 된다
    const open = C([], [[[0, 0], [0, 1000], [2000, 1000], [2000, 3000]]]);
    expect(pushEdgeBy(open, { set: 'opens', i: 0, ei: 1 }, 1500)!.opens[0]).toEqual([[0, 0], [0, -500], [2000, -500], [2000, 3000]]);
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

describe('시작-끝-반지름 호의 접선 후보', () => {
  const tangentAt = (S: number[], E: number[], b: number) => {
    // 호 시작 접선 방향
    const d = [E[0]! - S[0]!, E[1]! - S[1]!];
    const L = Math.hypot(d[0]!, d[1]!);
    const h = 2 * Math.atan(b);
    return [(d[0]! * Math.cos(-h) - d[1]! * Math.sin(-h)) / L, (d[0]! * Math.sin(-h) + d[1]! * Math.cos(-h)) / L];
  };
  it('그리던 선 끝에서 이어 그리면 그 방향에 접하는 호', () => {
    // 체인 (0,0)→(1000,0), 호 끝 (2000,1000) → 오른쪽으로 이어지는 1/4 원 (반지름 1000)
    const r = arcTangentCandidates(C([]), [[0, 0], [1000, 0]], [1000, 0], [2000, 1000]);
    expect(r).toHaveLength(1);
    expect(r[0]!.at).toBe('start');
    expect(arcInfo([1000, 0], [2000, 1000], r[0]!.b).radius).toBeCloseTo(1000, 6);
    const t0 = tangentAt([1000, 0], [2000, 1000], r[0]!.b);
    expect(t0[0]).toBeCloseTo(1, 6);
    expect(t0[1]).toBeCloseTo(0, 6);
  });

  it('끝점이 다른 선의 끝이면 그 선으로 부드럽게 들어가는 호, 양쪽이면 both', () => {
    // 두 선: (0,0)→(1000,0) 과 (2000,1000)→(2000,2000). 호 (1000,0)→(2000,1000): 양쪽 다 접하는 1/4 원
    const c = C([], [[[0, 0], [1000, 0]], [[2000, 1000], [2000, 2000]]]);
    const r = arcTangentCandidates(c, [[1000, 0]], [1000, 0], [2000, 1000]);
    expect(r).toHaveLength(1);
    expect(r[0]!.at).toBe('both');
  });

  it('직사각형 모서리(이어진 변 둘) → 후보 둘, 접선 위의 끝은 제외', () => {
    const c = C([rect(0, 0, 4000, 3000)]);
    const r = arcTangentCandidates(c, [[4000, 3000]], [4000, 3000], [6000, 3000]);
    // 윗변을 이어받는 방향(왼쪽 → 오른쪽 아님: 윗변은 (4000,3000)에서 (0,3000)으로 감)과 오른쪽 변 방향
    expect(r.length).toBeGreaterThanOrEqual(1);
    expect(r.every((o) => o.b !== 0)).toBe(true);
  });
});

describe('선 분할', () => {
  const E = (set: 'loops' | 'opens', ei: number) => ({ set, i: 0, ei });
  it('한 자리에서 나누면 꼭짓점만 하나 늘고 루프는 닫힌 채. 끝점은 안 됨', () => {
    const c = C([rect(0, 0, 4000, 3000)]);
    const r = splitEdge(c, E('loops', 1), [4000, 1000])!;
    expect(r.loops[0]).toEqual([[0, 0], [4000, 0], [4000, 1000], [4000, 3000], [0, 3000]]);
    expect(splitEdge(c, E('loops', 1), [4000, 0])).toBeNull();
    // 나눈 뒤 한쪽만 지울 수 있다
    expect(deleteEdges(r, [E('loops', 1)]).opens[0]).toHaveLength(5);
  });

  it('호를 나눠도 같은 원 위의 두 호', () => {
    const c = C([], [[[1000, 0, 1], [-1000, 0]]]);
    const r = splitEdge(c, E('opens', 0), [Math.SQRT1_2 * 1000, Math.SQRT1_2 * 1000])!.opens[0]!;
    expect(r).toHaveLength(3);
    for (const [a, b, sweep] of [[r[0]!, r[1]!, 45], [r[1]!, r[2]!, 135]] as const) {
      const i = arcInfo(a, b, a[2]!);
      expect(i.radius).toBeCloseTo(1000, 1);
      expect((i.sweep * 180) / Math.PI).toBeCloseTo(sweep, 2);
      expect(i.center[0]).toBeCloseTo(0, 1);
    }
  });

  it('두 점 사이 끊기: 같은 변, 다른 변, 닫힌 루프는 짧은 쪽, 순서 무관', () => {
    const line = C([], [[[0, 0], [5000, 0]]]);
    for (const [a, b] of [[1000, 3000], [3000, 1000]] as const) {
      const r = cutBetween(line, { ...E('opens', 0), p: [a, 0] }, { ...E('opens', 0), p: [b, 0] })!;
      expect(r.curves.opens.map(sorted).sort()).toEqual([['0,0', '1000,0'], ['3000,0', '5000,0']].map((x) => x.sort()).sort());
    }
    const c = C([rect(0, 0, 4000, 3000)]);
    const r = cutBetween(c, { ...E('loops', 1), p: [4000, 500] }, { ...E('loops', 0), p: [3000, 0] })!; // 모서리를 돌아 짧은 쪽
    expect(r.curves.loops).toHaveLength(0);
    expect(r.curves.opens).toHaveLength(1);
    expect(sorted(r.curves.opens[0]!)).toEqual(['0,0', '0,3000', '3000,0', '4000,3000', '4000,500'].sort());
    // 첫 변과 마지막 변: 0번 꼭짓점을 돌아가는 쪽이 짧다
    const w = cutBetween(c, { ...E('loops', 0), p: [500, 0] }, { ...E('loops', 3), p: [0, 500] })!;
    expect(sorted(w.curves.opens[0]!)).toEqual(['500,0', '4000,0', '4000,3000', '0,3000', '0,500'].sort());
    expect(cutBetween(c, { ...E('loops', 0), p: [500, 0] }, { ...E('loops', 0), p: [500, 0] })).toBeNull();
  });
});
