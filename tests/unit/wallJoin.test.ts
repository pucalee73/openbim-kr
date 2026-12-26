// 벽 접합: 겹침·틈 없이 맞물리는가 (점을 찍어 센다), 관계가 자동으로 맞는가
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { readModel } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { profileArea, profileToLoop, tessellateLoop } from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import type { Point2, WallLine } from '../../src/model/types';
import { WallJoins } from '../../src/model/wallJoin';

type Pt = readonly [number, number];
const line = (a: Pt, b: Pt, mid?: Pt): WallLine => ({ a, b, ...(mid ? { mid } : {}) });
const inside = (p: Pt, poly: readonly Point2[]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, b] = [poly[i]!, poly[j]!];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
};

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
  // 빈 자리가 없는 유형들: 벽이 있어야 할 곳은 어디든 꼭 한 번 덮여야 한다
  const type = (name: string, layers: [string, number, string][]) => run('wallType.create', { name, layers: layers.map(([m, thickness, part]) => ({ material: mat(m), thickness, part })) }).typeId as GlobalId;
  const T = {
    ext: type('외', [['벽돌', 90, 'exterior'], ['단열재', 130, 'exterior'], ['콘크리트', 200, 'structure'], ['각상', 31, 'interior'], ['석고보드', 19, 'interior']]),
    inn: type('내', [['석고보드', 19, 'interior'], ['각상', 31, 'interior'], ['콘크리트', 200, 'structure'], ['각상', 31, 'interior'], ['석고보드', 19, 'interior']]),
    bare: type('민', [['콘크리트', 150, 'structure']]),
    part: type('칸', [['석고보드', 19, 'interior'], ['스터드', 65, 'interior'], ['석고보드', 19, 'interior']]),
  };
  const levelId = q().levels()[0]!.id;
  const wall = (t: keyof typeof T, l: WallLine, extra: object = {}): GlobalId => run('wall.create', { levelId, typeId: T[t], lines: [l], ...extra }).elementIds[0];
  const joins = () => WallJoins.of(q(), registry);
  const solids = (z = 1000) =>
    q().all('element').flatMap((el) => joins().shape(el.id)!.solids.filter((s) => s.z0 < z && s.z1 > z).map((s) => ({ id: el.id, part: s.part, material: q().get(s.material!, 'material')!.name, poly: tessellateLoop(profileToLoop(s.profile)), area: Math.abs(profileArea(s.profile)) })));
  /** 겹친 점과, holes에 걸리지 않는데 빈 점의 수 */
  const probe = (box: readonly [number, number, number, number], want: (p: Pt) => boolean, z?: number) => {
    const all = solids(z);
    let [twice, empty, extra] = [0, 0, 0];
    for (let x = box[0] + 3.37; x < box[2]; x += 7.13) {
      for (let y = box[1] + 2.91; y < box[3]; y += 7.31) {
        const n = all.filter((s) => inside([x, y], s.poly)).length;
        if (n > 1) twice++;
        if (want([x, y]) && !n) empty++;
        if (!want([x, y]) && n) extra++;
      }
    }
    return { twice, empty, extra };
  };
  const relations = () => q().all('relation').filter((r) => r.relType === 'joins').length;
  const area = (part?: string, id?: GlobalId, z?: number) => solids(z).filter((s) => (!part || s.part === part) && (!id || s.id === id)).reduce((n, s) => n + s.area, 0);
  return { registry, store, ex, run, q, T, wall, joins, solids, probe, relations, area, levelId };
}
const OK = { twice: 0, empty: 0, extra: 0 };
const band = (x0: number, y0: number, x1: number, y1: number) => ([x, y]: Pt) => x > x0 && x < x1 && y > y0 && y < y1;

describe('모서리', () => {
  it('외벽 네 개: 층마다 닫힌 고리', () => {
    const s = setup();
    const c: Pt[] = [[0, 0], [0, 4000], [6000, 4000], [6000, 0]]; // 시계 방향: 바깥이 밖
    c.forEach((p, i) => s.wall('ext', line(p, c[(i + 1) % 4]!)));
    expect(s.relations()).toBe(4);
    const [outer, inner] = [band(-320, -320, 6320, 4320), band(150, 150, 5850, 3850)];
    expect(s.probe([-400, -400, 6400, 4400], (p) => outer(p) && !inner(p))).toEqual(OK);
    const ring = (a: number, b: number) => (6000 + 2 * a) * (4000 + 2 * a) - (6000 + 2 * b) * (4000 + 2 * b);
    const of = (m: string) => s.solids().filter((x) => x.material === m).reduce((n, x) => n + x.area, 0);
    expect([of('벽돌'), of('단열재'), of('콘크리트'), of('각상'), of('석고보드')].map(Math.round)).toEqual([ring(320, 230), ring(230, 100), ring(100, -100), ring(-100, -131), ring(-131, -150)]);
  });

  it('어느 쪽으로 그려도, 벽 순서가 섞여도 같다. 비스듬한 각도 겹치지 않는다', () => {
    const area = (flip: boolean) => {
      const s = setup();
      s.wall('ext', line([0, 0], [0, 4000]));
      if (flip) s.wall('ext', line([5000, 4000], [0, 4000]), { flipped: true });
      else s.wall('ext', line([0, 4000], [5000, 4000]));
      return s.area();
    };
    expect(area(true)).toBeCloseTo(area(false), 3);
    for (const deg of [30, 60, 120, 150, 210, 250, 300]) {
      const s = setup();
      const a = (deg * Math.PI) / 180;
      s.wall('ext', line([3000, 0], [0, 0]));
      s.wall('ext', line([0, 0], [3000 * Math.cos(a), 3000 * Math.sin(a)]));
      expect(s.probe([-900, -900, 900, 900], () => true).twice, `${deg}°`).toBe(0);
      const mitred = s.solids().filter((x) => x.poly.length !== 4 || Math.abs(x.area) > 0).length;
      expect(mitred).toBe(10);
      expect(s.joins().shape(s.q().all('element')[0]!.id)!.seams).toHaveLength(5);
    }
  });

  it('유형이 다른 모서리: 외벽과 내벽, 외벽과 노출콘크리트, 칸막이끼리', () => {
    for (const [a, b] of [['ext', 'inn'], ['inn', 'ext'], ['ext', 'bare'], ['bare', 'inn'], ['part', 'part'], ['part', 'bare'], ['ext', 'part']] as const) {
      const s = setup();
      s.wall(a, line([0, 0], [0, 3000]));
      s.wall(b, line([0, 3000], [3000, 3000]));
      expect(s.relations()).toBe(1);
      const r = s.probe([-600, 2000, 1000, 3600], () => true);
      expect(r.twice, `${a}-${b}`).toBe(0);
      // 구조끼리는 빈틈없이: 두 구조의 바깥 모서리까지
      if (a !== 'part' && b !== 'part') {
        const half = { ext: 100, inn: 100, bare: 75 };
        const st = s.solids().filter((x) => x.part === 'structure');
        for (const p of [[-half[a] + 5, 3000 + half[b] - 5], [half[a] - 5, 3000 - half[b] + 5], [0, 3000]] as Pt[]) expect(st.filter((x) => inside(p, x.poly) || inside([p[0] + 0.5, p[1] + 0.3], x.poly)).length, `${a}-${b} ${p}`).toBeGreaterThan(0);
      }
    }
  });

  it('곧게 이은 벽: 이음선은 있어도 겹침·틈이 없고 넓이는 하나로 그린 것과 같다', () => {
    const s = setup();
    s.wall('ext', line([0, 0], [2000, 0]));
    s.wall('ext', line([2000, 0], [5000, 0]));
    expect(s.area()).toBeCloseTo(470 * 5000, 3);
    expect(s.probe([1500, -400, 2500, 500], band(-1, -150, 9999, 320))).toEqual(OK);
    expect(s.joins().shape(s.q().all('element')[0]!.id)!.seams.every((x) => x.flat)).toBe(true);
  });

  it('호와 직선, 호와 호', () => {
    const s = setup();
    s.wall('ext', line([0, 0], [4000, 0], [2000, 2000]));
    s.wall('ext', line([4000, 0], [4000, -3000])); // 접선으로 이어짐
    s.wall('ext', line([0, -3000], [0, 0]));
    s.wall('ext', line([4000, -3000], [0, -3000], [2000, -3800]));
    expect(s.relations()).toBe(4);
    expect(s.probe([-500, -4500, 4500, 2500], () => true).twice).toBeLessThan(5); // 호를 나눈 다각형의 오차
    expect(s.solids()).toHaveLength(20);
  });
});

describe('T자와 십자', () => {
  it('내벽이 외벽에: 외벽 구조는 이어지고 안쪽 마감은 내벽 마감과 맞물린다', () => {
    const s = setup();
    const ext = s.wall('ext', line([0, 0], [6000, 0])); // 위가 바깥
    const inn = s.wall('inn', line([3000, -3000], [3000, 0]));
    expect(s.relations()).toBe(1);
    const [e, i] = [band(0, -150, 6000, 320), band(2850, -3000, 3150, -100)];
    expect(s.probe([2000, -1500, 4000, 500], (p) => e(p) || i(p))).toEqual(OK);
    // 외벽: 바깥 마감과 구조는 한 조각, 안쪽 마감은 둘로
    expect(s.solids().filter((x) => x.id === ext).map((x) => x.material).sort()).toEqual(['각상', '각상', '단열재', '벽돌', '석고보드', '석고보드', '콘크리트']);
    expect(s.area('structure', ext)).toBeCloseTo(200 * 6000, 3);
    expect(s.area('structure', inn)).toBeCloseTo(200 * 2900, 3);
    // 석고보드가 안쪽 모서리에서 만난다
    const board = s.solids().filter((x) => x.material === '석고보드' && inside([2845, -140], x.poly));
    expect(board).toHaveLength(1);
  });

  it('칸막이는 마감면에서 멈추고 상대 벽은 그대로. 면까지만 그린 것도 붙는다', () => {
    for (const end of [0, -100, -150]) {
      const s = setup();
      const inn = s.wall('inn', line([0, 0], [6000, 0]));
      const part = s.wall('part', line([3000, -3000], [3000, end]));
      expect(s.solids().filter((x) => x.id === inn)).toHaveLength(5);
      expect(s.area(undefined, part)).toBeCloseTo(103 * 2850, 2);
      expect(s.probe([2500, -600, 3500, 300], (p) => band(0, -150, 6000, 150)(p) || band(2948.5, -3000, 3051.5, -100)(p))).toEqual(OK);
    }
  });

  it('비스듬한 T자, 마주 보는 T자, 십자, 네 벽이 한 점에', () => {
    const cases: [string, WallLine[]][] = [
      ['비스듬', [line([0, 0], [6000, 0]), line([1500, -2500], [3000, 0])]],
      ['마주', [line([0, 0], [6000, 0]), line([3000, -2500], [3000, 0]), line([3000, 0], [3000, 2500])]],
      ['십자', [line([0, 0], [6000, 0]), line([3000, -2500], [3000, 2500])]],
      ['네 끝', [line([3000, 0], [6000, 0]), line([3000, 0], [0, 0]), line([3000, -2500], [3000, 0]), line([3000, 0], [3000, 2500])]],
    ];
    for (const type of ['inn', 'bare', 'part'] as const) {
      for (const [name, ls] of cases) {
        const s = setup();
        for (const l of ls) s.wall(type, l);
        const w = { inn: 150, bare: 75, part: 51.5 }[type];
        const [h, v] = [band(0, -w, 6000, w), band(3000 - w, name === '십자' || name === '네 끝' || name === '마주' ? -2500 : 9e9, 3000 + w, 2500)];
        const r = s.probe([2200, -900, 3800, 900], (p) => h(p) || v(p));
        expect(name === '비스듬' ? { ...r, extra: 0 } : r, `${type} ${name}`).toEqual(OK);
      }
    }
  });

  it('세 벽이 한 점에서 (T자를 끝끼리 그린 것)도 T자와 같다', () => {
    const s = setup();
    s.wall('ext', line([0, 0], [3000, 0]));
    s.wall('ext', line([3000, 0], [6000, 0]));
    s.wall('inn', line([3000, -3000], [3000, 0]));
    expect(s.relations()).toBe(3);
    expect(s.probe([2000, -1500, 4000, 500], (p) => band(0, -150, 6000, 320)(p) || band(2850, -3000, 3150, -100)(p))).toEqual(OK);
  });

  it('높이가 다르면 만나는 높이만', () => {
    const s = setup();
    const ext = s.wall('ext', line([0, 0], [6000, 0]), { height: 3000 });
    s.wall('inn', line([3000, -3000], [3000, 0]), { height: 2000 });
    const inner = (z: number) => s.solids(z).filter((x) => x.id === ext && x.material === '석고보드').length;
    expect([inner(1000), inner(2500)]).toEqual([2, 1]);
    // 구조처럼 달라지지 않는 층은 위아래로 나뉘지 않는다
    expect(s.joins().shape(ext)!.solids.filter((x) => x.part === 'structure').map((x) => [x.z0, x.z1])).toEqual([[0, 3000]]);
    expect(s.probe([2000, -1500, 4000, 500], band(0, -150, 6000, 320), 2500)).toEqual(OK);
  });
});

describe('관계', () => {
  it('옮기면 끊기고 돌아오면 이어진다. 상대 벽도 다시 그린다. 지우면 함께, 실행 취소 1단계', () => {
    const s = setup();
    const a = s.wall('ext', line([0, 0], [0, 4000]));
    const b = s.wall('ext', line([0, 4000], [5000, 4000]));
    let hit = new Set<string>();
    s.store.subscribe((e) => (hit = e.affected.regenerate as Set<string>));
    s.run('elements.move', { ids: [b], delta: [0, 1000], detach: true });
    expect([s.relations(), hit.has(a)]).toEqual([0, true]);
    s.store.undo();
    expect([s.relations(), hit.has(a)]).toEqual([1, true]);
    s.run('params.set', { id: b, params: { noJoinStart: true } });
    expect(s.relations()).toBe(0);
    s.run('params.set', { id: b, params: { noJoinStart: null } });
    expect(s.relations()).toBe(1);
    s.run('elements.delete', { ids: [b] });
    expect([s.relations(), hit.has(a)]).toEqual([0, true]);
  });

  it('위아래 층의 벽은 잇지 않고, 유형을 바꾸면 모서리가 따라간다. 재생하면 같은 결과', () => {
    const s = setup();
    const up = s.run('level.create', { elevation: 3000 }).levelId;
    s.wall('ext', line([0, 0], [0, 4000]));
    s.run('wall.create', { levelId: up, typeId: s.T.ext, lines: [line([0, 4000], [5000, 4000])] });
    expect(s.relations()).toBe(0);
    const s2 = setup();
    const a = s2.wall('ext', line([0, 0], [0, 4000]));
    const before = s2.store.doc;
    const r = s2.ex.execute<any>({ command: 'wall.create', args: { levelId: s2.levelId, typeId: s2.T.ext, lines: [line([0, 4000], [5000, 4000])] } });
    const after = s2.store.doc;
    s2.store.reset(before);
    expect(s2.ex.replay((r as any).change.command).ok).toBe(true);
    expect(s2.store.doc.entities).toEqual(after.entities);
    s2.run('wall.setType', { ids: [a], typeId: s2.T.bare });
    expect(s2.probe([-600, 3000, 1000, 4600], () => true).twice).toBe(0);
  });

  it('버전 6 문서를 열면 만나 있던 벽들이 이어진다', () => {
    const s = setup();
    s.wall('ext', line([0, 0], [0, 4000]));
    s.wall('ext', line([0, 4000], [5000, 4000]));
    const old = { ...s.store.doc, version: 6, entities: Object.fromEntries(Object.entries(s.store.doc.entities).filter(([, e]) => !(e.kind === 'relation' && e.relType === 'joins'))) };
    const doc = readModel(old);
    expect(Object.values(doc.entities).filter((e) => e.kind === 'relation' && e.relType === 'joins')).toHaveLength(1);
  });

  it('벽 1,500개에서 하나 옮기기가 느려지지 않는다', () => {
    const s = setup();
    const lines: WallLine[] = [];
    for (let i = 0; i < 25; i++) for (let j = 0; j < 30; j++) lines.push(line([i * 5000, j * 5000], [i * 5000 + 5000, j * 5000]), line([i * 5000, j * 5000], [i * 5000, j * 5000 + 5000]));
    const ids = s.run('wall.create', { levelId: s.levelId, typeId: s.T.inn, lines }).elementIds;
    const t0 = performance.now();
    s.run('elements.move', { ids: [ids[700]], delta: [0, 300] });
    const t1 = performance.now();
    for (const id of ids) s.joins().shape(id);
    console.log(`이동 ${Math.round(t1 - t0)} ms, 전체 모서리 ${Math.round(performance.now() - t1)} ms`);
    expect(t1 - t0).toBeLessThan(2500);
  }, 60_000);
});

describe('옮길 때 따라오기', () => {
  const ends = (s: ReturnType<typeof setup>, id: GlobalId) => { const l = (s.q().get(id, 'element') as any).recipe.line; return [l.a, l.b]; };
  const room = () => {
    const s = setup();
    const c: Pt[] = [[0, 0], [0, 4000], [6000, 4000], [6000, 0]];
    const [left, top, right, bottom] = c.map((p, i) => s.wall('ext', line(p, c[(i + 1) % 4]!))) as [GlobalId, GlobalId, GlobalId, GlobalId];
    return { s, left, top, right, bottom };
  };

  it('방의 한 벽을 밀면 옆 벽이 늘고 모서리가 그대로 맞물린다. 실행 취소 1단계', () => {
    const { s, left, top, right, bottom } = room();
    s.run('elements.move', { ids: [top], delta: [0, 1000] });
    expect(ends(s, left)).toEqual([[0, 0], [0, 5000]]);
    expect(ends(s, right)).toEqual([[6000, 5000], [6000, 0]]);
    expect(ends(s, bottom)).toEqual([[6000, 0], [0, 0]]);
    expect(s.relations()).toBe(4);
    expect(s.probe([-400, -400, 6400, 5400], (p) => band(-320, -320, 6320, 5320)(p) && !band(150, 150, 5850, 4850)(p))).toEqual(OK);
    s.store.undo();
    expect(ends(s, left)).toEqual([[0, 0], [0, 4000]]);
    // 비스듬히 옮겨도 직각을 지킨다
    s.run('elements.move', { ids: [top], delta: [300, 1000] });
    expect(ends(s, top)).toEqual([[0, 5000], [6000, 5000]]);
    // 두 벽을 함께: 방 전체가 늘어난다
    s.run('elements.move', { ids: [right, top], delta: [500, 0] });
    expect([ends(s, top)[1], ends(s, bottom)[0]]).toEqual([[6500, 5000], [6500, 0]]);
    expect(s.relations()).toBe(4);
  });

  it('길이 방향: 양 끝이 붙었으면 알리고, 분리하면 움직인다. 한쪽만 붙었으면 다른 끝만', () => {
    const { s, top } = room();
    expect(() => s.run('elements.move', { ids: [top], delta: [500, 0] })).toThrow(/move.held/);
    s.run('elements.move', { ids: [top], delta: [500, 0], detach: true });
    expect(ends(s, top)).toEqual([[500, 4000], [6500, 4000]]);
    const s2 = setup();
    s2.wall('ext', line([0, 0], [0, 4000]));
    const b = s2.wall('ext', line([0, 4000], [5000, 4000]));
    s2.run('elements.move', { ids: [b], delta: [700, 0] });
    expect(ends(s2, b)).toEqual([[0, 4000], [5700, 4000]]);
  });

  it('T자: 칸막이는 두 벽 사이에서 미끄러지고, 벽을 밀면 칸막이가 따라 늘어난다', () => {
    const { s, top, bottom } = room();
    const p = s.wall('part', line([2000, 150], [2000, 3850])); // 면까지만 그린 칸막이
    s.run('elements.move', { ids: [p], delta: [1500, 0] });
    expect(ends(s, p)).toEqual([[3500, 150], [3500, 3850]]);
    s.run('elements.move', { ids: [top], delta: [0, -500] });
    expect(ends(s, p)).toEqual([[3500, 150], [3500, 3350]]);
    expect(s.relations()).toBe(6);
    s.run('elements.move', { ids: [bottom], delta: [0, -500] });
    expect(ends(s, p)).toEqual([[3500, -350], [3500, 3350]]);
    expect(s.probe([3000, -600, 4000, 3600], () => true).twice).toBe(0);
  });

  it('나눠 그린 벽에 붙은 T자, 비스듬한 벽, 한 줄로 이어진 벽', () => {
    const s = setup();
    const a = s.wall('inn', line([0, 0], [3000, 0]));
    const b = s.wall('inn', line([3000, 0], [6000, 0]));
    const t = s.wall('inn', line([3000, -3000], [3000, 0]));
    s.run('elements.move', { ids: [t], delta: [1000, 0] }); // 이음 자리에서 b 위로
    expect([ends(s, t), ends(s, a), ends(s, b)]).toEqual([[[4000, -3000], [4000, 0]], [[0, 0], [3000, 0]], [[3000, 0], [6000, 0]]]);
    expect(s.relations()).toBe(2);
    s.run('elements.move', { ids: [b], delta: [0, 400] }); // 한 줄은 떨어지고 T자는 따라온다
    expect([ends(s, a), ends(s, t)]).toEqual([[[0, 0], [3000, 0]], [[4000, -3000], [4000, 400]]]);

    const s2 = setup();
    const top = s2.wall('ext', line([0, 0], [5000, 0]));
    const slant = s2.wall('ext', line([5000, 0], [7000, -2000]));
    s2.run('elements.move', { ids: [top], delta: [0, 500] });
    expect([ends(s2, top)[1], ends(s2, slant)[0]]).toEqual([[4500, 500], [4500, 500]]); // 45° 그대로
  });

  it('곡면 벽도 제 호 위에서, 뒤집힐 만큼 옮기면 떨어진다', () => {
    const s = setup();
    const arc = s.wall('inn', line([0, 0], [4000, 0], [2000, 2000]));
    const w = s.wall('inn', line([4000, 0], [8000, 0]));
    s.run('elements.move', { ids: [w], delta: [0, 1000] });
    const [, e] = ends(s, arc);
    expect(Math.hypot(e[0] - 2000, e[1])).toBeCloseTo(2000, 1);
    expect(e[1]).toBeCloseTo(1000, 2);
    expect(s.relations()).toBe(1);
    const { s: r, left, top } = room();
    r.run('elements.move', { ids: [top], delta: [0, -9000] });
    expect(ends(r, left)).toEqual([[0, 0], [0, 4000]]);
    expect(ends(r, top)).toEqual([[0, -5000], [6000, -5000]]);
  });
});
