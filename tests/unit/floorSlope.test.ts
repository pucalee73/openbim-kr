// 바닥의 경사와 높이 점: 높이, 정확한 체적, 두께가 변하는 레이어, 벽과 맞물림(점을 찍어 겹침·틈을 센다), 옮기기
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { regionArea } from '../../src/geometry/clip';
import { between, faceEdges, level, prismResult, prismVolume, subtractPrism, visibleEdges, zAt, type Prism } from '../../src/geometry/prism';
import { createEmptyModel } from '../../src/model/factory';
import { isFloor, type FloorElement } from '../../src/model/floor';
import { FloorJoins, wallOutlines } from '../../src/model/floorJoin';
import { floorFacets, heightAt } from '../../src/model/floorShape';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { loopToProfile, profileHoleLoops, profileToLoop, tessellateLoop } from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import type { FloorRecipe, Point2, Profile, WallLine } from '../../src/model/types';
import { validateModel } from '../../src/model/validate';

type Pt = readonly [number, number];
const inPoly = (p: Pt, poly: readonly (readonly number[])[]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, b] = [poly[i]!, poly[j]!];
    if (a[1]! > p[1] !== b[1]! > p[1] && p[0] < ((b[0]! - a[0]!) * (p[1] - a[1]!)) / (b[1]! - a[1]!) + a[0]!) c = !c;
  }
  return c;
};
const inProfile = (p: Pt, f: Profile) => inPoly(p, tessellateLoop(profileToLoop(f))) && !profileHoleLoops(f).some((h) => inPoly(p, tessellateLoop(h)));
const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

function setup() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: object): any => {
    const r = ex.execute<any>({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = () => store.query();
  const mat = (n: string) => q().materials().find((m) => m.name === n)!.id;
  run('level.create', { elevation: 3300 });
  const [l1, l2] = q().levels().map((l) => l.id) as [GlobalId, GlobalId];
  const slabs = q().all('type').filter((x) => x.ifcClass === 'IfcSlabType').map((x) => x.id);
  const ext = run('wallType.create', { name: '외', layers: [['벽돌', 220, 'exterior'], ['콘크리트', 200, 'structure'], ['석고보드', 50, 'interior']].map(([m, thickness, part]) => ({ material: mat(m as string), thickness, part })) }).typeId as GlobalId;
  const part = run('wallType.create', { name: '칸', layers: [{ material: mat('석고보드'), thickness: 100, part: 'interior' }] }).typeId as GlobalId;
  const floor = (levelId: GlobalId, profile: Point2[], typeId = slabs[0]!, holes?: Point2[][]): GlobalId => run('floor.create', { levelId, typeId, closeSides: false, profiles: [{ profile, ...(holes ? { holes: holes.map((h) => ({ profile: h })) } : {}) }] }).elementIds[0];
  const el = (id: GlobalId) => q().get(id, 'element') as FloorElement;
  const recipe = (id: GlobalId): FloorRecipe => el(id).recipe;
  const solids = (id?: GlobalId) =>
    q().all('element').filter((e) => !id || e.id === id).flatMap((e) => {
      const base = q().baseZ(e, registry);
      return FloorJoins.of(q(), registry).shape(e.id)!.solids.map((s) => ({ floor: isFloor(e), part: s.part, material: q().get(s.material!, 'material')!.name, profile: s.profile, lo: s.lo ? zUp(s.lo, base) : level(s.z0 + base), hi: s.hi ? zUp(s.hi, base) : level(s.z1 + base) }));
    });
  const zUp = (p: readonly [number, number, number], dz: number) => [p[0], p[1], p[2] + dz] as const;
  const at = (x: number, y: number, z: number) => solids().filter((s) => inProfile([x, y], s.profile) && zAt(s.lo, x, y) < z && zAt(s.hi, x, y) > z).map((s) => s.material);
  /** 겹친 점의 수와, inside인데 빈 점의 수 */
  const probe = (box: readonly number[], zs: readonly number[], inside: (x: number, y: number, z: number) => boolean = () => false) => {
    const all = solids();
    let [twice, empty] = [0, 0];
    for (let x = box[0]! + 3.37; x < box[2]!; x += 37.13) {
      for (let y = box[1]! + 2.91; y < box[3]!; y += 41.31) {
        const here = all.filter((s) => inProfile([x, y], s.profile));
        for (const z of zs) {
          const n = here.filter((s) => zAt(s.lo, x, y) < z && zAt(s.hi, x, y) > z).length;
          if (n > 1) twice++;
          if (!n && inside(x, y, z)) empty++;
        }
      }
    }
    return { twice, empty };
  };
  const volume = (id: GlobalId) => q().derived(el(id), registry)!.volume;
  return { registry, store, run, q, mat, l1, l2, slabs, ext, part, floor, el, recipe, solids, at, probe, volume };
}
type S = ReturnType<typeof setup>;
const room = (s: S, levelId: GlobalId, extra: object = {}) => {
  const lines = [[[0, 0], [0, 4000]], [[0, 4000], [6000, 4000]], [[6000, 4000], [6000, 0]], [[6000, 0], [0, 0]]].map(([a, b]) => ({ a, b }) as unknown as WallLine);
  return s.run('wall.create', { levelId, typeId: s.ext, lines, ...extra }).elementIds as GlobalId[];
};

describe('기둥 조각', () => {
  const box = (r: Point2[], lo: readonly [number, number, number], hi: readonly [number, number, number]): Prism => ({ region: { outer: r, holes: [] }, lo, hi });
  it('빼고 남은 체적이 맞는다: 엇갈리는 두 기운 면', () => {
    const a = box(rect(0, 0, 1000, 1000), level(0), level(300));
    const b = box(rect(200, -100, 1200, 700), [0.2, 0, -50], [0.3, 0.1, 20]);
    const left = subtractPrism(a, b).reduce((n, p) => n + prismVolume(p), 0);
    let inside = 0;
    const n = 200;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const [x, y] = [((i + 0.5) * 1000) / n, ((j + 0.5) * 1000) / n];
      if (x > 200 && y < 700) inside += Math.max(0, Math.min(300, zAt(b.hi, x, y)) - Math.max(0, zAt(b.lo, x, y)));
    }
    expect(left / 1e6).toBeCloseTo(300 - inside / n / n, 1);
  });
  it('위아래가 뒤집히는 자리는 비운다', () => {
    const ps = between([{ outer: rect(0, 0, 1000, 1000), holes: [] }], [level(0)], [[1, 0, -500]]);
    expect(regionArea(ps.map((p) => p.region))).toBeCloseTo(5e5, 0);
    expect(ps.reduce((n, p) => n + prismVolume(p), 0)).toBeCloseTo(0.5 * 500 * 500 * 1000, -3);
  });
  it('맞닿은 조각 사이에는 모서리가 없고, 접힌 선은 있다', () => {
    const l = box(rect(0, 0, 500, 1000), level(0), level(100));
    const r = box(rect(500, 0, 1000, 1000), level(0), level(100));
    expect(visibleEdges(faceEdges([l, r])).length / 6).toBe(12 + 4); // 앞뒤의 위아래 변만 둘로 나뉨
    const bent = box(rect(500, 0, 1000, 1000), level(0), [0.1, 0, 50]);
    expect(visibleEdges(faceEdges([l, bent])).length / 6).toBe(12 + 4 + 1);
    expect(prismResult([l, bent]).volume).toBeCloseTo(5e5 * 100 + 5e5 * 125, 0);
  });
});

describe('경사 화살표', () => {
  it('1/100: 전체가 같은 두께로 기울고 체적은 그대로', () => {
    const s = setup();
    const id = s.floor(s.l1, rect(0, 0, 4000, 3000));
    s.run('floor.setSlope', { elementId: id, slope: { a: [0, 0], b: [2000, 0], za: 0, zb: -20 } });
    expect([0, 2000, 4000].map((x) => heightAt(s.recipe(id), [x, 1500]))).toEqual([0, -20, -40]);
    expect(s.volume(id)).toBeCloseTo(12e6 * 270, 0);
    expect(s.at(4000 - 1, 1000, -45)).toEqual(['지정마루']);
    expect(s.at(4000 - 1, 1000, -35)).toEqual([]);
    expect(s.at(4000 - 1, 1000, -305)).toEqual(['콘크리트']);
    s.run('floor.setSlope', { elementId: id, slope: null });
    expect(s.recipe(id).slope).toBeUndefined();
  });
  it('두께가 변하는 레이어: 슬라브는 평평하고 그 레이어만 얇아진다. 남지 않으면 거부', () => {
    const s = setup();
    const layers = s.q().get(s.slabs[0]!, 'type')!.layers!.map((l, i) => (i === 2 ? { ...l, variable: true } : l));
    s.run('floorType.edit', { typeId: s.slabs[0]!, layers });
    const id = s.floor(s.l1, rect(0, 0, 4000, 3000));
    s.run('floor.setSlope', { elementId: id, slope: { a: [0, 0], b: [4000, 0], za: 0, zb: -40 } });
    expect(s.at(3999, 1000, -121)).toEqual(['콘크리트']);
    expect(s.at(3999, 1000, -119)).toEqual(['경량기포']);
    expect(s.at(3999, 1000, -269)).toEqual(['콘크리트']);
    expect(s.at(3999, 1000, -271)).toEqual([]);
    expect(s.volume(id)).toBeCloseTo(12e6 * (270 - 20), 0);
    expect(() => s.run('floor.setSlope', { elementId: id, slope: { a: [0, 0], b: [4000, 0], za: 0, zb: -60 } })).toThrow('floor.thin');
    expect(() => s.run('floorType.edit', { typeId: s.slabs[0]!, layers: layers.map((l) => ({ ...l, variable: true })) })).toThrow('floorType.variable');
  });
});

describe('높이 점', () => {
  it('배수구: 가운데 점 하나를 내리면 삼각형 넷, 체적이 정확하다', () => {
    const s = setup();
    const id = s.floor(s.l1, rect(0, 0, 2000, 2000));
    s.run('floor.setPoints', { elementId: id, points: [{ at: [1000, 1000], z: -30 }] });
    expect(floorFacets(s.recipe(id))).toHaveLength(4);
    expect(heightAt(s.recipe(id), [500, 1000])).toBeCloseTo(-15, 6);
    expect(s.volume(id)).toBeCloseTo(4e6 * 270, 0);
    const top = s.solids(id).filter((x) => x.material === '지정마루');
    expect(top).toHaveLength(4);
    // 두께가 변하는 층이면 뿔 모양만큼 준다: 넓이 × 높이 / 3
    const layers = s.q().get(s.slabs[0]!, 'type')!.layers!.map((l, i) => (i === 1 ? { ...l, variable: true } : l));
    s.run('floorType.edit', { typeId: s.slabs[0]!, layers });
    expect(s.volume(id)).toBeCloseTo(4e6 * 270 - (4e6 * 30) / 3, 0);
  });
  it('접는 선: 대각선을 어느 쪽으로 접는지 정한다', () => {
    const s = setup();
    const id = s.floor(s.l1, rect(0, 0, 2000, 2000));
    const points = [{ at: [0, 0], z: 0 }, { at: [2000, 0], z: 0 }, { at: [2000, 2000], z: 100 }, { at: [0, 2000], z: 0 }];
    s.run('floor.setPoints', { elementId: id, points, folds: [[0, 2]] });
    expect(heightAt(s.recipe(id), [1000, 1000])).toBeCloseTo(50, 6);
    s.run('floor.setPoints', { elementId: id, points, folds: [[1, 3]] });
    expect(heightAt(s.recipe(id), [1000, 1000])).toBeCloseTo(0, 6);
    expect(() => s.run('floor.setPoints', { elementId: id, points, folds: [[1, 3], [0, 2]] })).toThrow('floor.fold');
    expect(() => s.run('floor.setPoints', { elementId: id, points: [{ at: [3000, 0], z: 1 }] })).toThrow('floor.point');
  });
  it('경계 위의 점, 구멍, 호: 높이가 이어진다', () => {
    const s = setup();
    const id = s.run('floor.create', { levelId: s.l1, typeId: s.slabs[0]!, closeSides: false, profiles: [{ profile: rect(0, 0, 4000, 3000), arcs: [{ edge: 1, mid: [5000, 1500] }], holes: [{ profile: rect(1000, 1000, 1500, 1500) }] }] }).elementIds[0] as GlobalId;
    s.run('floor.setPoints', { elementId: id, points: [{ at: [2000, 0], z: 40 }, { at: [4000, 3000], z: 60 }, { at: [1000, 1000], z: -20 }] });
    const r = s.recipe(id);
    expect(heightAt(r, [1000, 0])).toBeCloseTo(20, 3);
    expect(heightAt(r, [2000, 0])).toBeCloseTo(40, 3);
    expect(heightAt(r, [4000, 3000])).toBeCloseTo(60, 3);
    expect(Math.abs(heightAt(r, [4990, 1500])! - 30)).toBeLessThan(1);
    // 호 위에 찍은 점도 경계로 친다
    s.run('floor.setPoints', { elementId: id, points: [{ at: [5000, 1500], z: 25 }] });
    expect(heightAt(s.recipe(id), [4999, 1500])).toBeGreaterThan(24);
    expect(heightAt(r, [1250, 1250])).toBeNull();
    expect(s.volume(id) / (270 * regionArea(floorFacets({ kind: 'floor', profile: r.profile }).map((f) => f.region)))).toBeCloseTo(1, 4);
    expect(s.probe([0, 0, 5000, 3000], [-20, -100, -200]).twice).toBe(0);
  });
  it('경계를 고치거나 옮기면 점이 따라가고, 바닥 밖의 점은 없어진다', () => {
    const s = setup();
    const id = s.floor(s.l1, rect(0, 0, 4000, 3000));
    s.run('floor.setPoints', { elementId: id, points: [{ at: [4000, 0], z: 10 }, { at: [3500, 1500], z: -30 }, { at: [1000, 1500], z: -10 }], folds: [[1, 2]] });
    s.run('floor.edit', { elementId: id, profile: rect(0, 0, 3000, 3000) });
    expect(s.recipe(id).points).toEqual([{ at: [3000, 0], z: 10 }, { at: [1000, 1500], z: -10 }]);
    expect(s.recipe(id).folds).toBeUndefined();
    s.run('elements.move', { ids: [id], delta: [100, 200] });
    expect(s.recipe(id).points![1]!.at).toEqual([1100, 1700]);
    s.run('floor.setSlope', { elementId: id, slope: { a: [0, 0], b: [1000, 0], za: 0, zb: 10 } });
    expect(s.recipe(id).points).toBeUndefined();
    s.run('elements.move', { ids: [id], delta: [100, 0] });
    expect(s.recipe(id).slope!.a).toEqual([100, 0]);
    expect(validateModel(s.store.doc, s.registry)).toEqual([]);
  });
});

describe('기운 바닥과 벽', () => {
  const z = 3300;
  const house = (s: S) => {
    const low = room(s, s.l1, { topLevelId: s.l2 });
    const up = room(s, s.l2, { height: 2700 });
    const id = s.floor(s.l2, loopToProfile(wallOutlines(s.q(), s.registry, s.l2)[0]!).outer as Point2[]);
    return { low, up, id };
  };
  it('경사 화살표: 콘크리트가 끊기지 않고, 겹치지도 비지도 않는다', () => {
    const s = setup();
    const { id } = house(s);
    s.run('floor.setSlope', { elementId: id, slope: { a: [0, 0], b: [6000, 0], za: 0, zb: -60 } });
    for (const [x, y] of [[0, 2000], [6000, 2000], [3000, 0]] as const) for (let h = z - 500; h < z + 100; h += 9.7) expect(s.at(x, y, h), `${x},${y},${h}`).toEqual(['콘크리트']);
    expect(s.at(5870, 2000, z - 55)).toEqual(['석고보드']); // 벽 마감도 기운 마감면까지 내려온다
    // 외벽 안쪽 전체는 아래층 벽 꼭대기부터 위층 벽까지 빈틈이 없다
    const inWall = (x: number, y: number) => x > -100 && x < 6100 && y > -100 && y < 4100 && !(x > 150 && x < 5850 && y > 150 && y < 3850);
    expect(s.probe([-350, -350, 6350, 4350], [z - 400, z - 330, z - 300, z - 200, z - 121, z - 90, z - 40, z - 5, z + 5, z + 40], inWall)).toEqual({ twice: 0, empty: 0 });
  });
  it('높이 점: 올라가고 내려간 바닥, 칸막이는 기운 슬라브 위에 선다', () => {
    const s = setup();
    const { id } = house(s);
    const wall = s.run('wall.create', { levelId: s.l2, typeId: s.part, lines: [{ a: [3000, 0], b: [3000, 4000] }], height: 2400 }).elementIds[0];
    s.run('floor.setPoints', { elementId: id, points: [{ at: [3000, 2000], z: -50 }, { at: [6100, 4100], z: 40 }] });
    expect(s.at(3000, 2000, z - 48)).toEqual(['석고보드']);
    expect([-52, -168].map((d) => s.at(3000, 2000, z + d))).toEqual([['석고보드'], ['석고보드']]);
    expect(s.at(3000, 2000, z - 172)).toEqual(['콘크리트']);
    const inside = (x: number, y: number) => x > -100 && x < 6100 && y > -100 && y < 4100 && (x < 100 || x > 5900 || y < 100 || y > 3900 || (x > 2951 && x < 3049));
    expect(s.probe([-350, -350, 6350, 4350], [z - 330, z - 200, z - 121, z - 60, z - 5, z + 5, z + 30], (x, y, h) => inside(x, y) && h > z - 230)).toEqual({ twice: 0, empty: 0 });
    expect(s.q().relatedOf('joins', id)).toContain(wall);
  });
  it('벽을 옮기면 경계와 그 위의 점이 함께 간다', () => {
    const s = setup();
    const { id, up, low } = house(s);
    s.run('floor.setPoints', { elementId: id, points: [{ at: [6100, 4100], z: 40 }, { at: [6100, 1000], z: 10 }, { at: [1000, 1000], z: -20 }] });
    s.run('elements.move', { ids: [up[2]!, low[2]!], delta: [500, 0] });
    expect(s.recipe(id).points!.map((p) => p.at)).toEqual([[6600, 4100], [6600, 1000], [1000, 1000]]);
  });
});
