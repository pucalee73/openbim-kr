// 모델 조회 색인. 관계 객체를 훑어 "누가 누구에 속하는가"를 빠르게 찾는다.
// 문서는 바뀌지 않는 값이라 문서마다 하나만 만들어 함께 쓴다(ModelQuery.of).
import { regionOf } from '../geometry/clip';
import { prismVolume } from '../geometry/prism';
import type { GlobalId } from './globalId';
import { profileArea } from './profile';
import { isLayered, isPlate } from './floor';
import { AIR } from './types';
import { FloorJoins } from './floorJoin';
import { WallJoins } from './wallJoin';
import type { ParameterRegistry } from './parameters';
import type {
  Building,
  Element,
  ElementType,
  Entity,
  EntityKind,
  Level,
  ModelDoc,
  Project,
  Relation,
  RelationType,
  Site,
  View,
  RefPlane,
  Underlay,
  Finish,
  Material,
  Family,
  BuiltinPart,
  CustomPart,
  Dimension,
  DimensionType,
  Room,
  RoomLine,
  AreaLine,
  PartRole,
} from './types';

type ByKind = {
  project: Project;
  site: Site;
  building: Building;
  level: Level;
  element: Element;
  type: ElementType;
  relation: Relation;
  view: View;
  refPlane: RefPlane;
  underlay: Underlay;
  material: Material;
  finish: Finish;
  family: Family;
  part: CustomPart;
  dimension: Dimension;
  dimensionType: DimensionType;
  room: Room;
  roomLine: RoomLine;
  areaLine: AreaLine;
};

export class ModelQuery {
  private readonly down = new Map<string, Relation[]>(); // `${relType}:${relating}`
  private readonly up = new Map<string, Relation[]>(); // `${relType}:${related}`

  private readonly kinds = new Map<EntityKind, Entity[]>();
  private static readonly cache = new WeakMap<ModelDoc, ModelQuery>();

  /** 그 문서의 색인 (한 번 만든 것을 다시 쓴다). 문서를 제자리에서 고치는 곳에서는 쓰지 말 것 */
  static of(doc: ModelDoc): ModelQuery {
    let q = this.cache.get(doc);
    if (!q) this.cache.set(doc, (q = new ModelQuery(doc)));
    return q;
  }

  constructor(readonly doc: ModelDoc) {
    for (const e of Object.values(doc.entities)) {
      push(this.kinds, e.kind, e);
      if (e.kind !== 'relation') continue;
      push(this.down, `${e.relType}:${e.relating}`, e);
      push(this.up, `${e.relType}:${e.related}`, e);
    }
  }

  get<K extends EntityKind>(id: string, kind: K): ByKind[K] | undefined {
    const e = this.doc.entities[id];
    return e && e.kind === kind ? (e as ByKind[K]) : undefined;
  }

  all<K extends EntityKind>(kind: K): ByKind[K][] {
    return (this.kinds.get(kind) ?? []).slice() as ByKind[K][];
  }

  /** 뷰: 3D 뷰, 투시 뷰, 평면도(레벨 높이순), 입면도(정면·배면·좌측·우측 차례 = 만든 차례), 단면도(이름순) */
  views(): View[] {
    const levels = new Map(this.levels().map((l, i) => [l.id, i]));
    const all = this.all('view');
    const of = <T extends View['viewType']>(type: T) => all.filter((v): v is Extract<View, { viewType: T }> => v.viewType === type);
    const byName = (a: View, b: View) => a.name.localeCompare(b.name, 'ko', { numeric: true });
    return [
      ...of('3d').filter((v) => !v.camera).sort(byName),
      ...of('3d').filter((v) => v.camera).sort(byName),
      ...of('plan').sort((a, b) => (levels.get(a.levelId) ?? 0) - (levels.get(b.levelId) ?? 0)),
      ...of('elevation'),
      ...of('section').sort(byName),
    ];
  }

  /** 링크 파일 (이름순) */
  underlays(): Underlay[] {
    return this.all('underlay').sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  }

  /** 참조 평면 (이름순) */
  refPlanes(): RefPlane[] {
    return this.all('refPlane').sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  }

  /** 치수 유형 (이름순) */
  dimensionTypes(): DimensionType[] {
    return this.all('dimensionType').sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  }

  /** 재료 (이름순) */
  materials(): Material[] {
    return this.all('material').sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  }

  /** 마감색 (이름순) */
  finishes(): Finish[] {
    return this.all('finish').sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  }

  /** 패밀리 (이름순) */
  families(category?: Family['category']): Family[] {
    return this.all('family').filter((f) => !category || f.category === category).sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  }

  /** 패밀리의 유형들 (이름순) */
  familyTypes(familyId: GlobalId): ElementType[] {
    return this.all('type').filter((x) => x.family === familyId).sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  }

  /** 요소 구분의 기본 재료 */
  defaultMaterial(part: PartRole): GlobalId | null {
    return this.project().defaultMaterials?.[part as BuiltinPart] ?? null;
  }

  project(): Project {
    const p = this.get(this.doc.projectId, 'project');
    if (!p) throw new Error('프로젝트 객체가 없습니다');
    return p;
  }

  /** relating → related 목록 */
  relatedOf(relType: RelationType, relatingId: GlobalId): GlobalId[] {
    return (this.down.get(`${relType}:${relatingId}`) ?? []).map((r) => r.related);
  }

  /** related → relating 목록 (정상 모델에서는 0개 또는 1개) */
  relatingOf(relType: RelationType, relatedId: GlobalId): GlobalId[] {
    return (this.up.get(`${relType}:${relatedId}`) ?? []).map((r) => r.relating);
  }

  /** 레벨을 높이순으로 (같으면 이름순) */
  levels(): Level[] {
    return this.all('level').sort((a, b) => a.elevation - b.elevation || a.name.localeCompare(b.name, 'ko'));
  }

  levelOf(elementId: GlobalId): Level | undefined {
    const id = this.relatingOf('contains', elementId)[0];
    return id ? this.get(id, 'level') : undefined;
  }

  elementsOn(levelId: GlobalId): Element[] {
    return this.relatedOf('contains', levelId)
      .map((id) => this.get(id, 'element'))
      .filter((e): e is Element => !!e);
  }

  /** 그 레벨의 실 (이름순) */
  roomsOn(levelId: GlobalId): Room[] {
    return this.relatedOf('aggregates', levelId)
      .flatMap((id) => this.get(id, 'room') ?? [])
      .sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  }
  /** 실이 속한 레벨 */
  levelOfRoom(roomId: GlobalId): Level | undefined {
    const id = this.relatingOf('aggregates', roomId)[0];
    return id ? this.get(id, 'level') : undefined;
  }

  typeOf(elementId: GlobalId): ElementType | undefined {
    const id = this.relatingOf('definesByType', elementId)[0];
    return id ? this.get(id, 'type') : undefined;
  }

  instancesOf(typeId: GlobalId): Element[] {
    return this.relatedOf('definesByType', typeId)
      .map((id) => this.get(id, 'element'))
      .filter((e): e is Element => !!e);
  }

  /** 요소 아래면의 절대 Z (mm) = 레벨 높이 + 기준 간격띄우기 */
  baseZ(element: Element, registry: ParameterRegistry): number {
    const level = this.levelOf(element.id);
    if (!level) throw new Error(`레벨에 속하지 않은 요소: ${element.id}`);
    return level.elevation + Number(registry.valueOf(element.params, 'baseOffset'));
  }

  /**
   * 파생값: 면적(mm², 호 포함 정확값)과 체적(mm³) — 일반 익스트루전은 압출 공식으로 바로.
   * 모델 인플레이스는 불리언 결과라 형상 커널이 계산해야 해서 null (화면·IFC는 커널 결과를 쓴다)
   */
  derived(element: Element, registry: ParameterRegistry): { footprintArea: number; volume: number } | null {
    if (isLayered(element)) {
      const solids = FloorJoins.of(this, registry).shape(element.id)?.solids ?? [];
      const area = (s: (typeof solids)[number]) => Math.abs(profileArea(s.profile));
      const foot = isPlate(element) ? Math.abs(profileArea(element.recipe.profile)) : (WallJoins.of(this, registry).shape(element.id)?.solids ?? []).reduce((n, s) => n + (s.z0 === 0 ? area(s) : 0), 0);
      return { footprintArea: foot, volume: solids.reduce((n, s) => n + (s.finish === AIR ? 0 : s.lo && s.hi ? prismVolume({ region: regionOf(s.profile), lo: s.lo, hi: s.hi }) : area(s) * (s.z1 - s.z0)), 0) };
    }
    if (element.recipe.kind !== 'extrusion') return null;
    const area = Math.abs(profileArea(element.recipe.profile));
    return { footprintArea: area, volume: area * Number(registry.valueOf(element.params, 'height')) };
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export function entityLabel(e: Entity): string {
  return e.kind === 'relation' ? `${e.relType}(${e.relating}→${e.related})` : e.kind === 'dimension' || e.kind === 'roomLine' || e.kind === 'areaLine' ? `${e.kind}(${e.id})` : `${e.kind} "${e.name}"`;
}
