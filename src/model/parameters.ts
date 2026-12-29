// 파라미터 정의 레지스트리
// 파라미터마다 정의를 한 번 등록하고, 속성창·일람표·검증·IFC 내보내기가 같은 정의를 따른다.
// 국내 표준 프로파일 매핑(작업 10)은 이 정의에 필드를 더하는 방식으로 붙인다.
import type { TermKey } from '../i18n';
import { WALL_LOCATIONS } from './wall';
import { PART_ROLES, type ElementClass, type ParamValue, type RecipeKind, type TypeClass } from './types';

/** 길이 mm, 면적 mm², 체적 mm³, 각도 rad (내부값). 화면 단위 변환은 표시 단계에서 */
export type ParamDataType =
  | 'length'
  | 'area'
  | 'volume'
  | 'angle'
  | 'integer'
  | 'real'
  | 'text'
  | 'boolean'
  | 'elementRef'
  | 'choice';

export type ParamScope = 'instance' | 'type';

/** 속성창 묶음 (레빗 한국어판의 그룹에 대응) */
export type ParamGroup = 'constraints' | 'dimensions' | 'identity';

/** IFC로 내보낼 위치 */
export type IfcTarget =
  | { readonly kind: 'attribute'; readonly name: string }
  | { readonly kind: 'property'; readonly pset: string; readonly name: string }
  | { readonly kind: 'quantity'; readonly qset: string; readonly name: string };

export interface ParameterDef {
  /** 코드와 파일에서 쓰는 이름 (영문 camelCase) */
  readonly key: string;
  /** 화면 이름: 용어 사전 키 */
  readonly termKey: TermKey;
  readonly dataType: ParamDataType;
  readonly scope: ParamScope;
  readonly group: ParamGroup;
  /** 이 파라미터를 갖는 IFC 클래스 (인스턴스 파라미터는 요소 클래스, 유형 파라미터는 유형 클래스) */
  readonly appliesTo: readonly (ElementClass | TypeClass)[];
  /** 이 파라미터를 갖는 레시피 종류 (없으면 모두). 예: 높이는 일반 익스트루전만 — 인플레이스는 형상마다 시작·끝 */
  readonly recipes?: readonly RecipeKind[];
  /** 값이 없을 때 쓰는 값 */
  readonly defaultValue: ParamValue;
  /** 형상에서 계산되는 읽기 전용 값. 파일에 저장하지 않는다. */
  readonly derived?: boolean;
  /** 숫자 하한. exclusive면 같은 값도 허용하지 않는다. */
  readonly min?: { readonly value: number; readonly exclusive: boolean };
  /** choice일 때 고를 수 있는 값 */
  readonly options?: readonly { readonly value: string; readonly termKey: TermKey }[];
  readonly ifc?: IfcTarget;
}

export class ParameterRegistry {
  private readonly defs = new Map<string, ParameterDef>();

  constructor(defs: readonly ParameterDef[] = []) {
    for (const d of defs) this.register(d);
  }

  register(def: ParameterDef): void {
    if (!/^[a-z][A-Za-z0-9]*$/.test(def.key)) throw new Error(`파라미터 키 형식이 잘못됨: ${def.key}`);
    if (this.defs.has(def.key)) throw new Error(`이미 등록된 파라미터: ${def.key}`);
    this.defs.set(def.key, def);
  }

  get(key: string): ParameterDef | undefined {
    return this.defs.get(key);
  }

  all(): ParameterDef[] {
    return [...this.defs.values()];
  }

  /** 해당 클래스·범위에 적용되는 정의 (등록 순서 유지) */
  forClass(ifcClass: ElementClass | TypeClass, scope: ParamScope, recipe?: RecipeKind): ParameterDef[] {
    return this.all().filter((d) => d.scope === scope && d.appliesTo.includes(ifcClass) && (!recipe || !d.recipes || d.recipes.includes(recipe)));
  }

  /** 저장된 값이 없으면 기본값 */
  valueOf(params: Readonly<Record<string, ParamValue>>, key: string): ParamValue {
    const def = this.defs.get(key);
    if (!def) throw new Error(`등록되지 않은 파라미터: ${key}`);
    return Object.hasOwn(params, key) ? params[key]! : def.defaultValue;
  }
}

const PROXY: ElementClass = 'IfcBuildingElementProxy';
const PROXY_TYPE: TypeClass = 'IfcBuildingElementProxyType';
const WALL: ElementClass = 'IfcWall';
const WALL_TYPE: TypeClass = 'IfcWallType';
const SLAB: ElementClass = 'IfcSlab';
const SLAB_TYPE: TypeClass = 'IfcSlabType';
const COVERING: ElementClass = 'IfcCovering';
const COVERING_TYPE: TypeClass = 'IfcCoveringType';
const OPENINGS: readonly ElementClass[] = ['IfcWindow', 'IfcDoor', 'IfcOpeningElement', 'IfcFurniture', 'IfcSanitaryTerminal', 'IfcStair', 'IfcRailing'];
const OPENING_TYPES: readonly TypeClass[] = ['IfcWindowType', 'IfcDoorType', 'IfcOpeningElementType', 'IfcFurnitureType', 'IfcSanitaryTerminalType', 'IfcStairType', 'IfcRailingType'];

/** 기본 제공 파라미터 */
export const BUILTIN_PARAMETERS: readonly ParameterDef[] = [
  {
    key: 'baseOffset',
    termKey: 'param.baseOffset',
    dataType: 'length',
    scope: 'instance',
    group: 'constraints',
    appliesTo: [PROXY, WALL, SLAB, COVERING, ...OPENINGS],
    defaultValue: 0,
    ifc: { kind: 'property', pset: 'OpenBIM_Recipe', name: 'BaseOffset' },
  },
  // 벽: 상단 구속이 있으면 그 레벨 + 상단 간격띄우기까지, 없으면(미연결) 높이 값
  {
    key: 'topLevel',
    termKey: 'param.topLevel',
    dataType: 'elementRef',
    scope: 'instance',
    group: 'constraints',
    appliesTo: [WALL],
    defaultValue: null,
  },
  {
    key: 'topOffset',
    termKey: 'param.topOffset',
    dataType: 'length',
    scope: 'instance',
    group: 'constraints',
    appliesTo: [WALL],
    defaultValue: 0,
  },
  {
    key: 'locationLine',
    termKey: 'param.locationLine',
    dataType: 'choice',
    scope: 'instance',
    group: 'constraints',
    appliesTo: [WALL],
    defaultValue: 'coreCenter',
    options: WALL_LOCATIONS.map((value) => ({ value, termKey: `wall.location.${value}` as const })),
  },
  {
    key: 'flipped',
    termKey: 'param.flipped',
    dataType: 'boolean',
    scope: 'instance',
    group: 'constraints',
    appliesTo: [WALL],
    defaultValue: false,
  },
  // 익스플로드한 조각: 위치선 자리에서 나누기 전 벽의 선까지 (안쪽이 +). 이 값이 있는 벽은 같은 선의 조각들과 한 벽처럼 접합한다
  {
    key: 'lineOffset',
    termKey: 'param.lineOffset',
    dataType: 'length',
    scope: 'instance',
    group: 'constraints',
    appliesTo: [WALL],
    defaultValue: 0,
  },
  // 벽 끝마다 접합 끄기 (레빗 "접합 금지")
  ...(['noJoinStart', 'noJoinEnd'] as const).map(
    (key): ParameterDef => ({ key, termKey: `param.${key}`, dataType: 'boolean', scope: 'instance', group: 'constraints', appliesTo: [WALL], defaultValue: false }),
  ),
  // 윗면을 긴 면과 같은 마감으로 덮는다 (위 슬라브에 닿지 않는 벽)
  { key: 'capTop', termKey: 'param.capTop', dataType: 'boolean', scope: 'instance', group: 'constraints', appliesTo: [WALL], defaultValue: false },
  // 천장: 벽에 닿지 않고 끝나는 가장자리를 위 슬라브까지 막는다
  { key: 'closeEdges', termKey: 'param.closeEdges', dataType: 'boolean', scope: 'instance', group: 'constraints', appliesTo: [COVERING], defaultValue: true },
  // 바닥: 벽과 만나지 않는 옆면을 막는다. 없으면 끈 것(예전 파일), 새 바닥은 floor.create가 켠다
  { key: 'closeSides', termKey: 'param.closeSides', dataType: 'boolean', scope: 'instance', group: 'constraints', appliesTo: [SLAB], defaultValue: false },
  {
    key: 'part',
    termKey: 'param.part',
    dataType: 'choice',
    scope: 'instance',
    group: 'identity',
    appliesTo: [PROXY],
    defaultValue: 'none',
    options: PART_ROLES.map((value) => ({ value, termKey: `part.${value}` as const })),
    ifc: { kind: 'property', pset: 'OpenBIM_Identity', name: 'Composition' },
  },
  {
    // 없으면 요소 구분의 기본 재료를 따른다. IFC에는 IfcMaterial로
    key: 'material',
    termKey: 'param.material',
    dataType: 'elementRef',
    scope: 'instance',
    group: 'identity',
    appliesTo: [PROXY],
    defaultValue: null,
  },
  {
    // 마감색. 없으면 재료의 기본색. IFC에는 IfcSurfaceStyle로
    key: 'finish',
    termKey: 'param.finish',
    dataType: 'elementRef',
    scope: 'instance',
    group: 'identity',
    appliesTo: [PROXY],
    defaultValue: null,
  },
  {
    key: 'height',
    termKey: 'param.height',
    dataType: 'length',
    scope: 'instance',
    group: 'dimensions',
    appliesTo: [PROXY, WALL],
    recipes: ['extrusion', 'wall'],
    defaultValue: 3000,
    min: { value: 0, exclusive: true },
    ifc: { kind: 'quantity', qset: 'OpenBIM_BaseQuantities', name: 'Height' },
  },
  {
    key: 'footprintArea',
    termKey: 'param.footprintArea',
    dataType: 'area',
    scope: 'instance',
    group: 'dimensions',
    appliesTo: [PROXY, SLAB],
    recipes: ['extrusion'],
    defaultValue: null,
    derived: true,
    ifc: { kind: 'quantity', qset: 'OpenBIM_BaseQuantities', name: 'FootprintArea' },
  },
  {
    key: 'volume',
    termKey: 'param.volume',
    dataType: 'volume',
    scope: 'instance',
    group: 'dimensions',
    appliesTo: [PROXY, WALL, SLAB, COVERING],
    defaultValue: null,
    derived: true,
    ifc: { kind: 'quantity', qset: 'OpenBIM_BaseQuantities', name: 'Volume' },
  },
  {
    key: 'mark',
    termKey: 'param.mark',
    dataType: 'text',
    scope: 'instance',
    group: 'identity',
    appliesTo: [PROXY, WALL, SLAB, COVERING, ...OPENINGS],
    defaultValue: '',
    ifc: { kind: 'attribute', name: 'Tag' },
  },
  {
    key: 'comments',
    termKey: 'param.comments',
    dataType: 'text',
    scope: 'instance',
    group: 'identity',
    appliesTo: [PROXY, WALL, SLAB, COVERING, ...OPENINGS],
    defaultValue: '',
    ifc: { kind: 'property', pset: 'OpenBIM_Identity', name: 'Comments' },
  },
  {
    key: 'typeComments',
    termKey: 'param.typeComments',
    dataType: 'text',
    scope: 'type',
    group: 'identity',
    appliesTo: [PROXY_TYPE, WALL_TYPE, SLAB_TYPE, COVERING_TYPE, ...OPENING_TYPES],
    defaultValue: '',
    ifc: { kind: 'property', pset: 'OpenBIM_Identity', name: 'TypeComments' },
  },
];

export function createDefaultRegistry(): ParameterRegistry {
  return new ParameterRegistry(BUILTIN_PARAMETERS);
}
