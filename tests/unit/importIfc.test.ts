// IFC 가져오기 (결정사항 2026-12-30 (9)): 메시에서 벽·바닥·개구부를 되살리고, 나머지는 익스트루전이나 면 덩어리로
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { meshResult, meshVolume } from '../../src/geometry/meshSolid';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, joinsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { readIfc, type RawIfc, type RawProduct } from '../../src/ifc/readIfc';
import { mergeTris } from '../../src/ifc/recognize';
import { buildIfcModel, layerParts } from '../../src/io/importIfc';
import { mergeEntities } from '../../src/io/otherModel';
import { createEmptyModel } from '../../src/model/factory';
import { raiseForm, scaleForm, transformForm } from '../../src/model/forms';
import { newGlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelQuery } from '../../src/model/query';
import { ModelStore } from '../../src/model/store';
import type { Element, MeshForm, ModelDoc, WallRecipe } from '../../src/model/types';
import { validateModel } from '../../src/model/validate';
import { typeLayers } from '../../src/model/wall';

const registry = createDefaultRegistry();
const WASM = `${process.cwd()}/node_modules/web-ifc/web-ifc-node.wasm`;
const els = (doc: ModelDoc, kind: string) => new ModelQuery(doc).all('element').filter((e) => e.recipe.kind === kind);
const errors = (doc: ModelDoc) => validateModel(doc, registry).filter((i) => i.severity === 'error');

/** 상자들을 이어 붙인 메시. [x0, y0, z0, x1, y1, z1] */
function box(...list: number[][]) {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of list as [number, number, number, number, number, number][]) {
    const o = pos.length / 3;
    for (const z of [z0, z1]) pos.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z);
    for (const [a, b, c, d] of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]] as const) idx.push(o + a, o + b, o + c, o + a, o + c, o + d);
  }
  return { pos: Float64Array.from(pos), idx: Uint32Array.from(idx) };
}
const grey = { name: '콘크리트' };
const product = (cls: string, mesh: ReturnType<typeof box>, over: Partial<RawProduct> = {}): RawProduct => ({ guid: '', cls, name: cls, typeName: '', level: 0, layers: null, pieces: [{ ...mesh, material: grey }], ...over });
const file = (...products: RawProduct[]): RawIfc => ({ levels: [{ name: '1F', elevation: 0 }], products });
/** 뿔 하나: 밀어낸 모양이 아니다 */
const cone = { pos: Float64Array.from([0, 0, 0, 1000, 0, 0, 0, 1000, 0, 0, 0, 1000]), idx: Uint32Array.from([0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3]) };

describe('우리가 내보낸 IFC를 다시 가져오기', () => {
  it('벽은 레이어가 있는 벽으로, 창 자리는 개구부로 돌아온다', async () => {
    const store = new ModelStore(createEmptyModel(), registry);
    const ex = new CommandExecutor(store, createDefaultCommands());
    const run = (command: string, args: any): any => {
      const r = ex.execute<any>({ command, args });
      if (!r.ok) throw new Error(JSON.stringify(r));
      return r.result;
    };
    const q = store.query();
    const [level] = q.levels();
    const type = (c: string) => q.all('type').find((x) => x.ifcClass === c)!;
    const P = [[0, 0], [6000, 0], [6000, 4000], [0, 4000]];
    const { elementIds } = run('wall.create', { levelId: level!.id, typeId: type('IfcWallType').id, height: 3000, lines: P.map((a, i) => ({ a, b: P[(i + 1) % 4] })) });
    run('opening.place', { hostId: elementIds[0], typeId: q.all('type').find((x) => x.ifcClass === 'IfcOpeningElementType' && x.values?.W === 900)!.id, at: [3000, 0], sill: 0, lining: false });
    run('extrusion.create', { levelId: level!.id, profile: [[1000, 1000], [2000, 1000], [2000, 2000], [1000, 2000]], height: 800 });
    const ifc = exportExtrusionsIfc(extrusionInputsFromModel(store.doc, registry), { projectName: 'x', fileName: 'x.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(store.doc), joins: joinsFromModel(store.doc, registry) });
    const r = buildIfcModel(await readIfc(new TextEncoder().encode(ifc), WASM), registry);
    expect(r).toMatchObject({ walls: 4, openings: 1, sketched: 1, meshes: 0, dropped: 0, moved: null });
    expect(errors(r.doc)).toEqual([]);
    const back = new ModelQuery(r.doc);
    const [wall] = els(r.doc, 'wall');
    const mine = typeLayers(type('IfcWallType'));
    const layers = typeLayers(back.typeOf(wall!.id));
    expect(layers.map((l) => l.thickness)).toEqual(mine.map((l) => l.thickness));
    expect(layers.map((l) => !!l.air)).toEqual(mine.map((l) => !!l.air));
    expect(layers.map((l) => l.part)).toEqual(mine.map((l) => l.part));
    // 모서리에서 다시 맞물린다: 벽 넷의 체적이 원본과 같다
    const volume = (d: ModelDoc) => extrusionInputsFromModel(d, registry).filter((x) => x.wall).reduce((n, x) => n + (x.volume ?? 0), 0);
    expect(Math.abs(volume(r.doc) / volume(store.doc) - 1)).toBeLessThan(0.002);
    const hole = els(r.doc, 'family')[0]!;
    expect(back.typeOf(hole.id)!.values).toMatchObject({ W: 900, H: 2100 });
    // 우리 모델에 합쳐도 실행 취소 한 번
    const host = new ModelStore(createEmptyModel(), registry);
    const add = new CommandExecutor(host, createDefaultCommands()).execute<any>({ command: 'model.import', args: { entities: mergeEntities(host.doc, r.doc, 'x', registry) as never } });
    expect(add.ok).toBe(true);
    expect(errors(host.doc)).toEqual([]);
    host.undo();
    expect(host.query().all('element')).toEqual([]);
  });
});

describe('알아보기', () => {
  // 두께 200, 길이 5000, 높이 3000. 문 하나와 창 하나를 피해 나눈 상자들 → 겉면만
  const wallMesh = box([0, 0, 0, 5000, 200, 3000]);
  it('벽: 재료층이 쌓이는 쪽의 반대가 바깥이다', () => {
    const layers = { layers: [{ name: '벽돌', thickness: 50, air: false }, { name: '콘크리트', thickness: 150, air: false }], dir: [0, 1, 0] as const };
    const r = buildIfcModel(file(product('IFCWALL', wallMesh, { layers })), registry);
    expect(r.walls).toBe(1);
    const { line } = els(r.doc, 'wall')[0]!.recipe as WallRecipe;
    // 진행 방향의 왼쪽이 바깥(−Y)이려면 −X로 간다
    expect(line.a[0]).toBeGreaterThan(line.b[0]);
    expect([line.a[1], line.b[1]]).toEqual([100, 100]);
    const q = new ModelQuery(r.doc);
    expect(typeLayers(q.typeOf(els(r.doc, 'wall')[0]!.id)).map((l) => [l.thickness, l.part])).toEqual([[50, 'exterior'], [150, 'structure']]);
  });
  it('두께가 다른 벽은 벽이 아니라 익스트루전으로 담는다', () => {
    const wedge = { pos: Float64Array.from([0, 0, 0, 5000, 0, 0, 5000, 500, 0, 0, 100, 0, 0, 0, 3000, 5000, 0, 3000, 5000, 500, 3000, 0, 100, 3000]), idx: box([0, 0, 0, 1, 1, 1]).idx };
    expect(buildIfcModel(file(product('IFCWALL', wedge)), registry)).toMatchObject({ walls: 0, sketched: 1 });
  });
  it('바닥: 위로 쌓인 레이어는 위 → 아래로 뒤집고, 윗면이 레벨에서의 높이다', () => {
    const layers = { layers: [{ name: '콘크리트', thickness: 150, air: false }, { name: '마루', thickness: 10, air: false }], dir: [0, 0, 1] as const };
    const r = buildIfcModel(file(product('IFCSLAB', box([0, 0, -100, 4000, 3000, 60]), { layers })), registry);
    const f = els(r.doc, 'floor')[0]!;
    expect(f.params.baseOffset).toBe(60);
    expect(typeLayers(new ModelQuery(r.doc).typeOf(f.id)).map((l) => l.thickness)).toEqual([10, 150]);
  });
  it('기둥은 치수로 고칠 수 있는 형상, 기울여 놓은 보도 제 방향으로 밀어낸 형상, 뿔은 면 덩어리', () => {
    const tilt = box([0, 0, 0, 3000, 200, 300]);
    const [c, s] = [Math.cos(0.3), Math.sin(0.3)];
    for (let i = 0; i < tilt.pos.length; i += 3) [tilt.pos[i], tilt.pos[i + 2]] = [tilt.pos[i]! * c - tilt.pos[i + 2]! * s, tilt.pos[i]! * s + tilt.pos[i + 2]! * c];
    const r = buildIfcModel(file(product('IFCCOLUMN', box([0, 0, 0, 400, 400, 3000])), product('IFCBEAM', tilt), product('IFCFURNITURE', cone)), registry);
    expect(r).toMatchObject({ sketched: 2, meshes: 1 });
    const forms = els(r.doc, 'inPlace').map((e) => (e as Element & { recipe: { forms: any[] } }).recipe.forms[0]);
    expect(forms.map((f) => f.kind)).toEqual([undefined, 'extrude', 'mesh']);
    expect(forms[0]).toMatchObject({ start: 0, end: 3000 });
    expect(els(r.doc, 'inPlace').map((e) => e.params.part)).toEqual(['structure', 'structure', 'furniture']);
    expect(errors(r.doc)).toEqual([]);
  });
  it('1 km보다 멀면 원점 가까이로 옮기고 거리를 알려 준다', () => {
    const r = buildIfcModel(file(product('IFCCOLUMN', box([200_000_000, 500_000_000, 0, 200_000_400, 500_000_400, 3000]))), registry);
    expect(r.moved).toEqual([-200_000_000, -500_000_000]);
    const [p] = (els(r.doc, 'inPlace')[0]!.recipe as any).forms[0].profile.outer;
    expect(Math.hypot(...(p as [number, number]))).toBeLessThan(1000);
  });
  it('공기만 적힌 벽도 만들 수 있게 담는다', () => {
    const r = buildIfcModel(file(product('IFCWALL', wallMesh, { layers: { layers: [{ name: 'Lucht', thickness: 200, air: false }], dir: null } })), registry);
    expect(r.walls).toBe(1);
    expect(errors(r.doc)).toEqual([]);
  });
  it('구분: 뼈대가 구조, 그 밖은 외부마감과 내부마감. 뼈대 없는 건식벽은 모두 내부마감', () => {
    const l = (name: string, thickness: number, air = false) => ({ name, thickness, air });
    expect(layerParts([l('Brick, Common', 102), l('Insulation', 75), l('Concrete Masonry Units', 100), l('Plaster', 12)], false)).toEqual(['exterior', 'exterior', 'structure', 'interior']);
    expect(layerParts([l('Plasterboard', 16), l('Metal - Stud Layer', 92), l('Plasterboard', 16)], false)).toEqual(['interior', 'interior', 'interior']);
    expect(layerParts([l('무엇', 200)], false)).toEqual(['structure']);
  });
  it('비스듬히 맞닿은 삼각형도 도형 하나로, 구멍은 구멍으로', () => {
    // 실제 파일의 바닥: Clipper로 합치면 둘로 갈라졌다
    const [a, b, c, d, e, f, g] = [[417, -417], [8383, -417], [8383, -7525], [4125, -7525], [4125, -9725], [417, -9725], [3248.593, -7525]] as [number, number][] as any;
    const r = mergeTris([[a, f, g], [f, e, g], [a, g, b], [g, e, d], [d, c, b], [g, d, b]]);
    expect(r).toHaveLength(1);
    const ring = mergeTris([[[0, 0], [9, 0], [3, 3]], [[9, 0], [6, 3], [3, 3]], [[9, 0], [9, 9], [6, 3]], [[9, 9], [6, 6], [6, 3]], [[9, 9], [0, 9], [6, 6]], [[0, 9], [3, 6], [6, 6]], [[0, 9], [0, 0], [3, 6]], [[0, 0], [3, 3], [3, 6]]]);
    expect(ring).toHaveLength(1);
    expect(ring[0]!.holes).toHaveLength(1);
  });
});

describe('면 덩어리', () => {
  const mesh: MeshForm = { id: newGlobalId(), kind: 'mesh', points: [...cone.pos], triangles: [...cone.idx] };
  const V = 1e9 / 6;
  it('형상 엔진 없이 계산하고, 옮기고 뒤집고 키워도 겉이 겉으로 남는다', () => {
    const r = buildSolid(null as never, { forms: [{ kind: 'mesh', void: false, points: mesh.points, triangles: mesh.triangles }] });
    expect(r.volume).toBeCloseTo(V, 0);
    expect(r.zRange).toEqual([0, 1000]);
    expect(r.curves).toHaveLength(6);
    const signed = (f: any) => meshVolume(f.points, f.triangles);
    expect(signed(mesh)).toBeCloseTo(V, 0);
    expect(signed(transformForm(mesh, { kind: 'mirror', a: [0, 0], b: [0, 1] }))).toBeCloseTo(V, 0);
    expect(signed(transformForm(mesh, { kind: 'rotate', c: [5, 5], angle: 30 })) / V).toBeCloseTo(1, 4);
    expect(signed(scaleForm(mesh, [0, 0], 2, 0)) / V).toBeCloseTo(8, 6);
    expect((raiseForm(mesh, 500) as MeshForm).points[2]).toBe(500);
  });
  it('두께 없는 면은 양쪽에서 보이고 체적은 없다', () => {
    const r = meshResult({ kind: 'mesh', void: false, points: [0, 0, 0, 1000, 0, 0, 0, 1000, 0], triangles: [0, 1, 2] });
    expect(r.indices).toHaveLength(6);
    expect(r.volume).toBe(0);
    expect([...r.normals].filter((_, i) => i % 3 === 2)).toEqual([1, 1, 1, -1, -1, -1]);
  });
  it('없는 점을 가리키거나 보이드면 거부한다', () => {
    const store = new ModelStore(createEmptyModel(), registry);
    const ex = new CommandExecutor(store, createDefaultCommands());
    const levelId = store.query().levels()[0]!.id;
    const make = (triangles: number[]) => ex.execute<any>({ command: 'inPlace.create', args: { levelId, forms: [{ kind: 'mesh', points: mesh.points, triangles }] } as never });
    expect(make([0, 1, 9]).ok).toBe(false);
    expect(make([...mesh.triangles]).ok).toBe(true);
  });
});
