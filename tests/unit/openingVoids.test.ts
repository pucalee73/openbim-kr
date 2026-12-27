// 문·창의 보이드 셋(구조·내부·외부), 측면 마감, 벽 요소 없이 놓기 (결정사항 2026-12-27)
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { packFamily, unpackFamily } from '../../src/io/familyFile';
import { packObm, unpackObm } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { Families, openingsArea, canWrap, withReveal, withVoids, type FamilyShape } from '../../src/model/family';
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

  it('콜리의 스케치: 창틀은 구조 바깥선에 절반 걸치고, 마감은 창틀 면에서 멈추고, 단열재는 창틀 깊이만큼 단을 지어 채운다', () => {
    const { wall, win, shape, names, run, q } = setup();
    const w = wall('외벽'); // 구조 -100~100, 바깥 220, 안쪽 50
    const id = win(w);
    /** 이름: [안쪽, 바깥쪽, 창틀 밖으로 나간 폭] */
    const map = () => Object.fromEntries(shape(id).solids.flatMap((s, i) => {
      if (names(id)[i] === '유리' || names(id)[i] === '외부 창대') return [];
      const f = s.solid as any;
      return [[names(id)[i], [-f.z1, -f.z0, Math.max(...f.profile.outer.map((p: Pt) => p[0])) - 600]]];
    }));
    expect(map()).toEqual({
      창틀: [50, 150, 0],
      '내부 측면 마감': [-150, 50, 20], '외부 측면 마감 (양옆과 위)': [150, 340, 10],
      '틈 채움 (구조)': [50, 100, 30], '틈 채움 (외부마감)': [100, 150, 10],
    });
    const edit = (values: object) => run('familyType.edit', { typeId: q().typeOf(id)!.id, values });
    edit({ posOut: 30, lipOut: 0 });
    expect(map()).toMatchObject({ 창틀: [80, 180, 0], '외부 측면 마감 (양옆과 위)': [180, 320, 10], '틈 채움 (외부마감)': [100, 180, 10] });
    // 창틀이 모두 단열재 자리에 있으면, 내부 마감은 그 자리에서 외부 보이드의 폭으로 이어진다
    edit({ posOut: 100 });
    expect(map()).toMatchObject({ '내부 측면 마감': [-150, 100, 20], '내부 측면 마감 (외부마감 자리)': [100, 150, 10] });
    expect(map()['틈 채움 (구조)']).toBeUndefined();
  });

  it('측면 마감과 틈 채움은 벽과 겹치지 않는다. 비는 곳은 측면 마감 뒤뿐', () => {
    for (const kind of ['외벽', '내벽', '칸막이']) for (const values of [{}, { posOut: 110 }, { posOut: -190 }]) for (const faceFlipped of [false, true]) {
      const { wall, win, shape, names, run, q, registry } = setup();
      const w = wall(kind);
      const id = win(w, { faceFlipped });
      run('familyType.edit', { typeId: q().typeOf(id)!.id, values: { ...values, sill: false, lipOut: 0 } });
      const f = Families.of(q(), registry).frame(q().get(id, 'element') as any)!;
      const rings = shape(id).solids.map((s, i) => ({ s: s.solid as any, name: names(id)[i]! })).filter((r) => /마감|채움/.test(r.name))
        .map(({ s, name }) => ({ name, y0: -s.z1, y1: -s.z0, g: Math.max(...s.profile.outer.map((p: Pt) => p[0])) - 600 }));
      // 벽의 실제 솔리드에서 그 깊이의 구멍 폭을 읽는다. 벽은 y = 0의 가로 벽
      const list = FloorJoins.of(q(), registry).shape(w)!.solids.filter((s) => s.z0 < 1650 && s.z1 > 1650);
      const gapAt = (y: number) => {
        const wy = f.origin[1] + f.y[1] * y;
        const xs = list.filter((s) => { const v = s.profile.outer.map((p) => p[1]); return Math.min(...v) < wy && Math.max(...v) > wy; }).map((s) => s.profile.outer.map((p) => p[0]));
        return Math.min(...xs.filter((x) => Math.min(...x) > 3000).map((x) => Math.min(...x))) - 3600;
      };
      const fr = shape(id).solids[0]!.solid as any;
      const frame = { z0: -fr.z1, z1: -fr.z0 }; // 정면 스케치는 실내 쪽으로 돌출한다
      for (let y = f.wallIn + 1.3; y < f.wallOut; y += 4.7) {
        const here = rings.filter((r) => r.y0 < y && r.y1 > y);
        const label = `${kind} ${JSON.stringify(values)} ${faceFlipped} y=${y.toFixed(1)}`;
        expect(here.length, label).toBe(1);
        expect(here[0]!.g, label).toBeLessThanOrEqual(gapAt(y) + 0.01);
        if (y > frame.z0 && y < frame.z1) expect([/채움/.test(here[0]!.name), here[0]!.g], label).toEqual([true, expect.closeTo(gapAt(y), 1)]);
      }
    }
  });

  it('양쪽이 내부마감인 벽은 양쪽 모두 내부 마감이고, 창틀은 가운데에 선다', () => {
    const { wall, win, names, shape } = setup();
    const a = win(wall('내벽'));
    expect(names(a)).toEqual(['창틀', '유리', '내부 측면 마감', '내부 측면 마감 (반대쪽)', '틈 채움 (구조)']);
    expect((shape(a).solids[0]!.solid as any).z0).toBe(-50);
    const b = win(wall('칸막이', [6000, 5000], [0, 5000]), { at: [3000, 5000] });
    expect(names(b).slice(0, 2)).toEqual(['창틀', '유리']);
    expect(names(b).join()).not.toContain('외부 측면');
  });

  it('문은 구조만 30 더 크게, 아래로는 뚫지 않는다', () => {
    const { wall, run, type, hole, names } = setup();
    const w = wall('외벽');
    const d = run('opening.place', { hostId: w, typeId: type('외여닫이문', '900'), at: [3000, 0] }).elementId;
    expect(hole(w, 'structure')[0]).toBe(960);
    expect(hole(w, 'interior')[0]).toBe(900);
    expect(hole(w, 'exterior')[0]).toBe(900);
    expect(names(d)).toEqual(['문틀', '문짝', '틈 채움 (구조)']);
  });

  it('보이드가 없는 예전 패밀리는 폭 × 높이로 뚫고, 나누기를 하면 셋이 된다', () => {
    const { wall, win, hole, run, q } = setup();
    const w = wall('외벽');
    const id = win(w);
    const f = q().get(q().typeOf(id)!.family!, 'family')!;
    const { kind: _k, voids: _v, ...rest } = f;
    const added = new Set(['gapCore', 'gapIn', 'gapOut', 'lineIn', 'lineOut', 'lineInMat', 'lineInFin', 'lineOutMat', 'lineOutFin', 'fillMat', 'lipOut', 'frameIn', 'frameOut', 'wrapOut', 'wrapT', 'wrapOn', 'wrapW', 'sillFin']);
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

describe('문 자리를 비운 창에 문을 끼우기 (콜리)', () => {
  it('벽은 한 번만 뚫리고, 벽면에서 빼는 넓이도 한 번만 센다', () => {
    const { wall, win, run, type, hole, q, registry, store } = setup();
    const w = wall('외벽');
    win(w);
    const z = [0, 3000] as const;
    const area = () => openingsArea(Families.of(q(), registry).openings(w), z);
    const [one, before] = [area(), hole(w, 'structure')];
    expect(one).toBeCloseTo(1200 * 1500);
    // 창 안에 쏙 들어가는 것
    const small = run('opening.place', { hostId: w, typeId: type('고정창', '600'), at: [3100, 0], sill: 1000 }).elementId;
    expect(area()).toBeCloseTo(one);
    expect(hole(w, 'structure')).toEqual(before);
    // 반쯤 걸친 것은 나간 만큼만
    run('opening.edit', { elementId: small, at: [3600, 0] });
    expect(area()).toBeCloseTo(one + 300 * 600);
    // 떨어진 것, 벽 위로 나간 것
    run('opening.edit', { elementId: small, at: [5000, 0], sill: 2700 });
    expect(area()).toBeCloseTo(one + 600 * 300);
    expect(store.issues.filter((i) => i.severity === 'error')).toEqual([]);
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

// 콜리(2026-12-28): 측면 마감을 창대와 같은 재료로 내밀거나, 치장벽돌이 감아 들어오는 경우까지
describe('바깥 측면: 판과 감아 들이기', () => {
  const kit = (layers: readonly [string, number, PartRole][], values: object = {}) => {
    const s = setup();
    const mat = (n: string) => s.q().materials().find((m) => m.name === n)!.id;
    const name = (id: GlobalId | null) => (id ? s.q().get(id, 'material')!.name : '');
    const typeId = s.run('wallType.create', { name: '시험 외벽', layers: layers.map(([m, thickness, part]) => ({ material: mat(m), thickness, part })) }).typeId;
    const w: GlobalId = s.run('wall.create', { levelId: s.l1, typeId, lines: [{ a: [6000, 0], b: [0, 0] }], height: 3000 }).elementIds[0];
    const id = s.win(w);
    const edit = (v: object) => s.run('familyType.edit', { typeId: s.q().typeOf(id)!.id, values: v });
    if (Object.keys(values).length) edit(values);
    const f = () => Families.of(s.q(), s.registry).frame(s.q().get(id, 'element') as any)!;
    const inside = (p: Pt, ring: readonly (readonly number[])[]) => ring.reduce((c, a, i) => ((b) => (a[1]! > p[1] !== b[1]! > p[1] && p[0] < ((b[0]! - a[0]!) * (p[1] - a[1]!)) / (b[1]! - a[1]!) + a[0]! ? !c : c))(ring[(i + 1) % ring.length]!), false);
    /** 창의 좌표 (x 가로, y 실외 쪽, z 창 아래에서)에 있는 것들 */
    const at = (x: number, y: number, z: number): string[] => {
      const { origin: o, x: ux, y: uy } = f();
      const p: Pt = [o[0] + ux[0] * x + uy[0] * y, o[1] + ux[1] * x + uy[1] * y];
      const h = z + 900;
      const wall = FloorJoins.of(s.q(), s.registry).shape(w)!.solids.filter((v) => v.z0 < h && v.z1 > h && inside(p, v.profile.outer) && !(v.profile.holes ?? []).some((q) => inside(p, q.outer))).map((v) => `벽 ${name(v.material as any)}`);
      const win = s.shape(id).solids.filter((v) => {
        const g = v.solid as any;
        if (g.kind === 'extrude') return y > -g.z1 && y < -g.z0 && inside([x, z], g.profile.outer) && !(g.profile.holes ?? []).some((q: any) => inside([x, z], q.outer ?? q));
        return g.z0 < z && g.z1 > z && inside(p, g.profile.outer);
      }).map((v) => `창 ${name(v.material)}`);
      return [...wall, ...win];
    };
    /** 창 둘레를 훑어 겹친 점과 빈 점을 센다. 비어도 되는 곳은 창틀 안과 앞, 구조와의 틈 */
    const scan = () => {
      const [twice, empty]: [string[], string[]] = [[], []];
      for (let y = 103.3; y < f().wallOut; y += 7.7) for (const [x, z] of [-140, -80, -31, -13, -4, 4].flatMap((d) => [[-600 + d, 700], [600 - d, 700], [100, 1500 - d], [100, d]] as const)) {
        const here = at(x, y, z);
        const out = x < -600 || x > 600 || z < 0 || z > 1500;
        if (here.length > 1) twice.push(`${x},${y.toFixed(0)},${z}: ${here}`);
        if (out && !here.length) empty.push(`${x},${y.toFixed(0)},${z}`);
      }
      return { twice, empty };
    };
    return { ...s, w, id, edit, at, scan, f, mat };
  };
  const BRICK = [['벽돌', 90, 'exterior'], ['공기층', 30, 'exterior'], ['단열재', 100, 'exterior'], ['콘크리트', 200, 'structure'], ['석고보드', 19, 'interior']] as const;
  const STUCCO = [['일반석재', 10, 'exterior'], ['단열재', 140, 'exterior'], ['콘크리트', 180, 'structure'], ['석고보드', 19, 'interior']] as const;

  it('판: 양옆과 위, 창대의 내밀기와 재료를 따로 정한다', () => {
    const k = kit(BRICK as any, { lipOut: 20, sillOut: 50 });
    expect(k.at(-605, 330, 700)).toEqual(['창 철재']); // 외벽 면(320)에서 20까지
    expect(k.at(-605, 345, 700)).toEqual([]);
    expect([k.at(0, 360, -5), k.at(0, 375, -5)]).toEqual([['창 철재'], []]); // 창대는 50까지
    k.edit({ sillMat: k.mat('일반석재') });
    expect([k.at(0, 330, -5), k.at(-605, 330, 700)]).toEqual([['창 일반석재'], ['창 철재']]);
    expect(k.scan().twice).toEqual([]);
  });

  it('치장벽돌이 창틀까지 감아 들어온다: 두께와 재료는 벽에서, 뒤의 단열재는 물러난다', () => {
    const k = kit(BRICK as any, { wrapOut: true });
    expect(k.f().skin).toMatchObject({ thickness: 90 });
    // 창틀 바깥 면 150, 벽돌 230~320. 겉 벽돌은 창틀 가장자리까지 오고, 그 뒤 150~230은 창에 든 벽돌
    expect([k.at(-605, 300, 700), k.at(-605, 200, 700), k.at(-685, 200, 700), k.at(-695, 200, 700)]).toEqual([['벽 벽돌'], ['창 벽돌'], ['창 벽돌'], ['벽 단열재']]);
    expect([k.at(0, 200, 1505), k.at(0, 200, 1595)]).toEqual([['창 벽돌'], ['벽 단열재']]); // 위도
    expect([k.at(-605, 120, 700), k.at(-615, 120, 700)]).toEqual([['창 단열재'], ['벽 단열재']]); // 창틀 옆은 예전처럼 단열재
    expect([k.at(0, 200, -5), k.at(0, 330, -5), k.at(-605, 300, -5)]).toEqual([['창 철재'], ['창 철재'], ['벽 벽돌']]); // 창대는 벽돌 사이에
    expect(k.scan()).toEqual({ twice: [], empty: [] });
    k.edit({ sill: false }); // 네 면 모두
    expect([k.at(0, 200, -5), k.at(0, 300, -5)]).toEqual([['창 벽돌'], ['벽 벽돌']]);
    expect(k.scan()).toEqual({ twice: [], empty: [] });
  });

  it('반장 쌓기처럼 감아 들이는 두께만 다르게, 벽 유형의 재료를 바꾸면 따라 바뀐다', () => {
    const k = kit(BRICK as any, { wrapOut: true, wrapT: 45 });
    expect([k.at(-640, 200, 700), k.at(-650, 200, 700)]).toEqual([['창 벽돌'], ['벽 단열재']]);
    const t = k.q().typeOf(k.w)!;
    k.run('wallType.edit', { typeId: t.id, layers: t.layers!.map((l, i) => (i ? l : { ...l, material: k.mat('일반석재') })) });
    expect(k.at(-640, 200, 700)).toEqual(['창 일반석재']);
    expect(k.scan()).toEqual({ twice: [], empty: [] });
  });

  it('스타코처럼 얇은 마감도, 창틀이 어디 있어도 겹치거나 비지 않는다', () => {
    for (const posOut of [0, 60, 95, 120, -60]) {
      const k = kit(STUCCO as any, { wrapOut: true, posOut });
      expect(k.scan().twice, `posOut ${posOut}`).toEqual([]);
      if (posOut >= 0) expect(k.scan().empty, `posOut ${posOut}`).toEqual([]);
    }
  });

  it('외부마감이 없는 벽에서는 켜도 판으로 남고, 문에도 된다', () => {
    const s = setup();
    const a = s.win(s.wall('내벽'));
    const before = s.names(a);
    s.run('familyType.edit', { typeId: s.q().typeOf(a)!.id, values: { wrapOut: true } });
    expect(s.names(a)).toEqual(before);
    const w = s.wall('외벽', [6000, 5000], [0, 5000]);
    const typeId = s.type('외여닫이문', '900');
    s.run('familyType.edit', { typeId, values: { wrapOut: true } });
    const d = s.run('opening.place', { hostId: w, typeId, at: [3000, 5000] }).elementId;
    expect(s.names(d)).toEqual(['문틀', '문짝', '틈 채움 (구조)']); // 문틀이 외벽 면까지 와 있어 감을 자리가 없다
    expect(s.hole(w, 'exterior')[0]).toBe(900);
  });

  it('예전 구조의 창은 모양 그대로 열리고, 새 구조로 바꾸면 기본값에서는 겉모양이 같다', () => {
    const k = kit(BRICK as any);
    const fam = k.q().families().find((x) => x.name === '고정창')!;
    expect([canWrap(fam), withReveal(fam)]).toEqual([false, fam]);
    // 2026-12-27의 구조: 측면 마감이 네 면을 두르고 밑판이 창대를 겸한다
    const gone = new Set(['wrapOut', 'wrapT', 'wrapOn', 'wrapW', 'sillFin']);
    const { kind: _k, ...rest } = fam;
    const L = 'lineOut and gapOut > 0';
    const old = {
      ...rest, params: fam.params.filter((p) => !gone.has(p.key)),
      forms: fam.forms.flatMap(({ skin: _s, ...x }): any[] => {
        if (/감아|양옆/.test(x.name)) return [];
        if (x.name === '외부 측면 마감') return [{ ...x, holes: [{ rect: ['-W/2 - 0', '-0', 'W/2 + 0', 'H + 0'] }], when: 'lineOut and not (jointIn >= wallOut) and gapOut > 0 and wallOut + lipOut > frameOut' }];
        if (x.name !== '외부 창대') return [x];
        const { finish: _f, ...y } = x;
        return [{ ...y, outer: { rect: [`-W/2 - if(${L}, gapOut, 0)`, `if(${L}, -gapOut, 0)`, `W/2 + if(${L}, gapOut, 0)`, `if(${L}, 0, 20)`] }, from: `if(${L}, wallOut + lipOut, frameOut)`, when: `sill and if(${L}, not (jointIn >= wallOut) and sillOut > lipOut and wallOut + lipOut > frameOut, wallOut + sillOut > frameOut)` }];
      }),
      voids: fam.voids!.map((v) => (v.part === 'exterior' ? { part: v.part, rect: ['-W/2 - gapOut', '-gapOut', 'W/2 + gapOut', 'H + gapOut'] } : v)),
    };
    const types = k.q().familyTypes(fam.id).map((x) => ({ id: x.id, name: x.name, values: x.values }));
    const look = () => { const out: string[] = []; for (let y = 103.3; y < 360; y += 7.7) for (const [x, z] of [[-605, 700], [605, 700], [100, 1505], [100, -5], [-605, -5], [100, 5], [-615, 700]] as const) out.push(k.at(x, y, z).join()); return out; };
    k.run('family.save', { family: old, types });
    const was = look();
    const now = k.q().get(fam.id, 'family')!;
    expect(canWrap(now)).toBe(true);
    const { kind: _k2, ...up } = withReveal(now);
    k.run('family.save', { family: up, types });
    expect(canWrap(k.q().get(fam.id, 'family')!)).toBe(false);
    expect(look()).toEqual(was);
    k.edit({ wrapOut: true });
    expect(k.at(-605, 200, 700)).toEqual(['창 벽돌']);
  });
});
