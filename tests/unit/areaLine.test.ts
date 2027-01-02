// 면적선: 밀고 당기기, 바깥 경계를 자유롭게 고치기, 실을 나누는 선의 되살리기 (결정사항 2027-01-02 (4))
import { describe, expect, it } from 'vitest';
import { profileOf, regionArea } from '../../src/geometry/clip';
import { areaEdges, pushEdge, shapeOf } from '../../src/model/areaLine';
import { areaTable } from '../../src/model/floorArea';
import type { GlobalId } from '../../src/model/globalId';
import { hasErrors, validateModel } from '../../src/model/validate';
import { box, setup, type S } from './roomHelpers';

const m2 = (v: number) => Math.round(v / 1e4) / 100;
const outline = (s: S) => s.rooms().outline(s.levelId);
const sum = (s: S) => s.rooms().all(s.levelId).reduce((n, x) => n + x.legal, 0);
const edges = (s: S) => areaEdges(outline(s), s.rooms().all(s.levelId).flatMap((x) => x.edges));
/** 세 칸: 안쪽 9 × 4 m, 내벽 x = 3000, 6000 */
const three = () => {
  const s = setup();
  box(s, 9000, 4000);
  const mid = [3000, 6000].map((x) => s.walls('내벽', [[x, -150], [x, 4150]])[0]!);
  return { ...s, mid };
};
const free = (s: S, pts: number[][], holes?: number[][][]) => s.run('areaLine.setOutline', { levelId: s.levelId, profiles: [{ profile: pts, ...(holes ? { holes } : {}) }] });
const ok = (s: S) => expect(hasErrors(validateModel(s.store.doc, s.registry))).toBe(false);

describe('변 찾기', () => {
  it('바깥 경계 넷과 실 사이의 선 둘. 바깥 경계는 밖을, 벽을 안다', () => {
    const e = edges(three());
    expect(e.map((x) => x.kind).sort()).toEqual(['inner', 'inner', 'outer', 'outer', 'outer', 'outer']);
    expect(e.every((x) => x.walls.length === 1 && !x.curved)).toBe(true);
    const right = e.find((x) => x.kind === 'outer' && x.seg.every((p) => p[0] > 9000))!;
    expect(right.n[0]).toBeCloseTo(1);
    const inner = e.find((x) => x.kind === 'inner')!;
    expect(Math.hypot(inner.seg[1][0] - inner.seg[0][0], inner.seg[1][1] - inner.seg[0][1])).toBeCloseTo(4300, 0);
  });
});

describe('밀고 당기기', () => {
  it('외벽: 기준을 고르거나 거리로 옮기고, 벽이 움직이면 따라간다', () => {
    const s = three();
    const wall = edges(s).find((x) => x.kind === 'outer' && x.seg.every((p) => p[0] > 9000))!.walls[0]!.wall;
    const was = sum(s);
    const set = (outer: unknown) => s.run('areaLine.shift', { levelId: s.levelId, shifts: [{ wallId: wall, outer }] });
    set('inside');
    expect(was - sum(s)).toBeCloseTo(150 * 4300, -2);
    set('center'); // 벽 전체 470의 가운데 = 235
    expect(sum(s) - was).toBeCloseTo(85 * 4300, -2);
    set(100);
    expect(sum(s) - was).toBeCloseTo(100 * 4300, -2);
    ok(s);
    s.run('elements.move', { ids: [wall], delta: [1000, 0, 0] });
    expect(sum(s) - was).toBeCloseTo(1100 * 4300, -2);
    set(0);
    expect(s.q().all('areaLine')).toHaveLength(0);
  });

  it('내벽: 한쪽이 느는 만큼 다른 쪽이 준다. 벽의 면을 넘지 않는다', () => {
    const s = three();
    const was = [1000, 4500].map((x) => s.at(x, 2000)!.legal);
    s.run('areaLine.shift', { levelId: s.levelId, shifts: [{ wallId: s.mid[0], inner: 50 }] });
    const now = [1000, 4500].map((x) => s.at(x, 2000)!.legal);
    expect(Math.abs(now[0]! - was[0]!)).toBeCloseTo(50 * 4300, -2);
    expect(now[0]! + now[1]!).toBeCloseTo(was[0]! + was[1]!, -1);
    s.run('areaLine.shift', { levelId: s.levelId, shifts: [{ wallId: s.mid[0], inner: 5000 }] });
    expect(Math.abs(s.at(1000, 2000)!.legal - was[0]!)).toBeCloseTo(150 * 4300, -2);
    expect(shapeOf(outline(s).regions)).toBe('4');
    // 벽을 지우면 옮긴 것도 사라진다
    s.run('elements.delete', { ids: [s.mid[0]] });
    expect(s.q().all('areaLine')).toHaveLength(0);
    ok(s);
  });

  it('변을 나란히 민다. 꼭짓점이 사라지거나 늘어야 하면 안 된다', () => {
    const L = [{ outer: [[0, 0], [6000, 0], [6000, 3000], [3000, 3000], [3000, 5000], [0, 5000]] as [number, number][], holes: [] }];
    const at = (x: number) => [0, 0, x] as [number, number, number];
    expect(regionArea(pushEdge(L, at(0), 500)!)).toBeCloseTo(regionArea(L) + 6000 * 500, 0);
    expect(regionArea(pushEdge(L, at(2), 1000)!)).toBeCloseTo(regionArea(L) + 3000 * 1000, 0);
    expect(pushEdge(L, at(2), 2000)).toBeNull(); // 옆 변의 길이가 0
    expect(pushEdge(L, at(2), -3500)).toBeNull();
    expect(pushEdge(L, at(1), -3500)).toBeNull();
  });
});

describe('바깥 경계를 자유롭게 고치기', () => {
  it('더한 자리는 실을 나누던 선을 늘여 나누고, 실의 합은 늘 경계와 같다', () => {
    const s = three();
    const was = [1000, 4500, 8000].map((x) => s.at(x, 2000)!.legal);
    // 남쪽에 x 1000 ~ 8000, 1.5 m 내민 발코니
    free(s, [[-150, -150], [1000, -150], [1000, -1650], [8000, -1650], [8000, -150], [9150, -150], [9150, 4150], [-150, 4150]]);
    const now = [1000, 4500, 8000].map((x) => s.at(x, 2000)!.legal);
    expect(now.map((v, i) => m2(v - was[i]!))).toEqual([3, 4.5, 3]);
    expect(sum(s)).toBeCloseTo(regionArea(outline(s).regions), -3);
    expect(outline(s).orphans).toHaveLength(0);
    // 안목은 그대로
    expect(m2(s.at(1000, 2000)!.net)).toBe(m2(2850 * 4000));
    const line = s.q().all('areaLine')[0]!;
    expect([line.add?.length, line.cut]).toEqual([1, undefined]);
    ok(s);
  });

  it('내민 깊이가 닿은 길이보다 길어도 이웃 실에 붙지 않는다', () => {
    const s = three();
    const was = [1000, 4500, 8000].map((x) => s.at(x, 2000)!.legal);
    free(s, [[-150, -150], [1000, -150], [1000, -4150], [8000, -4150], [8000, -150], [9150, -150], [9150, 4150], [-150, 4150]]);
    expect([1000, 4500, 8000].map((x, i) => m2(s.at(x, 2000)!.legal - was[i]!))).toEqual([8, 12, 8]);
    expect(edges(s).filter((e) => e.kind === 'inner')).toHaveLength(2);
    expect(edges(s).filter((e) => e.kind === 'outer')).toHaveLength(8);
  });

  it('뺀 자리는 그 실에서 빠지고, 구멍도 뚫을 수 있다', () => {
    const s = three();
    const was = s.at(1000, 2000)!.legal;
    free(s, [[1000, -150], [9150, -150], [9150, 4150], [-150, 4150], [-150, 1000], [1000, 1000]], [[[6500, 1000], [7500, 1000], [7500, 2000], [6500, 2000]]]);
    expect(m2(was - s.at(1000, 2000)!.legal)).toBe(m2(1150 * 1150));
    expect(outline(s).regions[0]!.holes).toHaveLength(1);
    expect(sum(s)).toBeCloseTo(regionArea(outline(s).regions), -3);
    ok(s);
  });

  it('고친 경계를 그대로 다시 넣으면 그대로이고, 자동 경계를 넣으면 고친 것이 없어진다', () => {
    const s = three();
    const auto = outline(s).regions.map(profileOf);
    free(s, [[-150, -150], [4000, -150], [4000, -1650], [9150, -1650], [9150, 4150], [-150, 4150]]);
    const [a, v] = [sum(s), s.q().all('areaLine')[0]!];
    free(s, outline(s).regions[0]!.outer as unknown as number[][]);
    expect(sum(s)).toBeCloseTo(a, -2);
    expect(s.q().all('areaLine')[0]!.add).toEqual(v.add);
    free(s, auto[0]!.outer as unknown as number[][]);
    expect(s.q().all('areaLine')).toHaveLength(0);
  });

  it('밀고 당긴 것 위에 자유롭게 고치고, 또 밀고 당길 수 있다', () => {
    const s = three();
    s.run('areaLine.shift', { levelId: s.levelId, shifts: [{ wallId: s.mid[1], inner: 60 }] });
    const before = s.at(8000, 2000)!.legal;
    free(s, [[-150, -150], [9150, -150], [9150, 5650], [-150, 5650]]);
    expect(s.at(8000, 2000)!.legal / 5800).toBeCloseTo(before / 4300, 0);
    s.run('areaLine.shift', { levelId: s.levelId, shifts: [{ wallId: s.mid[1], inner: -60 }] });
    expect(Math.abs(s.at(8000, 2000)!.legal / 5800 - before / 4300)).toBeCloseTo(120, 0);
    expect(outline(s).stale).toBe(false);
  });

  it('벽이 바뀌면 다시 보라고 알리고, 층을 통째로 옮기면 조각도 함께 간다', () => {
    const s = three();
    s.run('room.create', { levelId: s.levelId, at: [1000, 2000] });
    free(s, [[-150, -150], [9150, -150], [9150, 5650], [-150, 5650]]);
    const line = () => areaTable(s.q(), s.registry).levels[0]!.line;
    const total = sum(s);
    expect(line()).toBe('edited');
    expect(areaTable(s.q(), s.registry).levels[0]!.rows[0]!.auto).toBeLessThan(areaTable(s.q(), s.registry).levels[0]!.rows[0]!.area);
    const all = s.q().all('element').map((e) => e.id);
    s.run('elements.move', { ids: all, delta: [20000, 500, 0] });
    expect(line()).toBe('edited');
    expect(sum(s)).toBeCloseTo(total, -3);
    const east = edges(s).find((x) => x.kind === 'outer' && x.walls.length && x.seg.every((p) => p[0] > 29000))!.walls[0]!.wall;
    s.run('elements.move', { ids: [east as GlobalId], delta: [500, 0, 0] });
    expect(line()).toBe('stale');
    s.run('areaLine.confirm', { levelId: s.levelId });
    expect(line()).toBe('edited');
    s.run('areaLine.reset', { levelId: s.levelId });
    expect(line()).toBeNull();
  });

  it('떨어진 곳에 더한 조각은 어느 실에도 넣지 않고 알린다', () => {
    const s = three();
    s.run('areaLine.setOutline', { levelId: s.levelId, profiles: [{ profile: [[-150, -150], [9150, -150], [9150, 4150], [-150, 4150]] }, { profile: [[20000, 0], [21000, 0], [21000, 1000], [20000, 1000]] }] });
    expect(m2(regionArea(outline(s).orphans))).toBe(1);
    expect(areaTable(s.q(), s.registry).levels[0]!.loose).toBe(1e6);
  });
});

it('무작위로 고쳐도 실의 합은 경계와 같고 모델이 올바르다', () => {
  let seed = 7;
  const rnd = (a: number, b: number) => ((seed = (seed * 16807) % 2147483647), a + ((seed - 1) / 2147483646) * (b - a));
  const s = three();
  s.walls('내벽', [[-150, 2000], [3000, 2000]]);
  for (let k = 0; k < 60; k++) {
    for (const w of s.mid) s.run('areaLine.shift', { levelId: s.levelId, shifts: [{ wallId: w, inner: Math.round(rnd(-140, 140)) }] });
    const [x0, x1, x2, x3] = [rnd(-3000, 2000), rnd(2500, 5000), rnd(5200, 7000), rnd(7200, 12000)].map(Math.round) as [number, number, number, number];
    const [y0, y1, y2, y3] = [rnd(-3000, 1500), rnd(-3000, 1500), rnd(2500, 7000), rnd(2500, 7000)].map(Math.round) as [number, number, number, number];
    free(s, [[x0, y0], [x1, y0], [x1, y1], [x3, y1], [x3, y2], [x2, y2], [x2, y3], [x0, y3]]);
    const o = outline(s);
    expect(Math.abs(sum(s) + regionArea(o.orphans) - regionArea(o.regions)) / 1e6, `${k}`).toBeLessThan(0.01);
    ok(s);
  }
});
