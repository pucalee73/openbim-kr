// 구멍만 있는 개구부와 문·창 익스플로드 (결정사항 2026-12-27 (3))
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { packFamily, unpackFamily } from '../../src/io/familyFile';
import { packObm, readModel, unpackObm } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { Families } from '../../src/model/family';
import { FloorJoins } from '../../src/model/floorJoin';
import { elementParts } from '../../src/model/forms';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import type { Element } from '../../src/model/types';

type Pt = readonly [number, number];
function setup() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const exec = (command: string, args: object) => ex.execute<any>({ command, args });
  const run = (command: string, args: object): any => {
    const r = exec(command, args);
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = () => store.query();
  const l1 = q().levels()[0]!.id;
  const wall = (kind = '외벽', a: Pt = [8000, 0], b: Pt = [0, 0]): GlobalId => run('wall.create', { levelId: l1, typeId: q().all('type').find((x) => x.ifcClass === 'IfcWallType' && x.name.startsWith(kind))!.id, lines: [{ a, b }], height: 3000 }).elementIds[0];
  const type = (f: string, i = 0) => q().familyTypes(q().families().find((x) => x.name === f)!.id)[i]!.id;
  const place = (hostId: GlobalId, f: string, x: number, extra: object = {}): GlobalId => run('opening.place', { hostId, typeId: type(f), at: [x, 0], ...extra }).elementId;
  const el = (id: GlobalId) => q().get(id, 'element') as Element;
  const els = (cls: string) => q().all('element').filter((e) => e.ifcClass === cls) as Element[];
  const wallShape = (id: GlobalId) => JSON.stringify(FloorJoins.of(q(), registry).shape(id)!.solids);
  /** 부재마다 재료·마감색·구분과 솔리드 (절대 높이) */
  const parts = (ids: readonly GlobalId[]) => ids.flatMap((id) => elementParts(el(id), registry, q()).flatMap((p) => p.forms.map((f: any) => {
    const { id: _i, z0, z1, ...rest } = f;
    const z = f.kind === 'extrude' ? 0 : q().baseZ(el(id), registry);
    return JSON.stringify([p.part, p.material, p.finish ?? null, rest.kind ?? 'z', rest.profile, z0 + z, z1 + z]);
  }))).sort();
  return { registry, store, exec, run, q, l1, wall, type, place, el, els, wallShape, parts };
}

describe('개구부', () => {
  it('벽에 구멍만 낸다: 형상도 물량도 없고, 벽을 지우면 함께 지워진다', () => {
    const { wall, place, q, el, registry, els, run } = setup();
    const w = wall();
    const full = q().derived(el(w), registry)!.volume;
    const id = place(w, '개구부', 4000);
    expect(el(id)).toMatchObject({ ifcClass: 'IfcOpeningElement', name: '개구부' });
    const s = Families.of(q(), registry).shape(el(id) as any)!;
    const depth = (full - q().derived(el(w), registry)!.volume) / (s.width * s.height);
    expect([s.width, s.height]).toEqual([900, 2100]);
    expect(depth).toBeGreaterThan(200);
    run('elements.delete', { ids: [w] });
    expect(els('IfcOpeningElement')).toEqual([]);
  });

  it('벽이 없는 자리, 형상이 있는 개구부 패밀리, 문을 개구부 유형으로 바꾸기는 거부', () => {
    const { wall, place, exec, type, l1, q } = setup();
    expect(exec('opening.place', { free: { angle: 0, thickness: 200 }, levelId: l1, typeId: type('개구부'), at: [0, 0] })).toMatchObject({ ok: false, code: 'opening.needsWall' });
    const door = place(wall(), '외여닫이문', 4000);
    expect(exec('opening.setType', { ids: [door], typeId: type('개구부') }).ok).toBe(false);
    const { kind: _k, id: _i, ...f } = q().families().find((x) => x.name === '고정창')! as any;
    expect(exec('family.save', { family: { ...f, name: '잘못', category: 'opening' }, types: [{ name: 'a', values: {} }] }).ok).toBe(false);
  });

  it('패밀리 파일과 모델 파일로 오가고, 버전 16 문서에는 기본 개구부가 생긴다', async () => {
    const { wall, place, store, registry, q } = setup();
    place(wall(), '개구부', 4000);
    expect(await unpackObm(await packObm(store.doc, 'test'))).toEqual(JSON.parse(JSON.stringify(store.doc)));
    const fam = q().families('opening')[0]!;
    expect(unpackFamily(packFamily(q(), fam.id), new ModelStore(createEmptyModel(), registry).query(), (n) => `${n}2`).args.family).toMatchObject({ category: 'opening', forms: [] });
    const fresh = createEmptyModel();
    const keep = Object.values(fresh.entities).filter((e) => !(e.kind === 'family' && e.category === 'opening') && !(e.kind === 'type' && e.ifcClass === 'IfcOpeningElementType'));
    const up = readModel(JSON.parse(JSON.stringify({ ...fresh, version: 16, entities: Object.fromEntries(keep.map((e) => [e.id, e])) })));
    expect(Object.values(up.entities).filter((e) => e.kind === 'family' && e.category === 'opening')).toHaveLength(1);
    expect(new ModelStore(up, registry).issues.filter((i) => i.severity === 'error')).toEqual([]);
  });
});

describe('문·창 익스플로드', () => {
  for (const [name, f, extra] of [
    ['고정창', '고정창', {}], ['두 칸 창, 안팎 뒤집음', '두 칸 창', { faceFlipped: true }], ['문, 좌우 뒤집음, 이것만의 값', '외여닫이문', { handFlipped: true, values: { swing: false } }], ['띄운 창', '고정창', { sill: 300 }],
  ] as const)
    it(`${name}: 부재와 벽의 모양이 그대로이고, 되돌리면 처음과 같다`, () => {
      const { wall, place, run, wallShape, parts, el, els, store } = setup();
      const w = wall();
      const id = place(w, f, 4000, extra);
      const before = { wall: wallShape(w), parts: parts([id]), doc: JSON.stringify(store.doc) };
      const { elementIds } = run('elements.explode', { ids: [id] });
      expect(el(id)).toBeUndefined();
      expect(elementIds).toHaveLength(before.parts.length);
      expect(elementIds.every((x: GlobalId) => el(x).recipe.kind === 'inPlace')).toBe(true);
      expect(parts(elementIds)).toEqual(before.parts);
      expect(elementIds.some((x: GlobalId) => el(x).params.part === 'fenestration')).toBe(true); // 창틀과 유리는 창호로 남는다
      expect(wallShape(w)).toBe(before.wall);
      expect(els('IfcOpeningElement')).toHaveLength(1);
      store.undo();
      expect(JSON.parse(JSON.stringify(store.doc))).toEqual(JSON.parse(before.doc));
    });

  it('같은 유형의 나머지는 그대로고, 구멍 패밀리와 유형은 다시 쓴다', () => {
    const { wall, place, run, q, el, els, type } = setup();
    const w = wall();
    const [a, b, c] = [1500, 4000, 6500].map((x) => place(w, '고정창', x)) as [GlobalId, GlobalId, GlobalId];
    run('elements.explode', { ids: [a] });
    expect(el(b).ifcClass).toBe('IfcWindow');
    run('elements.explode', { ids: [b] });
    expect(q().families('opening').map((x) => x.name)).toEqual(['개구부', '고정창 구멍']);
    const holes = els('IfcOpeningElement');
    expect(new Set(holes.map((h) => q().typeOf(h.id)!.id)).size).toBe(1);
    expect(q().typeOf(holes[0]!.id)!.name).toBe(q().typeOf(c)!.name);
    // 크기가 다른 유형은 같은 패밀리의 다른 유형으로
    run('opening.setType', { ids: [c], typeId: type('고정창', 1) });
    run('elements.explode', { ids: [c] });
    expect(q().families('opening')).toHaveLength(2);
    expect(q().familyTypes(q().families('opening')[1]!.id)).toHaveLength(2);
  });

  it('벽과 문·창을 함께 나눠도 되고, 벽 요소 없이 놓은 창은 구멍을 남기지 않는다', () => {
    const { wall, place, run, els, l1, type } = setup();
    const w = wall();
    const win = place(w, '고정창', 4000);
    run('elements.explode', { ids: [w, win] });
    expect(els('IfcWall').length).toBeGreaterThan(1);
    expect(els('IfcOpeningElement').length).toBeGreaterThan(0);
    expect(els('IfcWindow')).toEqual([]);
    const free = run('opening.place', { free: { angle: 30, thickness: 250 }, levelId: l1, typeId: type('고정창'), at: [0, 9000] }).elementId;
    const n = els('IfcOpeningElement').length;
    run('elements.explode', { ids: [free] });
    expect(els('IfcOpeningElement')).toHaveLength(n);
  });

  it('큰 창 안에 끼운 문을 나누면 구멍은 창의 것 하나뿐', () => {
    const { wall, place, run, els, wallShape, q } = setup();
    const w = wall();
    const win = place(w, '고정창', 4000, { sill: 0 });
    run('familyType.edit', { typeId: q().typeOf(win)!.id, values: { W: 3000, H: 2500 } });
    const door = place(w, '외여닫이문', 4500);
    const before = wallShape(w);
    run('elements.explode', { ids: [door] });
    expect(els('IfcOpeningElement')).toEqual([]);
    expect(wallShape(w)).toBe(before);
    // 구조의 여유가 창의 구멍 밖으로 나가면 그 문의 구멍은 남긴다
    const edge = place(w, '외여닫이문', 5250);
    const next = wallShape(w);
    run('elements.explode', { ids: [edge] });
    expect(els('IfcOpeningElement')).toHaveLength(1);
    expect(wallShape(w)).toBe(next);
  });
});
