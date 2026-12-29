import { describe, expect, it } from 'vitest';
import { intersect, regionArea, regionOf } from '../../src/geometry/clip';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { createEmptyModel } from '../../src/model/factory';
import { FloorJoins } from '../../src/model/floorJoin';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import type { Point2 } from '../../src/model/types';
import { validateModel } from '../../src/model/validate';

const sq = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
function setup() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: object): any => {
    const r = ex.execute<any>({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(validateModel(store.doc, registry)).toEqual([]);
    return r.result;
  };
  const q = () => store.query();
  const type = (n: string) => q().all('type').find((x) => x.name.startsWith(n))!.id;
  const levelId = q().levels()[0]!.id;
  const floor = (p: Point2[], t = '주택 바닥', more: object = {}): GlobalId => run('floor.create', { levelId, typeId: type(t), profiles: [{ profile: p }], ...more }).elementIds[0];
  const wall = (a: Point2, b: Point2, t = '외벽', more: object = {}): GlobalId => run('wall.create', { typeId: type(t), levelId, lines: [{ a, b }], height: 3000, ...more }).elementIds[0];
  const solids = (id: GlobalId) => FloorJoins.of(q(), registry).shape(id)!.solids;
  const gypsum = q().all('material').find((m) => m.name === '석고보드')!.id;
  /** 바닥에서 석고보드의 평면 넓이 */
  const boards = (id: GlobalId) => solids(id).filter((s) => s.material === gypsum);
  /** 옆면 판의 평면 넓이 (부피 ÷ 높이 260) */
  const area = (id: GlobalId) => boards(id).reduce((n, s) => n + (regionArea([regionOf(s.profile)]) * (s.z1 - s.z0)) / 260, 0);
  const volume = (id: GlobalId) => solids(id).reduce((n, s) => n + regionArea([regionOf(s.profile)]) * (s.z1 - s.z0), 0);
  /** 솔리드끼리 겹치지 않는다 */
  const clash = (id: GlobalId) => solids(id).some((a, i, l) => l.some((b, j) => j > i && Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > 0.1 && regionArea(intersect([regionOf(a.profile)], [regionOf(b.profile)])) > 10));
  return { registry, store, run, q, type, levelId, floor, wall, solids, gypsum, boards, area, volume, clash };
}

describe('바닥의 옆면 막기', () => {
  it('벽이 없으면 네 변을 50 mm로 두르고, 맨 위 재료는 끝까지 간다. 전체 부피는 그대로', () => {
    const s = setup();
    const id = s.floor(sq(0, 0, 6000, 4000));
    expect(s.area(id)).toBeCloseTo(6000 * 4000 - 5900 * 3900, 0);
    expect(new Set(s.boards(id).flatMap((x) => [x.z0, x.z1]))).toEqual(new Set([-270, -10]));
    expect(s.volume(id)).toBeCloseTo(6000 * 4000 * 270, -2);
    expect(s.clash(id)).toBe(false);
    s.run('params.set', { id, params: { closeSides: false } });
    expect(s.area(id)).toBe(0);
  });
  it('콘크리트뿐인 슬라브와 예전 파일의 바닥은 막지 않는다', () => {
    const s = setup();
    expect(s.area(s.floor(sq(0, 0, 6000, 4000), '콘크리트 슬라브'))).toBe(0);
    expect(s.area(s.floor(sq(0, 0, 6000, 4000), '주택 바닥', { closeSides: false }))).toBe(0);
  });
  it('구조 벽이 붙은 변에서는 없어지고, 벽을 지우면 돌아온다', () => {
    const s = setup();
    const id = s.floor(sq(0, 0, 6000, 4000));
    const all = s.area(id);
    // 왼쪽 변: 벽 선(구조의 가운데)이 경계에서 100 안쪽 → 구조의 바깥면이 경계
    const w = s.wall([100, -500], [100, 4500]);
    expect(s.area(id)).toBeCloseTo(50 * (5800 * 2 + 4000 - 100), 0);
    expect(s.clash(id)).toBe(false);
    // 밑에서 받치는 벽도 붙은 것
    s.run('elements.delete', { ids: [w] });
    expect(s.area(id)).toBeCloseTo(all, 0);
    s.wall([100, -500], [100, 4500], '외벽', { baseOffset: -3000 });
    expect(s.area(id)).toBeCloseTo(50 * (5800 * 2 + 4000 - 100), 0);
  });
  it('벽의 마감면까지만 그린 바닥도 벽에 닿은 변은 비운다', () => {
    const s = setup();
    const id = s.floor(sq(150, 0, 6000, 4000));
    s.wall([0, -500], [0, 4500]);
    expect(s.area(id)).toBeCloseTo(50 * (5850 * 2 + 3900), 0);
  });
  it('네 벽으로 둘러싸면 하나도 없다', () => {
    const s = setup();
    const c: Point2[] = [[100, 100], [100, 3900], [5900, 3900], [5900, 100]];
    c.forEach((a, i) => s.wall(a, c[(i + 1) % 4]!));
    expect(s.area(s.floor(sq(0, 0, 6000, 4000)))).toBe(0);
  });
  it('칸막이의 끝이 닿은 것은 막힌 것이 아니고, 변을 따라 선 칸막이는 막은 것이다', () => {
    const s = setup();
    const id = s.floor(sq(0, 0, 6000, 4000));
    const all = s.area(id);
    s.wall([3000, 0], [3000, 3000], '칸막이');
    expect(s.area(id)).toBeGreaterThan(all - 50 * 100);
    s.wall([0, 3958], [6000, 3958], '칸막이');
    expect(s.area(id)).toBeLessThan(all - 50 * 5500);
  });
  it('옆 바닥이 닿은 자리와 계단 구멍', () => {
    const s = setup();
    const a = s.floor(sq(0, 0, 6000, 4000));
    s.floor(sq(6000, 0, 9000, 4000));
    expect(s.area(a)).toBeCloseTo(50 * (6000 * 2 + 3900), 0);
    s.run('floor.edit', { elementId: a, profile: sq(0, 0, 6000, 4000), holes: [{ profile: sq(2000, 1000, 3000, 2000) }] });
    expect(s.area(a)).toBeCloseTo(50 * (6000 * 2 + 3900) + 1100 * 1100 - 1000 * 1000, 0);
  });
  it('기운 바닥도, 익스플로드한 뒤에도 겹치지 않고 부피가 같다', () => {
    const s = setup();
    const id = s.floor(sq(0, 0, 6000, 4000));
    const v = s.volume(id);
    const { elementIds } = s.run('elements.explode', { ids: [id] });
    expect((elementIds as GlobalId[]).reduce((n, x) => n + s.volume(x), 0)).toBeCloseTo(v, -2);
    const slope = s.floor(sq(10000, 0, 16000, 4000));
    s.run('floor.setSlope', { elementId: slope, slope: { a: [10000, 2000], b: [16000, 2000], za: 0, zb: -60 } });
    expect(s.boards(slope).length).toBeGreaterThan(0);
    expect(s.boards(slope).every((x) => x.lo && x.hi)).toBe(true);
  });
});

describe('바닥의 옆면을 벽으로 분리', () => {
  const abs = (s: ReturnType<typeof setup>, id: GlobalId) => {
    const base = s.q().baseZ(s.q().get(id, 'element')!, s.registry);
    return s.solids(id).map((x) => ({ r: regionOf(x.profile), z0: x.z0 + base, z1: x.z1 + base }));
  };
  /** 요소들끼리 겹친 부피 */
  const overlap = (s: ReturnType<typeof setup>, ids: readonly GlobalId[]) => {
    const all = ids.map((id) => abs(s, id));
    let n = 0;
    all.forEach((a, i) => all.slice(i + 1).forEach((b) => a.forEach((x) => b.forEach((y) => { const h = Math.min(x.z1, y.z1) - Math.max(x.z0, y.z0); if (h > 0.1) n += h * regionArea(intersect([x.r], [y.r])); }))));
    return n;
  };
  const shape = [[0, 0], [6000, 0], [6000, 4000], [3000, 4000], [3000, 2500], [0, 2500]] as Point2[]; // ㄱ자
  it.each([
    ['네모', sq(0, 0, 6000, 4000), []],
    ['ㄱ자와 구멍', shape, [{ profile: sq(4000, 1000, 5000, 2000) }]],
  ])('%s: 모양과 부피가 그대로이고 서로 겹치지 않는다', (_n, profile, holes) => {
    const s = setup();
    const id = s.run('floor.create', { levelId: s.levelId, typeId: s.type('주택 바닥'), profiles: [{ profile, ...(holes.length ? { holes } : {}) }] }).elementIds[0] as GlobalId;
    const before = s.volume(id);
    const { elementIds: walls } = s.run('floor.detachSides', { elementId: id }) as { elementIds: GlobalId[] };
    expect(walls).toHaveLength(profile.length + holes.length * 4);
    expect([id, ...walls].reduce((n, x) => n + s.volume(x), 0)).toBeCloseTo(before, -3);
    expect(overlap(s, [id, ...walls])).toBeLessThan(1000);
    const el = s.q().get(id, 'element')!;
    expect(el.params.closeSides).toBeUndefined();
    expect((el.recipe as any).face.outer).toHaveLength(profile.length);
    // 벽은 맨 위 재료 밑에서 슬라브 밑까지
    expect(abs(s, walls[0]!).map((x) => [x.z0, x.z1])).toEqual([[-270, -10]]);
  });
  it('벽이 붙은 자리는 빼고, 유형을 바꿔도 바깥면은 경계에 있다. 유형은 한 번만 만든다', () => {
    const s = setup();
    const id = s.floor(sq(0, 0, 6000, 4000));
    const own = s.wall([100, -500], [100, 4500]);
    const [v0, w0] = [s.volume(id), s.volume(own)];
    const { elementIds: walls } = s.run('floor.detachSides', { elementId: id }) as { elementIds: GlobalId[] };
    expect(walls).toHaveLength(3);
    expect([id, ...walls].reduce((n, x) => n + s.volume(x), 0)).toBeCloseTo(v0, -3);
    expect(s.volume(own)).toBeCloseTo(w0, -3);
    expect(overlap(s, [id, own, ...walls])).toBeLessThan(1000);
    const types = s.q().all('type').length;
    s.run('floor.detachSides', { elementId: s.floor(sq(20000, 0, 26000, 4000)) });
    expect(s.q().all('type').length).toBe(types);
    const right = walls.find((x) => abs(s, x).every((y) => y.r.outer.every((p) => p[0] > 5900)))!;
    s.run('wallType.create', { name: '벽돌 90', layers: [{ thickness: 90, part: 'exterior' }] });
    s.run('wall.setType', { ids: [right], typeId: s.type('벽돌 90') });
    const xs = abs(s, right).flatMap((y) => y.r.outer.map((p) => p[0]));
    expect([Math.min(...xs), Math.max(...xs)].map(Math.round)).toEqual([5910, 6000]);
  });
  it('기운 바닥, 휜 변, 막은 옆면이 없는 바닥은 거절', () => {
    const s = setup();
    const fail = (id: GlobalId) => { try { s.run('floor.detachSides', { elementId: id }); return ''; } catch (e) { return String(e).match(/floor\.\w+/)?.[0]; } };
    const slope = s.floor(sq(0, 0, 6000, 4000));
    s.run('floor.setSlope', { elementId: slope, slope: { a: [0, 2000], b: [6000, 2000], za: 0, zb: -60 } });
    expect(fail(slope)).toBe('floor.sidesShaped');
    const arc = s.run('floor.create', { levelId: s.levelId, typeId: s.type('주택 바닥'), profiles: [{ profile: sq(20000, 0, 26000, 4000), arcs: [{ edge: 1, mid: [27000, 2000] }] }] }).elementIds[0];
    expect(fail(arc)).toBe('floor.sidesArc');
    expect(fail(s.floor(sq(40000, 0, 46000, 4000), '콘크리트 슬라브'))).toBe('floor.noSides');
  });
});

describe('개구부의 옆면 막기', () => {
  const open = (s: ReturnType<typeof setup>, hostId: GlobalId, more: object = {}) => {
    const q = s.q();
    const f = q.families('opening')[0]!;
    const t = q.familyTypes(f.id).find((x) => x.values?.W === 900) ?? q.familyTypes(f.id)[0]!;
    return { W: Number(t.values?.W ?? 900), H: Number(t.values?.H ?? 2100), id: s.run('opening.place', { hostId, typeId: t.id, at: [3000, 0], ...more }).elementId as GlobalId };
  };
  /** 벽의 자리(x, z)에 벽 두께만큼 재료가 있는 두께 */
  const depth = (s: ReturnType<typeof setup>, id: GlobalId, x: number, z: number, material?: GlobalId) =>
    s.solids(id).filter((o) => z > o.z0 && z < o.z1 && (!material || o.material === material)).reduce((n, o) => n + regionArea(intersect([regionOf(o.profile)], [regionOf({ outer: sq(x - 0.5, -2000, x + 0.5, 2000) })])), 0);
  it('외벽: 옆과 위를 벽 두께 전체로 막고, 남는 크기는 유형의 크기', () => {
    const s = setup();
    const w = s.wall([0, 0], [6000, 0]);
    const total = depth(s, w, 1000, 1000);
    const { W, H, id } = open(s, w);
    for (const [x, z] of [[3000 - W / 2 - 4, 1000], [3000 + W / 2 + 4, 1000], [3000, H + 4]] as const) expect(depth(s, w, x, z, s.gypsum)).toBeCloseTo(total, 0);
    expect(depth(s, w, 3000 - W / 2 + 2, 1000)).toBe(0);
    expect(depth(s, w, 3000, H - 2)).toBe(0);
    expect(depth(s, w, 3000 + W / 2 + 12, 1000, s.gypsum)).toBeLessThan(total / 2);
    expect(s.clash(w)).toBe(false);
    s.run('opening.edit', { elementId: id, lining: false });
    expect(depth(s, w, 3000 + W / 2 + 4, 1000, s.gypsum)).toBeLessThan(total / 2);
    s.run('opening.edit', { elementId: id, lining: true, sill: 500 });
    expect(depth(s, w, 3000, 496, s.gypsum)).toBeCloseTo(total, 0); // 띄우면 아래도
  });
  it('칸막이, 휜 벽, 박공, 나눈 벽에서도 겹치지 않는다. 콘크리트뿐인 벽은 그대로', () => {
    const s = setup();
    const w = s.wall([0, 0], [6000, 0], '칸막이');
    open(s, w);
    expect(s.clash(w)).toBe(false);
    const c = s.run('wall.create', { typeId: s.type('외벽'), levelId: s.levelId, lines: [{ a: [0, 20000], b: [6000, 20000], mid: [3000, 21500] }], height: 3000 }).elementIds[0];
    open(s, c, { at: [3000, 21500] });
    expect(s.clash(c)).toBe(false);
    const g = s.wall([0, 40000], [6000, 40000]);
    s.run('wall.setProfile', { elementId: g, profile: [[0, 0], [6000, 0], [6000, 1500], [3000, 2900], [0, 1500]] });
    open(s, g, { at: [3000, 40000] });
    expect(s.clash(g)).toBe(false);
    const x = s.wall([0, 60000], [6000, 60000]);
    open(s, x, { at: [3000, 60000] });
    const before = s.volume(x);
    const { elementIds } = s.run('elements.explode', { ids: [x] });
    expect((elementIds as GlobalId[]).reduce((n, i) => n + s.volume(i), 0)).toBeCloseTo(before, -3);
  });
});
