// 모델 검증. 트랜잭션은 확정 전에 이 검사를 통과해야 한다(작업 3).
// 문제는 코드(code)로 구분하고, message는 개발·로그용 설명이다. 화면 표시 문구는 이후 용어 사전에서 code로 찾는다.
import { isGlobalId } from './globalId';
import { isSimplePolygon, LENGTH_EPS, signedArea } from './geometry2d';
import type { ParameterDef, ParameterRegistry } from './parameters';
import { ModelQuery } from './query';
import {
  MODEL_FORMAT,
  MODEL_VERSION,
  type Element,
  type ElementType,
  type EntityKind,
  type ModelDoc,
  type ParamValue,
  type RelationType,
} from './types';

export type IssueSeverity = 'error' | 'warning';

export interface Issue {
  readonly severity: IssueSeverity;
  readonly code: string;
  readonly entityId?: string;
  readonly message: string;
}

/** 관계 종류별로 허용되는 (relating 종류, related 종류) 쌍 */
const ALLOWED_PAIRS: Record<RelationType, ReadonlyArray<readonly [EntityKind, EntityKind]>> = {
  aggregates: [
    ['project', 'site'],
    ['site', 'building'],
    ['building', 'level'],
  ],
  contains: [['level', 'element']],
  definesByType: [['type', 'element']],
};

export function validateModel(doc: ModelDoc, registry: ParameterRegistry): Issue[] {
  const issues: Issue[] = [];
  const err = (code: string, message: string, entityId?: string) =>
    issues.push({ severity: 'error', code, message, entityId });
  const warn = (code: string, message: string, entityId?: string) =>
    issues.push({ severity: 'warning', code, message, entityId });

  if (doc.format !== MODEL_FORMAT) err('format', `형식 이름이 다름: ${String(doc.format)}`);
  if (doc.version !== MODEL_VERSION) err('version', `지원하지 않는 버전: ${doc.version} (현재 ${MODEL_VERSION})`);

  // 1. 식별자와 이름
  for (const [key, e] of Object.entries(doc.entities)) {
    if (key !== e.id) err('id.keyMismatch', `맵 키와 id가 다름: ${key} ≠ ${e.id}`, key);
    if (!isGlobalId(e.id)) err('id.format', `GlobalId 형식이 아님: ${e.id}`, key);
    if (e.kind !== 'relation' && (typeof e.name !== 'string' || e.name.trim() === '')) {
      err('name.empty', '이름이 비어 있음', e.id);
    }
  }

  const q = new ModelQuery(doc);
  const projects = q.all('project');
  if (projects.length !== 1) err('project.count', `프로젝트는 하나여야 함 (${projects.length}개)`);
  if (!q.get(doc.projectId, 'project')) err('project.missing', `projectId가 프로젝트를 가리키지 않음: ${doc.projectId}`);

  // 2. 관계
  const seen = new Set<string>();
  for (const r of q.all('relation')) {
    const sig = `${r.relType}:${r.relating}:${r.related}`;
    if (seen.has(sig)) err('relation.duplicate', `같은 관계가 중복됨: ${sig}`, r.id);
    seen.add(sig);
    const a = doc.entities[r.relating];
    const b = doc.entities[r.related];
    if (!a || !b) {
      err('relation.dangling', `존재하지 않는 객체를 가리킴: ${!a ? r.relating : r.related}`, r.id);
      continue;
    }
    const pairs = ALLOWED_PAIRS[r.relType];
    if (!pairs) {
      err('relation.unknownType', `알 수 없는 관계 종류: ${String(r.relType)}`, r.id);
      continue;
    }
    if (!pairs.some(([x, y]) => x === a.kind && y === b.kind)) {
      err('relation.kinds', `${r.relType} 관계에 허용되지 않는 쌍: ${a.kind} → ${b.kind}`, r.id);
      continue;
    }
    if (r.relType === 'definesByType') {
      const type = a as ElementType;
      const element = b as Element;
      if (type.ifcClass !== `${element.ifcClass}Type`) {
        err('type.classMismatch', `유형 클래스 ${type.ifcClass}는 ${element.ifcClass}에 지정할 수 없음`, r.id);
      }
    }
  }

  // 3. 공간 구조: 프로젝트 외 공간 객체는 상위가 정확히 하나
  for (const kind of ['site', 'building', 'level'] as const) {
    for (const s of q.all(kind)) {
      const parents = q.relatingOf('aggregates', s.id);
      if (parents.length !== 1) err('spatial.parent', `상위 공간이 ${parents.length}개`, s.id);
    }
  }
  const levelNames = new Map<string, number>();
  for (const level of q.all('level')) {
    if (!Number.isFinite(level.elevation)) err('level.elevation', '레벨 높이가 유한한 숫자가 아님', level.id);
    levelNames.set(level.name, (levelNames.get(level.name) ?? 0) + 1);
  }
  for (const level of q.all('level')) {
    if (levelNames.get(level.name)! > 1) warn('level.nameDuplicate', `같은 이름의 레벨: ${level.name}`, level.id);
  }

  // 4. 요소
  for (const el of q.all('element')) {
    const containers = q.relatingOf('contains', el.id);
    if (containers.length !== 1) err('element.level', `소속 레벨이 ${containers.length}개`, el.id);
    const types = q.relatingOf('definesByType', el.id);
    if (types.length > 1) err('element.type', `유형이 ${types.length}개 지정됨`, el.id);
    checkParams(el.params, el.ifcClass, 'instance', el.id, registry, err);
    checkRecipe(el, err);
  }
  for (const type of q.all('type')) {
    checkParams(type.params, type.ifcClass, 'type', type.id, registry, err);
  }

  return issues;
}

export function hasErrors(issues: readonly Issue[]): boolean {
  return issues.some((i) => i.severity === 'error');
}

function checkRecipe(el: Element, err: (code: string, message: string, id?: string) => void) {
  const recipe = el.recipe;
  if (recipe?.kind !== 'extrusion') {
    err('recipe.kind', `알 수 없는 레시피: ${String((recipe as { kind?: unknown })?.kind)}`, el.id);
    return;
  }
  const pts = recipe.profile?.outer;
  if (!Array.isArray(pts) || pts.length < 3) {
    err('profile.points', '프로파일 점이 3개 미만', el.id);
    return;
  }
  if (pts.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) {
    err('profile.coords', '프로파일 좌표가 유한한 숫자 쌍이 아님', el.id);
    return;
  }
  if (!isSimplePolygon(pts)) err('profile.selfIntersect', '프로파일이 자기 교차하거나 점이 겹침', el.id);
  const area = signedArea(pts);
  if (Math.abs(area) <= LENGTH_EPS) err('profile.area', '프로파일 면적이 0', el.id);
  else if (area < 0) err('profile.orientation', '프로파일이 시계 방향 (반시계여야 함)', el.id);
}

function checkParams(
  params: Readonly<Record<string, ParamValue>>,
  ifcClass: string,
  scope: 'instance' | 'type',
  id: string,
  registry: ParameterRegistry,
  err: (code: string, message: string, id?: string) => void,
) {
  if (params === null || typeof params !== 'object') {
    err('param.container', 'params가 객체가 아님', id);
    return;
  }
  for (const [key, value] of Object.entries(params)) {
    const def = registry.get(key);
    if (!def) {
      err('param.unknown', `등록되지 않은 파라미터: ${key}`, id);
      continue;
    }
    if (def.scope !== scope) err('param.scope', `${key}는 ${def.scope} 파라미터`, id);
    if (!(def.appliesTo as readonly string[]).includes(ifcClass)) err('param.class', `${key}는 ${ifcClass}에 적용되지 않음`, id);
    if (def.derived) err('param.derived', `${key}는 파생값이라 저장하지 않음`, id);
    const problem = checkValue(def, value);
    if (problem) err('param.value', `${key}: ${problem}`, id);
  }
}

function checkValue(def: ParameterDef, value: ParamValue): string | null {
  if (value === null) return null;
  switch (def.dataType) {
    case 'length':
    case 'area':
    case 'volume':
    case 'angle':
    case 'real':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '유한한 숫자가 아님';
      if (def.dataType === 'integer' && !Number.isInteger(value)) return '정수가 아님';
      if (def.min) {
        const { value: lo, exclusive } = def.min;
        if (exclusive ? value <= lo : value < lo) return `${exclusive ? '초과' : '이상'} ${lo}이어야 함 (${value})`;
      }
      return null;
    }
    case 'text':
      return typeof value === 'string' ? null : '문자열이 아님';
    case 'boolean':
      return typeof value === 'boolean' ? null : '예/아니오 값이 아님';
    case 'elementRef':
      return typeof value === 'string' && isGlobalId(value) ? null : 'GlobalId가 아님';
  }
}
