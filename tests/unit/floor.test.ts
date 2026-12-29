// 바닥: 레이어, 벽과 겹침·틈 없이 맞물리는가 (점을 찍어 센다), 벽 바깥선, 따라오기, 파일 이행
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { MODEL_VERSION } from '../../src/model/types';
import { CommandExecutor } from '../../src/commands/executor';
import { withoutShared } from '../../src/geometry/seams';
import { readModel } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { isFloor } from '../../src/model/floor';
import { FloorJoins, wallOutlines } from '../../src/model/floorJoin';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { loopToProfile, profileArea, profileHoleLoops, profileToLoop, tessellateLoop } from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import type { Point2, Profile, WallLine } from '../../src/model/types';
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
  const wallType = (name: string, layers: [string, number, string][]) => run('wallType.create', { name, layers: layers.map(([m, thickness, part]) => ({ material: mat(m), thickness, part })) }).typeId as GlobalId;
  const ext = wallType('외', [['벽돌', 90, 'exterior'], ['단열재', 130, 'exterior'], ['콘크리트', 200, 'structure'], ['각상', 31, 'interior'], ['석고보드', 19, 'interior']]);
  const inn = wallType('내', [['석고보드', 50, 'interior'], ['콘크리트', 200, 'structure'], ['석고보드', 50, 'interior']]);
  const part = wallType('칸', [['석고보드', 19, 'interior'], ['스터드', 65, 'interior'], ['석고보드', 19, 'interior']]);
  run('level.create', { elevation: 3300 });
  const [l1, l2] = q().levels().map((l) => l.id) as [GlobalId, GlobalId];
  const z2 = q().get(l2, 'level')!.elevation;
  const floorTypes = q().all('type').filter((x) => x.ifcClass === 'IfcSlabType');
  const wall = (typeId: GlobalId, levelId: GlobalId, line: WallLine, extra: object = {}): GlobalId => run('wall.create', { levelId, typeId, lines: [line], ...extra }).elementIds[0];
  const floor = (levelId: GlobalId, p: Profile, typeId = floorTypes[0]!.id): GlobalId =>
    run('floor.create', { levelId, typeId, closeSides: false, profiles: [{ profile: p.outer, ...(p.arcs ? { arcs: p.arcs } : {}), ...(p.holes ? { holes: p.holes.map((h) => ({ profile: h.outer })) } : {}) }] }).elementIds[0];
  const joins = () => FloorJoins.of(q(), registry);
  /** 절대 높이의 솔리드들 */
  const solids = (id?: GlobalId) =>
    q().all('element').filter((e) => !id || e.id === id).flatMap((el) => {
      const base = q().baseZ(el, registry);
      return (joins().shape(el.id)?.solids ?? []).map((s) => ({ floor: isFloor(el), part: s.part, material: q().get(s.material!, 'material')!.name, profile: s.profile, z0: s.z0 + base, z1: s.z1 + base }));
    });
  const at = (x: number, y: number, z: number) => solids().filter((s) => s.z0 < z && s.z1 > z && inProfile([x, y], s.profile)).map((s) => s.material);
  const twice = (box: readonly number[], zs: readonly number[]) => {
    const all = solids();
    let n = 0;
    for (const z of zs) {
      const here = all.filter((s) => s.z0 < z && s.z1 > z);
      for (let x = box[0]! + 3.37; x < box[2]!; x += 17.13) for (let y = box[1]! + 2.91; y < box[3]!; y += 17.31) if (here.filter((s) => inProfile([x, y], s.profile)).length > 1) n++;
    }
    return n;
  };
  return { registry, store, run, q, ext, inn, part, l1, l2, z2, floorTypes, wall, floor, joins, solids, at, twice, mat };
}
type S = ReturnType<typeof setup>;
/** 6 × 4 m 두 층. 시계 방향으로 그려 왼쪽이 바깥 */
const house = (s: S) => {
  const ring: WallLine[] = [[[0, 0], [0, 4000]], [[0, 4000], [6000, 4000]], [[6000, 4000], [6000, 0]], [[6000, 0], [0, 0]]].map(([a, b]) => ({ a, b }) as unknown as WallLine);
  const low = ring.map((l) => s.wall(s.ext, s.l1, l, { topLevelId: s.l2 }));
  const up = ring.map((l) => s.wall(s.ext, s.l2, l, { height: 2700 }));
  const outline = loopToProfile(wallOutlines(s.q(), s.registry, s.l2)[0]!);
  return { low, up, outline, slab: s.floor(s.l2, outline) };
};

describe('바닥 유형', () => {
  it('주택 바닥은 마루 10 + 몰탈 50 + 기포 60 + 슬라브 150, 윗면이 레벨', () => {
    const s = setup();
    expect(s.floorTypes.map((x) => x.name)).toEqual(['주택 바닥 - 마감 120 + 슬라브 150', '콘크리트 슬라브 150']);
    const id = s.floor(s.l1, { outer: [[0, 0], [4000, 0], [4000, 3000], [0, 3000]] });
    expect(s.solids(id).map((x) => [x.material, x.part, x.z1, x.z0])).toEqual([
      ['지정마루', 'interior', 0, -10], ['시멘트몰탈(온수난방)', 'interior', -10, -60], ['경량기포', 'interior', -60, -120], ['콘크리트', 'structure', -120, -270],
    ]);
    expect(s.q().derived(s.q().get(id, 'element')!, s.registry)!.volume).toBeCloseTo(12e6 * 270, 0);
  });

  it('유형을 고치거나 바꾸면 윗면은 그대로, 지우기는 쓰는 것이 없을 때만', () => {
    const s = setup();
    const id = s.floor(s.l1, { outer: [[0, 0], [4000, 0], [4000, 3000], [0, 3000]] });
    s.run('floor.setType', { ids: [id], typeId: s.floorTypes[1]!.id });
    expect(s.solids(id).map((x) => [x.z1, x.z0])).toEqual([[0, -150]]);
    s.run('floorType.edit', { typeId: s.floorTypes[1]!.id, layers: [{ thickness: 200, part: 'structure' }] });
    expect(s.solids(id).map((x) => [x.z1, x.z0])).toEqual([[0, -200]]);
    expect(() => s.run('floorType.delete', { typeId: s.floorTypes[1]!.id })).toThrow('floorType.inUse');
    expect(() => s.run('floor.setType', { ids: [id], typeId: s.ext })).toThrow('floorType.notFound');
    s.run('floorType.delete', { typeId: s.floorTypes[0]!.id });
    expect(() => s.run('floor.setType', { ids: [id], typeId: s.floorTypes[0]!.id })).toThrow();
  });

  it('버전 7 문서: 바닥 유형과 재료가 생기고, 같은 이름의 재료는 그대로 쓴다', () => {
    const doc = createEmptyModel();
    const gone = new Set(['경량기포', '지정마루']);
    const entities = Object.fromEntries(Object.entries(doc.entities).filter(([, e]) => !(e.kind === 'type' && e.ifcClass === 'IfcSlabType') && !(e.kind === 'material' && gone.has(e.name))));
    const back = readModel({ ...doc, version: 7, entities });
    expect(back.version).toBe(MODEL_VERSION);
    const all = Object.values(back.entities);
    const names = all.flatMap((e) => (e.kind === 'material' ? [e.name] : []));
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining(['경량기포', '지정마루']));
    expect(all.filter((e) => e.kind === 'type' && e.ifcClass === 'IfcSlabType')).toHaveLength(2);
    expect(validateModel(back, createDefaultRegistry())).toEqual([]);
  });
});

describe('바닥과 벽', () => {
  it('벽 바깥선 = 콘크리트의 바깥선', () => {
    const s = setup();
    const { outline } = house(s);
    const xs = outline.outer.map((p) => p[0]);
    const ys = outline.outer.map((p) => p[1]);
    expect(outline.outer).toHaveLength(4);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map(Math.round)).toEqual([-100, 6100, -100, 4100]);
  });

  it('두 층 집: 콘크리트는 한 덩어리로 이어지고, 마감은 벽 콘크리트에서 멈추고, 겹치지 않는다', () => {
    const s = setup();
    house(s);
    const z = s.z2;
    const slab = z - 200;
    // 외벽 콘크리트 자리(x = 0): 아래층 벽 → 슬라브 → 위층 벽이 끊김 없이 콘크리트
    for (const h of [z - 1000, z - 271, z - 269, slab, z - 121, z - 119, z - 5, z + 5, z + 1000]) expect(s.at(0, 2000, h), `h=${h - z}`).toEqual(['콘크리트']);
    // 방 안: 마루, 몰탈, 기포, 슬라브
    expect([-5, -30, -90, -200, -300].map((d) => s.at(3000, 2000, z + d)[0])).toEqual(['지정마루', '시멘트몰탈(온수난방)', '경량기포', '콘크리트', undefined]);
    // 벽 안쪽 마감 자리(콘크리트 안쪽 면 100에서 50): 바닥 두께만큼은 바닥 마감, 그 아래위는 벽 마감
    expect(s.at(140, 2000, z - 30)).toEqual(['시멘트몰탈(온수난방)']);
    expect(s.at(140, 2000, z + 5)).toEqual(['석고보드']);
    expect(s.at(140, 2000, z - 275)).toEqual(['석고보드']);
    // 외부마감은 층을 지나 이어진다
    for (const d of [-300, -200, -50, 50]) expect(s.at(-250, 2000, z + d)).toEqual(['벽돌']);
    expect(s.twice([-400, -400, 6400, 4400], [z - 280, slab, z - 90, z - 30, z - 5, z + 5])).toBe(0);
  });

  it('내벽과 칸막이: 내벽 콘크리트는 슬라브까지 내려오고, 칸막이는 슬라브 위에 선다', () => {
    const s = setup();
    house(s);
    s.wall(s.inn, s.l2, { a: [3000, 0], b: [3000, 4000] }, { height: 2700 });
    s.wall(s.part, s.l2, { a: [3000, 2000], b: [6000, 2000] }, { height: 2700 });
    s.wall(s.inn, s.l1, { a: [2000, 0], b: [2000, 4000] }, { topLevelId: s.l2 });
    const z = s.z2;
    expect([5, -5, -90, -200].map((d) => s.at(3000, 1000, z + d))).toEqual([['콘크리트'], ['콘크리트'], ['콘크리트'], ['콘크리트']]);
    // 몰탈은 건식벽을 세운 뒤에 깐다 (콜리, 2026-12-28)
    expect([5, -5, -60, -119, -121].map((d) => s.at(4500, 2000, z + d))).toEqual([['스터드'], ['스터드'], ['스터드'], ['스터드'], ['콘크리트']]);
    expect(s.at(4500, 2100, z - 5)).toEqual(['지정마루']);
    // 아래층 내벽은 슬라브 밑에서 끝나고 그 위는 바닥 마감
    expect(s.at(2000, 1000, z - 280)).toEqual(['콘크리트']);
    expect(s.at(2000, 1000, z - 200)).toEqual(['콘크리트']);
    // 레벨까지 올라오는 아래층 내벽은 슬라브에서 멈춰야 한다
    expect(s.at(2000, 1000, z - 5)).toEqual(['지정마루']);
    expect(s.twice([-400, -400, 6400, 4400], [z - 280, z - 200, z - 90, z - 5, z + 5])).toBe(0);
  });

  it('맞물림 관계는 저절로 생기고 없어진다. 실행 취소는 한 번에', () => {
    const s = setup();
    const { slab } = house(s);
    const n = () => s.q().relatedOf('joins', slab).length;
    expect(n()).toBe(8);
    s.run('floor.edit', { elementId: slab, baseOffset: -1500 });
    expect(n()).toBe(4); // 아래층 벽만
    s.store.undo();
    expect(n()).toBe(8);
    s.run('elements.delete', { ids: [slab] });
    expect(s.q().all('relation').filter((r) => r.relType === 'joins' && !s.q().get(r.related, 'element'))).toEqual([]);
    expect(s.at(0, 2000, s.z2 - 200)).toEqual(['콘크리트']);
    expect(validateModel(s.store.doc, s.registry)).toEqual([]);
  });

  it('벽을 옮기면 그 벽에 맞춘 경계가 따라가고, 떼고 옮기면 그대로', () => {
    const s = setup();
    const { slab, up, low } = house(s);
    const box = () => {
      const o = (s.q().get(slab, 'element')!.recipe as { profile: Profile }).profile.outer;
      return [Math.min(...o.map((p) => p[0])), Math.max(...o.map((p) => p[0])), Math.min(...o.map((p) => p[1])), Math.max(...o.map((p) => p[1])), o.length].map(Math.round);
    };
    s.run('elements.move', { ids: [up[2]!, low[2]!], delta: [500, 0] });
    expect(box()).toEqual([-100, 6600, -100, 4100, 4]);
    s.store.undo();
    s.run('elements.move', { ids: [up[2]!, low[2]!], delta: [500, 0], detach: true });
    expect(box()).toEqual([-100, 6100, -100, 4100, 4]);
  });

  it('곡면 벽: 바깥선이 호로 남고 옮겨도 호다', () => {
    const s = setup();
    const lines: WallLine[] = [{ a: [0, 0], b: [0, 4000] }, { a: [0, 4000], b: [6000, 4000] }, { a: [6000, 4000], b: [6000, 0], mid: [7200, 2000] }, { a: [6000, 0], b: [0, 0] }];
    const ids = lines.map((l) => s.wall(s.ext, s.l1, l));
    const loops = wallOutlines(s.q(), s.registry, s.l1);
    expect(loops).toHaveLength(1);
    expect(loops[0]!.map((v) => !!v[2])).toHaveLength(4);
    expect(loops[0]!.filter((v) => v[2])).toHaveLength(1);
    const p = loopToProfile(loops[0]!);
    const id = s.floor(s.l1, p);
    const area = () => Math.abs(profileArea((s.q().get(id, 'element')!.recipe as { profile: Profile }).profile));
    const before = area();
    s.run('elements.move', { ids: [ids[2]!], delta: [300, 0] });
    const now = (s.q().get(id, 'element')!.recipe as { profile: Profile }).profile;
    expect(now.arcs).toHaveLength(1);
    expect(now.outer).toHaveLength(4);
    expect(area() - before).toBeGreaterThan(300 * 4100);
    expect(area() - before).toBeLessThan(300 * 4400);
    expect(s.twice([-400, -400, 8000, 4400], [-200, -30, 5])).toBe(0);
  });

  it('닫히지 않은 벽은 바깥선이 없다', () => {
    const s = setup();
    s.wall(s.ext, s.l1, { a: [0, 0], b: [0, 4000] });
    s.wall(s.ext, s.l1, { a: [0, 4000], b: [6000, 4000] });
    expect(wallOutlines(s.q(), s.registry, s.l1)).toEqual([]);
  });

  it('구멍을 벽이 가로질러도 맞물린다', () => {
    const s = setup();
    s.floor(s.l1, { outer: [[0, 0], [6000, 0], [6000, 4000], [0, 4000]], holes: [{ outer: [[2000, 1000], [3000, 1000], [3000, 3000], [2000, 3000]] }] });
    s.wall(s.inn, s.l1, { a: [-500, 2000], b: [6500, 2000] }, { height: 2700 });
    expect(s.at(1000, 2000, -60)).toEqual(['콘크리트']);
    expect(s.at(2500, 2000, -60)).toEqual([]);
    expect(s.at(2500, 2000, 60)).toEqual(['콘크리트']);
    expect(s.twice([-600, 0, 6600, 4000], [-200, -60, -5, 5])).toBe(0);
  });
});

// 콜리(2026-12-28): 몰탈이나 그 위의 마루·석재·타일은 건식벽 시공 다음. 칠이나 무근 위에 바르는 마감뿐이면 그 위에 건식벽
describe('건식벽이 서는 면', () => {
  const slab = (s: S) => ({ material: s.mat('콘크리트'), thickness: 150, part: 'structure' });
  const type = (s: S, layers: object[]): GlobalId => s.run('floorType.create', { name: '시험', layers }).typeId;
  const room: Profile = { outer: [[0, 0], [6000, 0], [6000, 4000], [0, 4000]] };
  const base = (s: S, w: GlobalId) => Math.min(...s.solids(w).map((x) => x.z0));
  const put = (s: S, layers: object[]) => {
    s.floor(s.l1, room, type(s, layers));
    return s.wall(s.part, s.l1, { a: [0, 2000], b: [6000, 2000] }, { height: 2700 });
  };
  const over = [[-200, -200, 6200, 4200], [-400, -200, -125, -100, -60, -20, -5, 5]] as const;

  it('무근 위에 몰탈과 타일: 무근 위에 서고, 몰탈과 타일은 벽에서 멈춘다', () => {
    const s = setup();
    const w = put(s, [{ material: s.mat('일반석재'), thickness: 10, part: 'interior' }, { material: s.mat('시멘트몰탈(온수난방)'), thickness: 40, part: 'interior', afterWalls: true }, { material: s.mat('콘크리트'), thickness: 100, part: 'interior' }, slab(s)]);
    expect(base(s, w)).toBeCloseTo(-50, 6);
    expect([s.at(3000, 2000, -20), s.at(3000, 2000, -60), s.at(3000, 1000, -20)]).toEqual([['스터드'], ['콘크리트'], ['시멘트몰탈(온수난방)']]);
    expect(s.twice(...over)).toBe(0);
  });
  it('무근 위에 바르는 마감뿐이면 마감 위에, 슬라브뿐이면 슬라브 위에', () => {
    const s = setup();
    expect(base(s, put(s, [{ material: s.mat('일반석재'), thickness: 3, part: 'interior' }, { material: s.mat('콘크리트'), thickness: 100, part: 'interior' }, slab(s)]))).toBeCloseTo(0, 6);
    const b = setup();
    expect(base(b, put(b, [slab(b)]))).toBeCloseTo(0, 6);
  });
  it('문 자리는 문턱 아래까지 비워 바닥 마감이 지나가고, 창 아래는 막혀 있다', () => {
    const s = setup();
    s.floor(s.l1, room);
    const w = s.wall(s.part, s.l1, { a: [0, 2000], b: [6000, 2000] }, { height: 2700 });
    const t = (c: string) => s.q().familyTypes(s.q().families().find((f) => f.category === c)!.id)[0]!.id;
    s.run('opening.place', { hostId: w, typeId: t('door'), at: [1500, 2000] });
    s.run('opening.place', { hostId: w, typeId: t('window'), at: [4500, 2000] });
    expect([-5, -30, -90].map((z) => s.at(1500, 2000, z))).toEqual([['지정마루'], ['시멘트몰탈(온수난방)'], ['경량기포']]);
    expect(s.at(4500, 2000, -30)).toEqual(['스터드']);
    expect(s.twice(...over)).toBe(0);
  });
  it('레벨까지 올린 아래층 칸막이는 위층 바닥 밑에서 멈춘다', () => {
    const s = setup();
    s.floor(s.l2, room);
    const w = s.wall(s.part, s.l1, { a: [0, 2000], b: [6000, 2000] }, { topLevelId: s.l2 });
    expect(Math.max(...s.solids(w).map((x) => x.z1))).toBeCloseTo(s.z2 - 270, 6);
  });
  it('RC 벽의 내부마감은 익스플로드한 뒤에도 예전처럼 마감면 위', () => {
    const s = setup();
    s.floor(s.l1, room);
    const w = s.wall(s.inn, s.l1, { a: [0, 2000], b: [6000, 2000] }, { height: 2700 });
    const lining = () => Math.min(...s.solids().filter((x) => !x.floor && x.material === '석고보드').map((x) => x.z0));
    expect(lining()).toBeCloseTo(0, 6);
    s.run('elements.explode', { ids: [w] });
    expect(lining()).toBeCloseTo(0, 6);
    expect(s.twice(...over)).toBe(0);
  });
  it('바닥을 익스플로드해도 같은 자리에 선다', () => {
    const s = setup();
    const f = s.floor(s.l1, room);
    const w = s.wall(s.part, s.l1, { a: [0, 2000], b: [6000, 2000] }, { height: 2700 });
    const ids = s.run('elements.explode', { ids: [f] }).elementIds as GlobalId[];
    expect(base(s, w)).toBeCloseTo(-120, 6);
    s.run('elements.explode', { ids: ids.filter((id) => s.solids(id).some((x) => x.material === '지정마루')) });
    expect(base(s, w)).toBeCloseTo(-120, 6);
    expect(s.twice(...over)).toBe(0);
  });
  it('표시는 구조보다 위의 한 층에만', () => {
    const s = setup();
    const m = { thickness: 40, part: 'interior', afterWalls: true };
    expect(() => type(s, [m, m, slab(s)])).toThrow('floorType.afterWalls');
    expect(() => type(s, [slab(s), m])).toThrow('floorType.afterWalls');
    expect(() => s.run('wallType.create', { name: '벽', layers: [m] })).toThrow('floorType.afterWalls');
  });
  it('버전 22 문서: 몰탈이나 기포가 든 유형에서 가장 아래 것에 표시', () => {
    const doc = createEmptyModel();
    const entities = Object.fromEntries(Object.entries(doc.entities).map(([id, e]) => [id, e.kind === 'type' && e.layers ? { ...e, layers: e.layers.map(({ afterWalls: _, ...l }) => l) } : e]));
    const types = Object.values(readModel({ ...doc, version: 22, entities }).entities).flatMap((e) => (e.kind === 'type' && e.ifcClass === 'IfcSlabType' ? [e.layers!.map((l) => !!l.afterWalls)] : []));
    expect(types).toEqual([[false, false, true, false], [false]]);
  });
});

// 콜리(2026-12-28): 옆면이 보이는 바닥은 맨 위 재료만 따로 그려 내밀고, 그 밑에 벽을 넣는다
describe('노출 측면', () => {
  const sq = (x1: number): [number, number][] => [[0, 0], [x1, 0], [x1, 4000], [0, 4000]];
  const top = (s: S, id: GlobalId) => Math.max(...s.solids(id).filter((x) => x.material === '지정마루').flatMap((x) => x.profile.outer.map((p) => p[0])));

  it('맨 위 재료만 내밀고, 끄면 돌아온다. 물량과 실행 취소', () => {
    const s = setup();
    const id = s.floor(s.l1, { outer: sq(6000) });
    const vol = () => s.q().derived(s.q().get(id, 'element')!, s.registry)!.volume;
    const was = vol();
    s.run('plate.setFace', { elementId: id });
    expect(vol()).toBeCloseTo(was, 0);
    s.run('plate.setFace', { elementId: id, profile: sq(6050) });
    expect(top(s, id)).toBe(6050);
    expect([s.at(6030, 2000, -5), s.at(6030, 2000, -30), s.at(5990, 2000, -30)]).toEqual([['지정마루'], [], ['시멘트몰탈(온수난방)']]);
    expect(vol() - was).toBeCloseTo(50 * 4000 * 10, 0);
    expect(s.joins().grossVolume(id)).toBeCloseTo(vol(), 0);
    s.store.undo();
    expect(top(s, id)).toBe(6000);
    s.store.redo();
    s.run('plate.setFace', { elementId: id, off: true });
    // 보이던 맨 위 재료의 경계가 전체의 경계가 된다
    expect(s.q().get(id, 'element')!.recipe).toMatchObject({ profile: { outer: sq(6050) } });
    expect((s.q().get(id, 'element')!.recipe as any).face).toBeUndefined();
  });
  it('내민 재료 밑에 세운 벽은 그 밑에서 멈추고, 더 올라가는 벽에서는 재료가 멈춘다', () => {
    for (const [height, wallTop] of [[2990, 'under'], [4500, 'over']] as const) {
      const s = setup();
      const id = s.floor(s.l2, { outer: sq(6000) });
      s.run('plate.setFace', { elementId: id, profile: sq(6120) });
      const w = s.wall(s.part, s.l1, { a: [6051.5, 0], b: [6051.5, 4000] }, wallTop === 'under' ? { topLevelId: s.l2 } : { height });
      expect(s.q().relatedOf('joins', id)).toContain(w);
      const z = s.z2;
      expect([s.at(6051, 2000, z - 5), s.at(6051, 2000, z - 15)], wallTop).toEqual(wallTop === 'under' ? [['지정마루'], ['스터드']] : [['스터드'], ['스터드']]);
      expect(s.twice([5900, -50, 6200, 4050], [z - 5, z - 15, z - 100, z - 200])).toBe(0);
    }
  });
  it('옮기고 돌리고, 벽을 따라오고, 익스플로드하면 맨 위 조각이 갖는다. 저장도', () => {
    const s = setup();
    const id = s.floor(s.l1, { outer: sq(6000) });
    s.run('plate.setFace', { elementId: id, profile: sq(6050) });
    s.run('elements.move', { ids: [id], delta: [1000, 0] });
    expect(top(s, id)).toBe(7050);
    const back = readModel(JSON.parse(JSON.stringify(s.store.doc)));
    expect((back.entities[id] as any).recipe.face).toEqual((s.q().get(id, 'element')!.recipe as any).face);
    const ids = s.run('elements.explode', { ids: [id] }).elementIds as GlobalId[];
    expect(ids.map((x) => !!(s.q().get(x, 'element')!.recipe as any).face).sort()).toEqual([false, true]);
    expect(s.at(7030, 2000, -5)).toEqual(['지정마루']);
    expect(validateModel(s.store.doc, s.registry)).toEqual([]);
  });
  it('기운 바닥에서도 되고, 높이 점과는 함께 쓰지 못한다. 슬라브뿐인 바닥은 거부', () => {
    const s = setup();
    const id = s.floor(s.l1, { outer: sq(6000) });
    s.run('floor.setSlope', { elementId: id, slope: { a: [0, 0], b: [6000, 0], za: 0, zb: -60 } });
    s.run('plate.setFace', { elementId: id, profile: sq(6100) });
    expect(s.joins().shape(id)!.solids.find((x) => x.profile.outer.some((p) => p[0] === 6100))!.z0).toBeCloseTo(-71, 1);
    s.run('floor.setSlope', { elementId: id, slope: null });
    expect(top(s, id)).toBe(6100);
    expect(() => s.run('floor.setPoints', { elementId: id, points: [{ at: [3000, 2000], z: -20 }] })).toThrow('floor.facePoints');
    const bare = s.floor(s.l1, { outer: [[0, 9000], [1000, 9000], [1000, 9900]] }, s.floorTypes[1]!.id);
    expect(() => s.run('plate.setFace', { elementId: bare })).toThrow('plate.noFace');
  });
  it('천장은 맨 아래 재료: 같은 석고보드 두 겹이 함께 나간다', () => {
    const s = setup();
    const type = s.q().all('type').find((x) => x.ifcClass === 'IfcCoveringType')!.id;
    const id = s.run('ceiling.create', { levelId: s.l1, typeId: type, profiles: [{ profile: sq(3000) }], height: 2400 }).elementIds[0];
    s.run('plate.setFace', { elementId: id, profile: sq(3040) });
    expect(s.solids(id).filter((x) => x.profile.outer.some((p) => p[0] === 3040)).map((x) => [x.z0, x.z1])).toEqual([[2400, 2419]]);
    s.run('ceiling.edit', { elementId: id, height: 2500 });
    expect(s.solids(id).filter((x) => x.profile.outer.some((p) => p[0] === 3040))).toHaveLength(1);
  });
});

it('겹친 선 빼기: 세로·가로·기운 선', () => {
  expect(withoutShared([0, 0, 0, 0, 0, 10], [[0, 0, 4, 0, 0, 20]])).toEqual([0, 0, 0, 0, 0, 4]);
  expect(withoutShared([0, 0, 0, 10, 0, 0], [[2, 0, 0, 5, 0, 0], [7, 0.5, 0, 9, 0.5, 0]])).toEqual([0, 0, 0, 2, 0, 0, 5, 0, 0, 10, 0, 0]);
  expect(withoutShared([0, 0, 0, 10, 0, 0], [[5, -5, 0, 5, 5, 0]])).toEqual([0, 0, 0, 10, 0, 0]);
});
