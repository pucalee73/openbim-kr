// 기본 명령 (STEP 02 작업 5까지 필요한 것만). 목록과 인자는 docs/명령.md 참조.
import { DEFAULT_LENS, LENS_RANGE } from '../geometry/camera';
import { scaleForm, transformForm } from '../model/forms';
import { stored, storedf as tf } from '../i18n';
import { circleOf } from '../geometry/modelEdges';
import { cleanSurface, defaultLevelName, defaultRefPlaneName, defaultSectionName, newExtrusion, newInPlace, newLevel, newPlanView, newFloor, newFinish, newMaterial, newWall, newWallType, normalizeLayers, normalizeForms, normalizeProfile, relation, type InPlaceFormInput } from '../model/factory';
import { MAX_SPLINE_POINTS, profileToLoop, tessellateLoop, transformPoint, transformProfile, type HoleInput, type PlaneTransform } from '../model/profile';
import { isPlain, withLine } from '../model/wallProfile';
import { isWall, lineLength, relocated, roundLine as roundLine2, WALL_LOCATIONS, wallBaseHeight, wallPlan, type WallElement, type WallLocation } from '../model/wall';
import { explodeElements, explodeFamily } from '../model/explode';
import { finishUse, materialUse } from '../model/materials';
import { SIDE_THICKNESS, canExplode, faceCount, hidesSides, isCeiling, isFloor, isLayered, isPlate } from '../model/floor';
import { ModelQuery } from '../model/query';
import { transformShape, withProfile } from '../model/floorShape';
import { FloorJoins, movedFloors, roomAt } from '../model/floorJoin';
import { CEILING_HEIGHT, ceilingThickness, fixedLayers } from '../model/ceiling';
import { newCeiling } from '../model/factory';
import { loopToProfile } from '../model/profile';
import { movedWalls } from '../model/wallJoin';
import { cleanHatch, HATCH_PATTERNS } from '../geometry/hatch';
import type { GlobalId } from '../model/globalId';
import type { Transaction } from '../model/store';
import { allParts, MAX_CUSTOM_PARTS, MAX_PART_NAME, partUse, storedPartName as partName } from '../model/parts';
import { PART_ROLES, type BuiltinPart, type CustomPart, type PartRole } from '../model/types';
import setbackRules from '../knowledge/setbackRules.json';
import { daysIn } from '../geometry/sun';
import { sameLine } from '../geometry/lineCut';
import type { HiddenLine, ElementType, Element, Entity, FloorPoint, FloorSlope, ParamValue, Point2, Point3, Profile, ProfileArc, SetbackSide, Site, SiteSetback, SunTime, Underlay, UnderlayFormat, View, ViewCamera, Finish, Material, SurfacePattern, CutHatch, WallLayer, WallLine } from '../model/types';
import { dimensionCommands } from './dimensions';
import { areaLineCommands } from './areaLines';
import { roomCommands } from './rooms';
import { roundInput } from '../model/units';
import { isFamily, isFloorFamily, onLine } from '../model/family';
import { FAMILY_COMMANDS, withHosted } from './families';
import { CommandRegistry } from './registry';
import { CommandError, defineCommand, type CommandDef, type JsonSchema } from './types';

// ── 공통 스키마 조각 ──
const globalId: JsonSchema = { type: 'string', pattern: '^[0-3][0-9A-Za-z_$]{21}$' };
const point2: JsonSchema = {
  type: 'array',
  prefixItems: [{ type: 'number' }, { type: 'number' }],
  items: false,
  minItems: 2,
};
const profile: JsonSchema = { type: 'array', items: point2, minItems: 2 };
/** 호 변: outer[edge] → outer[edge+1] 변이 mid를 지나는 호 */
const arcs: JsonSchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: { edge: { type: 'integer', minimum: 0 }, mid: point2 },
    required: ['edge', 'mid'],
    additionalProperties: false,
  },
};
/** 구멍: 바깥 프로파일 안의 닫힌 선들. 각 구멍은 profile·arcs (형식은 바깥과 같음) */
const holes: JsonSchema = {
  type: 'array',
  minItems: 1,
  items: {
    type: 'object',
    properties: { profile: { type: 'array', items: point2, minItems: 2 }, arcs: { type: 'array', items: { type: 'object', properties: { edge: { type: 'integer', minimum: 0 }, mid: point2 }, required: ['edge', 'mid'], additionalProperties: false } } },
    required: ['profile'],
    if: { properties: { arcs: false } },
    then: { properties: { profile: { type: 'array', minItems: 3 } } },
    additionalProperties: false,
  },
};
const positiveLength: JsonSchema = { type: 'number', exclusiveMinimum: 0 };
/** 호가 없으면 프로파일 점은 3개 이상 (호가 있으면 2개로도 닫힘: 반원 두 개 = 원) */
const threePointsUnlessArcs: JsonSchema = {
  if: { properties: { arcs: false } }, // arcs가 없을 때만 참
  then: { properties: { profile: { type: 'array', minItems: 3 } } },
};
const nonBlank: JsonSchema = { type: 'string', pattern: '\\S' };
const builtinPart: JsonSchema = { enum: PART_ROLES };
/** 기본 구분의 이름이나, 사용자가 만든 구분의 id */
const part: JsonSchema = { type: 'string', pattern: `^(${PART_ROLES.join('|')}|[0-3][0-9A-Za-z_$]{21})$` };
const paramValue: JsonSchema = { type: ['number', 'string', 'boolean', 'null'] };

// ── 익스트루전 만들기 ──
export interface ExtrusionCreateArgs {
  levelId: GlobalId;
  typeId?: GlobalId;
  profile: Point2[];
  arcs?: ProfileArc[];
  /** 구멍 (선택) */
  holes?: HoleInput[];
  height: number;
  baseOffset?: number;
  name?: string;
  /** 구성 (기본 구분없음) */
  part?: PartRole;
}

export const extrusionCreate = defineCommand<ExtrusionCreateArgs, { elementId: GlobalId }>({
  name: 'extrusion.create',
  termKey: 'command.extrusion.create',
  description:
    '레벨 평면에 닫힌 프로파일을 그려 높이만큼 압출한 요소를 만든다. 좌표·길이 단위는 mm, 0.01 mm로 반올림, 프로파일은 반시계로 맞춘다. 호 변은 arcs에 변 번호와 호 위의 중간점으로 넣는다. 구멍은 holes에 같은 형식(profile·arcs)으로 넣는다(바깥 경계 안, 서로 닿지 않게).',
  argsSchema: {
    type: 'object',
    properties: {
      levelId: globalId,
      typeId: globalId,
      profile,
      arcs,
      holes,
      height: positiveLength,
      baseOffset: { type: 'number' },
      name: nonBlank,
      part,
    },
    required: ['levelId', 'profile', 'height'],
    ...threePointsUnlessArcs,
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    if (!tx.get(args.levelId, 'level')) throw new CommandError('level.notFound', `없는 레벨: ${args.levelId}`);
    if (args.typeId && !tx.get(args.typeId, 'type')) throw new CommandError('type.notFound', `없는 유형: ${args.typeId}`);
    const entities = newExtrusion(args, newId);
    tx.add(...entities);
    return { elementId: entities[0]!.id };
  },
});

// ── 익스트루전 여러 개 만들기 (스케치에 닫힌 루프가 여럿일 때 [완료]) ──
export interface ExtrusionCreateManyArgs {
  levelId: GlobalId;
  typeId?: GlobalId;
  profiles: { profile: Point2[]; arcs?: ProfileArc[]; holes?: HoleInput[] }[];
  height: number;
  baseOffset?: number;
  name?: string;
  /** 구성 (기본 구분없음) */
  part?: PartRole;
}

export const extrusionCreateMany = defineCommand<ExtrusionCreateManyArgs, { elementIds: GlobalId[] }>({
  name: 'extrusion.createMany',
  termKey: 'command.extrusion.createMany',
  description:
    '같은 레벨·높이로 프로파일마다 익스트루전을 하나씩 만든다. 실행 취소 1단계. 스케치 하나에 닫힌 루프가 여럿일 때 쓴다. 프로파일 형식은 extrusion.create와 같다.',
  argsSchema: {
    type: 'object',
    properties: {
      levelId: globalId,
      typeId: globalId,
      profiles: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: { profile, arcs, holes },
          required: ['profile'],
          ...threePointsUnlessArcs,
          additionalProperties: false,
        },
      },
      height: positiveLength,
      baseOffset: { type: 'number' },
      name: nonBlank,
      part,
    },
    required: ['levelId', 'profiles', 'height'],
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    if (!tx.get(args.levelId, 'level')) throw new CommandError('level.notFound', `없는 레벨: ${args.levelId}`);
    if (args.typeId && !tx.get(args.typeId, 'type')) throw new CommandError('type.notFound', `없는 유형: ${args.typeId}`);
    const elementIds: GlobalId[] = [];
    for (const p of args.profiles) {
      const entities = newExtrusion({ ...args, profile: p.profile, arcs: p.arcs, holes: p.holes }, newId);
      tx.add(...entities);
      elementIds.push(entities[0]!.id);
    }
    return { elementIds };
  },
});

// ── 익스트루전 편집 (스케치 편집 완료, 면 그립) ──
export interface ExtrusionEditArgs {
  elementId: GlobalId;
  profile?: Point2[];
  /** profile과 함께만. 없으면 모든 변이 직선 */
  arcs?: ProfileArc[];
  /** profile과 함께만. 넣으면 구멍을 이것으로 바꾸고, 빼면 지금 구멍을 그대로 둔다(면 그립). 구멍을 모두 없애려면 [] */
  holes?: HoleInput[];
  height?: number;
  baseOffset?: number;
}

export const extrusionEdit = defineCommand<ExtrusionEditArgs, { elementId: GlobalId }>({
  name: 'extrusion.edit',
  termKey: 'command.extrusion.edit',
  description:
    '기존 익스트루전의 프로파일·높이·기준 간격띄우기를 바꾼다. ID와 이름은 유지한다. 바꿀 항목만 넣는다. 프로파일을 바꾸면 호(arcs)도 함께 새로 정한다(없으면 모두 직선). 구멍(holes)은 넣으면 바꾸고([]는 모두 없앰), 빼면 그대로 둔다.',
  argsSchema: {
    type: 'object',
    properties: { elementId: globalId, profile, arcs, holes: { ...holes, minItems: 0 }, height: positiveLength, baseOffset: { type: 'number' } },
    required: ['elementId'],
    dependentRequired: { arcs: ['profile'], holes: ['profile'] },
    ...threePointsUnlessArcs,
    minProperties: 2, // elementId + 바꿀 항목 하나 이상
    additionalProperties: false,
  },
  run(args, { tx }) {
    const el = tx.get(args.elementId, 'element');
    if (!el || el.recipe.kind !== 'extrusion') {
      throw new CommandError('element.notExtrusion', `익스트루전이 아님: ${args.elementId}`);
    }
    const params: Record<string, ParamValue> = { ...el.params };
    if (args.height !== undefined) params.height = roundInput(args.height);
    if (args.baseOffset !== undefined) {
      const v = roundInput(args.baseOffset);
      if (v === 0) delete params.baseOffset;
      else params.baseOffset = v;
    }
    tx.put({
      ...el,
      recipe: args.profile ? { ...el.recipe, profile: editedProfile(el.recipe.profile, args) } : el.recipe,
      params,
    });
    return { elementId: el.id };
  },
});

/** 편집 후 프로파일: holes를 빼면 지금 구멍을 그대로 */
function editedProfile(cur: Profile, args: Pick<ExtrusionEditArgs, 'profile' | 'arcs' | 'holes'>): Profile {
  const keep = (cur.holes ?? []).map((h) => ({ profile: [...h.outer], arcs: h.arcs ? [...h.arcs] : undefined }));
  return normalizeProfile(args.profile!, args.arcs, args.holes ?? keep);
}

// ── 속성 변경 (속성창) ──
export interface ParamsSetArgs {
  id: GlobalId;
  /** 파라미터 키 → 새 값. null이면 저장값을 지워 기본값으로 */
  params: Record<string, ParamValue>;
}

export const paramsSet = defineCommand<ParamsSetArgs, null>({
  name: 'params.set',
  termKey: 'command.params.set',
  description: '요소 또는 유형의 파라미터 값을 바꾼다. 길이는 mm, 0.01 mm로 반올림. null은 기본값으로 되돌림. 파생값(면적·체적)은 바꿀 수 없다.',
  argsSchema: {
    type: 'object',
    properties: {
      id: globalId,
      params: { type: 'object', additionalProperties: paramValue, minProperties: 1 },
    },
    required: ['id', 'params'],
    additionalProperties: false,
  },
  run(args, { tx, registry }) {
    const target = tx.get(args.id, 'element') ?? tx.get(args.id, 'type');
    if (!target) throw new CommandError('entity.notFound', `요소나 유형이 아님: ${args.id}`);
    const params: Record<string, ParamValue> = { ...target.params };
    for (const [key, raw] of Object.entries(args.params)) {
      const def = registry.get(key);
      if (!def) throw new CommandError('param.unknown', `등록되지 않은 파라미터: ${key}`);
      if (key === 'lineOffset') throw new CommandError('param.lineOffset', '익스플로드한 조각의 선 자리는 직접 바꾸지 않는다. wall.edit의 locationLine으로 선을 벽 안으로 옮길 수 있음');
      if (key === 'locationLine') throw new CommandError('param.locationLine', '위치선은 wall.edit로 바꾼다 (벽을 제자리에 두고 선만 옮김)');
      if (def.derived) throw new CommandError('param.derived', `${key}는 형상에서 계산되는 값이라 바꿀 수 없음`);
      if (raw === null) delete params[key];
      else params[key] = def.dataType === 'length' && typeof raw === 'number' ? roundInput(raw) : raw;
    }
    // 범위·클래스·자료형 검사는 트랜잭션 확정 전 validateModel이 맡는다.
    tx.put({ ...target, params });
    return null;
  },
});

// ── 구성 바꾸기 (여러 요소) ──
export const elementsSetPart = defineCommand<{ ids: GlobalId[]; part: PartRole }, { elementIds: GlobalId[] }>({
  name: 'elements.setPart',
  termKey: 'command.elements.setPart',
  description:
    '요소들의 요소 구분을 정한다: structure(구조), interior(내부마감), exterior(외부마감), fenestration(창호), furniture(가구), site(사이트: 땅·포장·주변 건물), entourage(안투라지: 사람·차·나무), none(구분없음), 또는 사용자가 만든 구분의 id(part.create, model_overview의 customParts). 모델 인플레이스는 구분을 따로 정한 형상만 빼고 이 값을 따른다(형상마다는 inPlace.edit의 forms[].part).',
  argsSchema: {
    type: 'object',
    properties: { ids: { type: 'array', items: globalId, minItems: 1, uniqueItems: true }, part },
    required: ['ids', 'part'],
    additionalProperties: false,
  },
  run(args, { tx }) {
    for (const el of elementsOf(tx, args.ids)) {
      if (isFamily(el)) throw new CommandError('family.part', '패밀리로 놓은 것의 요소 구분은 패밀리의 형상마다 정한다 (family.save)');
      if (isLayered(el)) throw new CommandError('wall.part', '벽·바닥·천장의 요소 구분은 유형의 레이어마다 정한다 (wallType.edit, floorType.edit, ceilingType.edit)');
      const { part: _old, ...params } = el.params;
      tx.put({ ...el, params: args.part === 'none' ? params : { ...params, part: args.part } });
    }
    return { elementIds: args.ids };
  },
});

// ── 재료 (이름 + 잘린 선 굵기) ──
const materialOf = (tx: Transaction, id: GlobalId): Material => {
  const m = tx.get(id, 'material');
  if (!m) throw new CommandError('material.notFound', `없는 재료: ${id}`);
  return m;
};
const materialNameFree = (tx: Transaction, name: string, except?: GlobalId) => {
  if (tx.query().all('material').some((m) => m.id !== except && m.name === name)) throw new CommandError('material.nameTaken', `같은 이름의 재료가 있음: ${name}`);
};
const cutWeight: JsonSchema = { type: 'number', minimum: 0.01, maximum: 5 };
const transparency: JsonSchema = { type: 'number', minimum: 0, maximum: 100 };
const color: JsonSchema = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' };
const surface: JsonSchema = {
  type: 'object',
  properties: { width: { type: 'number', minimum: 0, maximum: 100000 }, height: { type: 'number', minimum: 0, maximum: 100000 }, joint: { type: 'number', minimum: 0, maximum: 1000 }, shift: { type: 'number', minimum: 0, exclusiveMaximum: 1 }, fit: { enum: ['width', 'height', 'both'] }, color },
  required: ['width', 'height', 'joint', 'shift'],
  additionalProperties: false,
};
const hatch: JsonSchema = {
  type: 'object',
  properties: { pattern: { enum: [...HATCH_PATTERNS] }, size: { type: 'number', minimum: 0.05, maximum: 50 }, color },
  required: ['pattern', 'size', 'color'],
  additionalProperties: false,
};
/** 촘촘해서 그릴 수 없는 무늬는 받지 않는다 */
const checkSurface = (s: SurfacePattern | null | undefined) => {
  if (!s) return;
  if (!s.width && !s.height) throw new CommandError('surface.empty', '가로와 세로가 모두 0');
  if ((s.width && s.width < 5) || (s.height && s.height < 5)) throw new CommandError('surface.small', '한 장은 5 mm 이상');
};

export const materialCreate = defineCommand<{ name: string; cutWeight: number; transparency?: number; color?: string; surface?: SurfacePattern; hatch?: CutHatch | null }, { materialId: GlobalId }>({
  name: 'material.create',
  termKey: 'command.material.create',
  description: '재료를 만든다. cutWeight = 평면도·단면도에서 잘린 면 외곽선의 굵기(출력 mm, 예: 콘크리트 0.25, 석고보드 0.1). transparency = 투명도 %(0 불투명 ~ 100, 기본 0, 예: 유리 70). color = 기본색 #rrggbb(빼면 회색). surface = 겉면의 줄눈 무늬(mm, 실제 크기): width·height = 한 장의 가로·세로(0 = 그 방향의 줄눈 없음), joint = 줄눈 폭, shift = 한 단마다 어긋나는 비율(0 통줄눈, 0.5 반 장씩), color = 줄눈 색, fit = 등분할 방향(width·height·both, 빼면 안 함): 그 치수를 목표로 이어진 면을 온장으로 나눔. 표준 벽돌 길이쌓기 = {width:190,height:57,joint:10,shift:0.5}. hatch = 평면도·단면도의 잘린 면 무늬: pattern(empty 비움, solid 채움, concrete 무근콘크리트, dots 몰탈, diagonal 벽돌, cross 단열재·블록, triangle 충전 단열재, broken 석재, double 금속, dashes 석고보드, parallel 합판·마루, ladder 목재, gravel 자갈, earth 흙)·size(선 사이의 간격, 출력 mm)·color(선이나 채움의 색). 빼면 이름으로 짐작하고(콘크리트·벽돌·단열재 등), null = 무늬 없이 회색.',
  argsSchema: { type: 'object', properties: { name: nonBlank, cutWeight, transparency, color, surface, hatch: { oneOf: [{ type: 'null' }, hatch] } }, required: ['name', 'cutWeight'], additionalProperties: false },
  run(args, { tx, newId }) {
    materialNameFree(tx, args.name.trim());
    checkSurface(args.surface);
    const m = newMaterial(args, newId);
    tx.add(m);
    return { materialId: m.id };
  },
});

export const materialEdit = defineCommand<{ materialId: GlobalId; name?: string; cutWeight?: number; transparency?: number; color?: string | null; surface?: SurfacePattern | null; hatch?: CutHatch | null }, null>({
  name: 'material.edit',
  termKey: 'command.material.edit',
  description: '재료의 이름, 잘린 선 굵기(cutWeight, 출력 mm), 투명도(transparency, %, 0 = 불투명), 기본색(color, #rrggbb, null = 회색), 겉면의 줄눈 무늬(surface, material.create와 같음, null = 없앰), 잘린 면의 해치(hatch, material.create와 같음, null = 회색)를 바꾼다. 색만 다른 같은 자재는 재료를 새로 만들지 말고 마감색(finish.create)을 쓴다. 그 재료를 쓰는 곳이 모두 따라 바뀐다.',
  argsSchema: { type: 'object', properties: { materialId: globalId, name: nonBlank, cutWeight, transparency, color: { oneOf: [{ type: 'null' }, color] }, surface: { oneOf: [{ type: 'null' }, surface] }, hatch: { oneOf: [{ type: 'null' }, hatch] } }, required: ['materialId'], minProperties: 2, additionalProperties: false },
  run(args, { tx }) {
    const m = materialOf(tx, args.materialId);
    const name = args.name?.trim() ?? m.name;
    materialNameFree(tx, name, m.id);
    checkSurface(args.surface);
    const { transparency: was, color: oldColor, surface: oldSurface, hatch: oldHatch, ...rest } = m;
    const cut = args.hatch === undefined ? oldHatch : args.hatch && cleanHatch(args.hatch);
    const s = args.surface === undefined ? oldSurface : args.surface && cleanSurface(args.surface);
    const c = args.color === undefined ? oldColor : args.color?.toLowerCase();
    const clear = args.transparency === undefined ? was : roundInput(args.transparency);
    tx.put({ ...rest, name, cutWeight: args.cutWeight === undefined ? m.cutWeight : roundInput(args.cutWeight), ...(clear ? { transparency: clear } : {}), ...(c ? { color: c } : {}), ...(s ? { surface: s } : {}), ...(cut ? { hatch: cut } : {}) });
    return null;
  },
});

export const materialDelete = defineCommand<{ materialId: GlobalId }, null>({
  name: 'material.delete',
  termKey: 'command.material.delete',
  description: '재료를 지운다. 벽 유형·요소·솔리드·기본 재료에서 쓰고 있으면 거부한다.',
  argsSchema: { type: 'object', properties: { materialId: globalId }, required: ['materialId'], additionalProperties: false },
  run(args, { tx }) {
    const m = materialOf(tx, args.materialId);
    const where = materialUse(tx.query(), m.id);
    if (where.length) throw new CommandError('material.inUse', `쓰고 있는 재료: ${where.slice(0, 3).join(', ')}${where.length > 3 ? ` 외 ${where.length - 3}곳` : ''}`);
    tx.remove(m.id);
    return null;
  },
});

// ── 마감색 (재료와 따로 정하는 이름 있는 색) ──
const finishOf = (tx: Transaction, id: GlobalId): Finish => {
  const f = tx.get(id, 'finish');
  if (!f) throw new CommandError('finish.notFound', `없는 마감색: ${id}`);
  return f;
};
const finishNameFree = (tx: Transaction, name: string, except?: GlobalId) => {
  if (tx.query().all('finish').some((f) => f.id !== except && f.name === name)) throw new CommandError('finish.nameTaken', `같은 이름의 마감색이 있음: ${name}`);
};

export const finishCreate = defineCommand<{ name: string; color: string }, { finishId: GlobalId }>({
  name: 'finish.create',
  termKey: 'command.finish.create',
  description: '마감색을 만든다. 자재는 같고 색만 다른 곳에 쓰는 이름 있는 색(예: "외벽 백색" #f5f5f2). 벽·바닥 유형의 레이어(layers[].finish), 솔리드(forms[].finish), 요소(elements.setFinish), 문·창의 마감색 파라미터에 준다. 주지 않으면 재료의 기본색.',
  argsSchema: { type: 'object', properties: { name: nonBlank, color }, required: ['name', 'color'], additionalProperties: false },
  run(args, { tx, newId }) {
    finishNameFree(tx, args.name.trim());
    const f = newFinish(args, newId);
    tx.add(f);
    return { finishId: f.id };
  },
});

export const finishEdit = defineCommand<{ finishId: GlobalId; name?: string; color?: string }, null>({
  name: 'finish.edit',
  termKey: 'command.finish.edit',
  description: '마감색의 이름이나 색을 바꾼다. 그 마감색을 쓰는 곳이 모두 따라 바뀐다.',
  argsSchema: { type: 'object', properties: { finishId: globalId, name: nonBlank, color }, required: ['finishId'], minProperties: 2, additionalProperties: false },
  run(args, { tx }) {
    const f = finishOf(tx, args.finishId);
    const name = args.name?.trim() ?? f.name;
    finishNameFree(tx, name, f.id);
    tx.put({ ...f, name, color: args.color?.toLowerCase() ?? f.color });
    return null;
  },
});

export const finishDelete = defineCommand<{ finishId: GlobalId }, null>({
  name: 'finish.delete',
  termKey: 'command.finish.delete',
  description: '마감색을 지운다. 쓰고 있으면 거부한다.',
  argsSchema: { type: 'object', properties: { finishId: globalId }, required: ['finishId'], additionalProperties: false },
  run(args, { tx }) {
    const f = finishOf(tx, args.finishId);
    const where = finishUse(tx.query(), f.id);
    if (where.length) throw new CommandError('finish.inUse', `쓰고 있는 마감색: ${where.slice(0, 3).join(', ')}${where.length > 3 ? ` 외 ${where.length - 3}곳` : ''}`);
    tx.remove(f.id);
    return null;
  },
});

export const elementsSetFinish = defineCommand<{ ids: GlobalId[]; finishId: GlobalId | null }, { elementIds: GlobalId[] }>({
  name: 'elements.setFinish',
  termKey: 'command.elements.setFinish',
  description: '요소들의 마감색을 정한다. null이면 재료의 기본색. 벽과 바닥은 유형의 레이어마다, 문·창은 유형의 마감색 파라미터로 정하므로 거부한다.',
  argsSchema: { type: 'object', properties: { ids: { type: 'array', items: globalId, minItems: 1, uniqueItems: true }, finishId: { type: ['string', 'null'], pattern: globalId.pattern as string } }, required: ['ids', 'finishId'], additionalProperties: false },
  run(args, { tx }) {
    if (args.finishId) finishOf(tx, args.finishId);
    for (const el of elementsOf(tx, args.ids)) {
      if (isFamily(el)) throw new CommandError('family.part', '문·창의 마감색은 유형의 마감색 파라미터로 정한다 (familyType.edit)');
      if (isLayered(el)) throw new CommandError('wall.part', '벽·바닥·천장의 마감색은 유형의 레이어마다 정한다 (wallType.edit, floorType.edit, ceilingType.edit)');
      const { finish: _old, ...params } = el.params;
      tx.put({ ...el, params: args.finishId ? { ...params, finish: args.finishId } : params });
    }
    return { elementIds: args.ids };
  },
});

// ── 사용자가 만드는 요소 구분 (결정사항 2026-12-27 (8)) ──
const partOf = (tx: Transaction, id: GlobalId): CustomPart => {
  const p = tx.get(id, 'part');
  if (!p) throw new CommandError('part.notFound', `없는 요소 구분: ${id} (기본 구분은 바꾸거나 지울 수 없음)`);
  return p;
};
/** 다듬은 이름. 길거나 이미 있으면 거부 */
const partNameOf = (tx: Transaction, given: string, except?: GlobalId): string => {
  const name = given.trim();
  const q = tx.query();
  if ([...name].length > MAX_PART_NAME) throw new CommandError('part.nameLong', `요소 구분의 이름은 ${MAX_PART_NAME}자까지`);
  if (allParts(q).some((p) => p !== except && partName(q, p) === name)) throw new CommandError('part.nameTaken', `같은 이름의 요소 구분이 있음: ${name}`);
  return name;
};

export const partCreate = defineCommand<{ name: string }, { partId: GlobalId }>({
  name: 'part.create',
  termKey: 'command.part.create',
  description: `요소 구분을 새로 만든다(예: "설비", "가설"). 기본 여덟 말고 ${MAX_CUSTOM_PARTS}개까지, 이름은 ${MAX_PART_NAME}자까지. 돌려받은 partId를 part와 showParts에 쓴다. 먼저 있는 구분으로 되는지 본다.`,
  argsSchema: { type: 'object', properties: { name: nonBlank }, required: ['name'], additionalProperties: false },
  run(args, { tx, newId }) {
    if (tx.query().all('part').length >= MAX_CUSTOM_PARTS) throw new CommandError('part.limit', `요소 구분은 ${MAX_CUSTOM_PARTS}개까지 더할 수 있음`);
    const p: CustomPart = { kind: 'part', id: newId(), name: partNameOf(tx, args.name) };
    tx.add(p);
    return { partId: p.id };
  },
});

export const partRename = defineCommand<{ partId: GlobalId; name: string }, null>({
  name: 'part.rename',
  termKey: 'command.part.rename',
  description: '사용자가 만든 요소 구분의 이름을 바꾼다. 쓰는 곳이 모두 따라 바뀐다. 기본 구분은 바꿀 수 없다.',
  argsSchema: { type: 'object', properties: { partId: globalId, name: nonBlank }, required: ['partId', 'name'], additionalProperties: false },
  run(args, { tx }) {
    const p = partOf(tx, args.partId);
    tx.put({ ...p, name: partNameOf(tx, args.name, p.id) });
    return null;
  },
});

export const partDelete = defineCommand<{ partId: GlobalId }, null>({
  name: 'part.delete',
  termKey: 'command.part.delete',
  description: '사용자가 만든 요소 구분을 지운다. 쓰는 요소·유형·링크가 있으면 거부한다. 뷰의 표시 필터에서는 함께 빠진다.',
  argsSchema: { type: 'object', properties: { partId: globalId }, required: ['partId'], additionalProperties: false },
  run(args, { tx }) {
    const p = partOf(tx, args.partId);
    const where = partUse(tx.query(), p.id);
    if (where.length) throw new CommandError('part.inUse', `쓰고 있는 요소 구분: ${where.slice(0, 3).join(', ')}${where.length > 3 ? ` 외 ${where.length - 3}곳` : ''}`);
    const views = tx.query().all('view').filter((v) => v.showParts?.includes(p.id));
    tx.remove(p.id);
    for (const v of views) tx.put(withFilter(tx.query(), v, { showParts: v.showParts!.filter((x) => x !== p.id) }));
    return null;
  },
});

export const projectSetDefaultMaterial = defineCommand<{ part: BuiltinPart; materialId: GlobalId | null }, null>({
  name: 'project.setDefaultMaterial',
  termKey: 'command.project.setDefaultMaterial',
  description: '요소 구분(part)의 기본 재료를 정한다. 재료를 따로 정하지 않은 요소·솔리드·벽 레이어가 이 재료를 따른다. null이면 기본 재료 없음.',
  argsSchema: { type: 'object', properties: { part: builtinPart, materialId: { type: ['string', 'null'], pattern: globalId.pattern as string } }, required: ['part', 'materialId'], additionalProperties: false },
  run(args, { tx }) {
    if (args.materialId) materialOf(tx, args.materialId);
    const p = tx.query().project();
    const { [args.part]: _old, ...rest } = p.defaultMaterials ?? {};
    tx.put({ ...p, defaultMaterials: args.materialId ? { ...rest, [args.part]: args.materialId } : rest });
    return null;
  },
});

export interface SetLocationArgs {
  latitude?: number | null;
  longitude?: number | null;
  utcOffset?: number | null;
  trueNorth?: number | null;
  ground?: number | null;
}
const orNull = (min: number, max: number): JsonSchema => ({ oneOf: [{ type: 'null' }, { type: 'number', minimum: min, maximum: max }] });

export const projectSetLocation = defineCommand<SetLocationArgs, null>({
  name: 'project.setLocation',
  termKey: 'command.project.setLocation',
  description:
    '대지의 위치와 방위를 정한다. 태양빛과 그림자가 이 값을 쓰고, IFC로 위도·경도와 진북이 나간다. latitude·longitude(북위·동경, 도, 둘은 함께)·utcOffset(표준시, 한국 9)·trueNorth(진북이 도면 위쪽 +Y에서 시계 방향으로 몇 도인가. 반시계면 음수)·ground(3D에서 그림자가 떨어지는 땅의 높이 mm). null이면 처음 값(서울, 9, 0, 땅은 보이는 모델의 가장 낮은 자리).',
  argsSchema: { type: 'object', properties: { latitude: orNull(-90, 90), longitude: orNull(-180, 180), utcOffset: orNull(-12, 14), trueNorth: orNull(-360, 360), ground: orNull(-1e6, 1e6) }, minProperties: 1, additionalProperties: false },
  run(args, { tx }) {
    if ((typeof args.latitude) !== (typeof args.longitude) || (args.latitude === null) !== (args.longitude === null)) throw new CommandError('site.latLon', '위도와 경도는 함께 정한다');
    const site = tx.query().all('site')[0];
    if (!site) throw new CommandError('site.notFound', '대지가 없음');
    const next: Record<string, unknown> = { ...site };
    for (const k of ['latitude', 'longitude', 'utcOffset', 'trueNorth', 'ground'] as const) {
      const v = args[k];
      if (v === undefined) continue;
      if (v === null) delete next[k];
      else next[k] = k === 'trueNorth' ? Math.round((180 - ((((180 - v) % 360) + 360) % 360)) * 1e4) / 1e4 : k === 'ground' ? roundInput(v) : Math.round(v * 1e6) / 1e6;
    }
    tx.put(next as unknown as Site);
    return null;
  },
});

const siteNow = (tx: Transaction): Site => {
  const site = tx.query().all('site')[0];
  if (!site) throw new CommandError('site.notFound', '대지가 없음');
  return site;
};

export const siteSetBoundary = defineCommand<{ profile?: Point2[]; arcs?: ProfileArc[]; remove?: boolean }, null>({
  name: 'site.setBoundary',
  termKey: 'command.site.setBoundary',
  description: '대지경계선을 정한다. profile(꼭짓점 [x,y] 절대 좌표 mm, 닫힌 선, 마지막 점은 처음 점과 잇는다)·arcs(호인 변). 대지는 프로젝트에 하나다. remove: true면 경계선과 정북 높이 제한을 지운다. 모양을 바꿔도 같은 자리에 남은 변의 도로 설정은 지킨다.',
  argsSchema: { type: 'object', properties: { profile, arcs, remove: { const: true } }, minProperties: 1, dependentRequired: { arcs: ['profile'] }, additionalProperties: false },
  run(args, { tx }) {
    const { boundary: was, boundarySides: sides, setback, ...site } = siteNow(tx);
    if (args.remove) {
      if (!was) throw new CommandError('site.noBoundary', '대지경계선이 없음');
      tx.put(site);
      return null;
    }
    if (!args.profile) throw new CommandError('site.noBoundary', '대지경계선(profile)이 없음');
    const boundary = normalizeProfile(args.profile, args.arcs ?? []);
    const same = (p: readonly number[], q: readonly number[]) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!) < 1;
    const [old, now] = [was?.outer ?? [], boundary.outer];
    const kept = (sides ?? []).flatMap((s): SetbackSide[] => {
      const edge = now.findIndex((p, i) => same(p, old[s.edge]!) && same(now[(i + 1) % now.length]!, old[(s.edge + 1) % old.length]!));
      return edge < 0 ? [] : [{ ...s, edge }];
    });
    tx.put({ ...site, boundary, ...(kept.length ? { boundarySides: kept } : {}), ...(setback ? { setback } : {}) });
    return null;
  },
});

export const siteSetSides = defineCommand<{ sides: SetbackSide[] }, null>({
  name: 'site.setSides',
  termKey: 'command.site.setSides',
  description: '대지경계선의 변마다 정북 높이 제한에서 다르게 볼 것을 정한다(전체를 바꿔 넣는다). edge = 변 번호(0부터, model_overview의 site.boundary 순서). beyond = 도로·공원 등이 있을 때 기준이 되는 경계선까지 변에 수직으로 잰 거리 mm(건너편 대지경계선까지, 공동주택은 그 절반). exempt = 그 변은 제한을 받지 않음.',
  argsSchema: { type: 'object', properties: { sides: { type: 'array', items: { type: 'object', properties: { edge: { type: 'integer', minimum: 0 }, beyond: { type: 'number', minimum: 0 }, exempt: { type: 'boolean' } }, required: ['edge'], additionalProperties: false } } }, required: ['sides'], additionalProperties: false },
  run(args, { tx }) {
    const { boundarySides: _was, ...site } = siteNow(tx);
    if (!site.boundary) throw new CommandError('site.noBoundary', '대지경계선이 없음');
    const n = site.boundary.outer.length;
    if (args.sides.some((s) => s.edge >= n) || new Set(args.sides.map((s) => s.edge)).size !== args.sides.length) throw new CommandError('site.noSuchEdge', `변 번호는 0부터 ${n - 1}까지 하나씩`);
    tx.put({ ...site, ...(args.sides.length ? { boundarySides: args.sides.map((s) => ({ ...s, ...(s.beyond === undefined ? {} : { beyond: roundInput(s.beyond) }) })) } : {}) });
    return null;
  },
});

export interface SetSetbackArgs {
  off?: boolean;
  rule?: string;
  steps?: [number, number][];
  ratio?: number;
  base?: number | null;
  south?: boolean;
  hidden?: boolean;
}
export const siteSetSetback = defineCommand<SetSetbackArgs, null>({
  name: 'site.setSetback',
  termKey: 'command.site.setSetback',
  description:
    `정북 방향 높이 제한을 켜거나 고친다. 처음 켜면 지금의 건축법 제61조제1항 값이 들어간다. rule(${setbackRules.map((r) => `"${r.id}" = ${r.from}부터`).join(', ')}; 바꾸면 그 숫자가 들어감)·steps([[높이, 거리]…] mm, 높이 이하인 부분은 거리 이상. 조례 값으로 고칠 때)·ratio(마지막 높이를 넘는 부분은 높이 × ratio 이상)·base(높이를 재는 지표면 mm, null = 땅의 높이)·south(정남 방향으로)·hidden(그리지 않음)·off: true(끄기). 진북은 project.setLocation.`,
  argsSchema: { type: 'object', properties: { off: { const: true }, rule: { enum: setbackRules.map((r) => r.id) }, steps: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number', minimum: 0 } } }, ratio: { type: 'number', exclusiveMinimum: 0, maximum: 10 }, base: { oneOf: [{ type: 'null' }, { type: 'number' }] }, south: { type: 'boolean' }, hidden: { type: 'boolean' } }, additionalProperties: false },
  run(args, { tx }) {
    const { setback: was, ...site } = siteNow(tx);
    if (!site.boundary) throw new CommandError('site.noBoundary', '대지경계선이 없음');
    if (args.off) {
      tx.put(site);
      return null;
    }
    const law = setbackRules.find((r) => r.id === (args.rule ?? was?.rule)) ?? setbackRules[0]!;
    const fresh = !was || (args.rule !== undefined && args.rule !== was.rule);
    const steps = (args.steps ?? (fresh ? (law.steps as [number, number][]) : was.steps)).map(([h, d]): [number, number] => [roundInput(h), roundInput(d)]);
    if (steps.some(([h, d], i) => h <= (steps[i - 1]?.[0] ?? 0) || d < (steps[i - 1]?.[1] ?? 0))) throw new CommandError('site.stepsOrder', '높이는 낮은 것부터, 거리는 높아질수록 같거나 커야 함');
    const base = args.base === undefined ? was?.base : (args.base ?? undefined);
    const next: SiteSetback = { rule: law.id, steps, ratio: args.ratio ?? (fresh ? law.ratio : was.ratio), ...(base === undefined ? {} : { base: roundInput(base) }), ...((args.south ?? was?.south) ? { south: true } : {}), ...((args.hidden ?? was?.hidden) ? { hidden: true } : {}) };
    tx.put({ ...site, setback: next });
    return null;
  },
});

export const elementsSetMaterial = defineCommand<{ ids: GlobalId[]; materialId: GlobalId | null }, { elementIds: GlobalId[] }>({
  name: 'elements.setMaterial',
  termKey: 'command.elements.setMaterial',
  description: '요소들의 재료를 정한다. null이면 요소 구분의 기본 재료를 따른다. 재료가 바뀌면 마감색은 지워진다. 벽은 유형의 레이어마다 정하므로 거부한다. 모델 인플레이스의 솔리드마다는 inPlace.edit의 forms[].material.',
  argsSchema: { type: 'object', properties: { ids: { type: 'array', items: globalId, minItems: 1, uniqueItems: true }, materialId: { type: ['string', 'null'], pattern: globalId.pattern as string } }, required: ['ids', 'materialId'], additionalProperties: false },
  run(args, { tx }) {
    if (args.materialId) materialOf(tx, args.materialId);
    for (const el of elementsOf(tx, args.ids)) {
      if (isFamily(el)) throw new CommandError('family.part', '문·창의 재료는 유형의 재료 파라미터로 정한다 (familyType.edit)');
      if (isLayered(el)) throw new CommandError('wall.part', '벽·바닥·천장의 재료는 유형의 레이어마다 정한다 (wallType.edit, floorType.edit, ceilingType.edit)');
      const { material: was, finish, ...params } = el.params;
      // 마감색은 그 재료에 준 것이라 재료가 바뀌면 함께 지운다
      tx.put({ ...el, params: { ...params, ...(args.materialId ? { material: args.materialId } : {}), ...(finish && (was ?? null) === args.materialId ? { finish } : {}) } });
    }
    return { elementIds: args.ids };
  },
});

// ── 이름 바꾸기 ──
export interface EntityRenameArgs {
  id: GlobalId;
  name: string;
}

export const entityRename = defineCommand<EntityRenameArgs, null>({
  name: 'entity.rename',
  termKey: 'command.entity.rename',
  description: '프로젝트·대지·건물·레벨·요소·유형의 이름을 바꾼다. 앞뒤 공백은 지운다.',
  argsSchema: {
    type: 'object',
    properties: { id: globalId, name: nonBlank },
    required: ['id', 'name'],
    additionalProperties: false,
  },
  run(args, { tx }) {
    const target = tx.entity(args.id);
    if (!target || target.kind === 'relation' || target.kind === 'dimension' || target.kind === 'roomLine' || target.kind === 'areaLine') throw new CommandError('entity.notFound', `이름을 가진 객체가 아님: ${args.id}`);
    tx.put({ ...target, name: args.name.trim() });
    return null;
  },
});

// ── 요소 삭제 ──
export interface ElementsDeleteArgs {
  ids: GlobalId[];
}

export const elementsDelete = defineCommand<ElementsDeleteArgs, null>({
  name: 'elements.delete',
  termKey: 'command.elements.delete',
  description: '요소를 삭제한다. 요소에 걸린 관계(레벨 포함, 유형 지정)도 함께 지운다. 벽을 지우면 그 벽의 문·창도 함께 지운다.',
  argsSchema: {
    type: 'object',
    properties: { ids: { type: 'array', items: globalId, minItems: 1, uniqueItems: true } },
    required: ['ids'],
    additionalProperties: false,
  },
  run(args, { tx }) {
    elementsOf(tx, args.ids);
    for (const id of withHosted(tx, args.ids)) {
      tx.remove(id, { withRelations: true });
    }
    return null;
  },
});

// ── 이동 · 복사 · 대칭 (레빗 이동 MV · 복사 CO · 대칭 MM/DM) ──
const ids: JsonSchema = { type: 'array', items: globalId, minItems: 1, uniqueItems: true };

/** 요소의 프로파일(인플레이스는 형상마다)을 변환한 새 요소 값 (ID·이름·파라미터 유지) */
export function transformed(el: Element, T: PlaneTransform): Element {
  const next = reshaped(el, T);
  if (!el.surfaceAnchors || T.kind === 'scale') return next;
  // 맞춰 둔 표면 무늬도 함께 간다
  const O = transformPoint([0, 0], T);
  return {
    ...next,
    surfaceAnchors: el.surfaceAnchors.map(({ normal: n, at }) => {
      const to = transformPoint([n[0], n[1]], T);
      return { normal: [unit(to[0] - O[0]), unit(to[1] - O[1]), n[2]], at: [...(transformPoint([at[0], at[1]], T).map(fine) as [number, number]), at[2]] };
    }),
  };
}
const unit = (v: number) => Math.round(v * 1e9) / 1e9 || 0;

function reshaped(el: Element, T: PlaneTransform): Element {
  const r = el.recipe;
  if (r.kind === 'inPlace') return { ...el, recipe: { ...r, forms: r.forms.map((f) => transformForm(f, T)) } };
  if (r.kind === 'floor') return { ...el, recipe: transformShape(r, transformProfile(r.profile, T), T) };
  if (r.kind === 'ceiling') return { ...el, recipe: { kind: 'ceiling', profile: transformProfile(r.profile, T), ...(r.face ? { face: transformProfile(r.face, T) } : {}) } };
  if (r.kind === 'wall') {
    const { a, b, mid } = r.line;
    const line = roundLine2({ a: transformPoint(a, T), b: transformPoint(b, T), ...(mid ? { mid: transformPoint(mid, T) } : {}) });
    const moved: Element = { ...el, recipe: { ...r, line } };
    return T.kind === 'mirror' ? flippedWall(moved) : moved; // 대칭하면 그린 방향의 왼쪽·오른쪽이 바뀐다
  }
  if (r.kind === 'family') {
    // 붙은 벽과 함께 간다. 대칭하면 좌우가 바뀐다 (안팎은 벽을 따라간다)
    const [x, y] = transformPoint(r.at, T);
    const { handFlipped, free, angle, ...rest } = r;
    // 바닥 위에 놓은 것은 +y(뒤쪽)의 방향으로 돌린 각도를 구한다. 대칭하면 좌우 뒤집기와 함께 거울상이 된다
    const turnedTo = isFloorFamily(el) ? (turned(((angle ?? 0) + 90) % 360, r.at, T) + 270) % 360 : 0;
    const hand = T.kind === 'mirror' ? !handFlipped : handFlipped;
    return { ...el, recipe: { ...rest, at: [roundInput(x), roundInput(y)], ...(free ? { free: { ...free, angle: turned(free.angle, r.at, T) } } : {}), ...(turnedTo ? { angle: turnedTo } : {}), ...(hand ? { handFlipped: true as const } : {}) } };
  }
  return { ...el, recipe: { ...r, profile: transformProfile(r.profile, T) } };
}

/** 방향(도)을 변환한 것 */
function turned(angle: number, at: Point2, T: PlaneTransform): number {
  if (T.kind === 'move' || T.kind === 'scale') return angle;
  const a = (angle * Math.PI) / 180;
  const [p, q] = [transformPoint(at, T), transformPoint([at[0] + Math.cos(a) * 1000, at[1] + Math.sin(a) * 1000], T)];
  const d = (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI;
  return Math.round((((d % 360) + 360) % 360) * 1e6) / 1e6 % 360;
}

/** 요소를 변환한 값. 벽은 두고 문·창만 대칭하거나 돌리면 그 벽 안에서 안팎까지 맞춘다 */
function transformedIn(tx: Transaction, el: Element, T: PlaneTransform, all: readonly GlobalId[]): Element {
  const next = transformed(el, T);
  const q = tx.query();
  const wallId = isFamily(el) ? q.relatingOf('hosts', el.id)[0] : undefined;
  if (!isFamily(next) || !isFamily(el) || !wallId || all.includes(wallId) || T.kind === 'move' || T.kind === 'scale') return next;
  const wall = q.get(wallId, 'element') as WallElement;
  let turn: boolean;
  if (T.kind === 'rotate') {
    const a = ((T.angle % 360) + 360) % 360;
    if (Math.min(Math.abs(a - 180), a, 360 - a) > 0.01) throw new CommandError('opening.rotate', '문·창은 벽을 따라서만 놓인다. 벽과 함께 돌리거나 180도로 돌릴 수 있음');
    turn = Math.abs(a - 180) < 1;
  } else {
    const n = onLine(wall.recipe.line, el.recipe.at).left;
    const [dx, dy] = [T.b[0] - T.a[0], T.b[1] - T.a[1]];
    turn = Math.abs(dx * n[0] + dy * n[1]) < Math.hypot(dx, dy) * 0.7; // 벽과 나란한 축
  }
  const { faceFlipped, ...rest } = next.recipe;
  return { ...next, recipe: { ...rest, at: rest.at, ...(!!faceFlipped !== turn ? { faceFlipped: true as const } : {}) } };
}

/** 여러 요소를 복사한다. 벽에 붙은 문·창은 벽과 함께, 문·창만 고르면 같은 벽에 */
function copyAll(tx: Transaction, list: readonly GlobalId[], place: (el: Element) => Element, newId: () => GlobalId): GlobalId[] {
  const els = elementsOf(tx, withHosted(tx, list));
  const q = tx.query();
  const made = new Map<GlobalId, GlobalId>();
  const placed = els.map((el) => [el, place(el)] as const);
  for (const [el, next] of placed) made.set(el.id, copyElement(tx, el, next, newId));
  for (const el of els) for (const host of q.relatingOf('hosts', el.id)) tx.add(relation('hosts', made.get(host) ?? host, made.get(el.id)!, newId));
  return list.map((id) => made.get(id)!);
}

/** 요소를 placed 값(변환한 것)으로 복사한다: 새 GlobalId, 같은 레벨 포함 관계, 같은 유형 지정 관계 */
function copyElement(tx: Transaction, el: Element, placed: Element, newId: () => GlobalId): GlobalId {
  const q = tx.query();
  const level = q.levelOf(el.id);
  if (!level) throw new CommandError('element.noLevel', `레벨에 속하지 않은 요소: ${el.id}`);
  const copy: Element = { ...placed, id: newId() };
  const out: Entity[] = [copy, relation('contains', level.id, copy.id, newId)];
  const type = q.typeOf(el.id);
  if (type) out.push(relation('definesByType', type.id, copy.id, newId));
  tx.add(...out);
  return copy.id;
}

function elementsOf(tx: Transaction, list: readonly GlobalId[]): Element[] {
  return list.map((id) => {
    const el = tx.get(id, 'element');
    if (!el) throw new CommandError('element.notFound', `없는 요소: ${id}`);
    return el;
  });
}

/** 뷰에서 숨겨 둔 모서리가 옮기거나 돌린 요소를 따라가게 한다. 높이는 요소의 기준면에서 재므로 저절로 따라간다 */
function carryLines(tx: Transaction, moved: ReadonlyMap<GlobalId, PlaneTransform>): void {
  for (const v of tx.query().all('view')) {
    if (!v.hiddenLines?.some((l) => moved.has(l.elementId))) continue;
    tx.put({
      ...v,
      hiddenLines: v.hiddenLines.map((l) => {
        const T = moved.get(l.elementId);
        return T ? { ...l, pts: l.pts.map(([x, y, z]): Point3 => [...(transformPoint([x, y], T).map(fine) as [number, number]), z]) } : l;
      }),
    });
  }
}
/** 여러 번 돌려도 어긋나지 않게 입력보다 잘게 */
const fine = (v: number) => Math.round(v * 1e4) / 1e4;

/** 이동 벡터: [dx, dy] 또는 높이까지 [dx, dy, dz] */
export type MoveDelta = Point2 | readonly [number, number, number];
const moveDelta: JsonSchema = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 3 };

/** delta의 k배만큼 옮긴 요소 값. 높이는 레벨을 그대로 두고 기준 간격띄우기로 */
function movedBy(el: Element, delta: MoveDelta, k = 1): Element {
  const flat = transformed(el, { kind: 'move', d: [delta[0] * k, delta[1] * k] });
  const dz = (delta[2] ?? 0) * k;
  if (!dz) return flat;
  const next = flat.surfaceAnchors ? { ...flat, surfaceAnchors: flat.surfaceAnchors.map((a) => ({ ...a, at: [a.at[0], a.at[1], fine(a.at[2] + dz)] as Point3 })) } : flat;
  // 위가 레벨에 묶인 벽은 위도 같은 만큼
  const top: Record<string, ParamValue> = next.params.topLevel ? { topOffset: roundInput(Number(next.params.topOffset ?? 0) + dz) } : {};
  return { ...next, params: { ...next.params, ...top, baseOffset: roundInput(Number(next.params.baseOffset ?? 0) + dz) } };
}

export interface ElementsMoveArgs {
  ids: GlobalId[];
  delta: MoveDelta;
  /** 붙은 벽을 떼고 이 요소만 (레빗 "분리") */
  detach?: boolean;
}

export const elementsMove = defineCommand<ElementsMoveArgs, { elementIds: GlobalId[] }>({
  name: 'elements.move',
  termKey: 'command.elements.move',
  description:
    '요소를 delta(mm)만큼 옮긴다. [dx, dy] 또는 [dx, dy, dz]. dz는 기준 간격띄우기에 더하고 레벨은 그대로 둔다. 벽에 붙은(접합한) 벽은 방향을 그대로 둔 채 길이가 바뀌어 따라오고, 벽 면에 맞춘 바닥 경계와 벽의 문·창도 따라온다. 문·창만 옮기면 벽을 따라 미끄러진다(dz는 씰 높이). detach가 true면 붙은 벽을 떼고 그 요소만 옮긴다(기본 false).',
  argsSchema: {
    type: 'object',
    properties: { ids, delta: moveDelta, detach: { type: 'boolean' } },
    required: ['ids', 'delta'],
    additionalProperties: false,
  },
  run(args, { tx, registry }) {
    const els = elementsOf(tx, args.ids);
    const [dx, dy, dz = 0] = args.delta;
    const now = tx.query();
    const before = els.some(isWall) ? new ModelQuery({ ...now.doc, entities: { ...now.doc.entities } }) : now; // 옮기기 전 그대로 (tx는 제자리에서 바뀐다)
    const follow = !args.detach && (dx || dy) && els.some(isWall) ? movedWalls(before, registry, args.ids, [dx, dy]) : null;
    if (follow?.held && !dz && els.every(isWall)) throw new CommandError('move.held', '벽의 양 끝이 다른 벽에 붙어 있어 길이 방향으로는 움직이지 않습니다. 떼고 옮기려면 [붙은 벽과 분리]를 켜 주세요');
    const carried = new Map<GlobalId, PlaneTransform>();
    for (const el of elementsOf(tx, withHosted(tx, args.ids))) {
      // 양 끝이 물린 벽은 직각 방향으로만 움직인다. 붙은 문·창도 그만큼만
      const wall = follow && isFamily(el) && !args.ids.includes(el.id) ? before.get(before.relatingOf('hosts', el.id)[0]!, 'element') : undefined;
      const line = isWall(wall) && !wall.recipe.line.mid ? follow!.lines.get(wall.id) : undefined;
      let d: MoveDelta = args.delta;
      if (isWall(wall) && line && Math.hypot(line.a[0] - wall.recipe.line.a[0] - dx, line.a[1] - wall.recipe.line.a[1] - dy) > 0.02 && Math.hypot(line.b[0] - wall.recipe.line.b[0] - dx, line.b[1] - wall.recipe.line.b[1] - dy) > 0.02) {
        const n = onLine(wall.recipe.line, el.recipe.kind === 'family' ? el.recipe.at : [0, 0]).left;
        const k = dx * n[0] + dy * n[1];
        d = [n[0] * k, n[1] * k, dz];
      }
      tx.put(movedBy(el, d));
      carried.set(el.id, { kind: 'move', d: [d[0], d[1]] });
    }
    carryLines(tx, carried);
    // 옮긴 벽의 끝은 상대 벽을 계속 물고, 붙은 벽은 길이가 바뀐다
    if (follow) {
      for (const el of els) {
        if (!isWall(el)) continue;
        const now = tx.get(el.id, 'element')!;
        tx.put({ ...now, recipe: withLine(el.recipe, follow.lines.get(el.id) ?? el.recipe.line) });
      }
      for (const [id, line] of follow.lines) if (!args.ids.includes(id)) ((w) => tx.put({ ...w, recipe: withLine(w.recipe, line) }))(tx.get(id, 'element') as WallElement);
      for (const [id, recipe] of movedFloors(before, tx.query(), registry, new Set(args.ids))) tx.put({ ...tx.get(id, 'element')!, recipe });
    }
    return { elementIds: args.ids };
  },
});

export interface ElementsCopyArgs {
  ids: GlobalId[];
  delta: MoveDelta;
  /** 같은 간격으로 몇 개 (기본 1) */
  count?: number;
}

export const elementsCopy = defineCommand<ElementsCopyArgs, { elementIds: GlobalId[] }>({
  name: 'elements.copy',
  termKey: 'command.elements.copy',
  description:
    '요소를 delta(mm)만큼 떨어진 곳에 복사한다. count개면 delta, 2·delta … 에 놓는다. 복사본은 새 GlobalId, 같은 레벨·유형·이름·파라미터.',
  argsSchema: {
    type: 'object',
    properties: { ids, delta: moveDelta, count: { type: 'integer', minimum: 1, maximum: 1000 } },
    required: ['ids', 'delta'],
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    elementsOf(tx, args.ids);
    const out: GlobalId[] = [];
    for (let k = 1; k <= (args.count ?? 1); k++) out.push(...copyAll(tx, args.ids, (el) => movedBy(el, args.delta, k), newId));
    return { elementIds: out };
  },
});

export interface ElementsMirrorArgs {
  ids: GlobalId[];
  /** 대칭축: 레벨 평면의 두 점 */
  axis: [Point2, Point2];
  /** true면 원본은 두고 대칭 복사본을 만든다 (레빗 기본값) */
  copy?: boolean;
}

export const elementsMirror = defineCommand<ElementsMirrorArgs, { elementIds: GlobalId[] }>({
  name: 'elements.mirror',
  termKey: 'command.elements.mirror',
  description:
    '레벨 평면의 축(두 점)에 대해 요소를 대칭한다. copy가 true(기본)면 원본을 두고 대칭 복사본을 만들고, false면 원본을 대칭 이동한다.',
  argsSchema: {
    type: 'object',
    properties: { ids, axis: { type: 'array', prefixItems: [point2, point2], items: false, minItems: 2 }, copy: { type: 'boolean' } },
    required: ['ids', 'axis'],
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    const [a, b] = args.axis;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.01) throw new CommandError('mirror.axis', '대칭축의 두 점이 같음');
    const T: PlaneTransform = { kind: 'mirror', a, b };
    elementsOf(tx, args.ids);
    const all = withHosted(tx, args.ids);
    const place = (el: Element) => transformedIn(tx, el, T, all);
    if (args.copy === false) {
      for (const el of elementsOf(tx, all).map(place)) tx.put(el);
      carryLines(tx, new Map(all.map((id) => [id, T])));
      return { elementIds: args.ids };
    }
    return { elementIds: copyAll(tx, args.ids, place, newId) };
  },
});

export interface ElementsRotateArgs {
  ids: GlobalId[];
  /** 회전 중심: 레벨 평면의 점 */
  center: Point2;
  /** 도, 위에서 볼 때 반시계가 + */
  angle: number;
  /** true면 원본은 두고 돌린 복사본을 만든다 (기본 false) */
  copy?: boolean;
}

export const elementsRotate = defineCommand<ElementsRotateArgs, { elementIds: GlobalId[] }>({
  name: 'elements.rotate',
  termKey: 'command.elements.rotate',
  description: '요소를 레벨 평면의 center를 지나는 수직축 둘레로 angle(도, 위에서 볼 때 반시계가 +)만큼 돌린다. copy가 true면 원본을 두고 돌린 복사본을 만든다(기본 false).',
  argsSchema: {
    type: 'object',
    properties: { ids, center: point2, angle: { type: 'number' }, copy: { type: 'boolean' } },
    required: ['ids', 'center', 'angle'],
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    if (Math.abs(args.angle % 360) < 1e-6) throw new CommandError('rotate.angle', '회전 각도가 0');
    const T: PlaneTransform = { kind: 'rotate', c: args.center, angle: args.angle };
    elementsOf(tx, args.ids);
    const all = withHosted(tx, args.ids);
    const place = (el: Element) => transformedIn(tx, el, T, all);
    if (args.copy) return { elementIds: copyAll(tx, args.ids, place, newId) };
    for (const el of elementsOf(tx, all).map(place)) tx.put(el);
    carryLines(tx, new Map(all.map((id) => [id, T])));
    return { elementIds: args.ids };
  },
});

const xyzPoint: JsonSchema = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
export const surfaceAlign = defineCommand<{ ids: GlobalId[]; normal?: Point3; at: Point3 | null }, { elementIds: GlobalId[] }>({
  name: 'surface.align',
  termKey: 'command.surface.align',
  description:
    '재료의 표면 무늬(줄눈)를 요소의 면에 맞춘다. normal = 면의 바깥 방향(단위 벡터), at = 줄눈 둘이 만나는 자리의 가운데가 지날 점(절대 좌표 mm, 면에서 벗어나도 됨). 이어진 벽들은 ids에 함께 넣어야 줄눈이 이어진다. at이 null이면 처음 자리(건물 전체가 같은 기준, 높이 0에 한 단의 밑)로 되돌리고, 그때 normal을 빼면 모든 면을 되돌린다. 휜 벽은 둥근 면을 원둘레를 따라 펴서 재고, at은 그 면 위의 점, normal은 거기서의 바깥 방향이다(볼록한 쪽과 오목한 쪽에 하나씩). 요소를 옮기거나 돌리면 따라간다.',
  argsSchema: { type: 'object', properties: { ids, normal: xyzPoint, at: { oneOf: [{ type: 'null' }, xyzPoint] } }, required: ['ids', 'at'], additionalProperties: false },
  run(args, { tx }) {
    const { at } = args;
    const L = args.normal ? Math.hypot(...args.normal) : 0;
    if (args.normal ? L < 1e-6 : at) throw new CommandError('surface.normal', '면의 방향(normal)이 필요함');
    const n = args.normal?.map((v) => unit(v / L)) as unknown as Point3 | undefined;
    for (const el of elementsOf(tx, args.ids)) {
      const { surfaceAnchors: old, ...rest } = el;
      // 휜 벽의 둥근 면은 볼록한 쪽과 오목한 쪽에 하나씩
      const line = el.recipe.kind === 'wall' && el.recipe.line.mid ? el.recipe.line : null;
      const c = line && circleOf(line.a, line.mid!, line.b);
      const side = (m: Point3, p: Point3) => (c && Math.abs(m[2]) < 0.1 ? Math.round((m[0] * (p[0] - c.x) + m[1] * (p[1] - c.y)) / (Math.hypot(p[0] - c.x, p[1] - c.y) || 1)) : 0);
      const own = n && at ? side(n, at) : 0;
      const kept = n ? (old ?? []).filter((a) => a.normal[0] * n[0] + a.normal[1] * n[1] + a.normal[2] * n[2] < 0.999 && !(own && side(a.normal, a.at) === own)) : [];
      const list = at ? [...kept, { normal: n!, at: at.map(fine) as unknown as Point3 }] : kept;
      tx.put({ ...rest, ...(list.length ? { surfaceAnchors: list } : {}) } as Element);
    }
    return { elementIds: args.ids };
  },
});

export interface ElementsScaleArgs {
  ids: GlobalId[];
  /** 제자리에 남는 점: 레벨 평면의 점 */
  center: Point2;
  factor: number;
  /** 제자리에 남는 높이 (절대 높이 mm). 없으면 요소마다 자기 기준면 */
  z?: number;
}

/** 배율로 크기를 바꿀 수 있는 요소: 모델 인플레이스와 익스트루전. 나머지는 유형과 레이어의 두께가 크기를 정한다 */
export const canScale = (el: Element | undefined): boolean => el?.recipe.kind === 'inPlace' || el?.recipe.kind === 'extrusion';

export const elementsScale = defineCommand<ElementsScaleArgs, { elementIds: GlobalId[] }>({
  name: 'elements.scale',
  termKey: 'command.elements.scale',
  description:
    '모델 인플레이스와 익스트루전을 가로·세로·높이 모두 factor배로 바꾼다. center와 높이 z(절대 높이, 없으면 요소의 기준면)는 제자리에 남는다. 치수를 다시 계산해 저장하므로 나중에도 그대로 고칠 수 있다. 벽·바닥·천장·문·창·가구는 두께와 크기가 유형에 있어 거부한다(scale.kind): 길이·높이·유형의 값을 바꾼다.',
  argsSchema: {
    type: 'object',
    properties: { ids, center: point2, factor: { type: 'number', minimum: 0.001, maximum: 1000 }, z: { type: 'number' } },
    required: ['ids', 'center', 'factor'],
    additionalProperties: false,
  },
  run(args, { tx, registry }) {
    const { center: c, factor: k } = args;
    if (Math.abs(k - 1) < 1e-9) throw new CommandError('scale.one', '배율이 1');
    const q = tx.query();
    for (const el of elementsOf(tx, args.ids)) {
      if (!canScale(el)) throw new CommandError('scale.kind', '벽·바닥·천장·문·창·가구는 배율로 바꿀 수 없음: 두께와 크기는 유형에서, 길이와 높이는 치수로 바꿈');
      const r = el.recipe;
      const base = q.baseZ(el, registry);
      const z = (args.z ?? base) - base; // 요소 기준면에서
      if (r.kind === 'inPlace') tx.put({ ...el, recipe: { ...r, forms: r.forms.map((f) => scaleForm(f, c, k, z)) } });
      else if (r.kind === 'extrusion')
        tx.put({ ...el, recipe: { ...r, profile: transformProfile(r.profile, { kind: 'scale', c, k }) }, params: { ...el.params, height: roundInput(Number(el.params.height) * k), ...(z ? { baseOffset: roundInput(Number(el.params.baseOffset ?? 0) + z * (1 - k)) } : {}) } });
    }
    return { elementIds: args.ids };
  },
});

// ── 모델 인플레이스 (레빗 "모델 인플레이스": 솔리드·보이드 익스트루전 + 불리언) ──
const num: JsonSchema = { type: 'number' };
const twoPoints: JsonSchema = { type: 'array', prefixItems: [point2, point2], items: false, minItems: 2 };
const xyz: JsonSchema = { type: 'array', items: num, minItems: 3, maxItems: 3 };
const workPlane: JsonSchema = {
  oneOf: [
    { type: 'object', properties: { z: num }, required: ['z'], additionalProperties: false },
    { type: 'object', properties: { line: twoPoints }, required: ['line'], additionalProperties: false },
    { type: 'object', properties: { origin: xyz, normal: xyz, xDir: xyz }, required: ['origin', 'normal'], additionalProperties: false },
  ],
};
const sweepPath: JsonSchema = {
  type: 'object',
  properties: { points: { type: 'array', items: point2, minItems: 2 }, arcs, closed: { const: true } },
  required: ['points'],
  additionalProperties: false,
};
const path3d: JsonSchema = {
  type: 'object',
  properties: {
    points: { type: 'array', items: xyz, minItems: 2 },
    arcs: { type: 'array', items: { type: 'object', properties: { edge: { type: 'integer', minimum: 0 }, mid: xyz }, required: ['edge', 'mid'], additionalProperties: false } },
    closed: { const: true },
  },
  required: ['points'],
  additionalProperties: false,
};
/** 스플라인 변 (인플레이스 단면에만). 닫힌 곡선이면 profile은 점 하나 */
const splines: JsonSchema = {
  type: 'array',
  minItems: 1,
  items: { type: 'object', properties: { edge: { type: 'integer', minimum: 0 }, points: { type: 'array', items: point2, minItems: 1, maxItems: MAX_SPLINE_POINTS }, closed: { const: true } }, required: ['edge', 'points'], additionalProperties: false },
};
const curvedProfile: JsonSchema = { type: 'array', items: point2, minItems: 1 };
const curvedHoles: JsonSchema = { type: 'array', minItems: 1, items: { type: 'object', properties: { profile: curvedProfile, arcs, splines }, required: ['profile'], additionalProperties: false } };
const endProfile: JsonSchema = { type: 'object', properties: { profile: curvedProfile, arcs, splines, holes: curvedHoles }, required: ['profile'], additionalProperties: false, description: '끝의 단면이 시작과 다르면 그것. 빼면 시작과 같음' };
const formBase = { id: globalId, void: { type: 'boolean' }, uncut: { type: 'array', items: globalId, description: '(보이드) 자르지 않을 솔리드들의 id. 빼면 모두 자름. 새 솔리드를 가리키려면 그 솔리드에도 id를 준다' }, part, material: globalId, finish: globalId, profile: curvedProfile, arcs, splines, holes: curvedHoles };
const inPlaceForms: JsonSchema = {
  type: 'array',
  minItems: 1,
  items: {
    oneOf: [
      { type: 'object', properties: { ...formBase, start: num, end: num }, required: ['profile', 'end'], additionalProperties: false },
      { type: 'object', properties: { ...formBase, kind: { const: 'extrude' }, plane: workPlane, start: num, end: num }, required: ['kind', 'profile', 'plane', 'end'], additionalProperties: false },
      {
        type: 'object',
        properties: { ...formBase, kind: { const: 'revolve' }, plane: workPlane, axis: twoPoints, startAngle: num, endAngle: num },
        required: ['kind', 'profile', 'plane', 'axis'],
        additionalProperties: false,
      },
      { type: 'object', properties: { ...formBase, kind: { const: 'sweep' }, plane: workPlane, path: sweepPath, endProfile }, required: ['kind', 'profile', 'plane', 'path'], additionalProperties: false },
      { type: 'object', properties: { ...formBase, kind: { const: 'sweep3d' }, path: path3d, endProfile }, required: ['kind', 'profile', 'path'], additionalProperties: false },
      { type: 'object', properties: { id: globalId, part, material: globalId, finish: globalId, kind: { const: 'mesh' }, points: { type: 'array', items: num, minItems: 9 }, triangles: { type: 'array', items: { type: 'integer', minimum: 0 }, minItems: 3 } }, required: ['kind', 'points', 'triangles'], additionalProperties: false, description: '면 덩어리: 다른 프로그램에서 가져온 모양. 새로 만들 때는 익스트루전·회전·스윕을 쓴다' },
    ],
  },
};

export interface InPlaceCreateArgs {
  levelId: GlobalId;
  forms: InPlaceFormInput[];
  baseOffset?: number;
  name?: string;
  part?: PartRole;
}

export const inPlaceCreate = defineCommand<InPlaceCreateArgs, { elementId: GlobalId }>({
  name: 'inPlace.create',
  termKey: 'command.inPlace.create',
  description:
    '모델 인플레이스 요소를 만든다. forms의 솔리드를 모두 합치고 보이드(void: true)를 모두 뺀 형상. 요소 구분이나 재료가 다른 솔리드끼리는 합치지 않고 따로 둔다(part: 요소의 기본 구분, forms[].part: 그 형상만 다르게, forms[].material: 재료 id — 빼면 구분의 기본 재료, forms[].finish: 마감색 id — 빼면 재료의 기본색. 겹치면 구조가 이김. 보이드의 part는 그것만 자르라는 뜻). 각 형상은 프로파일(profile·arcs·holes, extrusion.create와 같은 형식)을 요소 기준면(레벨 + baseOffset)에서 start → end(mm) 높이로 압출. kind "extrude"는 작업면(plane)에 그린 단면을 그 면의 법선 방향으로 start → end만큼 압출(벽면·경사면에 붙일 때). 작업면 plane은 {z} 수평면 높이, {line:[점,점]} 두 점을 지나는 수직면(좌표 x = 첫 점에서 거리·y = 높이, 법선 = 진행 방향의 오른쪽), {origin:[x,y,z], normal:[x,y,z]} 경사면(좌표 x = 면 안의 수평 방향·y = 오르막 방향, xDir로 x를 바꿀 수 있음). kind "revolve"는 작업면(plane)에 그린 단면을 같은 면의 axis 둘레로 startAngle → endAngle(도, 기본 0 → 360) 회전. kind "sweep"은 단면(원점 = 경로 시작점, x = 진행 방향 오른쪽, y = 위)을 작업면의 path(points·arcs·closed)를 따라 민다. kind "sweep3d"는 같은 단면을 높이가 바뀌는 path(points [x,y,z], z는 요소 기준면에서)를 따라 똑바로 세운 채 민다(난간). 두 스윕 모두 endProfile({profile, arcs, holes}, 원점 = 경로 끝점, 축은 시작 단면과 같은 규칙)을 주면 단면이 시작에서 끝으로 서서히 바뀐다(열린 경로만, 구멍 수는 같아야 함). 자유곡선은 splines: [{edge, points}] — profile[edge]에서 points를 차례로 지나 다음 꼭짓점까지 매끄럽게 이어지는 변. 매끄럽게 닫힌 곡선 하나면 profile에 점 하나만 두고 {edge: 0, points: [나머지 점들], closed: true}. 솔리드가 하나 이상 있어야 한다.',
  argsSchema: {
    type: 'object',
    properties: { levelId: globalId, forms: inPlaceForms, baseOffset: { type: 'number' }, name: nonBlank, part },
    required: ['levelId', 'forms'],
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    if (!tx.get(args.levelId, 'level')) throw new CommandError('level.notFound', `없는 레벨: ${args.levelId}`);
    const entities = newInPlace(args, newId);
    tx.add(...entities);
    return { elementId: entities[0]!.id };
  },
});

export interface InPlaceEditArgs {
  elementId: GlobalId;
  /** 형상 전체를 이것으로 바꾼다 (id를 넣은 형상은 그 형상을 이어 가리킴) */
  forms: InPlaceFormInput[];
}

export const inPlaceEdit = defineCommand<InPlaceEditArgs, { elementId: GlobalId }>({
  name: 'inPlace.edit',
  termKey: 'command.inPlace.edit',
  description: '모델 인플레이스의 형상 목록을 통째로 바꾼다(인플레이스 편집 모드의 [모델 완료]). 형식은 inPlace.create의 forms와 같다.',
  argsSchema: {
    type: 'object',
    properties: { elementId: globalId, forms: inPlaceForms },
    required: ['elementId', 'forms'],
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    const el = tx.get(args.elementId, 'element');
    if (!el || el.recipe.kind !== 'inPlace') throw new CommandError('element.notFound', `모델 인플레이스가 아님: ${args.elementId}`);
    tx.put({ ...el, recipe: { kind: 'inPlace', forms: normalizeForms(args.forms, newId) } });
    return { elementId: el.id };
  },
});

// ── 레벨 (작업 4: 다중 레벨) ──
const finiteNumber: JsonSchema = { type: 'number' };

function levelNameTaken(tx: Transaction, name: string, except?: GlobalId): boolean {
  return tx.query().levels().some((l) => l.id !== except && l.name === name);
}

export interface LevelCreateArgs {
  elevation: number;
  name?: string;
  /** 없으면 첫 건물 */
  buildingId?: GlobalId;
}

export const levelCreate = defineCommand<LevelCreateArgs, { levelId: GlobalId }>({
  name: 'level.create',
  termKey: 'command.level.create',
  description:
    '건물에 레벨(층)을 더한다. 높이(elevation)는 프로젝트 기준점에서 mm, 0.01 mm로 반올림. 이름을 빼면 높이로 짓는다(예: "레벨 +3600"). 같은 이름의 레벨이 있으면 거부.',
  argsSchema: {
    type: 'object',
    properties: { elevation: finiteNumber, name: nonBlank, buildingId: globalId },
    required: ['elevation'],
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    const q = tx.query();
    const building = args.buildingId ? tx.get(args.buildingId, 'building') : q.all('building')[0];
    if (!building) throw new CommandError('building.notFound', `없는 건물: ${args.buildingId ?? '(건물 없음)'}`);
    const name = args.name?.trim() ?? defaultLevelName(args.elevation);
    if (levelNameTaken(tx, name)) throw new CommandError('level.nameTaken', `같은 이름의 레벨이 있음: ${name}`);
    const entities = newLevel({ buildingId: building.id, name, elevation: args.elevation }, newId);
    tx.add(...entities);
    // 레벨마다 평면도 (레빗처럼). 같은 이름의 평면도가 이미 있으면 만들지 않음
    if (!tx.query().all('view').some((v) => v.viewType === 'plan' && v.name === name)) tx.add(newPlanView({ id: entities[0]!.id, name }, newId));
    return { levelId: entities[0]!.id };
  },
});

export interface LevelEditArgs {
  levelId: GlobalId;
  name?: string;
  elevation?: number;
}

export const levelEdit = defineCommand<LevelEditArgs, { levelId: GlobalId }>({
  name: 'level.edit',
  termKey: 'command.level.edit',
  description: '레벨 이름·높이를 바꾼다. 높이를 바꾸면 그 레벨에 속한 요소가 함께 움직인다(요소는 레벨 + 기준 간격띄우기에 놓이므로). 같은 이름의 레벨이 있으면 거부.',
  argsSchema: {
    type: 'object',
    properties: { levelId: globalId, name: nonBlank, elevation: finiteNumber },
    required: ['levelId'],
    minProperties: 2,
    additionalProperties: false,
  },
  run(args, { tx }) {
    const level = tx.get(args.levelId, 'level');
    if (!level) throw new CommandError('level.notFound', `없는 레벨: ${args.levelId}`);
    const name = args.name?.trim() ?? level.name;
    if (levelNameTaken(tx, name, level.id)) throw new CommandError('level.nameTaken', `같은 이름의 레벨이 있음: ${name}`);
    tx.put({ ...level, name, elevation: args.elevation === undefined ? level.elevation : roundInput(args.elevation) });
    // 레벨 이름을 바꾸면 그 레벨의 평면도 중 이름이 같던 것도 (레빗은 물어봄 — 여기서는 늘 따라감)
    if (name !== level.name) {
      for (const v of tx.query().all('view')) {
        if (v.viewType === 'plan' && v.levelId === level.id && v.name === level.name && !tx.query().all('view').some((w) => w.viewType === 'plan' && w.name === name)) tx.put({ ...v, name });
      }
    }
    return { levelId: level.id };
  },
});

export interface LevelDeleteArgs {
  levelId: GlobalId;
}

export const levelDelete = defineCommand<LevelDeleteArgs, null>({
  name: 'level.delete',
  termKey: 'command.level.delete',
  description: '레벨을 지운다. 요소가 남아 있는 레벨과 마지막 레벨은 지우지 않는다(요소를 먼저 지우거나 다른 레벨로 옮긴다).',
  argsSchema: { type: 'object', properties: { levelId: globalId }, required: ['levelId'], additionalProperties: false },
  run(args, { tx }) {
    const q = tx.query();
    if (!tx.get(args.levelId, 'level')) throw new CommandError('level.notFound', `없는 레벨: ${args.levelId}`);
    if (q.levels().length <= 1) throw new CommandError('level.last', '마지막 레벨은 지울 수 없음');
    const n = q.elementsOn(args.levelId).length;
    if (n) throw new CommandError('level.notEmpty', `레벨에 요소가 ${n}개 있음`);
    const tops = q.all('element').filter((el) => el.params.topLevel === args.levelId).length;
    if (tops) throw new CommandError('level.isTop', `이 레벨까지 올라가는 벽이 ${tops}개 있음`);
    const links = q.underlays().filter((u) => u.levelId === args.levelId);
    if (links.length) throw new CommandError('level.notEmpty', `레벨에 링크가 있음: ${links.map((u) => u.name).join(', ')}`);
    // 그 레벨의 평면도, 실, 실 구분선도 함께
    for (const v of q.all('view')) if (v.viewType === 'plan' && v.levelId === args.levelId) tx.remove(v.id);
    for (const r of q.roomsOn(args.levelId)) tx.remove(r.id, { withRelations: true });
    for (const l of q.all('roomLine')) if (l.levelId === args.levelId) tx.remove(l.id);
    for (const a of q.all('areaLine')) if (a.levelId === args.levelId) tx.remove(a.id);
    tx.remove(args.levelId, { withRelations: true });
    return null;
  },
});

export interface ElementsSetLevelArgs {
  ids: GlobalId[];
  levelId: GlobalId;
  /** true면 높이(절대 Z)를 그대로 두고 기준 간격띄우기를 고친다. 기본 false = 간격띄우기 유지(새 레벨로 따라 움직임, 레빗 벽과 같음) */
  keepElevation?: boolean;
}

export const elementsSetLevel = defineCommand<ElementsSetLevelArgs, { elementIds: GlobalId[] }>({
  name: 'elements.setLevel',
  termKey: 'command.elements.setLevel',
  description:
    '요소의 기준 레벨을 바꾼다(레벨 포함 관계를 새로). 기본은 기준 간격띄우기를 그대로 두어 새 레벨 높이로 움직이고, keepElevation이면 제자리에 두고 간격띄우기를 고친다.',
  argsSchema: {
    type: 'object',
    properties: { ids, levelId: globalId, keepElevation: { type: 'boolean' } },
    required: ['ids', 'levelId'],
    additionalProperties: false,
  },
  run(args, { tx, newId, registry }) {
    const target = tx.get(args.levelId, 'level');
    if (!target) throw new CommandError('level.notFound', `없는 레벨: ${args.levelId}`);
    elementsOf(tx, args.ids);
    for (const el of elementsOf(tx, withHosted(tx, args.ids))) {
      const q = tx.query();
      const from = q.levelOf(el.id);
      if (!from) throw new CommandError('element.noLevel', `레벨에 속하지 않은 요소: ${el.id}`);
      if (from.id === target.id) continue;
      for (const r of q.all('relation')) if (r.relType === 'contains' && r.related === el.id) tx.remove(r.id);
      tx.add(relation('contains', target.id, el.id, newId));
      if (args.keepElevation) {
        const off = roundInput(Number(registry.valueOf(el.params, 'baseOffset')) + from.elevation - target.elevation);
        const params: Record<string, ParamValue> = { ...el.params };
        if (off === 0) delete params.baseOffset;
        else params.baseOffset = off;
        tx.put({ ...el, params });
      }
    }
    return { elementIds: args.ids };
  },
});

// ── 뷰 (결정사항 2026-12-21 (5)): 문서에 저장, IFC로는 안 나감 ──
const point3: JsonSchema = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };

const roundLine = (l: readonly [Point2, Point2]): [Point2, Point2] => [[roundInput(l[0][0]), roundInput(l[0][1])], [roundInput(l[1][0]), roundInput(l[1][1])]];
const normalAngle = (a: number) => roundInput(((a % 360) + 360) % 360) % 360;

// ── 참조 평면 (레빗 "참조 평면") ──
const line3: JsonSchema = { type: 'array', prefixItems: [xyz, xyz], items: false, minItems: 2 };
type Line3 = [Point3, Point3];
const roundLine3 = (l: Readonly<Line3>): Line3 => l.map((p) => p.map((v) => roundInput(v)) as unknown as Point3) as Line3;

const unitDir = (d: Point3): Point3 => {
  const L = Math.hypot(...d) || 1;
  return Math.abs(L - 1) < 1e-12 ? [d[0], d[1], d[2]] : [d[0] / L, d[1] / L, d[2] / L];
};

export interface RefPlaneCreateArgs {
  /** 빼면 자리로 짓는다 */
  name?: string;
  /** 뷰에 그은 선의 두 끝 (절대 좌표) */
  line: Line3;
  /** 선을 미는 방향. 기본 [0,0,1] = 수직면 */
  dir?: Point3;
}

export const refPlaneCreate = defineCommand<RefPlaneCreateArgs, { refPlaneId: GlobalId }>({
  name: 'refPlane.create',
  termKey: 'command.refPlane.create',
  description:
    '이름 붙은 참조 평면을 만든다. line([[x,y,z],[x,y,z]] 절대 좌표)을 dir 방향(기본 [0,0,1])으로 끝없이 민 면. 예: 평면에서 그은 수직면은 dir 생략, 높이 2400 수평면은 line [[0,0,2400],[5000,0,2400]]에 dir [0,1,0], 경사면은 두 끝의 z를 다르게. 화면에서 작업면을 이름으로 고를 때 쓴다.',
  argsSchema: { type: 'object', properties: { name: nonBlank, line: line3, dir: xyz }, required: ['line'], additionalProperties: false },
  run(args, { tx, newId }) {
    const id = newId();
    const line = roundLine3(args.line);
    const dir = unitDir(args.dir ?? [0, 0, 1]);
    const taken = (n: string) => tx.query().refPlanes().some((r) => r.name === n);
    const given = args.name?.trim();
    if (given && taken(given)) throw new CommandError('refPlane.nameTaken', `같은 이름의 참조 평면이 있음: ${given}`);
    const base = given ?? defaultRefPlaneName({ line, dir });
    tx.add({ kind: 'refPlane', id, name: !given && taken(base) ? `${base} · ${id.slice(0, 4)}` : base, line, dir });
    return { refPlaneId: id };
  },
});

export const refPlaneEdit = defineCommand<{ refPlaneId: GlobalId; name?: string; line?: Line3; dir?: Point3 }, null>({
  name: 'refPlane.edit',
  termKey: 'command.refPlane.edit',
  description: '참조 평면의 이름(name)이나 선(line), 선을 미는 방향(dir)을 바꾼다. 이미 그 평면에 그린 형상은 따라 움직이지 않는다.',
  argsSchema: { type: 'object', properties: { refPlaneId: globalId, name: nonBlank, line: line3, dir: xyz }, required: ['refPlaneId'], additionalProperties: false },
  run(args, { tx }) {
    const r = tx.get(args.refPlaneId, 'refPlane');
    if (!r) throw new CommandError('refPlane.notFound', `없는 참조 평면: ${args.refPlaneId}`);
    const name = args.name?.trim() ?? r.name;
    if (tx.query().refPlanes().some((x) => x.id !== r.id && x.name === name)) throw new CommandError('refPlane.nameTaken', `같은 이름의 참조 평면이 있음: ${name}`);
    tx.put({ ...r, name, line: args.line ? roundLine3(args.line) : r.line, ...(args.dir ? { dir: unitDir(args.dir) } : {}) });
    return null;
  },
});

export const refPlaneDelete = defineCommand<{ refPlaneId: GlobalId }, null>({
  name: 'refPlane.delete',
  termKey: 'command.refPlane.delete',
  description: '참조 평면을 지운다. 그 평면에 그린 형상은 그대로 남는다.',
  argsSchema: { type: 'object', properties: { refPlaneId: globalId }, required: ['refPlaneId'], additionalProperties: false },
  run(args, { tx }) {
    const r = tx.get(args.refPlaneId, 'refPlane');
    if (!r) throw new CommandError('refPlane.notFound', `없는 참조 평면: ${args.refPlaneId}`);
    tx.remove(r.id);
    return null;
  },
});

/** 투시 카메라. 고칠 때는 넣은 것만 바뀐다 */
export interface CameraArgs {
  /** 눈의 자리 (절대 좌표 mm) */
  eye?: Point3;
  /** 화면 가운데에 오는 점 */
  target?: Point3;
  /** 렌즈 (mm, 기본 28) */
  lens?: number;
  /** 수직선 세우기 */
  upright?: boolean;
}
const cameraSchema: JsonSchema = { type: 'object', properties: { eye: point3, target: point3, lens: { type: 'number', minimum: LENS_RANGE[0], maximum: LENS_RANGE[1] }, upright: { type: 'boolean' } }, minProperties: 1, additionalProperties: false };
function withCamera(old: ViewCamera | undefined, args: CameraArgs): ViewCamera {
  const [eye, target] = [args.eye ?? old?.eye, args.target ?? old?.target];
  if (!eye || !target) throw new CommandError('view.camera', '투시 뷰에는 camera의 eye와 target이 있어야 함');
  const at = (p: Point3): Point3 => [roundInput(p[0]), roundInput(p[1]), roundInput(p[2])];
  if (Math.hypot(...eye.map((e, i) => e - target[i]!)) < 1) throw new CommandError('view.camera', '눈과 볼 곳이 너무 가까움');
  return { eye: at(eye), target: at(target), lens: roundInput(args.lens ?? old?.lens ?? DEFAULT_LENS), ...((args.upright ?? old?.upright) ? { upright: true as const } : {}) };
}

export interface ViewCreateArgs {
  viewType: 'section' | 'elevation' | '3d';
  /** 투시 뷰(3d) */
  camera?: CameraArgs;
  /** 빼면 자리(단면도)나 방향(입면도), 층(투시 뷰)으로 짓는다 */
  name?: string;
  /** 단면도: 화면 왼쪽 끝 → 오른쪽 끝. 이 방향의 왼쪽(위에서 볼 때)을 바라본다 */
  line?: [Point2, Point2];
  /** 단면도: 뷰 깊이 (기본 10000) */
  depth?: number;
  /** 입면도: 바라보는 방향 (도, +X에서 반시계, 90 = 정면도) */
  angle?: number;
}

export const viewCreate = defineCommand<ViewCreateArgs, { viewId: GlobalId }>({
  name: 'view.create',
  termKey: 'command.view.create',
  description:
    '단면도·입면도·투시 뷰를 만든다. 투시 뷰(3d): camera({ eye 눈의 자리 [x,y,z], target 화면 가운데에 올 점 [x,y,z], lens 렌즈 mm(기본 28, 작을수록 넓게), upright 수직선 세우기 }). 사람 눈높이는 바닥에서 1600. 단면도(section): line([[x,y],[x,y]] 화면 왼쪽 끝 → 오른쪽 끝, 진행 방향의 왼쪽을 바라봄. 예: [[0,1000],[5000,1000]]은 +Y를 봄)과 depth(뷰 깊이 mm, 기본 10000). 입면도(elevation): angle(바라보는 방향, 도, 90 = 정면도). 이름을 빼면 자리나 방향으로 짓는다.',
  argsSchema: {
    type: 'object',
    properties: { viewType: { enum: ['section', 'elevation', '3d'] }, name: nonBlank, camera: cameraSchema, line: twoPoints, depth: { type: 'number' }, angle: { type: 'number' } },
    required: ['viewType'],
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    const id = newId();
    const taken = (n: string) => tx.query().all('view').some((v) => v.viewType === args.viewType && v.name === n);
    const given = args.name?.trim();
    if (given && taken(given)) throw new CommandError('view.nameTaken', `같은 이름의 뷰가 있음: ${given}`);
    // 지은 이름이 겹치면 GlobalId 앞부분을 붙인다 (순번을 만들지 않음)
    const named = (base: string) => given ?? (taken(base) ? `${base} · ${id.slice(0, 4)}` : base);
    if (args.viewType !== '3d' && args.camera) throw new CommandError('view.wrongType', 'camera는 투시 뷰(3d)에만');
    if (args.viewType === '3d') {
      if (!args.camera || args.line || args.angle !== undefined || args.depth !== undefined) throw new CommandError('view.wrongType', '투시 뷰에는 camera만');
      const camera = withCamera(undefined, args.camera);
      // 눈이 있는 층의 이름으로
      const levels = tx.query().levels();
      const level = levels.filter((l) => l.elevation <= camera.eye[2]).at(-1) ?? levels[0];
      tx.add({ kind: 'view', viewType: '3d', id, name: named(tf('view.cameraName', { level: level?.name ?? '' })), camera });
    } else if (args.viewType === 'section') {
      if (!args.line || args.angle !== undefined) throw new CommandError('view.wrongType', '단면도에는 line이 있어야 하고 angle은 쓰지 않음');
      const line = roundLine(args.line);
      tx.add({ kind: 'view', viewType: 'section', id, name: named(defaultSectionName(line)), line, depth: roundInput(args.depth ?? 10_000) });
    } else {
      if (args.angle === undefined || args.line || args.depth !== undefined) throw new CommandError('view.wrongType', '입면도에는 angle만');
      const angle = normalAngle(args.angle);
      tx.add({ kind: 'view', viewType: 'elevation', id, name: named(tf('view.elevationName', { a: Math.round(angle * 10) / 10 })), angle });
    }
    return { viewId: id };
  },
});

export const viewDelete = defineCommand<{ viewId: GlobalId }, null>({
  name: 'view.delete',
  termKey: 'command.view.delete',
  description: '단면도·입면도·투시 뷰를 지운다. 3D 뷰와 레벨 평면도는 지우지 않는다(평면도는 레벨을 지우면 함께 지워짐).',
  argsSchema: { type: 'object', properties: { viewId: globalId }, required: ['viewId'], additionalProperties: false },
  run(args, { tx }) {
    const v = tx.get(args.viewId, 'view');
    if (!v) throw new CommandError('view.notFound', `없는 뷰: ${args.viewId}`);
    if (v.viewType !== 'section' && v.viewType !== 'elevation' && !(v.viewType === '3d' && v.camera)) throw new CommandError('view.cannotDelete', '3D 뷰와 평면도는 지울 수 없음');
    tx.remove(v.id);
    return null;
  },
});

export interface ViewEditArgs {
  viewId: GlobalId;
  name?: string;
  /** 평면도: 절단면 높이 (mm, 레벨에서) */
  cutHeight?: number;
  /** 평면도: 뷰 깊이 (mm, 레벨에서) */
  viewDepth?: number;
  /** 3D 뷰: 단면 상자 범위, null이면 끔 */
  sectionBox?: { min: [number, number, number]; max: [number, number, number] } | null;
  /** 투시 뷰: 바꿀 것만 */
  camera?: CameraArgs;
  /** 단면도: 단면선 [왼쪽 끝, 오른쪽 끝]. 두 점을 바꾸면 반대쪽을 본다 */
  line?: [Point2, Point2];
  /** 단면도: 뷰 깊이 (mm, 단면선에서) */
  depth?: number;
  /** 입면도: 바라보는 방향 (도, +X에서 반시계, 90 = 정면도) */
  angle?: number;
  /** 구성 필터: 이 구성만 보인다. null이거나 비었거나 전부면 모두 */
  showParts?: PartRole[] | null;
  /** 필터로 끈 구성을 흐리게 */
  dimOthers?: boolean;
  /** 재료의 색으로 그리기 */
  colored?: boolean;
  /** 모서리 선 숨기기 */
  hideEdges?: boolean;
  wireframe?: boolean;
  /** 잘린 면의 재료 해치 숨기기 */
  hideHatch?: boolean;
  /** 태양빛: none 끄기, sun 명암만, shadow 그림자까지 */
  shade?: 'none' | 'sun' | 'shadow';
  /** 태양의 날짜와 시각, 또는 도면의 빛. null이면 처음 값으로 */
  sun?: SunTime | 'left' | 'right' | null;
  scale?: number;
  /** 이 뷰에서 숨길 요소와 링크 */
  hide?: GlobalId[];
  /** 이 뷰에서 다시 보일 것 */
  unhide?: GlobalId[];
}

/** 이 뷰에서 숨긴 것 바꾸기. 지운 요소의 id는 이때 함께 턴다 */
function withHidden(tx: Transaction, v: View, args: Pick<ViewEditArgs, 'hide' | 'unhide'>): View {
  if (!args.hide && !args.unhide) return v;
  const real = (id: GlobalId) => !!tx.get(id, 'element') || !!tx.get(id, 'underlay');
  const missing = args.hide?.find((id) => !real(id));
  if (missing) throw new CommandError('element.notFound', `없는 요소나 링크: ${missing}`);
  const { hidden, ...rest } = v;
  const next = [...new Set([...(hidden ?? []), ...(args.hide ?? [])])].filter((id) => real(id) && !args.unhide?.includes(id));
  return { ...rest, ...(next.length ? { hidden: next } : {}) } as View;
}

/** 구성 필터 바꾸기. 모두 보이면 필터가 없는 것 */
function withFilter(q: ModelQuery, v: View, args: Pick<ViewEditArgs, 'showParts' | 'dimOthers'>): View {
  if (args.showParts === undefined && args.dimOthers === undefined) return v;
  const { showParts: oldShow, dimOthers: oldDim, ...rest } = v;
  const want = args.showParts === undefined ? oldShow : args.showParts;
  const all = allParts(q);
  const show = all.filter((p) => want?.includes(p));
  const on = show.length > 0 && show.length < all.length;
  return { ...rest, ...(on ? { showParts: show } : {}), ...((args.dimOthers ?? oldDim) ? { dimOthers: true as const } : {}) } as View;
}

export interface ViewHideLinesArgs {
  viewId: GlobalId;
  hide?: HiddenLine[];
  /** 다시 보일 것. 'all'이면 모두 */
  unhide?: HiddenLine[] | 'all';
}
const hiddenLines: JsonSchema = {
  type: 'array',
  minItems: 1,
  items: { type: 'object', properties: { elementId: globalId, pts: { type: 'array', minItems: 2, maxItems: 3, items: point3 } }, required: ['elementId', 'pts'], additionalProperties: false },
};

export const viewHideLines = defineCommand<ViewHideLinesArgs, { count: number }>({
  name: 'view.hideLines',
  termKey: 'command.view.hideLines',
  description:
    '이 뷰에서 모서리 선 몇 개만 골라 숨기거나(hide) 다시 보인다(unhide, 모두면 "all"). 선은 요소의 id와 점: 직선은 두 점, 원호는 시작·중간·끝 세 점. x, y는 절대 좌표, z는 요소의 기준면에서 mm. 같은 자리에 겹친 이웃 요소의 선도 함께 숨는다. 모델의 모양은 바뀌지 않는다. 모든 모서리를 숨기려면 view.edit의 hideEdges.',
  argsSchema: { type: 'object', properties: { viewId: globalId, hide: hiddenLines, unhide: { oneOf: [{ const: 'all' }, hiddenLines] } }, required: ['viewId'], minProperties: 2, additionalProperties: false },
  run(args, { tx }) {
    const v = tx.get(args.viewId, 'view');
    if (!v) throw new CommandError('view.notFound', `없는 뷰: ${args.viewId}`);
    const missing = args.hide?.find((l) => !tx.get(l.elementId, 'element'));
    if (missing) throw new CommandError('element.notFound', `없는 요소: ${missing.elementId}`);
    const { unhide } = args;
    const same = (a: HiddenLine, b: HiddenLine) => a.elementId === b.elementId && sameLine(a.pts, b.pts);
    // 지운 요소의 것은 이때 함께 턴다
    const list = unhide === 'all' ? [] : (v.hiddenLines ?? []).filter((l) => tx.get(l.elementId, 'element') && !unhide?.some((x) => same(x, l)));
    for (const l of args.hide ?? []) {
      if (Math.hypot(...[0, 1, 2].map((k) => l.pts.at(-1)![k]! - l.pts[0]![k]!)) < 0.01) throw new CommandError('view.lineShort', '선의 양 끝이 같음');
      if (!list.some((x) => same(x, l))) list.push({ elementId: l.elementId, pts: l.pts.map((p): Point3 => [fine(p[0]), fine(p[1]), fine(p[2])]) });
    }
    const { hiddenLines: _old, ...rest } = v;
    tx.put({ ...rest, ...(list.length ? { hiddenLines: list } : {}) } as View);
    return { count: list.length };
  },
});

/** 태양빛 바꾸기 */
function withSun(args: Pick<ViewEditArgs, 'shade' | 'sun'>, shadeWas: View['shade'], sunWas: View['sun']): Pick<View, 'shade' | 'sun'> {
  const shade = args.shade === undefined ? shadeWas : args.shade === 'none' ? undefined : args.shade;
  const sun = args.sun === undefined ? sunWas : (args.sun ?? undefined);
  if (typeof sun === 'object' && sun.day > daysIn(sun.month)) throw new CommandError('view.noSuchDay', `없는 날짜: ${sun.month}월 ${sun.day}일`);
  return { ...(shade ? { shade } : {}), ...(sun ? { sun } : {}) };
}

export const viewEdit = defineCommand<ViewEditArgs, { viewId: GlobalId }>({
  name: 'view.edit',
  termKey: 'command.view.edit',
  description:
    '뷰 속성을 바꾼다. 평면도: cutHeight(절단면 높이)·viewDepth(뷰 깊이, 레벨에서 mm, 절단면보다 낮게). 3D 뷰: sectionBox({min,max} 절대 좌표 mm, null = 끄기). 투시 뷰: camera({eye,target,lens,upright} 가운데 바꿀 것만). 단면도: line(단면선, 화면 왼쪽 끝 → 오른쪽 끝)·depth(뷰 깊이). 입면도: angle(바라보는 방향). 3D가 아닌 뷰: scale(축척의 분모. 1:50이면 50, 처음 값 100. 치수의 크기를 정한다). 모든 뷰: showParts(표시 필터 — structure 구조, interior 내부마감, exterior 외부마감, fenestration 창호, furniture 가구, site 사이트, entourage 안투라지, none 구분없음, 사용자가 만든 구분의 id 가운데 보일 것, null = 모두)·dimOthers(끈 것을 숨기지 않고 흐리게)·colored(재료의 색으로 그리기. 처음에는 3D 뷰만 색, 도면 뷰는 회색)·hideEdges(모서리 선을 숨기고 면만. 도면 뷰의 잘린 선은 남는다)·wireframe(면을 빼고 모서리 선만. 뒤의 선까지 다 보인다. 켠 동안 hideEdges와 shade는 쓰이지 않는다)·hideHatch(평면도·단면도에서 잘린 면의 재료 해치를 빼고 회색으로만)·shade(태양빛. none = 고른 조명, sun = 해의 방향에 따른 명암, shadow = 그림자까지)·sun(해: {month,day,minute} 그 지역 표준시, minute은 0시부터의 분. 3D가 아닌 뷰는 도면의 빛 left·right = 왼쪽·오른쪽 위 45°도. null = 처음 값. 위치와 진북은 project.setLocation)·hide(이 뷰에서 숨길 요소와 링크의 id. 도면에서 빼고 싶은 것. 모델에서 지우지는 않는다)·unhide(다시 보일 것). 이름은 같은 종류 뷰끼리 겹치면 안 됨. 뷰는 IFC로 내보내지 않는다.',
  argsSchema: {
    type: 'object',
    properties: {
      viewId: globalId,
      hide: ids,
      unhide: ids,
      name: nonBlank,
      cutHeight: { type: 'number' },
      viewDepth: { type: 'number' },
      sectionBox: { oneOf: [{ type: 'null' }, { type: 'object', properties: { min: point3, max: point3 }, required: ['min', 'max'], additionalProperties: false }] },
      camera: cameraSchema,
      line: twoPoints,
      depth: { type: 'number' },
      angle: { type: 'number' },
      showParts: { oneOf: [{ type: 'null' }, { type: 'array', items: part }] },
      dimOthers: { type: 'boolean' },
      colored: { type: 'boolean' },
      hideEdges: { type: 'boolean' },
      wireframe: { type: 'boolean' },
      hideHatch: { type: 'boolean' },
      shade: { enum: ['none', 'sun', 'shadow'] },
      sun: {
        oneOf: [
          { type: 'null' },
          { enum: ['left', 'right'] },
          { type: 'object', properties: { month: { type: 'integer', minimum: 1, maximum: 12 }, day: { type: 'integer', minimum: 1, maximum: 31 }, minute: { type: 'integer', minimum: 0, maximum: 1439 } }, required: ['month', 'day', 'minute'], additionalProperties: false },
        ],
      },
      scale: { type: 'number', minimum: 1, maximum: 10000 },
    },
    required: ['viewId'],
    minProperties: 2,
    additionalProperties: false,
  },
  run(args, { tx }) {
    const old = tx.get(args.viewId, 'view');
    if (!old) throw new CommandError('view.notFound', `없는 뷰: ${args.viewId}`);
    const { hideEdges: was, wireframe: wireWas, hideHatch: hatchWas, shade: shadeWas, sun: sunWas, ...kept } = withHidden(tx, withFilter(tx.query(), old, args), args);
    const v: View = { ...(kept as View), ...((args.hideEdges ?? was) ? { hideEdges: true as const } : {}), ...((args.wireframe ?? wireWas) ? { wireframe: true as const } : {}), ...((args.hideHatch ?? hatchWas) ? { hideHatch: true as const } : {}), ...withSun(args, shadeWas, sunWas), ...(args.colored === undefined ? {} : { colored: args.colored }), ...(args.scale === undefined ? {} : { scale: roundInput(args.scale) }) };
    if (typeof args.sun === 'string' && v.viewType === '3d') throw new CommandError('view.sunFlat', '도면의 빛(left·right)은 3D 뷰에 쓸 수 없음');
    if (args.scale !== undefined && v.viewType === '3d') throw new CommandError('view.wrongType', `이 종류의 뷰(${v.viewType})에는 없는 속성: scale`);
    const name = args.name?.trim() ?? v.name;
    if (tx.query().all('view').some((w) => w.id !== v.id && w.viewType === v.viewType && w.name === name)) throw new CommandError('view.nameTaken', `같은 이름의 뷰가 있음: ${name}`);
    // 그 종류의 뷰에 없는 속성은 거부
    const allowed: Record<typeof v.viewType, readonly string[]> = { plan: ['cutHeight', 'viewDepth'], '3d': v.viewType === '3d' && v.camera ? ['sectionBox', 'camera'] : ['sectionBox'], section: ['line', 'depth'], elevation: ['angle'] };
    const extra = (['camera', 'sectionBox', 'cutHeight', 'viewDepth', 'line', 'depth', 'angle'] as const).find((k) => args[k] !== undefined && !allowed[v.viewType].includes(k));
    if (extra) throw new CommandError(extra === 'sectionBox' ? 'view.notThreeD' : extra === 'cutHeight' || extra === 'viewDepth' ? 'view.notPlan' : 'view.wrongType', `이 종류의 뷰(${v.viewType})에는 없는 속성: ${extra}`);
    if (v.viewType === 'section') {
      tx.put({ ...v, name, line: args.line ? roundLine(args.line) : v.line, depth: args.depth === undefined ? v.depth : roundInput(args.depth) });
    } else if (v.viewType === 'elevation') {
      tx.put({ ...v, name, angle: args.angle === undefined ? v.angle : normalAngle(args.angle) });
    } else if (v.viewType === 'plan') {
      tx.put({
        ...v,
        name,
        cutHeight: args.cutHeight === undefined ? v.cutHeight : roundInput(args.cutHeight),
        viewDepth: args.viewDepth === undefined ? v.viewDepth : roundInput(args.viewDepth),
      });
    } else {
      const { sectionBox: _drop, ...keep } = v;
      const rest = args.camera ? { ...keep, camera: withCamera(v.camera, args.camera) } : keep;
      const box = args.sectionBox === undefined ? v.sectionBox : args.sectionBox;
      tx.put(
        box
          ? { ...rest, name, sectionBox: { min: box.min.map(roundInput) as [number, number, number], max: box.max.map(roundInput) as [number, number, number] } }
          : { ...rest, name },
      );
    }
    return { viewId: v.id };
  },
});

// ── 링크 파일 (밑그림, 결정사항 2026-12-24 (2)) ──
export const UNDERLAY_FORMATS: readonly UnderlayFormat[] = ['dxf', 'dwg', '3dm', 'ifc', 'step', 'pdf', 'image', 'mesh', 'skp', 'obm'];
const fileProps = { format: { enum: UNDERLAY_FORMATS }, fileName: nonBlank, fileId: { type: 'string', pattern: '^[0-9a-f]{64}$' } };
/** 프로젝트 폴더에서의 상대 경로. 폴더 밖으로 나가는 것(..)은 받지 않는다 */
const sourcePath = { type: 'string', maxLength: 1000, pattern: '^(?!\\.{1,2}(/|$))[^/\\\\]+(/(?!\\.{1,2}(/|$))[^/\\\\]+)*$' } as const;
const placeProps = { path: { ...sourcePath, type: ['string', 'null'] }, unit: { type: 'number', exclusiveMinimum: 0 }, base: xyz, origin: xyz, angle: { type: 'number' }, levelId: globalId, upright: { type: 'boolean' }, page: { type: 'integer', minimum: 1 }, part: { ...part, type: ['string', 'null'] }, layerParts: { type: 'object', additionalProperties: { ...part, type: ['string', 'null'] } }, hiddenLayers: { type: 'array', items: { type: 'string' } }, hidden: { type: 'boolean' }, colored: { type: 'boolean' }, attach: { type: 'boolean' }, pinned: { type: 'boolean' } };

export interface UnderlayPlace {
  /** 원본의 자리. null = 모름 */
  path?: string | null;
  unit?: number;
  base?: Point3;
  origin?: Point3;
  angle?: number;
  levelId?: GlobalId;
  upright?: boolean;
  page?: number;
  /** null = 필터와 상관없이 늘 보임 */
  part?: PartRole | null;
  /** 바꿀 도면층만. null = 파일의 구분을 따름 */
  layerParts?: Record<string, PartRole | null>;
  hiddenLayers?: string[];
  hidden?: boolean;
  colored?: boolean;
  attach?: boolean;
  pinned?: boolean;
}
export interface UnderlayFile {
  format: UnderlayFormat;
  fileName: string;
  fileId: string;
}

const underlayName = (tx: Transaction, want: string, id: GlobalId, given: boolean): string => {
  const taken = tx.query().underlays().some((u) => u.id !== id && u.name === want);
  if (taken && given) throw new CommandError('underlay.nameTaken', `같은 이름의 링크가 있음: ${want}`);
  return taken ? `${want} · ${id.slice(0, 4)}` : want;
};
const placed = (u: Underlay, a: UnderlayPlace): Underlay => {
  const { upright, hidden, colored, attach, pinned, hiddenLayers, page: oldPage, path: oldPath, part: oldPart, layerParts: oldParts, ...rest } = u;
  const part = a.part === undefined ? oldPart : a.part;
  const path = a.path === undefined ? oldPath : a.path;
  const parts = Object.entries({ ...oldParts, ...a.layerParts }).filter((e): e is [string, PartRole] => e[1] !== null).sort(([x], [y]) => (x < y ? -1 : 1));
  const page = a.page ?? oldPage ?? 1;
  const flag = (k: 'upright' | 'hidden' | 'colored' | 'attach' | 'pinned', old: true | undefined) => ((a[k] ?? old) ? { [k]: true as const } : {});
  const layers = a.hiddenLayers ? [...new Set(a.hiddenLayers)].sort() : hiddenLayers;
  return {
    ...rest,
    ...(path ? { path } : {}),
    unit: a.unit ?? u.unit,
    base: a.base ?? u.base,
    origin: a.origin ? (a.origin.map((v) => roundInput(v)) as unknown as Point3) : u.origin,
    angle: a.angle === undefined ? u.angle : Math.round((((a.angle % 360) + 360) % 360) * 1e6) / 1e6,
    levelId: a.levelId ?? u.levelId,
    ...flag('upright', upright),
    ...(page > 1 ? { page } : {}),
    ...flag('hidden', hidden),
    ...flag('colored', colored),
    ...(u.format === 'obm' ? flag('attach', attach) : {}),
    ...flag('pinned', pinned),
    ...(part ? { part } : {}),
    ...(parts.length ? { layerParts: Object.fromEntries(parts) } : {}),
    ...(layers?.length ? { hiddenLayers: layers } : {}),
  };
};

/** 고정한 링크에서 바꿀 수 없는 값 */
const PINNED_KEYS = ['unit', 'base', 'origin', 'angle', 'levelId', 'upright'] as const;
const pinnedError = (u: Underlay) => new CommandError('underlay.pinned', `고정한 링크입니다: ${u.name} — 먼저 고정을 해제하세요 (UP)`);

export const underlayCreate = defineCommand<UnderlayFile & UnderlayPlace & { levelId: GlobalId; name?: string }, { underlayId: GlobalId }>({
  name: 'underlay.create',
  termKey: 'command.underlay.create',
  description: '링크 파일(밑그림)을 놓는다. 파일 내용은 사용자가 화면의 [파일 링크]로 고른 것만 쓸 수 있고 fileId로 가리키므로, 보통은 이 명령을 직접 부르지 않는다. 파일의 base 점(파일 단위)을 origin(mm, z는 레벨에서)에 놓고 unit(1 단위 = 몇 mm)을 곱한다.',
  argsSchema: { type: 'object', properties: { name: nonBlank, ...fileProps, ...placeProps }, required: ['format', 'fileName', 'fileId', 'levelId'], additionalProperties: false },
  run(args, { tx, newId }) {
    const id = newId();
    const name = underlayName(tx, args.name?.trim() ?? args.fileName, id, args.name !== undefined);
    const made = placed({ kind: 'underlay', id, name, format: args.format, fileName: args.fileName, fileId: args.fileId, unit: 1, base: [0, 0, 0], origin: [0, 0, 0], levelId: args.levelId, angle: 0 }, args);
    checkModelLink(made);
    tx.add(made);
    return { underlayId: id };
  },
});

export const underlayEdit = defineCommand<Partial<UnderlayFile> & UnderlayPlace & { underlayId: GlobalId; name?: string }, null>({
  name: 'underlay.edit',
  termKey: 'command.underlay.edit',
  description: '링크 파일의 이름, 자리(origin mm, z는 레벨에서), 회전(angle 도), 단위(unit), 기준점(base), 레벨, 세우기(upright), 끈 도면층(hiddenLayers), 요소 구분(part: 뷰의 표시 필터로 켜고 끄게. null = 늘 보임), 도면층마다의 구분(layerParts: {도면층: 구분}, 넣은 것만 바뀌고 null = 파일을 따름), 숨기기(hidden), 원래 색(colored), 부착(attach: .obm만, 이 파일을 다른 파일에서 링크할 때 함께 보임), 고정(pinned), 원본의 자리(path: 프로젝트 폴더에서의 상대 경로, null = 모름)를 바꾼다. 고정한 링크는 자리·회전·단위·레벨·세우기를 바꿀 수 없고 지울 수도 없다(pinned: false로 먼저 푼다). 넣지 않은 값은 그대로.',
  argsSchema: { type: 'object', properties: { underlayId: globalId, name: nonBlank, ...fileProps, ...placeProps }, required: ['underlayId'], additionalProperties: false },
  run(args, { tx }) {
    const u = tx.get(args.underlayId, 'underlay');
    if (!u) throw new CommandError('underlay.notFound', `없는 링크: ${args.underlayId}`);
    const name = args.name ? underlayName(tx, args.name.trim(), u.id, true) : u.name;
    const file = { format: args.format ?? u.format, fileName: args.fileName ?? u.fileName, fileId: args.fileId ?? u.fileId };
    const next = placed({ ...u, ...file, name }, args);
    if (u.pinned && next.pinned && PINNED_KEYS.some((k) => JSON.stringify(next[k]) !== JSON.stringify(u[k]))) throw pinnedError(u);
    checkModelLink(next);
    tx.put(next);
    return null;
  },
});

/** `.obm`은 우리 모델이라 크기를 바꾸거나 세울 수 없다 (IFC로 내보내거나 가져올 때 그대로여야 하므로) */
const checkModelLink = (u: Underlay): void => {
  if (u.format === 'obm' && (u.unit !== 1 || u.upright || u.base.some((v) => v))) throw new CommandError('underlay.model', '링크한 .obm은 크기를 바꾸거나 세울 수 없음');
};

export interface ModelImportArgs {
  /** 넣을 객체들 (레벨, 재료, 유형, 요소, 관계). id까지 정해진 것 */
  entities: Entity[];
  /** 가져오기로 바꾸는 링크: 함께 지운다 */
  removeUnderlayId?: GlobalId;
}
/** 가져올 수 있는 종류 */
const IMPORT_KINDS = ['level', 'element', 'type', 'relation', 'material', 'finish', 'family', 'part', 'view'] as const;

export const modelImport = defineCommand<ModelImportArgs, { elementIds: GlobalId[] }>({
  name: 'model.import',
  termKey: 'command.model.import',
  internal: true,
  description: '다른 .obm이나 IFC의 요소를 이 모델에 넣는다. 화면의 [가져오기]와 링크의 [가져오기로 바꾸기]가 파일을 읽어 만든 객체들로 부르고, 클로드의 도구 목록에는 없다. removeUnderlayId를 주면 그 링크를 함께 지운다.',
  argsSchema: { type: 'object', properties: { entities: { type: 'array', minItems: 1, items: { type: 'object', properties: { kind: { enum: IMPORT_KINDS }, id: globalId }, required: ['kind', 'id'] } }, removeUnderlayId: globalId }, required: ['entities'], additionalProperties: false },
  run(args, { tx }) {
    if (args.removeUnderlayId) {
      const u = tx.get(args.removeUnderlayId, 'underlay');
      if (!u) throw new CommandError('underlay.notFound', `없는 링크: ${args.removeUnderlayId}`);
      if (u.pinned) throw pinnedError(u);
      tx.remove(u.id);
    }
    if (args.entities.some((e) => tx.entity(e.id))) throw new CommandError('import.idTaken', '이미 있는 GlobalId가 들어 있음');
    tx.add(...args.entities);
    return { elementIds: args.entities.flatMap((e) => (e.kind === 'element' ? [e.id] : [])) };
  },
});

export const underlayCopy = defineCommand<{ underlayId: GlobalId; delta?: MoveDelta; center?: Point2; angle?: number }, { underlayId: GlobalId }>({
  name: 'underlay.copy',
  termKey: 'command.underlay.copy',
  description: '링크 하나를 복사한다: delta(mm, [dx, dy] 또는 [dx, dy, dz])만큼 떨어진 곳에, 또는 center를 지나는 수직축 둘레로 angle(도, 반시계 +)만큼 돌린 곳에. 도면층·구분·원본의 자리를 그대로 이어받고 고정은 푼다. 파일 내용은 함께 써서 작업 파일이 커지지 않는다.',
  argsSchema: { type: 'object', properties: { underlayId: globalId, delta: moveDelta, center: point2, angle: { type: 'number' } }, required: ['underlayId'], additionalProperties: false },
  run(args, { tx, newId }) {
    const u = tx.get(args.underlayId, 'underlay');
    if (!u) throw new CommandError('underlay.notFound', `없는 링크: ${args.underlayId}`);
    const { delta = [0, 0], center, angle = 0 } = args;
    const id = newId();
    const [x, y] = center ? transformPoint([u.origin[0], u.origin[1]], { kind: 'rotate', c: center, angle }) : [u.origin[0], u.origin[1]];
    const copy = { ...u, id, name: underlayName(tx, u.name, id, false) };
    tx.add(placed(copy, { origin: [x + delta[0], y + delta[1], u.origin[2] + (delta[2] ?? 0)], angle: u.angle + angle, pinned: false }));
    return { underlayId: id };
  },
});

export const underlaySetPaths = defineCommand<{ paths: { underlayId: GlobalId; path: string | null }[] }, null>({
  name: 'underlay.setPaths',
  termKey: 'command.underlay.setPaths',
  description: '링크 여러 개의 원본 자리(프로젝트 폴더에서의 상대 경로)를 한 번에 정한다. 파일 내용은 바꾸지 않는다. 화면에서 폴더를 고를 때 쓰므로 보통은 직접 부르지 않는다.',
  argsSchema: { type: 'object', properties: { paths: { type: 'array', minItems: 1, items: { type: 'object', properties: { underlayId: globalId, path: { ...sourcePath, type: ['string', 'null'] } }, required: ['underlayId', 'path'], additionalProperties: false } } }, required: ['paths'], additionalProperties: false },
  run({ paths }, { tx }) {
    for (const { underlayId, path } of paths) {
      const u = tx.get(underlayId, 'underlay');
      if (!u) throw new CommandError('underlay.notFound', `없는 링크: ${underlayId}`);
      tx.put(placed(u, { path }));
    }
    return null;
  },
});

export const underlayDelete = defineCommand<{ underlayId: GlobalId }, null>({
  name: 'underlay.delete',
  termKey: 'command.underlay.delete',
  description: '링크 파일을 지운다. 따라 그린 형상은 그대로 남는다. 고정한 링크는 지울 수 없다.',
  argsSchema: { type: 'object', properties: { underlayId: globalId }, required: ['underlayId'], additionalProperties: false },
  run(args, { tx }) {
    const u = tx.get(args.underlayId, 'underlay');
    if (!u) throw new CommandError('underlay.notFound', `없는 링크: ${args.underlayId}`);
    if (u.pinned) throw pinnedError(u);
    tx.remove(args.underlayId);
    return null;
  },
});

// ── 벽 (레빗 "벽: 건축") ──
const wallLine: JsonSchema = { type: 'object', properties: { a: point2, b: point2, mid: point2 }, required: ['a', 'b'], additionalProperties: false };
const wallLayers: JsonSchema = {
  type: 'array',
  minItems: 1,
  items: { type: 'object', properties: { material: globalId, finish: globalId, thickness: positiveLength, part, gap: { type: 'boolean' }, air: { type: 'boolean' }, variable: { type: 'boolean' }, afterWalls: { type: 'boolean' } }, required: ['thickness', 'part'], additionalProperties: false },
};
const locationLine: JsonSchema = { enum: WALL_LOCATIONS };

const flippedWall = (el: Element): Element => {
  const { flipped, ...params } = el.params;
  return { ...el, params: flipped ? params : { ...params, flipped: true } };
};

function wallsOf(tx: Transaction, list: readonly GlobalId[]): WallElement[] {
  return elementsOf(tx, list).map((el) => {
    if (!isWall(el)) throw new CommandError('wall.notWall', `벽이 아님: ${el.id}`);
    return el;
  });
}

function wallTypeOf(tx: Transaction, id: GlobalId) {
  const type = tx.get(id, 'type');
  if (type?.ifcClass !== 'IfcWallType') throw new CommandError('wallType.notFound', `없는 벽 유형: ${id}`);
  return type;
}

export interface WallCreateArgs {
  levelId: GlobalId;
  typeId: GlobalId;
  lines: WallLine[];
  locationLine?: WallLocation;
  flipped?: boolean;
  baseOffset?: number;
  topLevelId?: GlobalId;
  topOffset?: number;
  height?: number;
  capTop?: boolean;
  name?: string;
}

export const wallCreate = defineCommand<WallCreateArgs, { elementIds: GlobalId[] }>({
  name: 'wall.create',
  termKey: 'command.wall.create',
  description:
    '선마다 벽을 하나씩 만든다. 구조·마감이 유형의 레이어로 함께 들어간다. lines: [{a:[x,y], b:[x,y], mid?:[x,y]}] (mid는 호가 지나는 점). 바깥쪽 = 그린 방향의 왼쪽(방을 시계 방향으로 돌면 바깥이 밖), flipped면 오른쪽. locationLine은 선이 벽 두께의 어디인가(기본 coreCenter 구조 중심). 높이는 topLevelId가 있으면 그 레벨 + topOffset까지, 없으면 height(기본 3000). 위 슬라브에 닿지 않는 벽은 capTop으로 윗면을 긴 면과 같은 마감으로 덮는다(높이는 마감까지).',
  argsSchema: {
    type: 'object',
    properties: {
      levelId: globalId,
      typeId: globalId,
      lines: { type: 'array', items: wallLine, minItems: 1 },
      locationLine,
      flipped: { type: 'boolean' },
      baseOffset: { type: 'number' },
      topLevelId: globalId,
      topOffset: { type: 'number' },
      height: positiveLength,
      capTop: { type: 'boolean' },
      name: nonBlank,
    },
    required: ['levelId', 'typeId', 'lines'],
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    if (!tx.get(args.levelId, 'level')) throw new CommandError('level.notFound', `없는 레벨: ${args.levelId}`);
    if (args.topLevelId && !tx.get(args.topLevelId, 'level')) throw new CommandError('level.notFound', `없는 레벨: ${args.topLevelId}`);
    wallTypeOf(tx, args.typeId);
    const { lines, ...rest } = args;
    return {
      elementIds: lines.map((line) => {
        const out = newWall({ ...rest, line }, newId);
        tx.add(...out);
        return out[0]!.id;
      }),
    };
  },
});

export const wallEdit = defineCommand<{ elementId: GlobalId; line?: WallLine; locationLine?: WallLocation }, { elementId: GlobalId }>({
  name: 'wall.edit',
  termKey: 'command.wall.edit',
  description: '벽의 선(line)이나 위치선 기준(locationLine)을 바꾼다. locationLine을 바꾸면 벽은 제자리에 있고 선만 옮겨 간다. 높이·간격띄우기·상단 레벨은 params.set으로.',
  argsSchema: { type: 'object', properties: { elementId: globalId, line: wallLine, locationLine }, required: ['elementId'], minProperties: 2, additionalProperties: false },
  run(args, { tx, registry }) {
    let el = wallsOf(tx, [args.elementId])[0]!;
    if (args.line) el = { ...el, recipe: withLine(el.recipe, roundLine2(args.line)) };
    if (args.locationLine) {
      const line = relocated({ ...wallPlan(el, tx.query(), registry), line: el.recipe.line }, args.locationLine);
      if (!line) throw new CommandError('wall.radius', '호의 반지름이 벽 두께보다 작음');
      const { locationLine: _old, lineOffset: _gap, ...params } = el.params;
      // 익스플로드한 조각은 선을 옮겨도 조각으로 남는다 (lineOffset 0)
      el = { ...el, recipe: withLine(el.recipe, roundLine2(line)), params: { ...params, ...(args.locationLine === 'coreCenter' ? {} : { locationLine: args.locationLine }), ...(_gap === undefined ? {} : { lineOffset: 0 }) } };
    }
    tx.put(el);
    return { elementId: el.id };
  },
});

export const wallSetProfile = defineCommand<{ elementId: GlobalId; profile: Point2[] | null; arcs?: ProfileArc[]; holes?: HoleInput[] }, { elementId: GlobalId }>({
  name: 'wall.setProfile',
  termKey: 'command.wall.setProfile',
  description:
    '곧은 벽을 정면에서 본 모양을 고친다(박공벽, 계단식 윗선, 아치, 창이 아닌 구멍). profile은 [x, y] 목록: x = 위치선의 시작점(line.a)에서 끝점 쪽으로 잰 거리, y = 벽 아래면에서 잰 높이. arcs·holes 형식은 extrusion.create와 같다. 벽 끝까지 가는 변은 x를 0과 벽 길이에 정확히 맞춘다(접합한 모서리까지 이어짐). 벽보다 높은 점도 된다. null이면 길이 × 높이의 네모로 되돌린다. 창과 문은 opening.place로 따로 놓는다. 벽 높이가 바뀌면 벽 윗면 이상에 있던 점이, 길이가 바뀌면 끝에 닿은 점이 따라 움직인다.',
  argsSchema: { type: 'object', properties: { elementId: globalId, profile: { oneOf: [{ type: 'null' }, { type: 'array', items: point2, minItems: 2 }] }, arcs, holes }, required: ['elementId', 'profile'], additionalProperties: false },
  run(args, { tx, registry }) {
    const el = wallsOf(tx, [args.elementId])[0]!;
    const { profile: _old, ...recipe } = el.recipe;
    if (!args.profile) {
      tx.put({ ...el, recipe });
      return { elementId: el.id };
    }
    if (recipe.line.mid) throw new CommandError('wall.profileArc', '휜 벽은 프로파일을 고칠 수 없음');
    let height = wallBaseHeight(el, tx.query(), registry);
    let p = normalizeProfile(args.profile, args.arcs ?? [], args.holes ?? []);
    // 아래면보다 낮은 곳까지 그렸으면 벽을 그만큼 내린다
    const low = Math.min(...tessellateLoop(profileToLoop(p)).map((v) => v[1]));
    let params = el.params;
    if (low < -0.02) {
      const down = roundInput(-low);
      p = transformProfile(p, { kind: 'move', d: [0, down] });
      height += down;
      params = { ...params, baseOffset: roundInput(Number(registry.valueOf(params, 'baseOffset')) - down), ...(registry.valueOf(params, 'topLevel') ? {} : { height: roundInput(height) }) };
    }
    tx.put({ ...el, params, recipe: isPlain(p, lineLength(recipe.line), height) ? recipe : { ...recipe, profile: { ...p, height } } });
    return { elementId: el.id };
  },
});

export const wallFlip = defineCommand<{ ids: GlobalId[] }, { elementIds: GlobalId[] }>({
  name: 'wall.flip',
  termKey: 'command.wall.flip',
  description: '벽의 안팎을 위치선을 기준으로 뒤집는다.',
  argsSchema: { type: 'object', properties: { ids }, required: ['ids'], additionalProperties: false },
  run(args, { tx }) {
    for (const el of wallsOf(tx, args.ids)) tx.put(flippedWall(el));
    return { elementIds: args.ids };
  },
});

export const wallSetType = defineCommand<{ ids: GlobalId[]; typeId: GlobalId }, { elementIds: GlobalId[] }>({
  name: 'wall.setType',
  termKey: 'command.wall.setType',
  description: '벽들의 유형을 바꾼다. 선은 그대로 두고 두께와 레이어가 새 유형을 따른다.',
  argsSchema: { type: 'object', properties: { ids, typeId: globalId }, required: ['ids', 'typeId'], additionalProperties: false },
  run(args, { tx, newId }) {
    wallTypeOf(tx, args.typeId);
    const list = new Set(wallsOf(tx, args.ids).map((el) => el.id));
    for (const r of tx.query().all('relation')) if (r.relType === 'definesByType' && list.has(r.related)) tx.remove(r.id);
    for (const id of list) tx.add(relation('definesByType', args.typeId, id, newId));
    return { elementIds: args.ids };
  },
});

const typeNameFree = (tx: Transaction, name: string, except?: GlobalId) => {
  if (tx.query().all('type').some((x) => x.ifcClass === 'IfcWallType' && x.id !== except && x.name === name)) throw new CommandError('type.nameTaken', `같은 이름의 벽 유형이 있음: ${name}`);
};

export const wallTypeCreate = defineCommand<{ name: string; layers: WallLayer[] }, { typeId: GlobalId }>({
  name: 'wallType.create',
  termKey: 'command.wallType.create',
  description:
    '벽 유형을 만든다. layers는 바깥 → 안 순서: { material 재료 id(빼면 구분의 기본 재료), thickness mm, part 요소 구분(structure·interior·exterior·none, 필요하면 fenestration·furniture·site·entourage), air 공기로 채운 자리(투명한 매스가 있고 물량에서는 뺌. 벽의 공기층·각상·스터드), gap 비운 자리(매스 없이 두께만. 다른 부재가 들어가도 겹치지 않음) }. 구조 레이어가 있으면 그 범위가 구조 중심의 기준이 된다.',
  argsSchema: { type: 'object', properties: { name: nonBlank, layers: wallLayers }, required: ['name', 'layers'], additionalProperties: false },
  run(args, { tx, newId }) {
    typeNameFree(tx, args.name.trim());
    const type = newWallType(args, newId);
    tx.add(type);
    return { typeId: type.id };
  },
});

export const wallTypeEdit = defineCommand<{ typeId: GlobalId; name?: string; layers?: WallLayer[] }, null>({
  name: 'wallType.edit',
  termKey: 'command.wallType.edit',
  description: '벽 유형의 이름이나 레이어를 바꾼다. 그 유형의 벽이 모두 함께 바뀐다(위치선은 그대로). layers 형식은 wallType.create와 같고, 전체를 새로 넣는다.',
  argsSchema: { type: 'object', properties: { typeId: globalId, name: nonBlank, layers: wallLayers }, required: ['typeId'], minProperties: 2, additionalProperties: false },
  run(args, { tx }) {
    const type = wallTypeOf(tx, args.typeId);
    const name = args.name?.trim() ?? type.name;
    typeNameFree(tx, name, type.id);
    tx.put({ ...type, name, ...(args.layers ? { layers: normalizeLayers(args.layers) } : {}) });
    return null;
  },
});

export const wallTypeDelete = defineCommand<{ typeId: GlobalId }, null>({
  name: 'wallType.delete',
  termKey: 'command.wallType.delete',
  description: '벽 유형을 지운다. 그 유형의 벽이 남아 있거나 마지막 벽 유형이면 거부한다.',
  argsSchema: { type: 'object', properties: { typeId: globalId }, required: ['typeId'], additionalProperties: false },
  run(args, { tx }) {
    const type = wallTypeOf(tx, args.typeId);
    const q = tx.query();
    const n = q.instancesOf(type.id).length;
    if (n) throw new CommandError('wallType.inUse', `이 유형의 벽이 ${n}개 있음`);
    if (q.all('type').filter((x) => x.ifcClass === 'IfcWallType').length <= 1) throw new CommandError('wallType.last', '마지막 벽 유형은 지울 수 없음');
    tx.remove(type.id);
    return null;
  },
});

// ── 바닥 (레빗 "바닥: 건축") ──
function floorTypeOf(tx: Transaction, id: GlobalId) {
  const type = tx.get(id, 'type');
  if (type?.ifcClass !== 'IfcSlabType') throw new CommandError('floorType.notFound', `없는 바닥 유형: ${id}`);
  return type;
}
const floorNameFree = (tx: Transaction, name: string, except?: GlobalId) => {
  if (tx.query().all('type').some((x) => x.ifcClass === 'IfcSlabType' && x.id !== except && x.name === name)) throw new CommandError('type.nameTaken', `같은 이름의 바닥 유형이 있음: ${name}`);
};

export interface FloorCreateArgs {
  levelId: GlobalId;
  typeId: GlobalId;
  profiles: { profile: Point2[]; arcs?: ProfileArc[]; holes?: HoleInput[] }[];
  baseOffset?: number;
  closeSides?: boolean;
  name?: string;
}

export const floorCreate = defineCommand<FloorCreateArgs, { elementIds: GlobalId[] }>({
  name: 'floor.create',
  termKey: 'command.floor.create',
  description:
    '경계(profile)마다 바닥을 하나씩 만든다. 슬라브와 마감이 유형의 레이어로 함께 들어간다. 바닥 윗면(마감면) = 레벨 + baseOffset(기본 0)이고 두께는 아래로 간다. 외벽이 있으면 경계는 벽 구조의 바깥면까지로 한다: 슬라브는 벽 콘크리트와 붙고 마감은 벽 구조에서 저절로 멈춘다. holes = 개구부. closeSides: 벽이나 옆 바닥에 닿지 않는 옆면을 내부마감의 기본 재료(석고보드) 50 mm로 막는다. 경계선 안쪽에 서고 맨 위 재료는 그 위를 덮는다. 벽이 붙으면 그 자리는 저절로 없어진다. 빼면 마감 재료가 있는 유형에서 켜진다. 나중에는 params.set의 closeSides로.',
  argsSchema: {
    type: 'object',
    properties: {
      levelId: globalId,
      typeId: globalId,
      profiles: { type: 'array', minItems: 1, items: { type: 'object', properties: { profile, arcs, holes }, required: ['profile'], ...threePointsUnlessArcs, additionalProperties: false } },
      baseOffset: { type: 'number' },
      closeSides: { type: 'boolean' },
      name: nonBlank,
    },
    required: ['levelId', 'typeId', 'profiles'],
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    if (!tx.get(args.levelId, 'level')) throw new CommandError('level.notFound', `없는 레벨: ${args.levelId}`);
    const closeSides = args.closeSides ?? hidesSides(floorTypeOf(tx, args.typeId).layers ?? []);
    const { profiles, ...rest } = args;
    return {
      elementIds: profiles.map((p) => {
        const out = newFloor({ ...rest, ...p, closeSides }, newId);
        tx.add(...out);
        return out[0]!.id;
      }),
    };
  },
});

export const floorEdit = defineCommand<{ elementId: GlobalId; profile?: Point2[]; arcs?: ProfileArc[]; holes?: HoleInput[]; baseOffset?: number }, { elementId: GlobalId }>({
  name: 'floor.edit',
  termKey: 'command.floor.edit',
  description: '바닥의 경계(profile·arcs·holes)나 레벨에서 띄운 높이(baseOffset)를 바꾼다. holes는 넣으면 바꾸고([]는 모두 없앰), 빼면 그대로 둔다.',
  argsSchema: {
    type: 'object',
    properties: { elementId: globalId, profile, arcs, holes: { ...holes, minItems: 0 }, baseOffset: { type: 'number' } },
    required: ['elementId'],
    dependentRequired: { arcs: ['profile'], holes: ['profile'] },
    ...threePointsUnlessArcs,
    minProperties: 2,
    additionalProperties: false,
  },
  run(args, { tx }) {
    const el = tx.get(args.elementId, 'element');
    if (!isFloor(el)) throw new CommandError('floor.notFloor', `바닥이 아님: ${args.elementId}`);
    const { baseOffset: old, ...params } = el.params;
    const z = args.baseOffset === undefined ? old : roundInput(args.baseOffset);
    tx.put({ ...el, recipe: args.profile ? withProfile(el.recipe, editedProfile(el.recipe.profile, args)) : el.recipe, params: z ? { ...params, baseOffset: z } : params });
    return { elementId: el.id };
  },
});

export const floorSetSlope = defineCommand<{ elementId: GlobalId; slope: FloorSlope | null }, { elementId: GlobalId }>({
  name: 'floor.setSlope',
  termKey: 'command.floor.setSlope',
  description:
    '바닥 전체를 한 방향으로 기울인다(경사 화살표). a → b 두 점과 그 자리의 높이 za·zb(평평할 때의 윗면에서 mm). 1/100로 내려가면 zb = za - 길이/100. 두 점 밖으로도 같은 기울기로 이어진다. null이면 평평하게. 높이 점이 있던 바닥은 높이 점이 없어진다.',
  argsSchema: {
    type: 'object',
    properties: { elementId: globalId, slope: { anyOf: [{ type: 'object', properties: { a: point2, b: point2, za: { type: 'number' }, zb: { type: 'number' } }, required: ['a', 'b', 'za', 'zb'], additionalProperties: false }, { type: 'null' }] } },
    required: ['elementId', 'slope'],
    additionalProperties: false,
  },
  run(args, { tx }) {
    const el = tx.get(args.elementId, 'element');
    if (!isFloor(el)) throw new CommandError('floor.notFloor', `바닥이 아님: ${args.elementId}`);
    const xy = (p: Point2): Point2 => [roundInput(p[0]), roundInput(p[1])];
    const s = args.slope;
    tx.put({ ...el, recipe: { kind: 'floor', profile: el.recipe.profile, ...(el.recipe.face ? { face: el.recipe.face } : {}), ...(s ? { slope: { a: xy(s.a), b: xy(s.b), za: roundInput(s.za), zb: roundInput(s.zb) } } : {}) } });
    return { elementId: el.id };
  },
});

export const floorSetPoints = defineCommand<{ elementId: GlobalId; points: FloorPoint[]; folds?: [number, number][] }, { elementId: GlobalId }>({
  name: 'floor.setPoints',
  termKey: 'command.floor.setPoints',
  description:
    '바닥 윗면을 높이 점으로 빚는다(전체를 새로 넣음, []면 평평하게). points는 { at: [x, y], z } — 바닥 안이나 경계 위의 점과 높이(평평할 때의 윗면에서 mm). 넣지 않은 꼭짓점은 높이 0. 점과 점 사이는 삼각형 평면들로 잇는다. folds는 꼭 접혀야 하는 선([점 번호, 점 번호], 0부터)이고 서로 엇갈리면 안 된다. 예: 화장실 바닥 배수구 = 가운데 점 하나를 z -30으로. 경사 화살표가 있던 바닥은 화살표가 없어진다.',
  argsSchema: {
    type: 'object',
    properties: {
      elementId: globalId,
      points: { type: 'array', items: { type: 'object', properties: { at: point2, z: { type: 'number' } }, required: ['at', 'z'], additionalProperties: false } },
      folds: { type: 'array', items: { type: 'array', items: { type: 'integer', minimum: 0 }, minItems: 2, maxItems: 2 } },
    },
    required: ['elementId', 'points'],
    additionalProperties: false,
  },
  run(args, { tx }) {
    const el = tx.get(args.elementId, 'element');
    if (!isFloor(el)) throw new CommandError('floor.notFloor', `바닥이 아님: ${args.elementId}`);
    if (args.points.length && el.recipe.face) throw new CommandError('floor.facePoints', '노출 측면을 따로 그린 바닥에는 높이 점을 줄 수 없음');
    const points = args.points.map((p): FloorPoint => ({ at: [roundInput(p.at[0]), roundInput(p.at[1])], z: roundInput(p.z) }));
    tx.put({ ...el, recipe: { kind: 'floor', profile: el.recipe.profile, ...(el.recipe.face ? { face: el.recipe.face } : {}), ...(points.length ? { points } : {}), ...(args.folds?.length ? { folds: args.folds } : {}) } });
    return { elementId: el.id };
  },
});

const SIDES_NO = {
  shaped: ['floor.sidesShaped', '기울거나 높이 점이 있는 바닥의 옆면은 벽으로 분리할 수 없음'],
  arc: ['floor.sidesArc', '휜 변이 있는 바닥의 옆면은 벽으로 분리할 수 없음'],
  split: ['floor.sidesSplit', '옆면만큼 들이면 바닥이 나뉘어 벽으로 분리할 수 없음'],
} as const;

export const floorDetachSides = defineCommand<{ elementId: GlobalId; typeId?: GlobalId }, { elementIds: GlobalId[] }>({
  name: 'floor.detachSides',
  termKey: 'command.floor.detachSides',
  description:
    '바닥의 막은 옆면(closeSides)을 변마다 진짜 벽 하나로 분리한다. 모양은 그대로이고, 그 뒤로는 벽이라 wall.setType으로 다른 유형으로 바꾸거나 옮기고 지울 수 있다. 벽의 바깥면이 바닥 경계에 맞아 두께를 바꾸면 안쪽으로 두꺼워진다. 바닥은 closeSides가 꺼지고 노출 측면(plate.setFace)이 켜진다: 나머지 재료의 경계는 floor.edit의 profile로. typeId를 빼면 내부마감 50 mm 벽 유형을 쓴다(없으면 만든다). 기운 바닥과 휜 변이 있는 바닥은 안 된다.',
  argsSchema: { type: 'object', properties: { elementId: globalId, typeId: globalId }, required: ['elementId'], additionalProperties: false },
  run(args, { tx, registry, newId }) {
    const el = tx.get(args.elementId, 'element');
    if (!isFloor(el)) throw new CommandError('floor.notFloor', `바닥이 아님: ${args.elementId}`);
    const q = tx.query();
    const s = FloorJoins.of(q, registry).sidesAsWalls(el.id);
    if (!s) throw new CommandError('floor.noSides', '분리할 옆면이 없음 (벽 없는 옆면 막기가 꺼졌거나 모두 벽에 닿음)');
    if (typeof s === 'string') throw new CommandError(SIDES_NO[s][0], SIDES_NO[s][1]);
    if (args.typeId && q.get(args.typeId, 'type')?.ifcClass !== 'IfcWallType') throw new CommandError('wallType.notFound', `없는 벽 유형: ${args.typeId}`);
    const walls = q.all('type').filter((x) => x.ifcClass === 'IfcWallType');
    const plain = (x: ElementType) => x.layers?.length === 1 && x.layers[0]!.part === 'interior' && x.layers[0]!.thickness === SIDE_THICKNESS && !x.layers[0]!.material && !x.layers[0]!.finish && !x.layers[0]!.air && !x.layers[0]!.gap;
    let typeId = args.typeId ?? walls.find(plain)?.id;
    if (!typeId) {
      const base = stored('floor.sides.type');
      let name = base;
      for (let i = 2; walls.some((x) => x.name === name); i++) name = `${base} (${i})`;
      const type = newWallType({ name, layers: [{ thickness: SIDE_THICKNESS, part: 'interior' }] }, newId);
      tx.add(type);
      typeId = type.id;
    }
    const { closeSides: _off, ...params } = el.params;
    const edges = editedProfile(el.recipe.profile, { profile: [...s.inner.outer], holes: (s.inner.holes ?? []).map((h) => ({ profile: [...h.outer] })) });
    tx.put({ ...el, params, recipe: { ...withProfile(el.recipe, edges), ...(s.top ? { face: el.recipe.profile } : {}) } });
    const top = Number(registry.valueOf(el.params, 'baseOffset'));
    const elementIds = s.lines.map(({ a, b, corners }) => {
      const [wall, ...links] = newWall({ levelId: q.levelOf(el.id)!.id, typeId: typeId!, line: { a, b }, locationLine: 'finishExterior', baseOffset: top + s.z0, height: s.z1 - s.z0 }, newId) as [Element, ...Entity[]];
      // 다른 벽에 닿은 끝은 잇지 않는다: 분리하기 전의 모양 그대로
      tx.add({ ...wall, params: { ...wall.params, ...(corners[0] ? {} : { noJoinStart: true }), ...(corners[1] ? {} : { noJoinEnd: true }) } }, ...links);
      return wall.id;
    });
    return { elementIds };
  },
});

export const plateSetFace = defineCommand<{ elementId: GlobalId; profile?: Point2[]; arcs?: ProfileArc[]; holes?: HoleInput[]; off?: true }, { elementId: GlobalId }>({
  name: 'plate.setFace',
  termKey: 'command.plate.setFace',
  description:
    '노출 측면: 바닥의 맨 위 재료(천장은 맨 아래 재료)만의 경계를 따로 정한다. 슬라브 끝이 보이는 곳에서 맨 위 재료만 남기고 나머지를 안으로 들인 뒤, 그 밑에 벽을 만들어 넣어 옆면을 가린다. 빠른 순서: 바닥을 맨 위 재료의 끝까지 만들고 → 이 명령에 elementId만 주어 켜고 → floor.edit(천장은 ceiling.edit)의 profile로 나머지 재료의 경계를 들인다. 켠 동안 floor.edit의 profile은 맨 위를 뺀 나머지의 경계다. profile을 주면 맨 위 재료의 경계를 바꾼다. holes는 넣으면 바꾸고 빼면 바닥의 구멍을 따른다. off: true면 끄고 나머지가 맨 위 재료의 경계까지 돌아온다. 높이 점이 있는 바닥에는 쓸 수 없다.',
  argsSchema: {
    type: 'object',
    properties: { elementId: globalId, profile, arcs, holes: { ...holes, minItems: 0 }, off: { const: true } },
    required: ['elementId'],
    dependentRequired: { arcs: ['profile'], holes: ['profile'] },
    ...threePointsUnlessArcs,
    additionalProperties: false,
  },
  run(args, { tx }) {
    const el = tx.get(args.elementId, 'element');
    if (!isPlate(el)) throw new CommandError('plate.notPlate', `바닥이나 천장이 아님: ${args.elementId}`);
    const { face, ...recipe } = el.recipe;
    if (args.off) {
      // 보이는 것은 맨 위 재료의 경계라, 끄면 나머지가 거기까지 다시 나간다
      if (face) tx.put({ ...el, recipe: isFloor(el) ? withProfile(recipe as typeof el.recipe, face) : { ...recipe, profile: face } } as Element);
      return { elementId: el.id };
    }
    if (isFloor(el) && el.recipe.points) throw new CommandError('floor.facePoints', '높이 점이 있는 바닥의 노출 측면은 따로 그릴 수 없음');
    if (!faceCount(isFloor(el) ? tx.query().typeOf(el.id)?.layers ?? [] : fixedLayers(tx.query().typeOf(el.id)?.layers ?? []), !isFloor(el))) throw new CommandError('plate.noFace', '맨 위(천장은 맨 아래)에 마감 재료가 없음');
    tx.put({ ...el, recipe: { ...recipe, face: args.profile ? editedProfile(face ?? el.recipe.profile, args) : (face ?? el.recipe.profile) } } as Element);
    return { elementId: el.id };
  },
});

export const floorSetType = defineCommand<{ ids: GlobalId[]; typeId: GlobalId }, { elementIds: GlobalId[] }>({
  name: 'floor.setType',
  termKey: 'command.floor.setType',
  description: '바닥들의 유형을 바꾼다. 윗면은 그대로 두고 두께와 레이어가 새 유형을 따른다.',
  argsSchema: { type: 'object', properties: { ids, typeId: globalId }, required: ['ids', 'typeId'], additionalProperties: false },
  run(args, { tx, newId }) {
    floorTypeOf(tx, args.typeId);
    for (const el of elementsOf(tx, args.ids)) if (!isFloor(el)) throw new CommandError('floor.notFloor', `바닥이 아님: ${el.id}`);
    const list = new Set(args.ids);
    for (const r of tx.query().all('relation')) if (r.relType === 'definesByType' && list.has(r.related)) tx.remove(r.id);
    for (const id of list) tx.add(relation('definesByType', args.typeId, id, newId));
    return { elementIds: args.ids };
  },
});

export const floorTypeCreate = defineCommand<{ name: string; layers: WallLayer[] }, { typeId: GlobalId }>({
  name: 'floorType.create',
  termKey: 'command.floorType.create',
  description: '바닥 유형을 만든다. layers는 위 → 아래 순서이고 형식은 wallType.create와 같다: { material, thickness, part, air, gap, variable, afterWalls }. 구조 레이어(part structure)가 슬라브다. variable은 많아야 하나: 바닥에 경사를 주면 그 레이어의 두께로 받고 아래 레이어(슬라브)는 평평하게 둔다. 없으면 바닥 전체가 같은 두께로 기운다. afterWalls도 많아야 하나: 그 레이어부터 위를 건식벽 시공 뒤에 깐다. 몰탈이나 경량기포가 있으면 그 가운데 가장 아래 레이어에 주고(건식벽이 슬라브나 무근 위에 섬), 칠이나 무근 위에 바르는 마감뿐이면 주지 않는다(건식벽이 마감 위에 섬).',
  argsSchema: { type: 'object', properties: { name: nonBlank, layers: wallLayers }, required: ['name', 'layers'], additionalProperties: false },
  run(args, { tx, newId }) {
    floorNameFree(tx, args.name.trim());
    const type = newWallType(args, newId, 'IfcSlabType');
    tx.add(type);
    return { typeId: type.id };
  },
});

export const floorTypeEdit = defineCommand<{ typeId: GlobalId; name?: string; layers?: WallLayer[] }, null>({
  name: 'floorType.edit',
  termKey: 'command.floorType.edit',
  description: '바닥 유형의 이름이나 레이어(위 → 아래, 전체를 새로)를 바꾼다. 그 유형의 바닥이 모두 함께 바뀐다(윗면은 그대로).',
  argsSchema: { type: 'object', properties: { typeId: globalId, name: nonBlank, layers: wallLayers }, required: ['typeId'], minProperties: 2, additionalProperties: false },
  run(args, { tx }) {
    const type = floorTypeOf(tx, args.typeId);
    const name = args.name?.trim() ?? type.name;
    floorNameFree(tx, name, type.id);
    tx.put({ ...type, name, ...(args.layers ? { layers: normalizeLayers(args.layers) } : {}) });
    return null;
  },
});

export const floorTypeDelete = defineCommand<{ typeId: GlobalId }, null>({
  name: 'floorType.delete',
  termKey: 'command.floorType.delete',
  description: '바닥 유형을 지운다. 그 유형의 바닥이 남아 있거나 마지막 바닥 유형이면 거부한다.',
  argsSchema: { type: 'object', properties: { typeId: globalId }, required: ['typeId'], additionalProperties: false },
  run(args, { tx }) {
    const type = floorTypeOf(tx, args.typeId);
    const q = tx.query();
    const n = q.instancesOf(type.id).length;
    if (n) throw new CommandError('floorType.inUse', `이 유형의 바닥이 ${n}개 있음`);
    if (q.all('type').filter((x) => x.ifcClass === 'IfcSlabType').length <= 1) throw new CommandError('floorType.last', '마지막 바닥 유형은 지울 수 없음');
    tx.remove(type.id);
    return null;
  },
});

// ── 천장 (레빗 "천장") ──
function ceilingTypeOf(tx: Transaction, id: GlobalId) {
  const type = tx.get(id, 'type');
  if (type?.ifcClass !== 'IfcCoveringType') throw new CommandError('ceilingType.notFound', `없는 천장 유형: ${id}`);
  return type;
}
const ceilingNameFree = (tx: Transaction, name: string, except?: GlobalId) => {
  if (tx.query().all('type').some((x) => x.ifcClass === 'IfcCoveringType' && x.id !== except && x.name === name)) throw new CommandError('type.nameTaken', `같은 이름의 천장 유형이 있음: ${name}`);
};
const ceilingOf = (tx: Transaction, id: GlobalId) => {
  const el = tx.get(id, 'element');
  if (!isCeiling(el)) throw new CommandError('ceiling.notCeiling', `천장이 아님: ${id}`);
  return el;
};

export const ceilingCreate = defineCommand<{ levelId: GlobalId; typeId: GlobalId; profiles: { profile: Point2[]; arcs?: ProfileArc[]; holes?: HoleInput[] }[]; height?: number; closeEdges?: boolean; name?: string }, { elementIds: GlobalId[] }>({
  name: 'ceiling.create',
  termKey: 'command.ceiling.create',
  description:
    '경계(profile)마다 천장을 하나씩 만든다. height = 천장고: 레벨에서 천장 밑면까지(기본 2400). 레이어는 그 위로 쌓이고, 천장 속(플레넘)은 매스 없이 위 슬라브 밑면까지 저절로 정해진다. 벽에 닿지 않고 끝나는 가장자리는 슬라브 밑면까지 막음판이 선다(closeEdges false면 없음). holes = 뚫린 자리. 벽으로 둘러싸인 방이면 ceiling.createInRoom이 쉽다.',
  argsSchema: {
    type: 'object',
    properties: {
      levelId: globalId,
      typeId: globalId,
      profiles: { type: 'array', minItems: 1, items: { type: 'object', properties: { profile, arcs, holes }, required: ['profile'], ...threePointsUnlessArcs, additionalProperties: false } },
      height: { type: 'number' },
      closeEdges: { type: 'boolean' },
      name: nonBlank,
    },
    required: ['levelId', 'typeId', 'profiles'],
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    if (!tx.get(args.levelId, 'level')) throw new CommandError('level.notFound', `없는 레벨: ${args.levelId}`);
    ceilingTypeOf(tx, args.typeId);
    const { profiles, ...rest } = args;
    return {
      elementIds: profiles.map((p) => {
        const out = newCeiling({ ...rest, ...p }, newId);
        tx.add(...out);
        return out[0]!.id;
      }),
    };
  },
});

export const ceilingCreateInRoom = defineCommand<{ levelId: GlobalId; typeId: GlobalId; at: Point2; height?: number }, { elementId: GlobalId }>({
  name: 'ceiling.createInRoom',
  termKey: 'command.ceiling.create',
  description: '점(at)이 든 방에 천장을 만든다. 경계는 천장 높이에 있는 벽들의 마감면. 벽으로 다 둘러싸이지 않았으면 ceiling.noRoom으로 거부하니 ceiling.create로 경계를 준다.',
  argsSchema: { type: 'object', properties: { levelId: globalId, typeId: globalId, at: point2, height: { type: 'number' } }, required: ['levelId', 'typeId', 'at'], additionalProperties: false },
  run(args, { tx, registry, newId }) {
    const l = tx.get(args.levelId, 'level');
    if (!l) throw new CommandError('level.notFound', `없는 레벨: ${args.levelId}`);
    const type = ceilingTypeOf(tx, args.typeId);
    const height = args.height ?? CEILING_HEIGHT;
    const room = roomAt(tx.query(), registry, args.at, l.elevation + height + ceilingThickness(type.layers ?? []) / 2);
    if (!room) throw new CommandError('ceiling.noRoom', '벽으로 둘러싸인 방이 아님');
    const outer = loopToProfile(room.outer);
    const out = newCeiling({ levelId: args.levelId, typeId: args.typeId, height, profile: outer.outer, ...(outer.arcs ? { arcs: outer.arcs } : {}), holes: room.holes.map((h) => ((p) => ({ profile: [...p.outer], ...(p.arcs ? { arcs: [...p.arcs] } : {}) }))(loopToProfile(h))) }, newId);
    tx.add(...out);
    return { elementId: out[0]!.id };
  },
});

export const ceilingEdit = defineCommand<{ elementId: GlobalId; profile?: Point2[]; arcs?: ProfileArc[]; holes?: HoleInput[]; height?: number }, { elementId: GlobalId }>({
  name: 'ceiling.edit',
  termKey: 'command.ceiling.edit',
  description: '천장의 경계(profile·arcs·holes)나 천장고(height)를 바꾼다. 천장고를 바꾸면 플레넘이 늘거나 준다. holes는 넣으면 바꾸고([]는 모두 없앰), 빼면 그대로 둔다.',
  argsSchema: {
    type: 'object',
    properties: { elementId: globalId, profile, arcs, holes: { ...holes, minItems: 0 }, height: { type: 'number' } },
    required: ['elementId'],
    dependentRequired: { arcs: ['profile'], holes: ['profile'] },
    ...threePointsUnlessArcs,
    minProperties: 2,
    additionalProperties: false,
  },
  run(args, { tx }) {
    const el = ceilingOf(tx, args.elementId);
    tx.put({ ...el, recipe: args.profile ? { ...el.recipe, profile: editedProfile(el.recipe.profile, args) } : el.recipe, params: args.height === undefined ? el.params : { ...el.params, baseOffset: roundInput(args.height) } });
    return { elementId: el.id };
  },
});

export const ceilingSetType = defineCommand<{ ids: GlobalId[]; typeId: GlobalId }, { elementIds: GlobalId[] }>({
  name: 'ceiling.setType',
  termKey: 'command.ceiling.setType',
  description: '천장들의 유형을 바꾼다. 천장고는 그대로다.',
  argsSchema: { type: 'object', properties: { ids, typeId: globalId }, required: ['ids', 'typeId'], additionalProperties: false },
  run(args, { tx, newId }) {
    ceilingTypeOf(tx, args.typeId);
    const list = new Set(args.ids);
    for (const id of list) ceilingOf(tx, id);
    for (const r of tx.query().all('relation')) if (r.relType === 'definesByType' && list.has(r.related)) tx.remove(r.id);
    for (const id of list) tx.add(relation('definesByType', args.typeId, id, newId));
    return { elementIds: args.ids };
  },
});

export const ceilingTypeCreate = defineCommand<{ name: string; layers: WallLayer[] }, { typeId: GlobalId }>({
  name: 'ceilingType.create',
  termKey: 'command.ceilingType.create',
  description: '천장 유형을 만든다. layers는 위 → 아래 순서이고 형식은 wallType.create와 같다. 플레넘은 맨 위에 { gap: true, variable: true, part: "interior", thickness: 300 }으로 넣는다(두께는 참고 값이고 실제로는 위 슬라브 밑면까지). 각상 자리는 보통 gap으로 비운다.',
  argsSchema: { type: 'object', properties: { name: nonBlank, layers: wallLayers }, required: ['name', 'layers'], additionalProperties: false },
  run(args, { tx, newId }) {
    ceilingNameFree(tx, args.name.trim());
    const type = newWallType(args, newId, 'IfcCoveringType');
    tx.add(type);
    return { typeId: type.id };
  },
});

export const ceilingTypeEdit = defineCommand<{ typeId: GlobalId; name?: string; layers?: WallLayer[] }, null>({
  name: 'ceilingType.edit',
  termKey: 'command.ceilingType.edit',
  description: '천장 유형의 이름이나 레이어(위 → 아래, 전체를 새로)를 바꾼다. 그 유형의 천장이 모두 함께 바뀐다(천장고는 그대로).',
  argsSchema: { type: 'object', properties: { typeId: globalId, name: nonBlank, layers: wallLayers }, required: ['typeId'], minProperties: 2, additionalProperties: false },
  run(args, { tx }) {
    const type = ceilingTypeOf(tx, args.typeId);
    const name = args.name?.trim() ?? type.name;
    ceilingNameFree(tx, name, type.id);
    tx.put({ ...type, name, ...(args.layers ? { layers: normalizeLayers(args.layers) } : {}) });
    return null;
  },
});

export const ceilingTypeDelete = defineCommand<{ typeId: GlobalId }, null>({
  name: 'ceilingType.delete',
  termKey: 'command.ceilingType.delete',
  description: '천장 유형을 지운다. 그 유형의 천장이 남아 있거나 마지막 천장 유형이면 거부한다.',
  argsSchema: { type: 'object', properties: { typeId: globalId }, required: ['typeId'], additionalProperties: false },
  run(args, { tx }) {
    const type = ceilingTypeOf(tx, args.typeId);
    const q = tx.query();
    const n = q.instancesOf(type.id).length;
    if (n) throw new CommandError('ceilingType.inUse', `이 유형의 천장이 ${n}개 있음`);
    if (q.all('type').filter((x) => x.ifcClass === 'IfcCoveringType').length <= 1) throw new CommandError('ceilingType.last', '마지막 천장 유형은 지울 수 없음');
    tx.remove(type.id);
    return null;
  },
});

export const elementsExplode = defineCommand<{ ids: GlobalId[] }, { elementIds: GlobalId[] }>({
  name: 'elements.explode',
  termKey: 'command.elements.explode',
  description:
    '문·창은 패밀리와 끊어 부재(창틀, 유리, 측면 마감 …)마다 모델 인플레이스 하나로 바꾸고, 벽의 구멍은 구멍만 있는 개구부로 남긴다. 고른 것만 바뀌고 같은 유형의 다른 것은 그대로다. 나눈 문·창은 창호도와 IFC에서 문·창으로 인식되지 않으므로, 하기 전에 사용자에게 알린다. 벽과 바닥을 구조·내부마감·외부마감 덩어리마다 따로 떨어진 벽·바닥으로 나눈다. 나눈 직후의 모양(접합, 슬라브와 맞물림, 경사)은 그대로다. 구분이 하나뿐이면 레이어마다 나누고, 공기층 같은 빈 자리는 이웃 레이어와 함께 둔다. 원래 요소(id)는 구조 조각으로 남고 나머지는 새 요소가 된다. 조각의 유형은 레이어가 같은 것이 있으면 그것을 쓰고 없으면 만든다. 나눈 조각은 따로 움직이며, 되돌리려면 실행 취소. 결과 elementIds는 조각 전부(바깥 → 안, 위 → 아래). 더 나눌 것이 없는 요소는 건너뛴다.',
  argsSchema: { type: 'object', properties: { ids }, required: ['ids'], additionalProperties: false },
  run(args, { tx, registry, newId }) {
    const els = elementsOf(tx, args.ids);
    for (const el of els) if (!canExplode(el)) throw new CommandError('explode.notLayered', '벽, 바닥, 패밀리(문·창·가구·난간 …)만 익스플로드할 수 있습니다');
    // 문·창부터: 벽을 먼저 나누면 벽의 면이 달라진다
    const families = els.filter(isFamily);
    const elementIds = [...families.flatMap((el) => explodeFamily(tx, el, registry, newId)), ...explodeElements(tx, els.filter((el) => !isFamily(el)), registry, newId)];
    if (!elementIds.length) throw new CommandError('explode.single', '레이어가 하나뿐이라 더 나눌 것이 없습니다');
    return { elementIds };
  },
});

export const BUILTIN_COMMANDS: readonly CommandDef<any, any>[] = [
  extrusionCreate,
  extrusionCreateMany,
  extrusionEdit,
  elementsMove,
  elementsCopy,
  elementsMirror,
  elementsRotate,
  elementsScale,
  elementsExplode,
  paramsSet,
  elementsSetPart,
  entityRename,
  elementsDelete,
  inPlaceCreate,
  inPlaceEdit,
  levelCreate,
  levelEdit,
  levelDelete,
  elementsSetLevel,
  viewCreate,
  viewEdit,
  viewHideLines,
  surfaceAlign,
  viewDelete,
  refPlaneCreate,
  refPlaneEdit,
  refPlaneDelete,
  ...dimensionCommands,
  ...roomCommands,
  ...areaLineCommands,
  underlayCreate,
  underlayEdit,
  underlayCopy,
  underlaySetPaths,
  modelImport,
  underlayDelete,
  wallCreate,
  wallEdit,
  wallSetProfile,
  wallFlip,
  wallSetType,
  wallTypeCreate,
  wallTypeEdit,
  wallTypeDelete,
  materialCreate,
  materialEdit,
  materialDelete,
  finishCreate,
  finishEdit,
  finishDelete,
  elementsSetFinish,
  partCreate,
  partRename,
  partDelete,
  projectSetDefaultMaterial,
  projectSetLocation,
  siteSetBoundary,
  siteSetSides,
  siteSetSetback,
  elementsSetMaterial,
  floorCreate,
  floorEdit,
  floorSetType,
  floorSetSlope,
  floorSetPoints,
  floorDetachSides,
  plateSetFace,
  floorTypeCreate,
  floorTypeEdit,
  floorTypeDelete,
  ceilingCreate,
  ceilingCreateInRoom,
  ceilingEdit,
  ceilingSetType,
  ceilingTypeCreate,
  ceilingTypeEdit,
  ceilingTypeDelete,
  ...FAMILY_COMMANDS,
];

export function createDefaultCommands(): CommandRegistry {
  return new CommandRegistry(BUILTIN_COMMANDS);
}
