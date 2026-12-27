// 문·창 패밀리: 수식, 벽 뚫기, 벽과 함께 움직이기, 패밀리 고치기, 저장·이행
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { evaluate, namesIn } from '../../src/model/expr';
import { packObm, readModel, unpackObm } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { buildFamily, Families, FAMILY_PRESETS, isFamily, sampleFrame } from '../../src/model/family';
import { FloorJoins } from '../../src/model/floorJoin';
import { elementParts } from '../../src/model/forms';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import type { Family } from '../../src/model/types';
import { isHollow } from '../../src/model/types';
import { typeLayers, wallWidth } from '../../src/model/wall';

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
  const wallTypes = q().all('type').filter((x) => x.ifcClass === 'IfcWallType');
  const wall = (a: Pt, b: Pt, extra: { mid?: Pt; type?: number } = {}): GlobalId => run('wall.create', { levelId: l1, typeId: wallTypes[extra.type ?? 0]!.id, lines: [{ a, b, ...(extra.mid ? { mid: extra.mid } : {}) }], height: 3000 }).elementIds[0];
  const family = (name: string): Family => q().families().find((f) => f.name === name)!;
  // 여유와 측면 마감은 openingVoids.test.ts에서 본다. 여기서는 폭 × 높이만큼 뚫는 창으로
  for (const f of q().families().filter((x) => x.category === 'window' || x.category === 'door')) for (const x of q().familyTypes(f.id)) run('familyType.edit', { typeId: x.id, values: { gapCore: 0, gapIn: 0, gapOut: 0 } });
  const type = (name: string) => q().familyTypes(family(name).id)[0]!;
  const place = (hostId: GlobalId, name: string, at: Pt, extra: object = {}): GlobalId => run('opening.place', { hostId, typeId: q().familyTypes(family(name).id).find((x) => /^(1200|900|1800)/.test(x.name))!.id, at, ...extra }).elementId;
  const volume = (id: GlobalId) => q().derived(q().get(id, 'element')!, registry)!.volume;
  const el = (id: GlobalId) => q().get(id, 'element') as any;
  const width = (t = 0) => wallWidth(typeLayers(wallTypes[t]).filter((l) => !isHollow(l)));
  return { registry, store, ex, exec, run, q, l1, wall, family, type, place, volume, el, width };
}

describe('수식', () => {
  const v = (s: string, o: Record<string, any> = {}) => evaluate(s, (n) => o[n]);
  it('셈·비교·함수·한글 이름', () => {
    expect(v('W/2 - 틀폭 * 2', { W: 1200, 틀폭: 60 })).toBe(480);
    expect(v('-2 * -(3 + 4)')).toBe(14);
    expect(v('10 - 4 - 3')).toBe(3);
    expect(v("if(W > 1500 and not 작음, 60, 40)", { W: 1600, 작음: false })).toBe(60);
    expect(v("종류 == '고정'", { 종류: '고정' })).toBe(true);
    expect(v('min(3, max(1, 2)) + round(2.6) + sin(30)')).toBeCloseTo(5.5);
    expect(namesIn('if(a > b, 가로, min(a, 2))')).toEqual(['a', 'b', '가로']);
  });
  it('틀린 수식은 까닭을 말한다', () => {
    for (const s of ['1 +', '(1', 'foo(1)', '1 / 0', 'min()', '1 2', 'a $ b', 'constructor(1)', 'true + 1', '('.repeat(200)]) expect(() => v(s, { a: 1, b: 2 }), s).toThrow();
  });
});

describe('패밀리', () => {
  it('처음 들어 있는 패밀리는 모두 만들어진다', () => {
    const { q } = setup();
    expect(q().families().map((f) => f.name).sort()).toEqual(FAMILY_PRESETS.map((p) => p.name).sort());
    for (const f of q().families()) for (const x of q().familyTypes(f.id)) for (const hand of [true, undefined] as const) {
      const s = buildFamily(f, x.values!, { handFlipped: hand }, sampleFrame());
      expect(s.width).toBe(x.values!.W ?? f.params.find((p) => p.key === 'W')!.value);
      if (f.category === 'opening') expect(s.solids).toEqual([]);
      else expect(s.solids.length).toBeGreaterThan(1);
    }
  });

  it('창을 놓으면 벽이 뚫리고, 유형의 폭을 바꾸면 따라간다. 실행 취소도', () => {
    const { wall, place, volume, run, q, el, store, width } = setup();
    const w = wall([0, 0], [6000, 0]);
    const full = volume(w);
    const win = place(w, '고정창', [3000, 700]);
    expect(el(win).recipe.at).toEqual([3000, 0]);
    expect(el(win).params.baseOffset).toBe(900);
    expect(full - volume(w)).toBeCloseTo(1200 * 1500 * width(), -3);
    run('familyType.edit', { typeId: q().typeOf(win)!.id, values: { W: 2000 } });
    expect(full - volume(w)).toBeCloseTo(2000 * 1500 * width(), -3);
    store.undo();
    store.undo();
    expect(volume(w)).toBeCloseTo(full);
  });

  it('곡면 벽도 뚫린다', () => {
    const { wall, place, volume, width } = setup();
    const w = wall([0, 0], [6000, 0], { mid: [3000, 1500] });
    const full = volume(w);
    place(w, '고정창', [3000, 1400]);
    const cut = (full - volume(w)) / (1200 * 1500 * width());
    expect(cut).toBeGreaterThan(0.98);
    expect(cut).toBeLessThan(1.08);
  });

  it('익스플로드한 벽은 조각마다 뚫리고, 마감 조각을 골라 놓아도 구조에 붙는다', () => {
    const { wall, place, volume, run, q, width } = setup();
    const w = wall([0, 0], [6000, 0]);
    const a = volume(w);
    const win = place(w, '고정창', [2000, 0]);
    const cut = a - volume(w);
    const pieces: GlobalId[] = run('elements.explode', { ids: [w] }).elementIds;
    expect(pieces.length).toBeGreaterThan(1);
    expect(a - pieces.reduce((n, p) => n + volume(p), 0)).toBeCloseTo(cut, -3);
    expect(q().relatingOf('hosts', win)).toEqual([w]);
    const other = place(pieces.find((p) => p !== w)!, '고정창', [4500, 0]);
    expect(q().relatingOf('hosts', other)).toEqual([w]);
    expect(a - pieces.reduce((n, p) => n + volume(p), 0)).toBeCloseTo(2 * 1200 * 1500 * width(), -3);
  });

  it('벽을 옮기고 복사하고 대칭하고 돌리고 지우면 문·창이 함께 간다', () => {
    const { wall, place, volume, run, q, el, registry } = setup();
    const w = wall([0, 0], [6000, 0]);
    const d = place(w, '외여닫이문', [1000, 0]);
    const v = volume(w);
    run('elements.move', { ids: [w], delta: [500, 2000, 300] });
    expect(el(d).recipe.at).toEqual([1500, 2000]);
    expect(el(d).params.baseOffset).toBe(300);
    expect(volume(w)).toBeCloseTo(v);
    const [copy] = run('elements.copy', { ids: [w], delta: [0, 5000] }).elementIds;
    const d2 = q().relatedOf('hosts', copy)[0]!;
    expect(d2).not.toBe(d);
    expect(el(d2).recipe.at).toEqual([1500, 7000]);
    expect(volume(copy)).toBeCloseTo(v);
    // 대칭: 문의 형상까지 거울상
    const pts = (id: GlobalId) => Families.of(q(), registry).shape(el(id))!.symbol.flatMap((l) => [l.a, l.b]).map((p) => p.map((n) => Math.round(n)));
    const [mir] = run('elements.mirror', { ids: [copy], axis: [[0, 0], [0, 1000]] }).elementIds;
    const d3 = q().relatedOf('hosts', mir)[0]!;
    expect(pts(d3)).toEqual(pts(d2).map(([x, y]) => [-x! || 0, y]));
    const at = pts(d2);
    run('elements.rotate', { ids: [copy], center: [0, 0], angle: 90 });
    expect(pts(d2)).toEqual(at.map(([x, y]) => [-y! || 0, x]));
    run('elements.delete', { ids: [w] });
    expect(q().get(d, 'element')).toBeUndefined();
  });

  it('문만 옮기면 벽을 따라 미끄러지고, 문만 대칭하면 그 벽 안에서 뒤집힌다', () => {
    const { wall, place, run, q, el, exec, registry } = setup();
    const w = wall([0, 0], [6000, 0]);
    const d = place(w, '외여닫이문', [1000, 0]);
    const pts = (id: GlobalId) => Families.of(q(), registry).shape(el(id))!.symbol.flatMap((l) => [l.a, l.b]).map((p) => p.map((n) => Math.round(n)));
    run('elements.move', { ids: [d], delta: [800, 900] });
    const f = Families.of(q(), registry).frame(el(d))!;
    expect(f.origin[0]).toBeCloseTo(1800);
    const before = pts(d);
    const [m] = run('elements.mirror', { ids: [d], axis: [[3000, 0], [3000, 1]] }).elementIds;
    expect(pts(m)).toEqual(before.map(([x, y]) => [6000 - x!, y]));
    // 벽과 나란한 축: 안팎이 바뀐다 (좌우는 그대로)
    run('elements.mirror', { ids: [d], axis: [[0, 0], [1000, 0]], copy: false });
    expect(!!el(d).recipe.faceFlipped).toBe(true);
    expect(pts(d)[0]![0]).toBe(before[0]![0]);
    expect(exec('elements.rotate', { ids: [d], center: [1800, 0], angle: 30 }).ok).toBe(false);
    expect(exec('elements.move', { ids: [d], delta: [-1700, 0] })).toMatchObject({ ok: false, issues: [{ code: 'opening.outside' }] });
  });

  it('양 끝이 물린 벽을 비스듬히 옮겨도 창은 벽에서 제자리', () => {
    const { wall, place, run, q, el, registry } = setup();
    const w = wall([0, 0], [6000, 0]);
    wall([0, -3000], [0, 0]);
    wall([6000, 0], [6000, -3000]);
    const win = place(w, '고정창', [3000, 0]);
    run('elements.move', { ids: [w], delta: [700, 500] });
    expect(Families.of(q(), registry).frame(el(win))!.origin[0]).toBeCloseTo(3000);
    expect(FloorJoins.of(q(), registry).shape(w)!.solids.length).toBeGreaterThan(3);
  });
});

describe('패밀리 고치기', () => {
  const save = (f: Family, types: readonly any[], over: object = {}) => {
    const { kind: _k, ...family } = f;
    return { family: { ...family, ...over }, types: types.map((x) => ({ id: x.id, name: x.name, values: x.values })) };
  };

  it('파라미터를 새로 만들고 수식에 쓴다. 인스턴스 값은 놓은 것마다', () => {
    const { wall, place, run, q, el, family, registry, exec } = setup();
    const w = wall([0, 0], [6000, 0]);
    const a = place(w, '고정창', [1500, 0]);
    const b = place(w, '고정창', [4500, 0]);
    const f = family('고정창');
    const params = [...f.params, { key: '루버수', name: '루버 수', dataType: 'number', scope: 'instance', value: 0 }];
    const forms = [...f.forms, { name: '루버', plane: 'side', outer: { rect: ['pos + 60', 100, 'pos + 90', 'H - 100'] }, from: '-W/2 + 100', to: '-W/2 + 100 + 루버수 * 10', material: 'sillMat', when: '루버수 > 0' }];
    run('family.save', save(f, q().familyTypes(f.id), { params, forms }));
    const n = (id: GlobalId) => Families.of(q(), registry).shape(el(id))!.solids.length;
    expect([n(a), n(b)]).toEqual([3, 3]);
    run('opening.edit', { elementId: a, values: { 루버수: 5 } });
    expect([n(a), n(b)]).toEqual([4, 3]);
    // 파라미터를 지우면 놓은 것의 값도 정리된다
    run('family.save', save(f, q().familyTypes(f.id)));
    expect(isFamily(el(a)) && el(a).recipe.values).toBeUndefined();
    expect(exec('family.save', save(f, q().familyTypes(f.id).slice(0, 1))).ok).toBe(false); // 1200은 쓰는 중
  });

  it('틀린 패밀리는 거부하고 모델은 그대로', () => {
    const { family, exec, q, store } = setup();
    const f = family('고정창');
    const types = q().familyTypes(f.id);
    const doc = store.doc;
    const bad = (over: object, text: string) => {
      const r = exec('family.save', save(f, types, over)) as any;
      expect(r.ok).toBe(false);
      expect(r.issues?.[0]?.message ?? r.message).toContain(text);
    };
    const set = (key: string, p: object) => ({ params: f.params.map((x) => (x.key === key ? { ...x, ...p } : x)) });
    bad({ params: f.params.filter((p) => p.key !== 'H') }, 'H');
    bad(set('depth', { formula: 'frame * 2 + 없음' }), '없는 파라미터: 없음');
    bad({ params: f.params.map((x) => (x.key === 'depth' ? { ...x, formula: 'frame' } : x.key === 'frame' ? { ...x, formula: 'depth' } : x)) }, '물고 돎');
    bad(set('frame', { value: 800 }), '창틀');
    bad({ forms: [{ ...f.forms[0]!, when: 'W >' }] }, '창틀');
    bad(set('pos', { key: 'min' }), '쓸 수 없는 이름');
    expect(store.doc).toBe(doc);
  });

  it('다른 파일에서 온 패밀리: 같은 이름의 재료를 쓰고 없는 재료는 만든다', () => {
    const { family, run, q } = setup();
    const other = setup();
    const f = other.family('외여닫이문');
    const oak = other.run('material.create', { name: '오크', cutWeight: 0.1 }).materialId;
    const params = f.params.map((p) => (p.key === 'leafMat' ? { ...p, value: oak } : p));
    const materials = other.q().materials().map(({ id, name, cutWeight }) => ({ id, name, cutWeight }));
    const { id, kind: _k, ...rest } = f;
    const n = q().materials().length;
    const r = run('family.save', { family: { ...rest, name: '현관문', params, sourceId: id }, types: [{ name: '1000 × 2100', values: { W: 1000 } }], materials });
    expect(q().materials().length).toBe(n + 1);
    const got = q().get(r.familyId, 'family')!;
    expect(got.sourceId).toBe(id);
    expect(q().get(got.params.find((p) => p.key === 'leafMat')!.value as GlobalId, 'material')!.name).toBe('오크');
    expect(got.params.find((p) => p.key === 'frameMat')!.value).toBe(family('외여닫이문').params.find((p) => p.key === 'frameMat')!.value);
  });

  it('편집기에서 고친 재료는 프로젝트에도, 파일로 온 재료는 이 문서의 것을 그대로', () => {
    const { run, q, family } = setup();
    const f = family('고정창');
    const glass = q().materials().find((m) => m.name === '유리')!;
    expect(glass.transparency).toBe(70);
    const args = { ...save(f, q().familyTypes(f.id)), materials: [{ id: glass.id, name: '유리', cutWeight: 0.1, transparency: 40 }] };
    run('family.save', args);
    expect(q().get(glass.id, 'material')!.transparency).toBe(70);
    run('family.save', { ...args, updateMaterials: true });
    expect(q().get(glass.id, 'material')!.transparency).toBe(40);
    run('material.edit', { materialId: glass.id, transparency: 0 });
    expect(q().get(glass.id, 'material')).not.toHaveProperty('transparency');
  });

  it('쓰는 재료는 못 지우고, 유형의 재료를 바꾸면 형상이 따른다', () => {
    const { wall, place, run, q, exec, el, registry } = setup();
    const win = place(wall([0, 0], [6000, 0]), '고정창', [3000, 0]);
    const wood = q().materials().find((m) => m.name === '목재')!.id;
    const pvc = q().materials().find((m) => m.name === 'PVC 창틀')!.id;
    expect(exec('material.delete', { materialId: pvc })).toMatchObject({ ok: false, code: 'material.inUse' });
    run('familyType.edit', { typeId: q().typeOf(win)!.id, values: { frameMat: wood } });
    expect(elementParts(el(win), registry, q()).map((p) => p.material)).toContain(wood);
    expect(exec('familyType.edit', { typeId: q().typeOf(win)!.id, values: { frameMat: win } }).ok).toBe(false);
  });
});

describe('저장', () => {
  it('저장했다 열면 같고, 버전 11 문서에는 기본 패밀리가 생긴다 (같은 이름의 재료는 그대로)', async () => {
    const { wall, place, store, registry } = setup();
    place(wall([0, 0], [6000, 0]), '외여닫이문', [3000, 0], { handFlipped: true, values: { swing: false } });
    const back = await unpackObm(await packObm(store.doc, 'test'));
    expect(back).toEqual(JSON.parse(JSON.stringify(store.doc)));
    expect(new ModelStore(back, registry).issues.filter((i) => i.severity === 'error')).toEqual([]);
    const fresh = createEmptyModel();
    const keep = Object.values(fresh.entities).filter((e) => e.kind !== 'family' && !(e.kind === 'type' && e.family) && !(e.kind === 'material' && ['유리', '철재', 'PVC 창틀'].includes(e.name)));
    const old = { ...fresh, version: 11, entities: Object.fromEntries(keep.map((e) => [e.id, e])) };
    const up = readModel(JSON.parse(JSON.stringify(old)));
    expect(Object.values(up.entities).filter((e) => e.kind === 'family')).toHaveLength(FAMILY_PRESETS.length);
    expect(Object.values(up.entities).filter((e) => e.kind === 'material' && e.name === '목재')).toHaveLength(1);
    expect(new ModelStore(up, registry).issues.filter((i) => i.severity === 'error')).toEqual([]);
  });
});
