// 실: 벽에서 경계를 찾고, 두 면적을 재고, 벽을 따라가고, 나눌 자리를 권하는가
import { areaTable, liftOf } from '../../src/model/floorArea';
import { areaText } from '../../src/ui/room/areaDialog';
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { packObm, readModel, unpackObm } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { Rooms, type Space } from '../../src/model/room';
import { innerPoint, partsOf, planSpace, readOption, roomAreas, ruleOptions, spaceSign } from '../../src/model/roomPlan';
import { splitCandidates } from '../../src/model/roomSplit';
import { ModelStore } from '../../src/model/store';
import { hasErrors, validateModel } from '../../src/model/validate';

function setup() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const raw = (command: string, args: object): any => ex.execute<any>({ command, args });
  const run = (command: string, args: object): any => {
    const r = raw(command, args);
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = () => store.query();
  const levelId = q().levels()[0]!.id;
  const typeOf = (cls: string, n: string) => q().all('type').find((t) => t.ifcClass === cls && t.name.startsWith(n))!.id;
  const walls = (n: string, pts: number[][], more: object = {}): GlobalId[] => run('wall.create', { levelId, typeId: typeOf('IfcWallType', n), lines: pts.slice(1).map((b, i) => ({ a: pts[i], b })), ...more }).elementIds;
  const rooms = () => Rooms.of(q(), registry);
  const at = (x: number, y: number) => rooms().at(levelId, [x, y]);
  const m2 = (s: Space | null) => s && [s.net, s.legal].map((v) => Math.round(v / 1e4) / 100);
  const split = (x: number, y: number) => splitCandidates(rooms(), registry, at(x, y)!);
  return { registry, store, raw, run, q, levelId, walls, typeOf, rooms, at, m2, split };
}
type S = ReturnType<typeof setup>;
/** 안쪽이 w × h인 외벽 상자 (왼쪽 아래 안쪽 모서리가 원점). 구조 중심선은 마감면에서 150 밖 */
const box = (s: S, w: number, h: number) => s.walls('외벽', [[-150, -150], [-150, h + 150], [w + 150, h + 150], [w + 150, -150], [-150, -150]]);

describe('면적', () => {
  it('외단열 외벽은 안목이 마감면, 법정이 구조 중심선까지', () => {
    const s = setup();
    box(s, 3000, 4000);
    expect(s.m2(s.at(1500, 2000))).toEqual([12, 14.19]);
    expect(s.at(1500, 2000)!.coreWalls).toHaveLength(4);
    expect(s.at(9000, 9000)).toBeNull();
    const r = s.run('room.create', { levelId: s.levelId, at: [1500, 2000], name: '침실' });
    expect([r.netArea, r.legalArea]).toEqual([12, 14.19]);
  });

  it('내벽은 벽 전체의 중심선. 이웃한 실의 법정 면적을 더하면 전체와 같다', () => {
    const s = setup();
    box(s, 6000, 4000);
    const whole = s.at(3000, 2000)!.legal;
    s.walls('내벽', [[2500, -150], [2500, 4150]]);
    const [a, b] = [s.at(1000, 2000)!, s.at(4000, 2000)!];
    expect(a.legal + b.legal).toBeCloseTo(whole, -1);
    expect(a.legal).toBeCloseTo(2650 * 4300, -1);
    expect(a.net).toBeCloseTo((2500 - 150) * 4000, -1);
    // 건식벽으로 바꿔도 중심선은 그대로
    s.run('wall.setType', { ids: [s.q().all('element').at(-1)!.id], typeId: s.typeOf('IfcWallType', '칸막이') });
    expect(s.at(1000, 2000)!.legal + s.at(4000, 2000)!.legal).toBeCloseTo(whole, -1);
  });

  it('외벽 유형이라도 양쪽이 실내이면 벽 전체의 중심선', () => {
    const s = setup();
    box(s, 6000, 4000);
    s.walls('외벽', [[3000, -150], [3000, 4150]]);
    const all = [s.at(1000, 2000)!, s.at(5000, 2000)!];
    expect(all.map((x) => x.coreWalls.length)).toEqual([3, 3]);
    expect(all[0]!.legal + all[1]!.legal).toBeCloseTo(6300 * 4300, -1);
  });

  it('단열재를 안쪽에 둔 벽(지하 외벽)은 벽 전체의 중심선', () => {
    const s = setup();
    const ids = box(s, 3000, 4000);
    const mat = (n: string) => s.q().materials().find((m) => m.name === n)!.id;
    const { typeId } = s.run('wallType.create', { name: '지하 외벽', layers: [{ material: mat('콘크리트'), thickness: 300, part: 'structure' }, { material: mat('단열재'), thickness: 100, part: 'interior' }] });
    s.run('wall.setType', { ids, typeId });
    // 위치선(구조 중심선)은 그대로라 안쪽 면은 중심에서 150 + 100
    const room = s.at(1500, 2000)!;
    expect(room.coreWalls).toHaveLength(0);
    expect(room.net).toBeCloseTo((3300 - 500) * (4300 - 500), -1);
    expect(room.legal).toBeCloseTo((3300 - 100) * (4300 - 100), -1);
  });

  it('한 벽의 일부만 외기에 면하면 거기서 재는 선을 나눈다 (ㄱ자 집)', () => {
    const s = setup();
    s.walls('외벽', [[0, 0], [0, 6000], [4000, 6000], [4000, 0], [0, 0]]);
    s.walls('외벽', [[4000, 3000], [8000, 3000], [8000, 0], [4000, 0]]);
    const [a, b] = [s.at(2000, 3000)!, s.at(6000, 1500)!];
    // 사이벽은 바깥(오른쪽)이 마감 270, 안이 150: 벽 전체의 중심은 구조 중심에서 85 오른쪽
    expect(a.legal).toBeCloseTo(4000 * 6000 + 85 * 3000, -1);
    expect(b.legal).toBeCloseTo((4000 - 85) * 3000, -1);
  });

  it('떨어져 선 벽과 방 안으로 나온 벽은 안목에서 빠지고 법정에는 든다', () => {
    const s = setup();
    box(s, 6000, 4000);
    const whole = s.at(1000, 1000)!;
    s.walls('내벽', [[3000, 2000], [3000, 3000]]);
    s.walls('내벽', [[4500, -150], [4500, 1500]]);
    const now = s.at(1000, 1000)!;
    expect(now.net).toBeCloseTo(whole.net - 300 * 1000 - 300 * 1500, -1);
    expect(now.legal).toBeCloseTo(whole.legal, -1);
  });

  it('둥근 벽', () => {
    const s = setup();
    const typeId = s.typeOf('IfcWallType', '내벽');
    s.run('wall.create', { levelId: s.levelId, typeId, lines: [{ a: [3000, 0], b: [-3000, 0], mid: [0, 3000] }, { a: [-3000, 0], b: [3000, 0], mid: [0, -3000] }] });
    const r = s.at(0, 0)!;
    expect(r.net / (Math.PI * 2850 ** 2)).toBeCloseTo(1, 3);
    expect(r.legal / (Math.PI * 3000 ** 2)).toBeCloseTo(1, 3);
  });

  it('문·창·개구부가 있어도 막힌 것으로 본다', () => {
    const s = setup();
    const ids = box(s, 3000, 4000);
    const type = s.q().families('opening')[0] ?? s.q().families('door')[0]!;
    s.run('opening.place', { hostId: ids[0], typeId: s.q().familyTypes(type.id)[0]!.id, at: [-150, 2000] });
    expect(s.m2(s.at(1500, 2000))).toEqual([12, 14.19]);
  });
});

describe('실과 구분선', () => {
  it('벽을 옮기면 면적이 따라가고, 통째로 옮기면 실도 따라간다', () => {
    const s = setup();
    const ids = box(s, 3000, 4000);
    const { roomId } = s.run('room.create', { levelId: s.levelId, at: [1500, 2000] });
    const area = () => s.m2(s.rooms().of(s.q().get(roomId, 'room')!));
    s.run('elements.move', { ids: [ids[2]], delta: [1000, 0] });
    expect(area()![0]).toBe(16);
    s.run('elements.move', { ids, delta: [20000, 0] });
    expect(s.q().get(roomId, 'room')!.at).toEqual([21500, 2000]);
    expect(area()![0]).toBe(16);
    s.store.undo();
    expect(s.q().get(roomId, 'room')!.at).toEqual([1500, 2000]);
  });

  it('구분선으로 나누면 두 면적의 합이 그대로이고, 벽에 붙은 끝이 벽을 따라간다', () => {
    const s = setup();
    const ids = box(s, 6000, 4000);
    const whole = s.at(1000, 1000)!;
    const { roomLineIds } = s.run('roomLine.create', { levelId: s.levelId, lines: [{ a: [2000, 0], b: [2000, 4000] }] });
    const line = () => s.q().get(roomLineIds[0], 'roomLine')!;
    expect(line().ends.every((e) => 'wall' in e)).toBe(true);
    const [a, b] = [s.at(1000, 1000)!, s.at(4000, 1000)!];
    expect(a.net).toBeCloseTo(2000 * 4000, -1);
    expect(a.net + b.net).toBeCloseTo(whole.net, -1);
    expect(a.legal + b.legal).toBeCloseTo(whole.legal, -1);
    // 위쪽 벽을 올리면 구분선도 늘어난다
    s.run('elements.move', { ids: [ids[1]], delta: [0, 500] });
    expect(s.at(1000, 1000)!.net).toBeCloseTo(2000 * 4500, -1);
    // 벽을 지우면 그 끝은 제자리에 남는다
    const was = s.rooms().lineOf(line());
    s.run('elements.delete', { ids: [ids[1]] });
    expect(line().ends.filter((e) => 'wall' in e)).toHaveLength(1);
    const now = s.rooms().lineOf(line())!;
    expect(now.flat().every((v, i) => Math.abs(v - was!.flat()[i]!) < 0.02)).toBe(true);
    expect(s.at(1000, 1000)).toBeNull();
  });

  it('구분선만으로도 둘러쌀 수 있다 (처마 아래 테라스)', () => {
    const s = setup();
    const c = [[0, 0], [2000, 0], [2000, 1000], [0, 1000]];
    s.run('roomLine.create', { levelId: s.levelId, lines: c.map((a, i) => ({ a, b: c[(i + 1) % 4] })) });
    expect(s.m2(s.at(500, 500))).toEqual([2, 2]);
  });

  it('잘못된 요청은 까닭을 알린다', () => {
    const s = setup();
    box(s, 3000, 4000);
    const code = (c: string, a: object) => s.raw(c, a).code;
    expect(code('room.create', { levelId: s.levelId, at: [9000, 0] })).toBe('room.open');
    const { roomId } = s.run('room.create', { levelId: s.levelId, at: [1500, 2000], number: '101', habitable: true, use: 'stair' });
    expect(code('room.create', { levelId: s.levelId, at: [500, 500] })).toBe('room.taken');
    expect(code('roomLine.create', { levelId: s.levelId, lines: [{ a: [0, 0], b: [1, 0] }] })).toBe('roomLine.short');
    s.run('room.edit', { roomId, number: null, use: 'room', habitable: false, name: '거실' });
    expect(Object.keys(s.q().get(roomId, 'room')!).sort()).toEqual(['at', 'id', 'ifcClass', 'kind', 'name']);
  });

  it('저장하고 다시 열어도 같고, 레벨을 지우면 함께 지워진다', async () => {
    const s = setup();
    box(s, 3000, 4000);
    s.run('room.create', { levelId: s.levelId, at: [1500, 2000], number: '101' });
    s.run('roomLine.create', { levelId: s.levelId, lines: [{ a: [0, 1000], b: [3000, 1000] }] });
    expect(hasErrors(validateModel(s.store.doc, s.registry))).toBe(false);
    const back = readModel(await unpackObm(await packObm(s.store.doc, 'test')) as never);
    expect(back).toEqual(s.store.doc);
    s.run('level.create', { name: '레벨 2', elevation: 3000 });
    s.run('elements.delete', { ids: s.q().all('element').map((e) => e.id) });
    s.run('level.delete', { levelId: s.levelId });
    expect([s.q().all('room').length, s.q().all('roomLine').length]).toEqual([0, 0]);
  });
});

describe('나눌 자리', () => {
  it('반듯하고 마감이 하나인 방은 나누지 않는다', () => {
    const s = setup();
    box(s, 6000, 4000);
    expect(s.split(1000, 1000)).toEqual([]);
  });

  it('바닥 재료가 달라지는 선을 먼저 권한다', () => {
    const s = setup();
    box(s, 6000, 4000);
    const mat = (n: string) => s.q().materials().find((m) => m.name === n)!.id;
    const [a, b] = ['지정마루', '일반석재'].map((n) => s.run('floorType.create', { name: n, layers: [{ material: mat(n), thickness: 20, part: 'interior' }] }).typeId);
    const rect = (x0: number, x1: number) => [[x0, 0], [x1, 0], [x1, 4000], [x0, 4000]];
    s.run('floor.create', { levelId: s.levelId, typeId: a, profiles: [{ profile: rect(0, 4500) }] });
    s.run('floor.create', { levelId: s.levelId, typeId: b, profiles: [{ profile: rect(4500, 6000) }] });
    const [c, ...rest] = s.split(1000, 1000);
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ no: 1, reasons: ['floorFinish'], recommended: true });
    expect(c!.lines[0]!.map((p) => p[0])).toEqual([4500, 4500]);
    expect(c!.areas.map((v) => Math.round(v / 1e6))).toEqual([18, 6]);
    // 권한 대로 그으면 나뉘고, 나뉜 쪽에는 더 권하지 않는다
    s.run('roomLine.create', { levelId: s.levelId, lines: c!.lines.map(([p, r]) => ({ a: p, b: r })) });
    expect(s.at(1000, 1000)!.net).toBeCloseTo(4500 * 4000, -1);
    expect(s.split(1000, 1000)).toEqual([]);
  });

  it('벽 끝과 벽 끝 사이의 목은 벽의 중심선을 잇는다', () => {
    const s = setup();
    box(s, 8000, 4000);
    s.walls('내벽', [[3000, -150], [3000, 1200]]);
    s.walls('내벽', [[3000, 4150], [3000, 2400]]);
    const c = s.split(1000, 1000);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ reasons: ['neck'], recommended: false });
    expect(Math.round(c[0]!.length)).toBe(1200);
    expect(c[0]!.lines[0]!.map((p) => Math.round(p[0]))).toEqual([3000, 3000]);
  });

  it('ㄱ자 방은 벽을 늘인 두 선을 짧은 것부터', () => {
    const s = setup();
    s.walls('내벽', [[0, 0], [0, 6000], [3000, 6000], [3000, 2000], [8000, 2000], [8000, 0], [0, 0]]);
    const c = s.split(1000, 1000);
    expect(c.map((x) => x.reasons)).toEqual([['extension'], ['extension']]);
    expect(c[0]!.length).toBeLessThan(c[1]!.length);
  });

  it('양쪽 벽의 마감이 함께 바뀌면 권하고, 한쪽만 바뀌면 내놓기만 한다', () => {
    const s = setup();
    const mat = (n: string) => s.q().materials().find((m) => m.name === n)!.id;
    const { typeId } = s.run('wallType.create', { name: '타일벽', layers: [{ material: mat('일반석재'), thickness: 50, part: 'interior' }, { material: mat('콘크리트'), thickness: 200, part: 'structure' }, { material: mat('일반석재'), thickness: 50, part: 'interior' }] });
    const plain = [[0, 0], [0, 4000], [4000, 4000]];
    s.walls('내벽', plain);
    s.walls('내벽', [[4000, 4000], [8000, 4000], [8000, 0], [4000, 0]]);
    s.walls('내벽', [[4000, 0], [0, 0]]);
    expect(s.split(1000, 1000)).toEqual([]);
    const top = s.q().all('element').filter((e) => e.recipe.kind === 'wall').map((e) => ({ id: e.id, l: (e.recipe as any).line }));
    const find = (ax: number, ay: number, bx: number) => top.find((w) => w.l.a[0] === ax && w.l.a[1] === ay && w.l.b[0] === bx)!.id;
    s.run('wall.setType', { ids: [find(4000, 4000, 8000)], typeId });
    expect(s.split(1000, 1000)[0]).toMatchObject({ reasons: ['wallFinish'], recommended: false });
    s.run('wall.setType', { ids: [find(8000, 0, 4000)], typeId });
    expect(s.split(1000, 1000)[0]).toMatchObject({ reasons: ['wallFinish'], recommended: true });
  });
});

describe('클로드의 제안', () => {
  /** 트인 방 6 × 4 m, 왼쪽 2 m만 석재 */
  const open = () => {
    const s = setup();
    box(s, 6000, 4000);
    const mat = (n: string) => s.q().materials().find((m) => m.name === n)!.id;
    for (const [n, x0, x1] of [['일반석재', 0, 2000], ['지정마루', 2000, 6000]] as const) {
      const { typeId } = s.run('floorType.create', { name: n, layers: [{ material: mat(n), thickness: 20, part: 'interior' }] });
      s.run('floor.create', { levelId: s.levelId, typeId, profiles: [{ profile: [[x0, 0], [x1, 0], [x1, 4000], [x0, 4000]] }] });
    }
    return s;
  };
  const plan = (o: object) => ({ title: '나누기', reason: '재료', confidence: 'high' as const, splits: [1], rooms: [{ at: [1000, 1000], name: '현관' }, { at: [5000, 1000], name: '거실', habitable: true }], ...o }) as never;
  const read = (s: S, o: object) => {
    const space = planSpace(s.rooms(), s.levelId, [1000, 1000]);
    return readOption(s.rooms(), s.registry, space, splitCandidates(s.rooms(), s.registry, space), plan(o));
  };

  it('판단할 재료: 마감, 놓인 것, 문, 후보', () => {
    const s = open();
    s.run('inPlace.create', { levelId: s.levelId, name: '소파', forms: [{ profile: [[3000, 500], [5000, 500], [5000, 1300], [3000, 1300]], start: 0, end: 400 }] });
    s.run('inPlace.create', { levelId: s.levelId, name: '바깥 화단', forms: [{ profile: [[9000, 0], [9500, 0], [9500, 500]], start: 0, end: 400 }] });
    const door = s.q().families('door')[0]!;
    s.run('opening.place', { hostId: s.q().all('element')[0]!.id, typeId: s.q().familyTypes(door.id)[0]!.id, at: [-150, 2000] });
    const [a, ...rest] = roomAreas(s.rooms(), s.registry, s.levelId) as any[];
    expect(rest).toEqual([]);
    expect(a.floorFinishes).toEqual([{ name: '지정마루', amount: 16 }, { name: '일반석재', amount: 8 }]);
    expect(a.wallFinishes).toEqual([{ name: '석고보드', amount: 20000 }]);
    expect(a.things).toEqual([{ name: '소파', at: [4000, 900] }]);
    expect(a.openings).toMatchObject([{ category: 'door' }]);
    expect(a.candidates[0]).toMatchObject({ no: 1, recommended: true, netAreas: [16, 8] });
    s.run('room.create', { levelId: s.levelId, at: [1000, 1000], name: '거실' });
    const [b] = roomAreas(s.rooms(), s.registry, s.levelId) as any[];
    expect([b.room.name, b.candidates]).toEqual(['거실', undefined]);
  });

  it('번호로 나누고 자리마다 이름을 붙인다. 모델은 그대로', () => {
    const s = open();
    const doc = s.store.doc;
    const o = read(s, {});
    expect(o.rooms.map((r) => [r.name, Math.round(r.space.net / 1e4) / 100])).toEqual([['현관', 8], ['거실', 16]]);
    expect(s.store.doc).toBe(doc);
    // 받아들이면 미리 본 면적 그대로, 실행 취소 한 번에 되돌아간다
    const r = s.run('room.arrange', { areas: [{ levelId: s.levelId, lines: o.lines.map(([a, b]) => ({ a, b })), rooms: o.rooms.map((x) => ({ at: x.at, name: x.name, habitable: !!x.habitable })) }] });
    expect([r.roomIds.length, r.roomLineIds.length]).toEqual([2, 1]);
    for (const [i, id] of r.roomIds.entries()) expect(s.rooms().of(s.q().get(id, 'room')!)!.legal).toBeCloseTo(o.rooms[i]!.space.legal, -1);
    s.store.undo();
    expect([s.q().all('room').length, s.q().all('roomLine').length]).toEqual([0, 0]);
  });

  it('맞지 않는 안은 까닭과 나뉜 자리를 돌려준다', () => {
    const s = open();
    const err = (o: object): any => { try { read(s, o); } catch (e) { return e; } throw new Error('거부되지 않음'); };
    expect(err({ splits: [7] })).toMatchObject({ code: 'split' });
    const e = err({ rooms: [{ at: [1000, 1000], name: '현관' }] });
    expect(e.code).toBe('rooms');
    expect(e.parts.map((p: any) => p.netArea)).toEqual([16, 8]);
    expect(err({ rooms: [{ at: [1000, 1000], name: '가' }, { at: [1100, 1000], name: '나' }] }).message).toContain('같은 자리');
    expect(err({ splits: [], rooms: [{ at: [99000, 0], name: '가' }] }).message).toContain('안에 있지 않음');
    expect(() => planSpace(s.rooms(), s.levelId, [99000, 0])).toThrow('둘러싸인');
    s.run('room.create', { levelId: s.levelId, at: [1000, 1000] });
    expect(() => planSpace(s.rooms(), s.levelId, [1000, 1000])).toThrow('이미 실이');
  });

  it('안쪽의 점은 ㄱ자 방에서도 안에 있고, 자리의 모양이 바뀌면 값이 달라진다', () => {
    const s = setup();
    const ids = s.walls('내벽', [[0, 0], [0, 6000], [2000, 6000], [2000, 2000], [8000, 2000], [8000, 0], [0, 0]]);
    const a = s.at(1000, 1000)!;
    const p = innerPoint(a);
    expect(s.at(p[0], p[1])).toBe(a);
    expect(partsOf(s.rooms(), a, [])).toEqual([a]);
    const was = spaceSign(a);
    s.walls('내벽', [[20000, 0], [22000, 0]]);
    expect(spaceSign(s.at(1000, 1000)!)).toBe(was);
    s.run('elements.move', { ids: [ids[4]], delta: [500, 0] });
    expect(spaceSign(s.at(1000, 1000)!)).not.toBe(was);
  });

  it('규칙으로 나누기: 재료가 먼저, 그다음 벽 끝 사이, 하나로 두기', () => {
    const s = open();
    const rules = (x: number, y: number) => ruleOptions(s.rooms(), s.registry, s.at(x, y)!);
    expect(rules(1000, 1000).map((o) => [o.title, o.confidence, o.rooms.length])).toEqual([['finish', 'high', 2], ['whole', 'high', 1]]);
    s.walls('칸막이', [[4000, -150], [4000, 1200]]);
    s.walls('칸막이', [[4000, 4150], [4000, 2800]]);
    const o = rules(1000, 1000);
    expect(o.map((x) => [x.title, x.confidence, x.rooms.length])).toEqual([['finish', 'high', 2], ['neck', 'low', 3], ['whole', 'high', 1]]);
    // 낸 안은 모두 그대로 풀린다
    const space = planSpace(s.rooms(), s.levelId, [1000, 1000]);
    for (const x of o) expect(readOption(s.rooms(), s.registry, space, splitCandidates(s.rooms(), s.registry, space), { ...x, reason: 'x' }).rooms).toHaveLength(x.rooms.length);
  });

  it('규칙의 이름은 확실한 것만. 바닥이 없으면 확신이 낮다', () => {
    const s = setup();
    box(s, 6000, 4000);
    s.walls('내벽', [[2000, -150], [2000, 4150]]);
    const put = (name: string, x: number) => s.run('inPlace.create', { levelId: s.levelId, name, forms: [{ profile: [[x, 500], [x + 400, 500], [x + 400, 1000], [x, 1000]], start: 0, end: 400 }] });
    const names = () => [1000, 5000].map((x) => ruleOptions(s.rooms(), s.registry, s.at(x, 2000)!)[0]!.rooms[0]!.name);
    expect(names()).toEqual(['room', 'room']);
    put('양변기', 800);
    put('소파', 4000);
    expect(names()).toEqual(['toilet', 'room']);
    put('욕조', 800);
    put('계단 1→2', 4000);
    expect(names()).toEqual(['bath', 'stair']);
    expect(ruleOptions(s.rooms(), s.registry, s.at(1000, 2000)!)).toMatchObject([{ title: 'closed', confidence: 'high' }]);
    // 트인 방인데 바닥이 없다
    s.walls('내벽', [[4000, -150], [4000, 1500]]);
    expect(ruleOptions(s.rooms(), s.registry, s.at(5000, 2000)!)).toMatchObject([{ title: 'whole', confidence: 'low' }]);
  });
});

describe('층별 면적표', () => {
  const room = (s: S, x: number, y: number, more: object = {}) => s.run('room.create', { levelId: s.levelId, at: [x, y], ...more }).roomId as GlobalId;
  const table = (s: S) => areaTable(s.q(), s.registry);
  const floor = (s: S, pts: number[][]) => s.run('floor.create', { levelId: s.levelId, typeId: s.q().all('type').find((t) => t.ifcClass === 'IfcSlabType')!.id, profiles: [{ profile: pts }] });
  const rect = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const m2 = (v: number) => Math.round(v / 1e4) / 100;
  /** 네 칸으로 나눈 층 */
  const four = () => {
    const s = setup();
    box(s, 12000, 4000);
    for (const x of [3000, 6000, 9000]) s.walls('내벽', [[x, -150], [x, 4150]]);
    return s;
  };

  it('종류마다 넣고 빼고, 보이는 숫자를 더하면 합계와 같다. 실 없는 자리는 합계에서 빠지고 알린다', () => {
    const s = four();
    room(s, 1500, 2000);
    room(s, 4500, 2000, { use: 'stair' });
    room(s, 7500, 2000, { use: 'void' });
    const [l] = table(s).levels;
    expect(l!.rows.map((r) => r.counted)).toEqual([true, true, false]);
    expect(l!.unassigned).toHaveLength(1);
    expect(table(s).checks).toBe(1);
    const shownSum = l!.rows.filter((r) => r.counted).reduce((n, r) => n + Number((r.area / 1e6).toFixed(2)), 0);
    expect(m2(table(s).counted)).toBeCloseTo(shownSum, 6);
    // 넷을 모두 만들면 넣은 것과 뺀 것의 합이 층 전체
    room(s, 10500, 2000);
    expect(table(s).levels[0]!.unassigned).toHaveLength(0);
    expect(m2(table(s).counted + table(s).excluded)).toBeCloseTo(12.3 * 4.3, 1);
  });

  it('승강로는 장애인용인지 정할 때까지 넣고 알린다. 종류를 바꾸면 정한 것을 잊는다', () => {
    const s = four();
    const id = room(s, 1500, 2000, { use: 'elevator' });
    const row = () => table(s).levels[0]!.rows[0]!;
    expect(row()).toMatchObject({ counted: true, check: 'elevator' });
    s.run('room.edit', { roomId: id, floorArea: 'out' });
    expect(row()).toMatchObject({ counted: false, reason: 'own' });
    expect(row().check).toBeUndefined();
    s.run('room.edit', { roomId: id, name: '승강로' });
    expect(row().counted).toBe(false);
    s.run('room.edit', { roomId: id, use: 'stair' });
    expect(s.q().get(id, 'room')!.floorArea).toBeUndefined();
    s.run('room.edit', { roomId: id, use: 'elevator', floorArea: 'in' });
    expect(row()).toMatchObject({ counted: true, reason: 'own' });
    s.run('room.edit', { roomId: id, floorArea: null });
    expect(row().check).toBe('elevator');
  });

  it('같은 승강기의 승강로는 위아래 층을 함께 정하고, 줄은 번호 순서', () => {
    const s = four();
    const up = s.run('level.create', { name: '레벨 2', elevation: 3300 }).levelId;
    for (const line of [[[-150, -150], [-150, 4150], [12150, 4150], [12150, -150], [-150, -150]], [[3000, -150], [3000, 4150]]]) s.run('wall.create', { levelId: up, typeId: s.typeOf('IfcWallType', line.length > 2 ? '외벽' : '내벽'), lines: line.slice(1).map((b, i) => ({ a: line[i], b })) });
    const a = room(s, 1500, 2000, { use: 'elevator', number: '10' });
    const other = room(s, 4500, 2000, { use: 'elevator', number: '9' });
    const b = s.run('room.create', { levelId: up, at: [1000, 1000], use: 'elevator' }).roomId;
    expect(new Set(liftOf(s.q(), s.registry, a))).toEqual(new Set([a, b]));
    expect(liftOf(s.q(), s.registry, other)).toEqual([other]);
    s.run('room.setFloorArea', { ids: liftOf(s.q(), s.registry, b), floorArea: 'out' });
    expect(table(s).levels.map((l) => l.rows.map((r) => r.counted))).toEqual([[true, false], [false]]);
  });

  it('샤프트는 그 자리에 바닥이 있는지로 정하고, 바닥 없는 보통 실은 오픈인지 묻는다', () => {
    const s = four();
    room(s, 1500, 2000, { use: 'shaft' });
    room(s, 4500, 2000);
    const rows = () => table(s).levels[0]!.rows;
    expect(rows().map((r) => [r.counted, r.check])).toEqual([[true, 'shaft'], [true, undefined]]);
    floor(s, rect(6000, 0, 12000, 4000));
    expect(rows().map((r) => [r.counted, r.check])).toEqual([[false, undefined], [true, 'bare']]);
    floor(s, rect(-100, -100, 6000, 4100));
    expect(rows().map((r) => [r.counted, r.reason, r.check])).toEqual([[true, 'floor', undefined], [true, 'use', undefined]]);
  });

  it('둘러싸이지 않은 실과 한 자리의 둘째 실은 세지 않는다. 층은 아래부터', () => {
    const s = four();
    room(s, 1500, 2000);
    room(s, 4500, 2000);
    const once = table(s).counted;
    const line = s.q().all('element').find((e) => e.recipe.kind === 'wall' && e.recipe.line.a[0] === 3000)!;
    s.run('elements.delete', { ids: [line.id] });
    const rows = table(s).levels[0]!.rows;
    expect(rows[1]).toMatchObject({ area: 0, counted: false, check: 'twin' });
    expect(m2(table(s).counted)).toBeCloseTo(m2(once), 1);
    s.run('elements.delete', { ids: s.q().all('element').slice(0, 1).map((e) => e.id) });
    expect(table(s).levels[0]!.rows.every((r) => r.check === 'open')).toBe(true);
    expect(table(s).counted).toBe(0);
  });

  it('복사하는 글: 줄마다 칸 수가 같고 이름이 수식이 되지 않는다', () => {
    const s = four();
    room(s, 1500, 2000, { name: '=1+1' });
    room(s, 4500, 2000, { name: '욕실\t1', use: 'void' });
    const lines = areaText(s.q(), s.registry).split('\n').map((l) => l.split('\t'));
    expect(lines.every((l) => l.length === 7)).toBe(true);
    expect(lines[1]![2]).toBe("'=1+1");
    expect(lines[2]![5]).toBe('0.00');
    expect(lines).toHaveLength(1 + 2 + 2 + 1 + 1);
  });
});
