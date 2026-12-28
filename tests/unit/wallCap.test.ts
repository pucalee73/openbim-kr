// 접합을 끈 끝과 윗면의 마감: 벽의 겉은 그대로 꽉 차고, 드러난 면은 긴 면과 같은 재료인가
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { createEmptyModel } from '../../src/model/factory';
import { FloorJoins } from '../../src/model/floorJoin';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { profileArea, profileHoleLoops, profileToLoop, tessellateLoop } from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import type { Point2, WallLine } from '../../src/model/types';

const within = (p: readonly [number, number], poly: readonly Point2[]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, b] = [poly[i]!, poly[j]!];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
};

const inside = (p: readonly [number, number], s: { poly: readonly Point2[]; holes: readonly (readonly Point2[])[] }) => within(p, s.poly) && !s.holes.some((h) => within(p, h));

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
  const type = (name: string, layers: [string, number, string][]) => run('wallType.create', { name, layers: layers.map(([m, thickness, part]) => ({ material: mat(m), thickness, part })) }).typeId as GlobalId;
  const T = {
    ext: type('외', [['벽돌', 90, 'exterior'], ['단열재', 100, 'exterior'], ['콘크리트', 200, 'structure'], ['각상', 31, 'interior'], ['석고보드', 19, 'interior']]),
    inn: type('내', [['석고보드', 19, 'interior'], ['각상', 31, 'interior'], ['콘크리트', 200, 'structure'], ['각상', 31, 'interior'], ['석고보드', 19, 'interior']]),
    part: type('칸', [['석고보드', 19, 'interior'], ['스터드', 65, 'interior'], ['석고보드', 19, 'interior']]),
    bare: type('민', [['콘크리트', 150, 'structure']]),
    one: type('한쪽', [['콘크리트', 200, 'structure'], ['각상', 31, 'interior'], ['석고보드', 19, 'interior']]),
  };
  const levelId = q().levels()[0]!.id;
  const wall = (t: keyof typeof T, line: WallLine, params: object = {}, extra: object = {}): GlobalId => {
    const id = run('wall.create', { levelId, typeId: T[t], lines: [line], locationLine: 'wallCenter', ...extra }).elementIds[0];
    if (Object.keys(params).length) run('params.set', { id, params });
    return id;
  };
  const solids = () =>
    q().all('element').flatMap((el) => FloorJoins.of(q(), registry).shape(el.id)!.solids.map((s) => ({ ...s, id: el.id, name: q().get(s.material!, 'material')!.name, poly: tessellateLoop(profileToLoop(s.profile)) as unknown as Point2[], holes: profileHoleLoops(s.profile).map((h) => tessellateLoop(h) as unknown as Point2[]) })));
  /** 그 점의 재료들 */
  const at = (x: number, y: number, z: number) => solids().filter((s) => s.z0 < z && s.z1 > z && inside([x, y], s)).map((s) => s.name).join('+');
  const volume = () => solids().reduce((n, s) => n + Math.abs(profileArea(s.profile)) * (s.z1 - s.z0), 0);
  return { run, q, T, wall, solids, at, volume, store, levelId };
}
const L: WallLine = { a: [0, 0], b: [3000, 0] };
const both = { noJoinStart: true, noJoinEnd: true };

describe('접합을 끈 끝', () => {
  it('접합이 켜져 있으면 예전 그대로, 끄면 켜 그대로 감아 돈다. 겉의 크기는 그대로', () => {
    const s = setup();
    const id = s.wall('inn', L);
    expect(s.at(2999, 0, 1000)).toBe('콘크리트');
    const v = s.volume();
    s.run('params.set', { id, params: { noJoinEnd: true } });
    expect([s.at(2, 0, 1000), s.at(2990, 0, 1000), s.at(2965, 0, 1000), s.at(2940, 0, 1000)]).toEqual(['콘크리트', '석고보드', '각상', '콘크리트']);
    expect(s.volume()).toBeCloseTo(v, -2);
    // 석고보드와 각상은 양쪽과 끝이 한 덩어리
    expect(s.solids().map((x) => x.name).sort()).toEqual(['각상', '석고보드', '콘크리트']);
    expect(s.at(2999, 149, 1000)).toBe('석고보드');
  });

  it('안팎이 다르면 바깥 마감이 끝을 덮고 안쪽 마감은 그 뒤에서 멈춘다. 뒤집어도 같다', () => {
    for (const flipped of [false, true]) {
      const s = setup();
      const k = flipped ? -1 : 1; // 바깥 = 왼쪽(+y)
      s.wall('ext', L, both, { flipped });
      for (const y of [215, 0, -215]) expect([s.at(5, k * y, 1000), s.at(2995, k * y, 1000)]).toEqual(['벽돌', '벽돌']);
      expect([s.at(140, 0, 1000), s.at(140, k * -215, 1000), s.at(250, 0, 1000)]).toEqual(['단열재', '석고보드', '콘크리트']);
      expect(s.volume()).toBeCloseTo(3000 * 440 * 3000, -3);
    }
  });

  it('칸막이는 스터드가 물러나고, 마감이 없는 벽은 그대로. 한쪽만 마감이면 그 마감의 옆만 막는다', () => {
    const s = setup();
    s.wall('part', L, both);
    expect([s.at(10, 0, 1000), s.at(30, 0, 1000)]).toEqual(['석고보드', '스터드']);
    const b = setup();
    b.wall('bare', L, { ...both, capTop: true });
    expect(b.solids()).toHaveLength(1);
    const o = setup();
    o.wall('one', L, { ...both, capTop: true });
    expect([o.at(5, 100, 1000), o.at(5, -90, 1000), o.at(30, -90, 1000), o.at(1500, -90, 2990), o.at(1500, 100, 2990)]).toEqual(['콘크리트', '석고보드', '각상', '석고보드', '콘크리트']);
    expect(o.volume()).toBeCloseTo(3000 * 250 * 3000, -3);
  });

  it('휜 벽도 겹침 없이 감는다', () => {
    const s = setup();
    s.wall('inn', { a: [0, 0], b: [3000, 0], mid: [1500, 800] });
    const v = s.volume();
    s.run('params.set', { id: s.q().all('element')[0]!.id, params: { ...both, capTop: true } });
    expect(Math.abs(s.volume() / v - 1)).toBeLessThan(0.002);
  });

  it('마감만으로 꽉 차는 짧은 벽은 감지 않는다', () => {
    const s = setup();
    s.wall('ext', { a: [0, 0], b: [300, 0] }, both);
    expect(s.at(5, 0, 1000)).toBe('콘크리트');
  });
});

describe('윗면 마감', () => {
  it('높이는 마감까지이고 구조가 그만큼 내려온다. 모서리에서는 윗면이 옆면과 이어진다', () => {
    const s = setup();
    s.wall('inn', L, { ...both, capTop: true });
    expect([s.at(1500, 0, 2990), s.at(1500, 0, 2960), s.at(1500, 0, 2940)]).toEqual(['석고보드', '각상', '콘크리트']);
    expect([s.at(1500, 125, 2990), s.at(1500, 140, 2960), s.at(30, 0, 2960), s.at(5, 0, 2960)]).toEqual(['석고보드', '석고보드', '각상', '석고보드']);
    expect(s.volume()).toBeCloseTo(3000 * 300 * 3000, -3);
    const e = setup();
    e.wall('ext', L, { capTop: true });
    expect([e.at(1500, 0, 2950), e.at(1500, -215, 2950), e.at(1500, 0, 2850), e.at(1500, -215, 2850), e.at(1500, 0, 2800)]).toEqual(['벽돌', '벽돌', '단열재', '석고보드', '콘크리트']);
  });

  it('모서리로 만난 두 벽과 T자의 윗면도 겹침과 빈틈이 없다', () => {
    const s = setup();
    const ids = [s.wall('inn', { a: [0, 0], b: [0, 3000] }), s.wall('inn', { a: [0, 3000], b: [4000, 3000] }), s.wall('inn', { a: [2000, 3000], b: [2000, 500] })];
    const v = s.volume();
    for (const id of ids) s.run('params.set', { id, params: { capTop: true } });
    expect(s.volume()).toBeCloseTo(v, -4);
    for (const z of [2990, 2960, 1000]) {
      const list = s.solids().filter((x) => x.z0 < z && x.z1 > z);
      for (let x = -147; x < 4000; x += 13.1) for (let y = 503; y < 3150; y += 13.7) expect(list.filter((k) => inside([x, y], k)).length).toBeLessThan(2);
    }
  });

  it('벽을 만들 때 바로 켤 수 있다', () => {
    const s = setup();
    s.run('wall.create', { levelId: s.levelId, typeId: s.T.inn, lines: [L], capTop: true, height: 1200 });
    expect(s.at(1500, 0, 1190)).toBe('석고보드');
  });
});

describe('익스플로드', () => {
  it.each(['inn', 'ext', 'one'] as const)('%s: 나눈 뒤에도 모양이 그대로다', (t) => {
    const s = setup();
    const id = s.wall(t, L, { ...both, capTop: true });
    const pts: [number, number, number][] = [];
    for (const x of [5, 30, 60, 140, 250, 1500, 2860, 2950, 2995]) for (const y of [-215, -190, -140, -115, -90, 0, 90, 115, 140, 215]) for (const z of [1000, 2850, 2940, 2960, 2990]) pts.push([x, y, z]);
    const before = pts.map((p) => s.at(...p));
    const v = s.volume();
    s.run('elements.explode', { ids: [id] });
    expect(s.q().all('element').length).toBeGreaterThan(1);
    expect(pts.map((p) => s.at(...p))).toEqual(before);
    expect(s.volume()).toBeCloseTo(v, -3);
  });
});
