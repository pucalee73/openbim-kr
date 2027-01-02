// 모델 검증. 트랜잭션은 확정 전에 이 검사를 통과해야 한다(작업 3).
// 문제는 코드(code)로 구분하고, message는 개발·로그용 설명이다. 화면 표시 문구는 이후 용어 사전에서 code로 찾는다.
import { isDrawing, refAlive, refTarget } from './dimension';
import { LENS_RANGE } from '../geometry/camera';
import { cross3 } from '../geometry/workPlane';
import { checkEndProfile, checkMesh, checkPath, checkPath3d, checkPlane, checkRevolve } from './forms';
import { CLASS_OF, familyFinishes, familyMaterials, familyProblem, nestsFamily, isFloorFamily, FamilyError, Families, buildFamily, sampleFrame, valuesProblem, type FamilyElement } from './family';
import { isGlobalId } from './globalId';
import { COLOR_PATTERN } from './materials';
import { checkProfile } from './profile';
import type { ParameterDef, ParameterRegistry } from './parameters';
import { isPart, partName, partRefs } from './parts';
import { ModelQuery } from './query';
import { isFloor, isPlate, type FloorElement } from './floor';
import { badFold, floorFacets, heightRange, isShaped, onFloor, SAME } from './floorShape';
import { PROFILE_OVERHANG, profileAt } from './wallProfile';
import { isWall, wallBands, wallBaseHeight, wallHeight, wallPlan, type WallElement } from './wall';
import {
  MODEL_FORMAT,
  MODEL_VERSION,
  isHollow,
  PART_ROLES,
  type Element,
  type FamilyRecipe,
  type InPlaceRecipe,
  type Profile,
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
    ['level', 'room'],
  ],
  contains: [['level', 'element']],
  definesByType: [['type', 'element']],
  joins: [['element', 'element']],
  hosts: [['element', 'element']],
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
    if (e.kind !== 'relation' && e.kind !== 'dimension' && e.kind !== 'roomLine' && e.kind !== 'areaLine' && (typeof e.name !== 'string' || e.name.trim() === '')) {
      err('name.empty', '이름이 비어 있음', e.id);
    }
  }

  const q = ModelQuery.of(doc);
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
    if (r.relType === 'joins' && !((isWall(a as Element) || isPlate(a as Element)) && isWall(b as Element) && r.relating !== r.related)) err('join.walls', '접합은 벽과 벽, 바닥·천장과 벽 사이에만', r.id);
    if (r.relType === 'hosts' && !(isWall(a as Element) && (b as Element).recipe?.kind === 'family')) err('host.wall', '문·창은 벽에만 붙는다', r.id);
    if (r.relType === 'definesByType') {
      const type = a as ElementType;
      const element = b as Element;
      if (type.ifcClass !== `${element.ifcClass}Type`) {
        err('type.classMismatch', `유형 클래스 ${type.ifcClass}는 ${element.ifcClass}에 지정할 수 없음`, r.id);
      }
    }
  }

  // 뷰: 평면도는 있는 레벨을 가리키고 절단면 > 뷰 깊이, 단면 상자는 최소 < 최대. 같은 종류끼리 이름이 겹치면 안 됨
  const viewNames = new Set<string>();
  for (const v of q.all('view')) {
    const key = `${v.viewType}:${v.name}`;
    if (viewNames.has(key)) err('view.nameTaken', `같은 이름의 뷰: ${v.name}`, v.id);
    viewNames.add(key);
    if (v.showParts && (!v.showParts.length || v.showParts.some((p) => !isPart(q, p)))) err('view.showParts', '표시 필터가 비었거나 모르는 값이 있음', v.id);
    if (v.viewType === 'plan') {
      if (!q.get(v.levelId, 'level')) err('view.level', `평면도의 레벨이 없음: ${v.levelId}`, v.id);
      if (!Number.isFinite(v.cutHeight) || !Number.isFinite(v.viewDepth) || !(v.cutHeight > v.viewDepth)) err('view.range', '절단면 높이가 뷰 깊이보다 높아야 함', v.id);
    } else if (v.viewType === '3d') {
      const c = v.camera;
      if (c && (![...c.eye, ...c.target].every(Number.isFinite) || Math.hypot(...c.eye.map((e, i) => e - c.target[i]!)) < 1)) err('view.camera', '카메라의 눈과 볼 곳이 너무 가까움', v.id);
      if (c && !(c.lens >= LENS_RANGE[0] && c.lens <= LENS_RANGE[1])) err('view.lens', `렌즈는 ${LENS_RANGE[0]}~${LENS_RANGE[1]} mm`, v.id);
      const b = v.sectionBox;
      if (b && ![0, 1, 2].every((i) => Number.isFinite(b.min[i]) && Number.isFinite(b.max[i]) && b.min[i]! < b.max[i]!)) err('view.sectionBox', '단면 상자 최소가 최대보다 작아야 함', v.id);
    } else if (v.viewType === 'section') {
      const [a, b] = v.line;
      if (![...a, ...b].every(Number.isFinite) || Math.hypot(b[0] - a[0], b[1] - a[1]) < 1) err('view.line', '단면선이 너무 짧음', v.id);
      if (!Number.isFinite(v.depth) || v.depth < 1) err('view.depth', '단면도의 뷰 깊이는 1 mm 이상이어야 함', v.id);
    } else if (v.viewType === 'elevation') {
      if (!Number.isFinite(v.angle)) err('view.angle', '입면도의 방향이 유한한 숫자가 아님', v.id);
    } else err('view.type', `알 수 없는 뷰 종류: ${String((v as { viewType?: unknown }).viewType)}`, (v as { id: string }).id);
  }

  // 대지경계선
  for (const s of q.all('site')) {
    if (!s.boundary) continue;
    checkOneProfile(s.boundary, s.id, err, '대지경계선: ');
    if (s.boundary.holes?.length) err('site.hole', '대지경계선에는 구멍을 둘 수 없음', s.id);
    if (s.boundarySides?.some((x) => x.edge >= s.boundary!.outer.length)) err('site.noSuchEdge', '대지경계선에 없는 변', s.id);
  }

  // 참조 평면: 선 길이, 방향은 선과 나란하지 않은 단위 벡터, 이름은 하나씩
  const refNames = new Set<string>();
  for (const r of q.all('refPlane')) {
    if (refNames.has(r.name)) err('refPlane.nameTaken', `같은 이름의 참조 평면: ${r.name}`, r.id);
    refNames.add(r.name);
    const [a, b] = r.line;
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
    const L = Math.hypot(...d);
    if (![...a, ...b, ...r.dir].every(Number.isFinite) || !(L >= 1)) err('refPlane.line', '참조 평면의 선이 너무 짧음', r.id);
    else if (Math.abs(Math.hypot(...r.dir) - 1) > 1e-6 || Math.hypot(...cross3(d, r.dir)) / L < 1e-3) err('refPlane.dir', '참조 평면의 방향이 선과 나란하거나 단위 벡터가 아님', r.id);
  }

  // 치수: 뷰와 유형과 재는 것이 있어야 한다. 모델이 바뀌어 나란하지 않게 된 것은 화면에서 알린다
  const dimNames = new Set<string>();
  for (const d of q.all('dimensionType')) {
    if (dimNames.has(d.name)) err('dimensionType.nameTaken', `같은 이름의 치수 유형: ${d.name}`, d.id);
    dimNames.add(d.name);
  }
  for (const d of q.all('dimension')) {
    if (!isDrawing(q.get(d.viewId, 'view'))) err('dimension.view', '치수의 뷰가 없거나 3D 뷰임', d.id);
    if (!q.get(d.typeId, 'dimensionType')) err('dimensionType.notFound', `치수의 유형이 없음: ${d.typeId}`, d.id);
    const lost = d.refs.find((r) => !refAlive(r, q));
    if (lost) err('dimension.ref', `치수가 재는 것이 없음: ${refTarget(lost)}`, d.id);
    if (Math.abs(Math.hypot(...d.dir) - 1) > 1e-6) err('dimension.dir', '치수의 방향이 단위 벡터가 아님', d.id);
  }

  // 실과 실 구분선: 레벨에 속하고, 벽에 붙은 끝은 있는 벽을 가리킨다. 벽이 바뀌어 둘러싸이지 않게 된 실은 화면에서 알린다
  for (const r of q.all('room')) if (q.relatingOf('aggregates', r.id).length !== 1) err('room.level', '실이 레벨 하나에 속하지 않음', r.id);
  for (const l of q.all('roomLine')) {
    if (!q.get(l.levelId, 'level')) err('roomLine.level', `실 구분선의 레벨이 없음: ${l.levelId}`, l.id);
    if (l.ends.some((e) => 'wall' in e && !isWall(q.get(e.wall, 'element')))) err('roomLine.wall', '실 구분선이 붙은 벽이 없음', l.id);
  }
  const lined = new Set<string>();
  for (const a of q.all('areaLine')) {
    if (!q.get(a.levelId, 'level')) err('areaLine.level', `면적선의 레벨이 없음: ${a.levelId}`, a.id);
    if (lined.has(a.levelId)) err('areaLine.twice', '한 레벨에 면적선이 둘', a.id);
    lined.add(a.levelId);
    if (a.shifts?.some((s) => !isWall(q.get(s.wall, 'element')))) err('areaLine.wall', '면적선을 옮긴 벽이 없음', a.id);
  }

  // 요소 구분: 가리키는 구분이 있고, 사용자가 만든 구분의 이름은 하나씩
  const partNames = new Set<string>(PART_ROLES.map((p) => partName(q, p)));
  for (const p of q.all('part')) {
    if (partNames.has(p.name)) err('part.nameTaken', `같은 이름의 요소 구분: ${p.name}`, p.id);
    partNames.add(p.name);
  }
  for (const [p, e] of partRefs(q)) if (!isPart(q, p)) err('part.missing', `${e.name}: 모르는 요소 구분: ${p}`, e.id);

  // 링크 파일: 있는 레벨, 유한한 자리, 이름은 하나씩
  const linkNames = new Set<string>();
  for (const u of q.all('underlay')) {
    if (linkNames.has(u.name)) err('underlay.nameTaken', `같은 이름의 링크: ${u.name}`, u.id);
    linkNames.add(u.name);
    if (!q.get(u.levelId, 'level')) err('underlay.level', `링크의 레벨이 없음: ${u.levelId}`, u.id);
    if (!(u.unit > 0) || ![u.unit, u.angle, ...u.base, ...u.origin].every(Number.isFinite)) err('underlay.place', '링크의 단위·자리가 유한한 숫자가 아님', u.id);
  }

  // 재료: 이름은 하나씩, 굵기 > 0, 가리키는 재료가 있어야 함
  const materialNames = new Set<string>();
  for (const m of q.all('material')) {
    if (materialNames.has(m.name)) err('material.nameTaken', `같은 이름의 재료: ${m.name}`, m.id);
    materialNames.add(m.name);
    if (m.transparency !== undefined && !(m.transparency > 0 && m.transparency <= 100)) err('material.transparency', '투명도는 0보다 크고 100까지', m.id);
    if (m.hatch && !(m.hatch.size >= 0.05 && m.hatch.size <= 50 && new RegExp(COLOR_PATTERN).test(m.hatch.color))) err('material.hatch', '해치의 간격은 0.05~50 mm, 색은 #rrggbb', m.id);
    if (!Number.isFinite(m.cutWeight) || !(m.cutWeight > 0)) err('material.cutWeight', '선 굵기가 0보다 커야 함', m.id);
  }
  const finishNames = new Set<string>();
  for (const f of q.all('finish')) {
    if (finishNames.has(f.name)) err('finish.nameTaken', `같은 이름의 마감색: ${f.name}`, f.id);
    finishNames.add(f.name);
  }
  for (const c of [...q.all('material'), ...q.all('finish')]) if (c.color !== undefined && !new RegExp(COLOR_PATTERN).test(c.color)) err('color', `색은 #rrggbb: ${c.color}`, c.id);
  for (const el of q.all('element')) {
    const f = el.recipe?.kind === 'family' ? q.get(q.typeOf(el.id)?.family ?? '', 'family') : undefined;
    const used = [el.params?.finish, ...(el.recipe?.kind === 'inPlace' && Array.isArray(el.recipe.forms) ? el.recipe.forms.map((x) => x.finish) : []), ...(f && el.recipe.kind === 'family' ? f.params.filter((p) => p.dataType === 'finish').map((p) => (el.recipe as FamilyRecipe).values?.[p.key]) : [])];
    for (const id of used) if (id && !q.get(String(id), 'finish')) err('finish.missing', `없는 마감색: ${String(id)}`, el.id);
  }
  for (const [part, id] of Object.entries(projects[0]?.defaultMaterials ?? {})) if (!q.get(id!, 'material')) err('material.missing', `${part}의 기본 재료가 없음: ${id}`, projects[0]!.id);
  for (const el of q.all('element')) {
    const used = [el.params?.material, ...(el.recipe?.kind === 'inPlace' && Array.isArray(el.recipe.forms) ? el.recipe.forms.map((f) => f.material) : [])];
    if (el.recipe?.kind === 'family') {
      const f = q.get(q.typeOf(el.id)?.family ?? '', 'family');
      if (f) used.push(...Object.entries(el.recipe.values ?? {}).flatMap(([k, v]) => (f.params.some((p) => p.key === k && p.dataType === 'material') ? [v] : [])));
    }
    for (const id of used) if (id && !q.get(String(id), 'material')) err('material.missing', `없는 재료: ${String(id)}`, el.id);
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
    checkParams(el.params, el.ifcClass, 'instance', el.id, registry, err, el.recipe?.kind);
    if (el.recipe?.kind === 'wall') checkWall(el as WallElement, q, registry, err);
    else if (el.recipe?.kind === 'floor') {
      if (el.ifcClass !== 'IfcSlab') err('recipe.class', `바닥 레시피는 IfcSlab에만: ${el.ifcClass}`, el.id);
      if (!q.typeOf(el.id)?.layers) err('floor.type', '바닥 유형이 지정되지 않음', el.id);
      checkOneProfile(el.recipe.profile, el.id, err, '');
      if (el.recipe.face) checkOneProfile(el.recipe.face, el.id, err, '노출 측면: ');
      if (!issues.some((i) => i.severity === 'error')) checkShape(el as FloorElement, q, err);
    } else if (el.recipe?.kind === 'ceiling') {
      if (el.ifcClass !== 'IfcCovering') err('recipe.class', `천장 레시피는 IfcCovering에만: ${el.ifcClass}`, el.id);
      if (!q.typeOf(el.id)?.layers) err('ceiling.type', '천장 유형이 지정되지 않음', el.id);
      checkOneProfile(el.recipe.profile, el.id, err, '');
      if (el.recipe.face) checkOneProfile(el.recipe.face, el.id, err, '노출 측면: ');
    } else if (el.recipe?.kind === 'family') {
      const free = el.recipe.free;
      const floor = isFloorFamily(el);
      if (floor && (free || el.recipe.shift || el.recipe.noCut || el.recipe.faceFlipped || q.relatingOf('hosts', el.id).length)) err('family.host', '바닥 위에 놓는 패밀리는 벽에 붙지 않음', el.id);
      if (!floor && el.recipe.angle !== undefined) err('family.angle', '문·창의 방향은 벽이 정함', el.id);
      if (el.recipe.angle !== undefined && !Number.isFinite(el.recipe.angle)) err('family.angle', '각도가 유한한 숫자가 아님', el.id);
      if (!floor && q.relatingOf('hosts', el.id).length !== (free ? 0 : 1)) err('family.host', '문·창은 벽 하나에 붙거나, 벽 없이 자리를 정해야 함', el.id);
      if (free && el.ifcClass === 'IfcOpeningElement') err('family.free', '개구부는 벽에만 둘 수 있음', el.id);
      if (free && !(Number.isFinite(free.angle) && free.thickness >= 1)) err('family.free', '벽 두께는 1 mm 이상이어야 함', el.id);
    } else checkRecipe(el, err);
  }
  const familyNames = new Set<string>();
  for (const f of q.all('family')) {
    const key = `${f.category}|${f.name}`;
    if (familyNames.has(key)) err('family.nameTaken', `같은 이름의 패밀리: ${f.name}`, f.id);
    familyNames.add(key);
    const bad = familyProblem(f);
    if (bad) err('family.invalid', `${f.name} - ${bad}`, f.id);
    if (nestsFamily(f, [f.id, f.sourceId])) err('family.self', `패밀리 안에 자기 자신이 들어 있음: ${f.name}`, f.id);
    for (const m of familyFinishes(f)) if (!q.get(m, 'finish')) err('finish.missing', `없는 마감색: ${m}`, f.id);
    for (const m of familyMaterials(f)) if (!q.get(m, 'material')) err('material.missing', `없는 재료: ${m}`, f.id);
  }
  const wallTypeNames = new Set<string>();
  for (const type of q.all('type')) {
    checkParams(type.params, type.ifcClass, 'type', type.id, registry, err);
    if (type.ifcClass !== 'IfcBuildingElementProxyType' || type.family) {
      const key = `${type.ifcClass}|${type.family ?? ''}|${type.name}`;
      if (wallTypeNames.has(key)) err('type.nameTaken', `같은 이름의 유형: ${type.name}`, type.id);
      wallTypeNames.add(key);
      if (type.family || Object.values(CLASS_OF).some((c) => type.ifcClass === `${c}Type`)) checkFamilyType(type, q, err);
      else checkLayers(type, q, err);
    } else if (type.layers) err('type.layers', '레이어는 벽·바닥·천장 유형에만', type.id);
  }

  // 문·창을 실제로 만들어 본다. 다른 곳이 틀렸으면 그것부터
  if (!issues.some((i) => i.severity === 'error')) for (const el of q.all('element')) if (el.recipe.kind === 'family') checkOpening(el as FamilyElement, q, registry, err);

  return issues;
}

export function hasErrors(issues: readonly Issue[]): boolean {
  return issues.some((i) => i.severity === 'error');
}

type Err = (code: string, message: string, id?: string) => void;

/** 문·창 유형: 패밀리가 있고, 값이 맞고, 벽이 없어도 만들어진다 */
function checkFamilyType(type: ElementType, q: ModelQuery, err: Err) {
  const f = q.get(type.family ?? '', 'family');
  if (!f) return err('family.missing', `유형의 패밀리가 없음: ${type.name}`, type.id);
  if (type.layers || type.ifcClass !== `${CLASS_OF[f.category]}Type`) return err('family.typeClass', '문·창 유형의 클래스가 패밀리와 다름', type.id);
  if (familyProblem(f)) return; // 패밀리에서 이미 알렸다
  const bad = valuesProblem(f, type.values ?? {}, 'type');
  if (bad) return err('family.values', `${f.name} ${type.name} - ${bad}`, type.id);
  for (const m of familyFinishes(f, type.values)) if (!q.get(m, 'finish')) return err('finish.missing', `없는 마감색: ${m}`, type.id);
  for (const m of familyMaterials(f, type.values)) if (!q.get(m, 'material')) return err('material.missing', `없는 재료: ${m}`, type.id);
  try {
    buildFamily(f, type.values ?? {}, {}, sampleFrame());
  } catch (e) {
    if (!(e instanceof FamilyError)) throw e;
    err('family.build', `${f.name} ${type.name} - ${e.message}`, type.id);
  }
}

/** 벽에 놓은 문·창: 값, 그 벽에서의 형상, 벽 길이 안에 드는가 */
function checkOpening(el: FamilyElement, q: ModelQuery, registry: ParameterRegistry, err: Err) {
  const f = q.get(q.typeOf(el.id)?.family ?? '', 'family');
  if (!f) return err('family.type', '문·창의 유형이 지정되지 않음', el.id);
  if (!el.recipe.at.every(Number.isFinite)) return err('family.at', '문·창의 자리가 유한한 숫자가 아님', el.id);
  const bad = valuesProblem(f, el.recipe.values ?? {}, 'instance');
  if (bad) return err('family.values', `${f.name} - ${bad}`, el.id);
  const all = Families.of(q, registry);
  try {
    const { width } = all.build(el);
    const { s, length } = all.frame(el)!;
    if (!el.recipe.free && !isFloorFamily(el) && (s - width / 2 < -0.02 || s + width / 2 > length + 0.02)) err('opening.outside', `${el.name}(폭 ${width})이 벽의 끝을 벗어남`, el.id);
  } catch (e) {
    if (!(e instanceof FamilyError)) throw e;
    err('family.build', `${f.name} - ${e.message}`, el.id);
  }
}

/** 바닥의 경사와 높이 점 */
function checkShape(el: FloorElement, q: ModelQuery, err: Err) {
  const { slope, points = [], folds, profile } = el.recipe;
  if (slope) {
    if (points.length || folds) return err('floor.both', '경사 화살표와 높이 점은 함께 쓰지 않음', el.id);
    if (![...slope.a, ...slope.b, slope.za, slope.zb].every(Number.isFinite) || Math.hypot(slope.b[0] - slope.a[0], slope.b[1] - slope.a[1]) < 1) return err('floor.slope', '경사 화살표가 너무 짧음 (1 mm 미만)', el.id);
  }
  for (const [i, p] of points.entries()) {
    if (![...p.at, p.z].every(Number.isFinite) || !onFloor(p.at, profile)) return err('floor.point', `높이 점 ${i + 1}이 바닥 밖에 있음`, el.id);
    if (points.slice(0, i).some((x) => Math.hypot(x.at[0] - p.at[0], x.at[1] - p.at[1]) < SAME)) return err('floor.samePoint', `높이 점 ${i + 1}이 다른 점과 같은 자리`, el.id);
  }
  const fold = badFold(el.recipe);
  if (fold) return err('floor.fold', fold, el.id);
  const thin = q.typeOf(el.id)?.layers?.find((l) => l.variable);
  if (thin && isShaped(el.recipe) && thin.thickness + heightRange(floorFacets(el.recipe))[0] < 0.1) err('floor.thin', '낮은 곳에서 두께가 변하는 레이어의 두께가 남지 않음', el.id);
}

/** 벽 유형: 레이어 하나 이상, 두께 > 0, 형상이 있는 레이어 하나 이상 */
function checkLayers(type: ElementType, q: ModelQuery, err: Err) {
  const ls = type.layers;
  if (!Array.isArray(ls) || !ls.length) return err('wallType.layers', '유형에 레이어가 없음', type.id);
  ls.forEach((l, i) => {
    if (l.finish && !q.get(l.finish, 'finish')) err('finish.missing', `레이어 ${i + 1}: 없는 마감색: ${l.finish}`, type.id);
    if (l.material && !q.get(l.material, 'material')) err('material.missing', `레이어 ${i + 1}: 없는 재료: ${l.material}`, type.id);
    if (!Number.isFinite(l.thickness) || !(l.thickness > 0)) err('wallType.thickness', `레이어 ${i + 1}: 두께가 0보다 커야 함`, type.id);
  });
  const vary = ls.filter((l) => l.variable);
  if (type.ifcClass === 'IfcCoveringType') {
    if (vary.length && (!ls[0]!.variable || vary.length > 1 || !ls[0]!.gap)) err('ceilingType.plenum', '플레넘은 맨 위에 하나만, 비운 레이어로', type.id);
  } else if (vary.length && (type.ifcClass !== 'IfcSlabType' || vary.length > 1 || isHollow(vary[0]!))) err('floorType.variable', '두께가 변하는 레이어는 바닥 유형에 하나만, 속이 찬 것으로', type.id);
  const after = ls.findIndex((l) => l.afterWalls);
  if (after >= 0 && (type.ifcClass !== 'IfcSlabType' || ls.filter((l) => l.afterWalls).length > 1 || ls.slice(0, after + 1).some((l) => l.part === 'structure')))
    err('floorType.afterWalls', '건식벽 뒤에 까는 레이어의 표시는 바닥 유형에서 구조보다 위의 레이어 하나에만', type.id);
  if (ls.every(isHollow)) err('wallType.allGap', '공기나 빈 자리만으로는 만들 수 없음', type.id);
}

/** 벽: 벽 유형, 선 길이, 호 반지름, 상단 레벨, 높이 */
function checkWall(el: WallElement, q: ModelQuery, registry: ParameterRegistry, err: Err) {
  if (el.ifcClass !== 'IfcWall') err('recipe.class', `벽 레시피는 IfcWall에만: ${el.ifcClass}`, el.id);
  if (!q.typeOf(el.id)?.layers) return err('wall.type', '벽 유형이 지정되지 않음', el.id);
  const { a, b, mid } = el.recipe.line;
  if (![...a, ...b, ...(mid ?? [])].every(Number.isFinite) || Math.hypot(b[0] - a[0], b[1] - a[1]) < 1) return err('wall.line', '벽이 너무 짧음 (1 mm 미만)', el.id);
  if (!wallBands(wallPlan(el, q, registry))) err('wall.radius', '호의 반지름이 벽 두께보다 작음', el.id);
  const top = registry.valueOf(el.params, 'topLevel');
  if (top && !q.get(String(top), 'level')) return err('wall.topLevel', `상단 레벨이 없음: ${String(top)}`, el.id);
  const own = el.recipe.profile;
  if (own && mid) err('wall.profileArc', '휜 벽은 프로파일을 고칠 수 없음', el.id);
  else if (own && q.levelOf(el.id)) {
    const p = profileAt(own, wallBaseHeight(el, q, registry));
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (checkProfile(p).length || p.outer.some((v) => v[0] < -PROFILE_OVERHANG || v[0] > L + PROFILE_OVERHANG || v[1] < -0.02)) return err('wall.profile', '벽 프로파일이 벽의 길이나 높이와 맞지 않음', el.id);
  }
  if (q.levelOf(el.id) && !(wallHeight(el, q, registry) > 0)) err('wall.height', '벽의 위가 아래보다 높아야 함', el.id);
}

function checkRecipe(el: Element, err: (code: string, message: string, id?: string) => void) {
  const recipe = el.recipe;
  if (recipe?.kind === 'inPlace') return checkInPlace(recipe, el.id, err);
  if (recipe?.kind !== 'extrusion') {
    err('recipe.kind', `알 수 없는 레시피: ${String((recipe as { kind?: unknown })?.kind)}`, el.id);
    return;
  }
  checkOneProfile(recipe.profile, el.id, err, '');
}

function checkOneProfile(profile: Profile, id: string, err: (code: string, message: string, id?: string) => void, prefix: string) {
  const pts = profile?.outer;
  if (!Array.isArray(pts) || pts.length < (profile.splines ? 1 : 2)) {
    err('profile.points', `${prefix}프로파일 점이 3개 미만`, id);
    return;
  }
  // 호 변 검사 포함 (src/model/profile.ts)
  for (const [code, message] of checkProfile(profile)) err(code, prefix + message, id);
}

/** 모델 인플레이스: 형상 1개 이상, 솔리드 1개 이상, 형상 id 형식·중복, 시작 < 끝, 각 프로파일 */
function checkInPlace(recipe: InPlaceRecipe, id: string, err: (code: string, message: string, id?: string) => void) {
  const forms = recipe.forms;
  if (!Array.isArray(forms) || !forms.length) return err('inPlace.empty', '인플레이스에 형상이 없음', id);
  if (!forms.some((f) => !f.void)) err('inPlace.noSolid', '솔리드 형상이 하나도 없음 (보이드만으로는 형상이 생기지 않음)', id);
  const seen = new Set<string>();
  const solids = new Set<string>(forms.filter((f) => !f.void).map((f) => f.id));
  for (const f of forms) if (f.uncut && (!f.void || !f.uncut.every((s: string) => solids.has(s)))) err('inPlace.uncut', '자르지 않을 솔리드가 이 인플레이스에 없거나, 보이드가 아닌 형상에 적혀 있음', id);
  let errCount = 0;
  forms.forEach((f, i) => {
    const p = `형상 ${i + 1}: `;
    if (!isGlobalId(f.id)) err('inPlace.formId', `${p}id 형식이 잘못됨`, id);
    else if (seen.has(f.id)) err('inPlace.formId', `${p}id가 겹침`, id);
    seen.add(f.id);
    const before = errCount;
    if (f.kind === 'mesh') {
      const bad = checkMesh(f) ?? (f.void ? (['mesh.void', '면 덩어리는 보이드가 될 수 없음'] as const) : null);
      if (bad) err(bad[0], p + bad[1], id);
      return;
    }
    checkOneProfile(f.profile, id, (...a) => (errCount++, err(...a)), p);
    if ((f.kind === 'sweep' || f.kind === 'sweep3d') && f.endProfile) {
      checkOneProfile(f.endProfile, id, err, `${p}끝 단면: `);
      const bad = checkEndProfile(f);
      if (bad) err(bad[0], p + bad[1], id);
    }
    if (f.kind === undefined) {
      if (!Number.isFinite(f.start) || !Number.isFinite(f.end) || f.end === f.start) err('inPlace.formRange', `${p}익스트루전 시작과 끝이 같음`, id);
      return;
    }
    if (f.kind === 'extrude') {
      const bad = checkPlane(f.plane);
      if (bad) return err(bad[0], p + bad[1], id);
      if (!Number.isFinite(f.start) || !Number.isFinite(f.end) || f.end === f.start) err('inPlace.formRange', `${p}익스트루전 시작과 끝이 같음`, id);
      return;
    }
    if (f.kind === 'sweep3d') {
      const bad = checkPath3d(f.path);
      if (bad) err(bad[0], p + bad[1], id);
      return;
    }
    if (f.kind !== 'revolve' && f.kind !== 'sweep') return err('inPlace.formKind', `${p}알 수 없는 형상 종류: ${String((f as { kind?: unknown }).kind)}`, id);
    const problem = checkPlane(f.plane) ?? (f.kind === 'sweep' ? checkPath(f.path) : errCount === before ? checkRevolve(f.profile, f.axis, f.startAngle, f.endAngle) : null);
    if (problem) err(problem[0], p + problem[1], id);
  });
}

function checkParams(
  params: Readonly<Record<string, ParamValue>>,
  ifcClass: string,
  scope: 'instance' | 'type',
  id: string,
  registry: ParameterRegistry,
  err: (code: string, message: string, id?: string) => void,
  recipe?: string,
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
    if (recipe && def.recipes && !(def.recipes as readonly string[]).includes(recipe)) err('param.recipe', `${key}는 ${recipe} 레시피에 쓰지 않음`, id);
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
    case 'choice':
      if (def.key === 'part' && typeof value === 'string' && isGlobalId(value)) return null; // 사용자가 만든 구분. 있는지는 partRefs로 본다
      return def.options?.some((o) => o.value === value) ? null : `고를 수 없는 값: ${String(value)}`;
    case 'elementRef':
      return typeof value === 'string' && isGlobalId(value) ? null : 'GlobalId가 아님';
  }
}
