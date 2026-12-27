// 패밀리 안의 패밀리 (결정사항 2026-12-27 (9))
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { packFamily, unpackFamily } from '../../src/io/familyFile';
import { packObm, unpackObm } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { buildFamily, Families, nestCopy, nestDepth, sampleFrame } from '../../src/model/family';
import { FloorJoins } from '../../src/model/floorJoin';
import { elementForms } from '../../src/model/forms';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import { MODEL_VERSION, type Element, type Family } from '../../src/model/types';
import { solidSegments } from '../../src/ui/family/shapeLines';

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
  const family = (n: string): Family => q().families().find((x) => x.name === n)!;
  const types = (n: string) => q().familyTypes(family(n).id);
  const el = (id: GlobalId) => q().get(id, 'element') as Element;
  const wall = (a: Pt = [8000, 0], b: Pt = [0, 0]): GlobalId => run('wall.create', { levelId: l1, typeId: q().all('type').find((x) => x.name.startsWith('외벽'))!.id, lines: [{ a, b }], height: 3000 }).elementIds[0];
  const args = (n: string) => { const { kind: _k, ...f } = family(n); return { family: f as any, types: types(n).map((x) => ({ id: x.id, name: x.name, values: x.values ?? {} })) }; };
  /** 창 옆에 문이 붙은 새 창 패밀리. 문은 오른쪽 끝, 높이는 창을 따라간다 */
  const combo = (over: object = {}, name = '창과 문', inner = '외여닫이문') => {
    const f = family(inner);
    const base = args('고정창');
    const { id: _i, ...rest } = base.family;
    const door = { name: '문', family: nestCopy(f, types(inner)[0]!), typeName: types(inner)[0]!.name, at: ['W/2 - 450', 0, 0], values: { W: 900, H: 'H - 100' }, ...over };
    return run('family.save', { family: { ...rest, name, nested: [door] }, types: [{ name: '3000', values: { W: 3000, H: 2400 } }] });
  };
  /** 요소들이 차지하는 모서리 (순서 없이, 절대 높이) */
  const edges = (ids: readonly GlobalId[]) => ids.flatMap((id) => elementForms(el(id), registry, q()).flatMap((f) => {
    const s = solidSegments(f, q().baseZ(el(id), registry));
    return Array.from({ length: s.length / 6 }, (_, i) => {
      const p = [s.slice(i * 6, i * 6 + 3), s.slice(i * 6 + 3, i * 6 + 6)].map((v) => v.map((n) => (Math.round(n * 100) / 100 || 0).toFixed(2)).join(','));
      return p.sort().join(' ');
    });
  })).sort();
  const hole = (id: GlobalId) => JSON.stringify(FloorJoins.of(q(), registry).shape(id)!.solids);
  const ifc = () => exportExtrusionsIfc(extrusionInputsFromModel(store.doc, registry), { projectName: 'x', fileName: 'x.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(store.doc) });
  return { registry, store, exec, run, q, l1, family, types, el, wall, args, combo, edges, hole, ifc };
}
const count = (s: string, cls: string) => s.split(`=${cls}(`).length - 1;

describe('만들기', () => {
  it('바깥 패밀리가 자리와 크기를 넘겨주고, 크기를 바꾸면 따라 바뀐다', () => {
    const { combo, q, family } = setup();
    const { typeIds } = combo();
    const f = family('창과 문');
    const build = (W: number, H: number, hand = false) => buildFamily(f, { ...q().get(typeIds[0], 'type')!.values, W, H }, hand ? { handFlipped: true } : {}, sampleFrame());
    const a = build(3000, 2400).nested[0]!;
    expect([a.at, a.shape.width, a.shape.height]).toEqual([[1050, 0, 0], 900, 2300]);
    expect(build(4000, 2100).nested[0]!.at[0]).toBe(1550);
    const b = build(3000, 2400, true).nested[0]!;
    expect([b.at[0], b.handFlipped]).toEqual([-1050, true]);
  });

  it('안팎과 높이를 옮기면 형상이 그만큼 통째로 옮겨진다', () => {
    const { combo, family } = setup();
    combo({ at: [0, 0, 0] }, 'A', '고정창');
    combo({ at: [100, 30, 200] }, 'B', '고정창');
    const pts = (n: string) => { const s = buildFamily(family(n), { W: 3000, H: 2400 }, {}, sampleFrame()).nested[0]!.shape.own.find((x) => family('고정창').forms.find((f) => f.id === x.id)!.name.includes('유리'))!; return solidSegments(s.solid); };
    const [a, b] = [pts('A'), pts('B')];
    b.forEach((v, i) => expect(v - a[i]!).toBeCloseTo([100, 30, 200][i % 3]!, 6));
  });

  it('벽은 바깥 패밀리의 보이드로만 뚫는다', () => {
    const { combo, run, wall, hole } = setup();
    const { typeIds } = combo();
    const [w1, w2] = [wall(), wall()];
    run('opening.place', { hostId: w1, typeId: typeIds[0], at: [4000, 0], sill: 0 });
    const { typeIds: plain } = (() => { const r = combo({ when: 'W < 0' }, '문 없음'); return r; })();
    run('opening.place', { hostId: w2, typeId: plain[0], at: [4000, 0], sill: 0 });
    expect(hole(w1)).toBe(hole(w2));
  });

  it('두께 방향으로 옮겨도 벽은 그대로 뚫리고, 뚫지 않게 하면 메워진다', () => {
    const { run, wall, hole, types, edges, exec } = setup();
    const w = wall();
    const solid = hole(w);
    const id = run('opening.place', { hostId: w, typeId: types('고정창')[0]!.id, at: [4000, 0] }).elementId;
    const [cut, shape] = [hole(w), edges([id])];
    run('opening.edit', { elementId: id, shift: 40 });
    expect(hole(w)).toBe(cut);
    expect(edges([id])).not.toEqual(shape);
    run('opening.edit', { elementId: id, noCut: true });
    expect(hole(w)).toBe(solid);
    const bare = run('opening.place', { hostId: w, typeId: types('개구부')[0]!.id, at: [2000, 0] }).elementId;
    expect(exec('opening.edit', { elementId: bare, noCut: true })).toMatchObject({ code: 'opening.mustCut' });
  });

  it('원본을 고쳐도 안에 든 것은 그대로', () => {
    const { combo, run, args, family } = setup();
    combo();
    const before = JSON.stringify(family('창과 문').nested);
    const a = args('외여닫이문');
    a.family.forms = a.family.forms.slice(1);
    run('family.save', a);
    expect(JSON.stringify(family('창과 문').nested)).toBe(before);
  });
});

describe('거부', () => {
  it('자기 자신, 네 겹, 개구부, 없는 파라미터, 자료형', () => {
    const { combo, exec, args, family, types } = setup();
    combo();
    const put = (into: string, what: string, over: object = {}) => {
      const a = args(into);
      a.family.nested = [{ name: 'n', family: nestCopy(family(what), types(what)[0]!), typeName: 'x', at: [0, 0, 0], ...over }];
      return exec('family.save', a);
    };
    expect(put('외여닫이문', '외여닫이문')).toMatchObject({ ok: false, code: 'family.self' });
    expect(put('외여닫이문', '창과 문')).toMatchObject({ ok: false, code: 'family.self' });
    expect(put('두 칸 창', '개구부').ok).toBe(false);
    expect(put('개구부', '고정창').ok).toBe(false);
    expect(put('두 칸 창', '고정창', { values: { 없음: 1 } })).toMatchObject({ code: 'family.invalid' });
    expect(put('두 칸 창', '고정창', { values: { W: 'Q + 1' } })).toMatchObject({ code: 'family.invalid' });
    expect(put('두 칸 창', '고정창', { values: { W: 'W > 1' } }).ok).toBe(false);
    combo({}, '세 겹', '창과 문');
    expect(nestDepth(family('세 겹'))).toBe(3);
    expect(put('두 칸 창', '세 겹').ok).toBe(false);
  });
});

describe('익스플로드', () => {
  for (const [name, flips] of [['그대로', {}], ['뒤집은 것', { handFlipped: true, faceFlipped: true }]] as const)
    it(`한 겹만 풀리고 모양과 벽의 구멍은 그대로: ${name}`, () => {
      const { combo, run, wall, edges, hole, el, q, exec, registry } = setup();
      const { typeIds } = combo({ at: ['W/2 - 450', 20, 50], handFlipped: true });
      const w = wall([7000, 1000], [0, 0]);
      const id = run('opening.place', { hostId: w, typeId: typeIds[0], at: [3000, 400], sill: 100, ...flips }).elementId;
      const [shape, cut] = [edges([id]), hole(w)];
      const { elementIds } = run('elements.explode', { ids: [id] });
      expect(edges(elementIds)).toEqual(shape);
      expect(hole(w)).toBe(cut);
      const door = elementIds.map(el).find((e: Element) => e.ifcClass === 'IfcDoor')!;
      expect(door).toMatchObject({ params: { baseOffset: 150 }, recipe: { noCut: true, shift: 20 } });
      expect(q().families('door').filter((f) => f.name.startsWith('외여닫이문'))).toHaveLength(1); // 원본과 같으니 원본을 쓴다
      expect(Families.of(q(), registry).openings(w)).toHaveLength(1);
      // 남은 문을 한 번 더: 구멍을 새로 만들지 않는다
      const again = run('elements.explode', { ids: [door.id] }).elementIds;
      expect(edges([...elementIds.filter((x: string) => x !== door.id), ...again])).toEqual(shape);
      expect(hole(w)).toBe(cut);
      expect(exec('opening.edit', { elementId: id, sill: 0 }).ok).toBe(false);
    });

  it('벽 없이 놓은 것, 원본이 달라졌을 때', () => {
    const { combo, run, edges, l1, q, args } = setup();
    const { typeIds } = combo({ at: [500, -30, 0] });
    const a = args('외여닫이문');
    a.family.forms = a.family.forms.slice(1);
    run('family.save', a);
    const id = run('opening.place', { free: { angle: 35, thickness: 250 }, levelId: l1, typeId: typeIds[0], at: [500, 900] }).elementId;
    const shape = edges([id]);
    expect(edges(run('elements.explode', { ids: [id] }).elementIds)).toEqual(shape);
    const doors = q().families('door').filter((f) => f.name.startsWith('외여닫이문'));
    expect(doors).toHaveLength(2);
    expect(doors[1]!.sourceId).toBeUndefined();
  });
});

describe('파일과 IFC', () => {
  it('.obf와 .obm으로 오가고, 안에 든 것이 없으면 예전 형식으로 적는다', async () => {
    const { combo, store, q, family, registry } = setup();
    const { familyId } = combo();
    const text = packFamily(q(), familyId);
    expect(JSON.parse(text).version).toBe(3); // 안에 든 기본 창이 벽의 겉 마감을 쓴다
    expect(JSON.parse(packFamily(q(), family('책장').id)).version).toBe(1);
    const other = setup();
    const { args } = unpackFamily(text, other.q(), (n) => `${n} 2`);
    other.run('family.save', args);
    const [a, b] = [family('창과 문'), other.family('창과 문')];
    expect(b.nested![0]!.values).toEqual(a.nested![0]!.values);
    const mats = (f: Family) => f.nested![0]!.family.params.filter((p) => p.dataType === 'material').map((p) => p.value as string);
    expect(mats(b).map((m) => other.q().get(m, 'material')?.name)).toEqual(mats(a).map((m) => q().get(m, 'material')?.name));
    expect(store.doc.version).toBe(MODEL_VERSION);
    const back = await unpackObm(await packObm(store.doc, 'test'));
    expect(new ModelStore(back, registry).query().families().find((f) => f.name === '창과 문')).toEqual(a);
  });

  it('따로 세면 같은 개구부를 채우는 문이 하나 더 나가고, 아니면 창의 몸에 합친다', () => {
    const out = (shared: boolean) => {
      const s = setup();
      if (shared) { const a = s.args('외여닫이문'); a.family.shared = true; s.run('family.save', a); }
      const { typeIds } = s.combo();
      s.run('opening.place', { hostId: s.wall(), typeId: typeIds[0], at: [4000, 0], sill: 0 });
      return s.ifc();
    };
    const [one, two] = [out(false), out(true)];
    expect(['IFCWINDOW', 'IFCDOOR', 'IFCOPENINGELEMENT', 'IFCRELFILLSELEMENT'].map((c) => count(one, c))).toEqual([1, 0, 1, 1]);
    expect(['IFCWINDOW', 'IFCDOOR', 'IFCOPENINGELEMENT', 'IFCRELFILLSELEMENT'].map((c) => count(two, c))).toEqual([1, 1, 1, 2]);
    expect(count(one, 'IFCEXTRUDEDAREASOLID')).toBe(count(two, 'IFCEXTRUDEDAREASOLID'));
  });
});
