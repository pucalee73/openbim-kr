// 문·창의 보이드 셋(구조·내부·외부), 측면 마감, 벽 요소 없이 놓기 (결정사항 2026-12-27)
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { packFamily, unpackFamily } from '../../src/io/familyFile';
import { packObm, unpackObm } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { Families, withVoids, type FamilyShape } from '../../src/model/family';
import { FloorJoins } from '../../src/model/floorJoin';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import type { PartRole } from '../../src/model/types';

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
  const wallType = (s: string) => q().all('type').find((x) => x.ifcClass === 'IfcWallType' && x.name.startsWith(s))!.id;
  const wall = (kind: string, a: Pt = [6000, 0], b: Pt = [0, 0]): GlobalId => run('wall.create', { levelId: l1, typeId: wallType(kind), lines: [{ a, b }], height: 3000 }).elementIds[0];
  const type = (f: string, size: string) => q().familyTypes(q().families().find((x) => x.name === f)!.id).find((x) => x.name.startsWith(size))!.id;
  const win = (hostId: GlobalId, extra: object = {}): GlobalId => run('opening.place', { hostId, typeId: type('고정창', '1200'), at: [3000, 0], sill: 900, ...extra }).elementId;
  const shape = (id: GlobalId): FamilyShape => Families.of(q(), registry).shape(q().get(id, 'element') as any)!;
  const names = (id: GlobalId) => {
    const f = q().get(q().typeOf(id)!.family!, 'family')!;
    return shape(id).solids.map((s) => f.forms.find((x) => x.id === s.id)!.name);
  };
  /** 벽에서 그 구분의 구멍: 높이 1650(창 가운데)에서 빈 폭, 가운데에서 빈 높이 */
  const hole = (w: GlobalId, part: PartRole) => {
    const list = FloorJoins.of(q(), registry).shape(w)!.solids.filter((s) => s.part === part);
    const xs = list.filter((s) => s.z0 < 1650 && s.z1 > 1650).map((s) => s.profile.outer.map((p) => p[0]));
    const mid = list.filter((s) => { const x = s.profile.outer.map((p) => p[0]); return Math.min(...x) < 3000 && Math.max(...x) > 3000; });
    return [
      Math.min(...xs.filter((x) => Math.min(...x) > 3000).map((x) => Math.min(...x))) - Math.max(...xs.filter((x) => Math.max(...x) < 3000).map((x) => Math.max(...x))),
      Math.min(...mid.filter((s) => s.z0 > 1650).map((s) => s.z0)) - Math.max(...mid.filter((s) => s.z1 < 1650).map((s) => s.z1)),
    ].map((n) => Math.round(n * 100) / 100);
  };
  const volume = (id: GlobalId) => q().derived(q().get(id, 'element')!, registry)!.volume;
  return { registry, store, exec, run, q, l1, wall, type, win, shape, names, hole, volume };
}

describe('보이드 셋', () => {
  it('구조는 30, 내부는 20, 외부는 10만큼 사방으로 더 크게 뚫는다. 여유를 고치면 따라간다', () => {
    const { wall, win, hole, run, q } = setup();
    const w = wall('외벽');
    const id = win(w);
    expect(hole(w, 'structure')).toEqual([1260, 1560]);
    expect(hole(w, 'interior')).toEqual([1240, 1540]);
    expect(hole(w, 'exterior')).toEqual([1220, 1520]);
    run('familyType.edit', { typeId: q().typeOf(id)!.id, values: { gapCore: 50, gapIn: 12 } });
    expect(hole(w, 'structure')).toEqual([1300, 1600]);
    expect(hole(w, 'interior')).toEqual([1224, 1524]);
    expect(hole(w, 'exterior')).toEqual([1220, 1520]);
  });

  it('창을 안팎으로 뒤집으면 보이드도 함께 뒤집힌다', () => {
    const { wall, win, hole } = setup();
    const w = wall('외벽');
    win(w, { faceFlipped: true });
    expect(hole(w, 'interior')).toEqual([1220, 1520]);
    expect(hole(w, 'exterior')).toEqual([1240, 1540]);
  });

  it('측면 마감과 틈 채움이 뚫은 자리를 빈틈도 겹침도 없이 메운다', () => {
    for (const kind of ['외벽', '내벽', '칸막이']) for (const values of [{}, { pos: 160 }, { pos: -90 }]) for (const faceFlipped of [false, true]) {
      const { wall, win, volume, shape, names, run, q, registry } = setup();
      const w = wall(kind);
      const solid = (id: GlobalId) => FloorJoins.of(q(), registry).shape(id)!.solids.reduce((n, s) => n + s.profile.outer.reduce((k, p, i, a) => k + p[0] * a[(i + 1) % a.length]![1] - a[(i + 1) % a.length]![0] * p[1], 0) / 2 * (s.z1 - s.z0), 0);
      const full = solid(w);
      const id = win(w, { faceFlipped });
      run('familyType.edit', { typeId: q().typeOf(id)!.id, values: { ...values, sill: false } });
      const list = names(id);
      const ring = shape(id).solids.filter((_, i) => /마감|채움/.test(list[i]!)).reduce((n, s) => {
        const f = s.solid as any;
        const area = (o: Pt[]) => Math.abs(o.reduce((k, p, i) => k + p[0] * o[(i + 1) % o.length]![1] - o[(i + 1) % o.length]![0] * p[1], 0) / 2);
        return n + (area(f.profile.outer) - (f.profile.holes ?? []).reduce((k: number, h: any) => k + area(h.outer), 0)) * (f.z1 - f.z0);
      }, 0);
      const f = Families.of(q(), registry).frame(q().get(id, 'element') as any)!;
      expect((full - solid(w) - ring) / 1e6, `${kind} ${JSON.stringify(values)} ${faceFlipped}`).toBeCloseTo((1200 * 1500 * (f.wallOut - f.wallIn)) / 1e6, 1);
      expect(volume(w)).toBeGreaterThan(0);
    }
  });

  it('양쪽이 내부마감인 벽은 내부 마감이 벽 전체를 감싸고, 구조가 없으면 틈 채움도 없다', () => {
    const { wall, win, names } = setup();
    expect(names(win(wall('내벽')))).toEqual(['창틀', '유리', '내부 측면 마감', '틈 채움 (실내 쪽)']);
    expect(names(win(wall('칸막이', [6000, 5000], [0, 5000]), { at: [3000, 5000] }))).toEqual(['창틀', '유리', '내부 측면 마감']);
  });

  it('문은 구조만 30 더 크게, 아래로는 뚫지 않는다', () => {
    const { wall, run, type, hole, names } = setup();
    const w = wall('외벽');
    const d = run('opening.place', { hostId: w, typeId: type('외여닫이문', '900'), at: [3000, 0] }).elementId;
    expect(hole(w, 'structure')[0]).toBe(960);
    expect(hole(w, 'interior')[0]).toBe(900);
    expect(hole(w, 'exterior')[0]).toBe(900);
    expect(names(d)).toContain('틈 채움 (실내 쪽)');
  });

  it('보이드가 없는 예전 패밀리는 폭 × 높이로 뚫고, 나누기를 하면 셋이 된다', () => {
    const { wall, win, hole, run, q } = setup();
    const w = wall('외벽');
    const id = win(w);
    const f = q().get(q().typeOf(id)!.family!, 'family')!;
    const { kind: _k, voids: _v, ...rest } = f;
    const added = new Set(['gapCore', 'gapIn', 'gapOut', 'lineIn', 'lineOut', 'lineInMat', 'lineInFin', 'lineOutMat', 'lineOutFin', 'fillMat', 'seam']);
    const old = {
      ...rest, params: rest.params.filter((p) => !added.has(p.key)),
      forms: rest.forms.filter((x) => !/마감|채움/.test(x.name)).map((x) => (x.name === '외부 창대' ? { id: x.id, name: x.name, plane: 'front', outer: { rect: ['-W/2', 0, 'W/2', 20] }, from: 'pos + depth/2', to: 'wallOut + sillOut', material: 'sillMat', when: 'sill and wallOut + sillOut > pos + depth/2' } : x)),
    };
    const types = q().familyTypes(f.id).map((x) => ({ id: x.id, name: x.name, values: x.values }));
    run('family.save', { family: old, types });
    for (const p of ['structure', 'interior', 'exterior'] as const) expect(hole(w, p)).toEqual([1200, 1500]);
    const split = withVoids(old as any, (n) => q().materials().find((m) => m.name === n)!.id);
    run('family.save', { family: split, types });
    const bare = (x: any) => ({ ...x, forms: x.forms.map(({ id: _i, ...y }: any) => y) });
    expect(bare(q().get(f.id, 'family'))).toEqual(bare(f));
    expect(withVoids(split, () => null).params.length).toBe(split.params.length); // 두 번 해도 겹치지 않는다
  });

  it('틀린 보이드는 거부한다. 파일로 오가도 남는다', () => {
    const { q, exec } = setup();
    const f = q().families().find((x) => x.name === '고정창')!;
    const { kind: _k, ...family } = f;
    const types = q().familyTypes(f.id).map((x) => ({ id: x.id, name: x.name, values: x.values }));
    const bad = (voids: object[], text: string) => {
      const r = exec('family.save', { family: { ...family, voids }, types }) as any;
      expect(r.ok).toBe(false);
      expect(r.issues?.[0]?.message ?? r.message).toContain(text);
    };
    bad([{ part: 'structure', rect: [0, 0, 0, 'H'] }], '구조 보이드');
    bad([{ part: 'interior', rect: ['없음', 0, 'W', 'H'] }], '내부 보이드: 없는 파라미터');
    bad([f.voids![0]!, f.voids![0]!], '같은 구분');
    const other = setup();
    expect(unpackFamily(packFamily(q(), f.id), other.q(), (n) => `${n}2`).args.family.voids).toEqual(f.voids);
  });
});

describe('벽 요소 없이 놓기', () => {
  it('놓고, 고치고, 옮기고, 돌리고, 대칭하고, 저장한다', async () => {
    const { run, exec, type, q, l1, store, registry, shape } = setup();
    const typeId = type('고정창', '1200');
    const free = { angle: 90, thickness: 250 };
    const { elementId: id } = run('opening.place', { free, levelId: l1, typeId, at: [1000, 2000], sill: 700 });
    const el = () => q().get(id, 'element') as any;
    expect(el().recipe).toEqual({ kind: 'family', at: [1000, 2000], free });
    expect(Families.of(q(), registry).frame(el())).toMatchObject({ y: [expect.closeTo(0), 1], wallOut: 125, wallIn: -125 });
    expect(shape(id).solids.length).toBeGreaterThan(3);
    expect(store.issues.filter((i) => i.severity === 'error')).toEqual([]);
    run('elements.move', { ids: [id], delta: [500, 0] });
    expect(el().recipe.at).toEqual([1500, 2000]);
    run('elements.rotate', { ids: [id], center: [1500, 2000], angle: 30 });
    expect(el().recipe.free.angle).toBeCloseTo(120);
    run('elements.mirror', { ids: [id], axis: [[1500, 0], [1500, 1]], copy: false });
    expect(el().recipe).toMatchObject({ handFlipped: true, free: { thickness: 250 } });
    expect(el().recipe.free.angle).toBeCloseTo(60);
    run('elements.copy', { ids: [id], delta: [3000, 0] });
    run('opening.edit', { elementId: id, free: { angle: 0, thickness: 300 } });
    expect(el().recipe.free).toEqual({ angle: 0, thickness: 300 });
    const back = await unpackObm(await packObm(store.doc, 'test'));
    expect(new ModelStore(back, registry).issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(exec('opening.place', { typeId, at: [0, 0] }).ok).toBe(false);
    expect(exec('opening.place', { typeId, at: [0, 0], free: { angle: 0, thickness: 0 }, levelId: l1 }).ok).toBe(false);
  });

  it('벽에 붙였다 떼었다 한다', () => {
    const { run, wall, win, q, hole } = setup();
    const w = wall('외벽');
    const id = win(w);
    run('opening.edit', { elementId: id, free: { angle: 90, thickness: 300 } });
    expect(q().relatingOf('hosts', id)).toEqual([]);
    run('opening.edit', { elementId: id, hostId: w });
    expect((q().get(id, 'element') as any).recipe.free).toBeUndefined();
    expect(hole(w, 'structure')).toEqual([1260, 1560]);
  });
});
