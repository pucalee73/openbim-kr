// 이어진 면의 선 지우기
import { describe, expect, it } from 'vitest';
import { flatFaces, outlineOf, withoutFlush, type FlatFaces } from '../../src/geometry/flush';

type B = readonly [number, number, number, number, number, number];
const corners = ([x0, y0, z0, x1, y1, z1]: B) => [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] as const;
function box(b: B, material = 'm'): { faces: FlatFaces; edges: number[] } {
  const c = corners(b);
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const pos = quads.flatMap(([p, q, r, s]) => [p, q, r, p, r, s].flatMap((i) => [...c[i!]!]));
  const edges = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]].flatMap(([p, q]) => [...c[p!]!, ...c[q!]!]);
  return { faces: flatFaces(pos, null, [{ material, start: 0, count: 36 }], 0), edges };
}
const length = (s: ArrayLike<number>) => { let n = 0; for (let i = 0; i < s.length; i += 6) n += Math.hypot(s[i + 3]! - s[i]!, s[i + 4]! - s[i + 1]!, s[i + 5]! - s[i + 2]!); return Math.round(n); };
/** 두 상자를 함께 그렸을 때 각각 남는 선의 길이 */
const pair = (a: B, b: B, ma = 'm', mb = 'm') => { const [p, q] = [box(a, ma), box(b, mb)]; return [length(withoutFlush(p.edges, 0, p.faces, [q.faces])), length(withoutFlush(q.edges, 0, q.faces, [p.faces]))]; };
const W: B = [0, 0, 0, 4000, 200, 3000];
const ALL = 4 * (4000 + 200 + 3000);

describe('3D 모서리', () => {
  it('위아래로 이어진 벽: 사이의 네 선이 모두 없다', () => {
    expect(pair(W, [0, 0, 3000, 4000, 200, 6000])).toEqual([ALL - 8400, ALL - 8400]);
  });
  it('옆으로 이어진 벽', () => {
    expect(pair(W, [4000, 0, 0, 7000, 200, 3000])[0]).toBe(ALL - 2 * (200 + 3000));
  });
  it('두께가 다르면 같은 면의 선만 없다', () => {
    // 뒷면이 100 어긋남: 앞의 가로선과 양 끝의 짧은 선 중 겹친 200만 (끝면도 같은 평면)
    expect(pair(W, [0, 0, 3000, 4000, 300, 6000])[0]).toBe(ALL - 4000 - 2 * 200);
  });
  it('1 mm 어긋나거나 재료가 다르면 그대로', () => {
    expect(pair(W, [0, 1, 3000, 4000, 201, 6000])[0]).toBeGreaterThanOrEqual(ALL - 2 * 199);
    expect(pair(W, [0, 0, 3000, 4000, 200, 6000], 'm', 'n')).toEqual([ALL, ALL]);
  });
  it('일부가 겹쳐도 한 덩어리의 윤곽만', () => {
    // 4000까지와 3000부터: 겹친 1000 안의 끝선은 둘 다 없고, 겹친 구간의 긴 선은 그대로(양쪽에 같은 선)
    const [a, b] = pair(W, [3000, 0, 0, 7000, 200, 3000]);
    expect(a).toBe(ALL - 2 * (200 + 3000));
    expect(b).toBe(ALL - 2 * (200 + 3000));
    // 높이가 다른 것이 겹침: 낮은 것의 윗선은 높은 것 안에서만 없다 (속에 묻힌 200은 면에 가려 원래 안 보인다)
    const [low] = pair([0, 0, 0, 4000, 200, 1000], [3000, 0, 0, 7000, 200, 3000]);
    expect(low).toBe(4 * 5200 - (200 + 2 * 1000) - 2 * 1000);
  });
  it('벽면에서 튀어나온 턱의 밑선은 남는다', () => {
    const wall = box(W);
    const lump = box([1000, -300, 1000, 1400, 0, 1400]);
    expect(length(withoutFlush(lump.edges, 0, lump.faces, [wall.faces]))).toBe(4 * (400 + 300 + 400));
  });
  it('모서리끼리만 만나면 그대로', () => {
    expect(pair(W, [4000, 200, 0, 7000, 400, 3000])[0]).toBe(ALL);
  });
  it('메시의 높이(z)를 더해서 비교한다', () => {
    const lo = box(W);
    const up = box([0, 0, 0, 4000, 200, 3000]);
    const lifted = { ...up.faces, planes: up.faces.planes.map((p) => ({ ...p, d: p.d + p.n[2] * 3000, tris: p.tris.map((v, i) => (i % 3 === 2 ? v + 3000 : v)) })) };
    expect(length(withoutFlush(lo.edges, 0, lo.faces, [lifted]))).toBe(ALL - 8400);
    expect(length(withoutFlush(up.edges, 3000, lifted, [lo.faces]))).toBe(ALL - 8400);
  });
});

describe('잘린 면', () => {
  const sq = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]].flatMap(([a, b, c, d]) => [a!, b!, 1000, c!, d!, 1000]);
  const cut = (...s: number[][]) => length(outlineOf(s.map((x) => ({ whole: x, segs: x })), [0, 0, 1]));
  it('맞닿은 선은 없고, 겹친 부분은 테두리가 남는다', () => {
    expect(cut(sq(0, 0, 1000, 200), sq(1000, 0, 2000, 200))).toBe(2 * (2000 + 200));
    expect(cut(sq(0, 0, 1000, 200), sq(400, 50, 600, 900))).toBe(2 * 1200 + 2 * 1050);
    expect(cut(sq(0, 0, 1000, 1000), sq(200, 200, 400, 400))).toBe(4800);
    // 같은 두께로 이어진 벽이 200 겹침: 겹친 자리의 양 끝선만 더 보인다
    expect(cut(sq(0, 0, 1000, 200), sq(800, 0, 2000, 200))).toBe(2 * 1200 + 2 * 1400);
    // 셋이 맞닿고 하나가 그 위에 걸침: 맞닿은 선은 여전히 없다
    expect(cut(sq(0, 0, 1000, 200), sq(1000, 0, 2000, 200), sq(500, 50, 1500, 150))).toBe(2 * 2200 + 2 * 1100);
    expect(cut(sq(0, 0, 1000, 200), sq(1001, 0, 2000, 200))).toBe(2 * 1200 + 2 * 1199);
  });
});
