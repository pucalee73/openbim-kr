// 익스플로드: 나눈 직후의 모양이 그대로인가, 조각이 따로 움직이는가
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { regionOf } from '../../src/geometry/clip';
import { level, prismVolume } from '../../src/geometry/prism';
import { packObm, readModel, unpackObm } from '../../src/io/obm';
import { layerGroups } from '../../src/model/explode';
import { createEmptyModel } from '../../src/model/factory';
import { FloorJoins } from '../../src/model/floorJoin';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import type { Element, WallLayer } from '../../src/model/types';
import { isHollow } from '../../src/model/types';
import { WALL_LOCATIONS } from '../../src/model/wall';

type Pt = readonly [number, number];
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
  const l1 = q().levels()[0]!.id;
  const l2 = run('level.create', { elevation: 3300 }).levelId as GlobalId;
  const typeId = (name: string) => q().all('type').find((x) => x.name.startsWith(name))!.id;
  const wall = (t: string, a: Pt, b: Pt, extra: object = {}): GlobalId => run('wall.create', { levelId: l1, typeId: typeId(t), lines: [{ a, b, ...(extra as any).mid ? { mid: (extra as any).mid } : {} }], topLevelId: l2, ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'mid')) }).elementIds[0];
  const floor = (profile: Pt[], extra: object = {}): GlobalId => run('floor.create', { levelId: l2, typeId: typeId('주택'), profiles: [{ profile }], closeSides: false, ...extra }).elementIds[0];
  const els = () => q().all('element') as Element[];
  /** 모든 요소의 조각들 (절대 높이). 요소가 어떻게 나뉘었는지와 상관없이 같은 모양이면 같은 값 */
  const shape = () => {
    const joins = FloorJoins.of(q(), registry);
    const n = (v: number) => (Math.round(v * 20) / 20 || 0).toFixed(2);
    return els().flatMap((el) => {
      const z = q().baseZ(el, registry);
      return joins.shape(el.id)!.solids.map((s) => {
        const r = regionOf(s.profile);
        const lift = (h: readonly number[]) => [h[0]!, h[1]!, h[2]! + z] as const;
        const [x, y] = r.outer.reduce((m, p) => [m[0] + p[0] / r.outer.length, m[1] + p[1] / r.outer.length], [0, 0]) as [number, number];
        const v = prismVolume({ region: r, lo: s.lo ? lift(s.lo) : level(s.z0 + z), hi: s.hi ? lift(s.hi) : level(s.z1 + z) });
        return `${s.part}|${q().get(s.material!, 'material')!.name}|${n(x)},${n(y)}|${n(s.z0 + z)}~${n(s.z1 + z)}|${(v / 1e6).toFixed(1)}|${s.lo ? n(s.lo[0] * 1000) + n(s.lo[1] * 1000) : ''}`;
      });
    }).sort();
  };
  return { registry, store, run, q, l1, l2, typeId, wall, floor, els, shape };
}
type S = ReturnType<typeof setup>;
const EXT = '외벽', INN = '내벽', PART = '칸막이';
const ring = (s: S, o: object = {}, t = EXT) => {
  const c: Pt[] = [[0, 0], [0, 6000], [9000, 6000], [9000, 0]];
  return c.map((p, i) => s.wall(t, p, c[(i + 1) % 4]!, o));
};

const CASES: Record<string, (s: S) => void> = {
  '외벽 고리': (s) => void ring(s),
  ...Object.fromEntries(WALL_LOCATIONS.map((locationLine) => [`위치선 ${locationLine}`, (s: S) => void ring(s, { locationLine })])),
  '뒤집은 외벽': (s) => {
    s.wall(EXT, [0, 0], [6000, 0], { flipped: true });
    s.wall(EXT, [6000, 0], [6000, 5000], { flipped: true });
  },
  'T자·십자, 내벽과 칸막이': (s) => {
    ring(s);
    s.wall(INN, [4000, 0], [4000, 6000]);
    s.wall(PART, [0, 3000], [4000, 3000]);
    s.wall(PART, [4000, 2000], [9000, 2000]);
    s.wall(PART, [6500, 0], [6500, 6000]);
  },
  '비스듬한 모서리와 호': (s) => {
    s.wall(EXT, [0, 0], [3000, 5000]);
    s.wall(EXT, [3000, 5000], [9000, 4000]);
    s.wall(EXT, [9000, 4000], [9000, -2000], { mid: [11000, 1000] });
    s.wall(INN, [3000, 5000], [2500, 9000]);
  },
  '높이가 다른 벽': (s) => {
    s.wall(EXT, [0, 0], [0, 5000]);
    s.wall(EXT, [0, 5000], [6000, 5000], { topOffset: -800 });
    s.wall(INN, [3000, 5000], [3000, 0], { baseOffset: 400 });
  },
  '한쪽 끝의 접합을 끔': (s) => {
    const [a] = ring(s);
    s.run('params.set', { id: a, params: { noJoinEnd: true } });
  },
  '두 층과 바닥': (s) => {
    ring(s);
    s.wall(INN, [4000, 0], [4000, 6000]);
    s.wall(PART, [0, 3000], [4000, 3000]);
    s.floor([[-100, -100], [9100, -100], [9100, 6100], [-100, 6100]]);
    const up = { levelId: s.l2, topLevelId: undefined, height: 3000 };
    const top = (t: string, a: Pt, b: Pt) => s.run('wall.create', { levelId: up.levelId, typeId: s.typeId(t), lines: [{ a, b }], height: up.height });
    ([[[0, 0], [0, 6000]], [[0, 6000], [9000, 6000]], [[9000, 6000], [9000, 0]], [[9000, 0], [0, 0]]] as [Pt, Pt][]).forEach(([a, b]) => top(EXT, a, b));
    top(PART, [5000, 0], [5000, 6000]);
  },
  '기운 바닥': (s) => {
    CASES['두 층과 바닥']!(s);
    const f = s.els().find((e) => e.recipe.kind === 'floor')!.id;
    s.run('floor.setSlope', { elementId: f, slope: { a: [0, 0], b: [9000, 0], za: 0, zb: -90 } });
  },
  '몰탈 두께로 받는 경사': (s) => {
    CASES['두 층과 바닥']!(s);
    const f = s.els().find((e) => e.recipe.kind === 'floor')!.id;
    const type = s.q().typeOf(f)!;
    s.run('floorType.edit', { typeId: type.id, layers: type.layers!.map((l, i) => (i === 1 ? { ...l, variable: true } : l)) });
    s.run('floor.setPoints', { elementId: f, points: [{ at: [3000, 2000], z: -30 }] });
  },
};

/** 두께가 변하는 층 아래의 평평한 레이어는 나누면 한 덩어리가 된다: 조각 수와 상관없이 부피의 합으로 */
const FLAT = ['콘크리트|', '경량기포|'];
const slabbed = (list: string[]) => {
  const flat = (x: string) => FLAT.some((m) => x.includes(m)) && /\|(3030.00~3180.00|3180.00~3240.00)\|/.test(x);
  return [...list.filter((x) => !flat(x)), ...FLAT.map((m) => list.filter((x) => flat(x) && x.includes(m)).reduce((n, x) => n + Number(x.split('|')[4]), 0).toFixed(0))];
};

describe('나눈 직후의 모양', () => {
  for (const [name, build] of Object.entries(CASES)) {
    it(name, () => {
      const s = setup();
      build(s);
      const ids = s.els().map((e) => e.id);
      const before = slabbed(s.shape());
      expect(before.length).toBeGreaterThan(0);
      // 하나만 나눠도, 하나씩 다 나눠도 같다
      for (const id of ids) {
        s.run('elements.explode', { ids: [id] });
        expect(slabbed(s.shape()), `${s.els().length}개째`).toEqual(before);
      }
      // 한 번에 다 나눠도 같다
      for (const _ of ids) s.store.undo();
      expect(s.els()).toHaveLength(ids.length);
      const { elementIds } = s.run('elements.explode', { ids });
      expect(slabbed(s.shape())).toEqual(before);
      expect(s.els().every((e) => s.q().typeOf(e.id)!.layers!.length)).toBe(true);
      // 한 번 더: 레이어마다
      const more = elementIds.filter((id: GlobalId) => s.q().typeOf(id)!.layers!.filter((l) => !isHollow(l)).length > 1);
      s.run('elements.explode', { ids: more });
      expect(slabbed(s.shape())).toEqual(before);
    });
  }
});

describe('나눈 뒤', () => {
  const byPart = (s: S, ids: GlobalId[]) => Object.fromEntries(ids.map((id) => [s.q().typeOf(id)!.layers!.find((l) => !isHollow(l))!.part, id])) as Record<string, GlobalId>;
  const line = (s: S, id: GlobalId) => (s.q().get(id, 'element') as any).recipe.line;

  it('조각을 모두 옮기면 나누기 전에 옮긴 것과 같다: 붙은 벽과 바닥 경계가 따라온다', () => {
    const move = (first: boolean) => {
      const s = setup();
      const w = ring(s);
      s.wall(PART, [0, 3000], [9000, 3000]);
      const inn = s.wall(INN, [4000, 0], [4000, 6000]);
      s.floor([[-100, -100], [9100, -100], [9100, 6100], [-100, 6100]]);
      if (first) {
        s.run('elements.move', { ids: [w[2]], delta: [700, 0] });
        s.run('elements.move', { ids: [inn], delta: [-300, 0] });
      }
      const parts = s.run('elements.explode', { ids: s.els().map((e) => e.id) }).elementIds as GlobalId[];
      if (!first) {
        const mates = (id: GlobalId) => parts.filter((x) => JSON.stringify(line(s, x)) === JSON.stringify(line(s, id)));
        s.run('elements.move', { ids: mates(w[2]!), delta: [700, 0] });
        s.run('elements.move', { ids: mates(inn), delta: [-300, 0] });
      }
      return s.shape();
    };
    expect(move(false)).toEqual(move(true));
  });

  it('한 조각만 옮기면 그것만 움직인다. 남은 조각의 선과 바닥 경계는 그대로', () => {
    const s = setup();
    const w = ring(s);
    const f = s.floor([[-100, -100], [9100, -100], [9100, 6100], [-100, 6100]]);
    const { elementIds } = s.run('elements.explode', { ids: [w[0], w[1]] });
    const a = byPart(s, elementIds.slice(0, 3));
    expect(a.structure).toBe(w[0]);
    const rest = () => s.els().filter((e) => e.id !== a.exterior).map((e) => e.recipe);
    const before = rest();
    s.run('elements.move', { ids: [a.exterior], delta: [-200, 0] });
    expect(rest()).toEqual(before);
    expect(line(s, a.exterior!).a[0]).toBe(-200);
    expect((s.q().get(f, 'element') as any).recipe.profile.outer).toContainEqual([-100, -100]);
    // 구조끼리의 모서리는 그대로 닫혀 있다
    const core = s.shape().filter((x) => x.startsWith('structure|콘크리트|') && x.includes('0.00~3030.00'));
    s.store.undo();
    expect(s.shape().filter((x) => x.startsWith('structure|콘크리트|') && x.includes('0.00~3030.00'))).toEqual(core);
    // 구조만 옮기면 바닥 경계는 구조를 따라간다
    s.run('elements.move', { ids: [a.structure], delta: [-50, 0] });
    expect((s.q().get(f, 'element') as any).recipe.profile.outer).toContainEqual([-150, -100]);
  });

  it('벽돌을 조금 밀면 모서리가 새 자리에서 다시 맞물리고, 멀리 옮기면 떨어진다', () => {
    const s = setup();
    const w = ring(s);
    const { elementIds: e } = s.run('elements.explode', { ids: w });
    const brick = (id: GlobalId) => FloorJoins.of(s.q(), s.registry).shape(id)!.solids[0]!.profile.outer.map((p) => p.map((v) => Math.round(v)));
    s.run('elements.move', { ids: [e[0]], delta: [-50, 0] });
    expect(brick(e[0])).toEqual(expect.arrayContaining([[-370, -320], [-370, 6320]]));
    expect(brick(e[3])).toEqual(expect.arrayContaining([[-370, 6320], [-280, 6230]]));
    s.run('elements.move', { ids: [e[0]], delta: [50, 0] });
    expect(brick(e[0])).toEqual(expect.arrayContaining([[-320, -320], [-320, 6320]]));
    s.run('elements.move', { ids: [e[0]], delta: [-600, 0] });
    expect(brick(e[0])).toEqual(expect.arrayContaining([[-920, 0], [-920, 6000]]));
  });

  it('모서리를 이루는 외부마감 둘을 함께 옮기면 둘 사이의 모서리는 유지된다', () => {
    const s = setup();
    const w = ring(s);
    const { elementIds } = s.run('elements.explode', { ids: w });
    const ext = elementIds.filter((id: GlobalId) => byPart(s, [id]).exterior) as GlobalId[];
    const brick = () => FloorJoins.of(s.q(), s.registry).shape(ext[0]!)!.solids[0]!.profile.outer;
    const before = brick();
    s.run('elements.move', { ids: ext, delta: [20000, 300] });
    const moved = brick();
    moved.forEach((p, i) => expect([p[0] - before[i]![0], p[1] - before[i]![1]].map((v) => Math.round(v * 100) / 100)).toEqual([20000, 300]));
  });

  it('조각을 지워도 나머지는 맞물린 채로, 구조를 지워도 깨지지 않는다', () => {
    const s = setup();
    CASES['T자·십자, 내벽과 칸막이']!(s);
    const parts = s.run('elements.explode', { ids: s.els().map((e) => e.id) }).elementIds as GlobalId[];
    const of = (part: string) => s.shape().filter((x) => x.startsWith(part));
    const core = of('structure');
    s.run('elements.delete', { ids: parts.filter((id) => byPart(s, [id]).exterior) });
    expect(of('structure')).toEqual(core);
    const inner = of('interior');
    s.run('elements.delete', { ids: parts.filter((id) => s.q().get(id, 'element') && byPart(s, [id]).structure) });
    const sum = (l: string[]) => l.reduce((n, x) => n + Number(x.split('|')[4]), 0);
    expect(Math.abs(sum(of('interior')) / sum(inner) - 1)).toBeLessThan(0.05);
  });

  it('바닥: 원래 id는 슬라브로 남고 윗면이 내려간다. 마감만 지울 수 있다', () => {
    const s = setup();
    const f = s.floor([[0, 0], [4000, 0], [4000, 3000], [0, 3000]]);
    const { elementIds } = s.run('elements.explode', { ids: [f] });
    expect(elementIds[1]).toBe(f);
    expect((s.q().get(f, 'element') as Element).params.baseOffset).toBe(-120);
    expect(s.q().typeOf(f)!.name).toBe('콘크리트 슬라브 150'); // 레이어가 같은 유형을 다시 쓴다
    expect(s.q().typeOf(elementIds[0])!.name).toBe('내부마감 - 지정마루 10 + 시멘트몰탈(온수난방) 50 + 경량기포 60');
    s.run('elements.delete', { ids: [elementIds[0]] });
    expect(s.shape()).toHaveLength(1);
  });

  it('같은 유형의 벽들은 조각 유형도 함께 쓴다. 일람 번호는 구조에만', () => {
    const s = setup();
    const w = ring(s);
    s.run('params.set', { id: w[0], params: { mark: 'W1' } });
    const n = s.q().all('type').length;
    const { elementIds } = s.run('elements.explode', { ids: w });
    expect(elementIds).toHaveLength(12);
    expect(s.q().all('type').length).toBe(n + 3);
    expect(s.els().filter((e) => e.params.mark === 'W1').map((e) => e.id)).toEqual([w[0]]);
  });

  it('위치선을 바꾸면 선이 조각 안으로 들어오고 조각은 제자리', () => {
    const s = setup();
    const [, , a] = ring(s);
    const ids = s.run('elements.explode', { ids: s.els().map((e) => e.id) }).elementIds;
    const ext = ids[ids.indexOf(a) - 1]!;
    const before = s.shape();
    s.run('wall.edit', { elementId: ext, locationLine: 'finishExterior' });
    expect(s.shape()).toEqual(before);
    expect(line(s, ext).a).toEqual([9320, 6000]);
    expect((s.q().get(ext, 'element') as Element).params).toMatchObject({ lineOffset: 0 });
  });

  it('저장했다 열어도 그대로, 실행 취소는 한 번', async () => {
    const s = setup();
    CASES['두 층과 바닥']!(s);
    const doc = JSON.stringify(s.q().doc);
    const ids = s.els().map((e) => e.id);
    s.run('elements.explode', { ids });
    const shape = s.shape();
    const back = new ModelStore(readModel(JSON.parse(JSON.stringify(await unpackObm(await packObm(s.q().doc, 't', new Date()))))), s.registry);
    const joins = FloorJoins.of(back.query(), s.registry);
    expect(back.query().all('element').flatMap((e) => joins.shape(e.id)!.solids).length).toBe(shape.length);
    s.store.undo();
    expect(JSON.parse(JSON.stringify(s.q().doc))).toEqual(JSON.parse(doc));
  });

  it('벽 400개도 금방 나눈다', () => {
    const s = setup();
    const lines = Array.from({ length: 100 }, (_, i) => [(i % 10) * 9000, Math.floor(i / 10) * 7000]).flatMap(([x, y]) => {
      const c = [[0, 0], [0, 5000], [8000, 5000], [8000, 0]].map((p) => [p[0]! + x!, p[1]! + y!]);
      return c.map((a, k) => ({ a, b: c[(k + 1) % 4] }));
    });
    const { elementIds } = s.run('wall.create', { levelId: s.l1, typeId: s.typeId(EXT), lines });
    const t = performance.now();
    s.run('elements.explode', { ids: elementIds });
    expect(performance.now() - t).toBeLessThan(2500);
    expect(s.els()).toHaveLength(1200);
  });

  it('벽과 바닥이 아니거나 나눌 것이 없으면 거부', () => {
    const s = setup();
    const slab = s.run('floor.create', { levelId: s.l1, typeId: s.typeId('콘크리트 슬라브'), profiles: [{ profile: [[0, 0], [1000, 0], [1000, 1000]] }] }).elementIds;
    const box = s.run('extrusion.create', { levelId: s.l1, profile: [[0, 0], [1000, 0], [1000, 1000]], height: 100 }).elementId;
    expect(() => s.run('elements.explode', { ids: slab })).toThrow('explode.single');
    expect(() => s.run('elements.explode', { ids: [box] })).toThrow('explode.notLayered');
  });
});

it('레이어 묶음: 빈 자리는 이웃과 함께', () => {
  const L = (s: string): WallLayer[] => [...s].map((c) => ({ thickness: 10, part: { s: 'structure', i: 'interior', e: 'exterior', n: 'none' }[c.toLowerCase()] as WallLayer['part'], ...(c !== c.toLowerCase() ? { gap: true as const } : {}) }));
  expect(layerGroups(L('eEesIii'))).toEqual([[0, 3], [3, 4], [4, 7]]);
  expect(layerGroups(L('iiIsIii'))).toEqual([[0, 3], [3, 4], [4, 7]]);
  expect(layerGroups(L('iiIii'))).toEqual([[0, 1], [1, 3], [3, 4], [4, 5]]);
  expect(layerGroups(L('sNe'))).toEqual([[0, 2], [2, 3]]);
  expect(layerGroups(L('Ii'))).toEqual([[0, 2]]);
  expect(layerGroups(L('s'))).toEqual([[0, 1]]);
});
