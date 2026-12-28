import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { isSimplePolygon, signedArea } from '../../src/model/geometry2d';
import { addEntities, createEmptyModel, newExtrusion, newLevel, relation } from '../../src/model/factory';
import { newGlobalId } from '../../src/model/globalId';
import schema from '../../src/model/model.schema.json';
import { createDefaultRegistry, ParameterRegistry, BUILTIN_PARAMETERS } from '../../src/model/parameters';
import { ModelQuery } from '../../src/model/query';
import type { Element, Entity, ModelDoc, Point2 } from '../../src/model/types';
import { validateModel } from '../../src/model/validate';
import { profileOf } from './recipeHelpers';

const registry = createDefaultRegistry();
const ajv = new Ajv2020({ allErrors: true, strict: false });
const schemaValid = ajv.compile(schema);

const SQUARE: Point2[] = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]];

function sampleModel() {
  let doc = createEmptyModel({ projectName: '시험' });
  const q = new ModelQuery(doc);
  const level = q.levels()[0]!;
  const type = q.all('type')[0]!;
  const building = q.all('building')[0]!;
  const ext = newExtrusion({ levelId: level.id, typeId: type.id, profile: SQUARE, height: 3000 });
  doc = addEntities(doc, ext);
  return { doc, level, type, building, element: ext[0] as Element };
}

/** 엔티티 하나를 바꾼 모델 */
const patch = (doc: ModelDoc, e: Entity): ModelDoc => ({ ...doc, entities: { ...doc.entities, [e.id]: e } });
const codes = (doc: ModelDoc) => validateModel(doc, registry).map((i) => i.code);

describe('새 모델', () => {
  it('프로젝트·대지·건물·레벨·기본 유형을 갖고 오류가 없다', () => {
    const doc = createEmptyModel();
    const q = new ModelQuery(doc);
    expect(q.project().name).toBe('새 프로젝트');
    expect(q.levels().map((l) => [l.name, l.elevation])).toEqual([['레벨 1', 0]]);
    expect(q.all('type').map((x) => x.ifcClass)).toEqual(['IfcBuildingElementProxyType', 'IfcWallType', 'IfcWallType', 'IfcWallType', 'IfcSlabType', 'IfcSlabType', 'IfcCoveringType', 'IfcCoveringType', 'IfcWindowType', 'IfcWindowType', 'IfcWindowType', 'IfcWindowType', 'IfcWindowType', 'IfcDoorType', 'IfcDoorType', 'IfcDoorType', 'IfcDoorType', 'IfcDoorType', 'IfcDoorType', 'IfcFurnitureType', 'IfcFurnitureType', 'IfcRailingType', 'IfcRailingType', 'IfcRailingType', 'IfcRailingType', 'IfcStairType', 'IfcStairType', 'IfcStairType', 'IfcStairType', 'IfcStairType', 'IfcStairType', 'IfcStairType', 'IfcStairType', 'IfcStairType', 'IfcOpeningElementType', 'IfcOpeningElementType', 'IfcOpeningElementType']);
    expect(validateModel(doc, registry)).toEqual([]);
    expect(schemaValid(doc), JSON.stringify(schemaValid.errors)).toBe(true);
  });

  it('JSON으로 왕복해도 그대로 유효하다', () => {
    const { doc } = sampleModel();
    const round = JSON.parse(JSON.stringify(doc)) as ModelDoc;
    expect(round).toEqual(doc);
    expect(validateModel(round, registry)).toEqual([]);
    expect(schemaValid(round), JSON.stringify(schemaValid.errors)).toBe(true);
  });

  it('순번 이름을 만들지 않는다', () => {
    const { doc, level } = sampleModel();
    const more = addEntities(doc, newExtrusion({ levelId: level.id, profile: SQUARE, height: 1 }));
    const names = new ModelQuery(more).all('element').map((e) => e.name);
    expect(names).toEqual(['익스트루전', '익스트루전']);
  });
});

describe('익스트루전 생성', () => {
  it('입력값은 0.01 mm로 반올림하고 시계 방향 프로파일은 뒤집는다', () => {
    const { doc, level } = sampleModel();
    const [el] = newExtrusion({
      levelId: level.id,
      profile: [[0, 0], [0, 1000.004], [2000.006, 1000.004], [2000.006, 0]], // 시계 방향
      height: 2999.995,
    }) as [Element];
    expect(profileOf(el).outer).toEqual([[2000.01, 0], [2000.01, 1000], [0, 1000], [0, 0]]);
    expect(signedArea(profileOf(el).outer)).toBeGreaterThan(0);
    expect(el.params.height).toBe(3000);
    expect(el.params).not.toHaveProperty('baseOffset'); // 기본값은 저장하지 않음
    expect(doc).toBeTruthy();
  });

  it('요소 바닥 Z는 레벨 높이 + 기준 간격띄우기', () => {
    let { doc, building } = sampleModel();
    const lv = newLevel({ buildingId: building.id, name: '레벨 2', elevation: 3600 });
    doc = addEntities(doc, lv);
    const ext = newExtrusion({ levelId: lv[0]!.id, profile: SQUARE, height: 100, baseOffset: -50.004 });
    doc = addEntities(doc, ext);
    const q = new ModelQuery(doc);
    expect(q.baseZ(ext[0] as Element, registry)).toBe(3550);
    expect(q.levels().map((l) => l.name)).toEqual(['레벨 1', '레벨 2']);
    expect(validateModel(doc, registry)).toEqual([]);
  });
});

describe('조회', () => {
  it('레벨·유형 관계를 양방향으로 찾는다', () => {
    const { doc, level, type, element } = sampleModel();
    const q = new ModelQuery(doc);
    expect(q.levelOf(element.id)?.id).toBe(level.id);
    expect(q.elementsOn(level.id).map((e) => e.id)).toEqual([element.id]);
    expect(q.typeOf(element.id)?.id).toBe(type.id);
    expect(q.instancesOf(type.id).map((e) => e.id)).toEqual([element.id]);
    expect(q.derived(element, registry)).toEqual({ footprintArea: 1e6, volume: 3e9 });
  });
});

describe('검증', () => {
  it('존재하지 않는 객체를 가리키는 관계', () => {
    const { doc, level } = sampleModel();
    expect(codes(addEntities(doc, [relation('contains', level.id, newGlobalId())]))).toContain('relation.dangling');
  });

  it('요소가 두 레벨에 속함', () => {
    let { doc, building, element } = sampleModel();
    const lv = newLevel({ buildingId: building.id, name: '레벨 2', elevation: 3000 });
    doc = addEntities(doc, [...lv, relation('contains', lv[0]!.id, element.id)]);
    expect(codes(doc)).toContain('element.level');
  });

  it('같은 관계 중복', () => {
    const { doc, level, element } = sampleModel();
    expect(codes(addEntities(doc, [relation('contains', level.id, element.id)]))).toContain('relation.duplicate');
  });

  it('허용되지 않는 관계 쌍', () => {
    const { doc, level, element } = sampleModel();
    expect(codes(addEntities(doc, [relation('definesByType', level.id, element.id)]))).toContain('relation.kinds');
  });

  it('레시피 오류: 자기 교차, 시계 방향, 면적 0', () => {
    const { doc, element } = sampleModel();
    const withOuter = (outer: Point2[]) =>
      patch(doc, { ...element, recipe: { kind: 'extrusion', profile: { outer } } });
    expect(codes(withOuter([[0, 0], [1000, 1000], [1000, 0], [0, 1000]]))).toContain('profile.selfIntersect');
    expect(codes(withOuter([[0, 0], [0, 1000], [1000, 1000], [1000, 0]]))).toContain('profile.orientation');
    expect(codes(withOuter([[0, 0], [1000, 0], [2000, 0]]))).toContain('profile.area');
  });

  it('파라미터 오류: 높이 0, 미등록, 파생값 저장, 형식', () => {
    const { doc, element } = sampleModel();
    const withParams = (params: Element['params']) => patch(doc, { ...element, params });
    expect(codes(withParams({ height: 0 }))).toContain('param.value');
    expect(codes(withParams({ height: 1, foo: 1 }))).toContain('param.unknown');
    expect(codes(withParams({ height: 1, volume: 1 }))).toContain('param.derived');
    expect(codes(withParams({ height: '높음' }))).toContain('param.value');
    expect(codes(withParams({ height: 1, typeComments: 'x' }))).toContain('param.scope');
  });

  it('식별자 오류', () => {
    const { doc, element } = sampleModel();
    const bad = { ...doc, entities: { ...doc.entities, 'not-a-guid': { ...element, id: 'not-a-guid' as Element['id'] } } };
    expect(codes(bad)).toEqual(expect.arrayContaining(['id.format']));
    const mismatched = { ...doc, entities: { ...doc.entities, [newGlobalId()]: element } };
    expect(codes(mismatched)).toContain('id.keyMismatch');
  });

  it('같은 이름의 레벨은 경고', () => {
    let { doc, building } = sampleModel();
    doc = addEntities(doc, newLevel({ buildingId: building.id, name: '레벨 1', elevation: 3000 }));
    const issues = validateModel(doc, registry);
    expect(issues.map((i) => [i.severity, i.code])).toContainEqual(['warning', 'level.nameDuplicate']);
  });
});

describe('JSON 스키마', () => {
  it('정의되지 않은 속성과 잘못된 GlobalId를 거부한다', () => {
    const { doc, element } = sampleModel();
    expect(schemaValid(patch(doc, { ...element, color: 'red' } as unknown as Element))).toBe(false);
    expect(schemaValid({ ...doc, projectId: 'abc' })).toBe(false);
    expect(schemaValid({ ...doc, version: 2 })).toBe(false);
  });
});

describe('다각형 판정', () => {
  it.each<[string, Point2[], boolean]>([
    ['정사각형', SQUARE, true],
    ['L자', [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]], true],
    ['나비넥타이', [[0, 0], [1, 1], [1, 0], [0, 1]], false],
    ['중복 점', [[0, 0], [1, 0], [1, 0], [0, 1]], false],
    ['되접힘', [[0, 0], [2, 0], [1, 0], [1, 1]], false],
    ['꼭짓점이 다른 변에 닿음', [[0, 0], [4, 0], [4, 4], [2, 0], [0, 4]], false],
    ['점 두 개', [[0, 0], [1, 0]], false],
  ])('%s', (_name, pts, expected) => {
    expect(isSimplePolygon(pts)).toBe(expected);
  });
});

describe('파라미터 레지스트리', () => {
  it('중복 등록과 잘못된 키를 막는다', () => {
    const r = new ParameterRegistry(BUILTIN_PARAMETERS);
    expect(() => r.register(BUILTIN_PARAMETERS[0]!)).toThrow();
    expect(() => r.register({ ...BUILTIN_PARAMETERS[0]!, key: 'Bad-Key' })).toThrow();
  });
  it('클래스·범위별 목록과 기본값', () => {
    expect(registry.forClass('IfcBuildingElementProxy', 'instance').map((d) => d.key)).toEqual([
      'baseOffset', 'part', 'material', 'finish', 'height', 'footprintArea', 'volume', 'mark', 'comments',
    ]);
    expect(registry.forClass('IfcBuildingElementProxyType', 'type').map((d) => d.key)).toEqual(['typeComments']);
    expect(registry.valueOf({}, 'baseOffset')).toBe(0);
  });
});
