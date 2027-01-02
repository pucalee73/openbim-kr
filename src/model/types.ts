// 데이터 모델 v0 — 타입 정의
//
// 원칙 (docs/데이터모델.md 참조)
// - 모든 객체는 kind(내부 구분) + ifcClass + GlobalId를 가진다.
// - 객체는 한 개의 평면 맵(entities)에 GlobalId를 키로 담는다. 트랜잭션이 "id별 전후 값"으로 균일하게 다루기 위함.
// - 관계는 별도 객체이며, 관계 하나가 (relating, related) 한 쌍만 잇는다. 배열을 두지 않아
//   여러 사람이 같은 레벨에 요소를 동시에 추가해도 같은 객체를 고치지 않는다.
// - 요소는 레시피(프로파일 + 파라미터)만 저장하고, 형상·면적·체적은 파생한다.
import type { GlobalId } from './globalId';

export const MODEL_FORMAT = 'openbim-kr/model';
export const MODEL_VERSION = 47;

/** 평면 좌표 (mm) */
export type Point2 = readonly [number, number];

/** 파라미터 값. 길이·면적·체적은 mm 계열 숫자, 요소 참조는 GlobalId 문자열, 미지정은 null */
export type ParamValue = number | string | boolean | null;
export type ParamValues = Readonly<Record<string, ParamValue>>;

/** 사용자 속성 세트: Pset 이름 → 속성 이름 → 값 */
export type UserPsets = Readonly<Record<string, Readonly<Record<string, ParamValue>>>>;

interface EntityBase {
  readonly id: GlobalId;
  readonly name: string;
  readonly description?: string;
}

export interface Project extends EntityBase {
  readonly kind: 'project';
  readonly ifcClass: 'IfcProject';
  /** 길이 단위는 mm 고정. 파일을 읽는 쪽이 확인할 수 있게 명시한다. */
  readonly lengthUnit: 'mm';
  /** 요소 구분마다의 기본 재료 (재료를 따로 정하지 않은 곳에 쓴다) */
  readonly defaultMaterials?: Readonly<Partial<Record<BuiltinPart, GlobalId>>>;
}

/** 재료 (결정사항 2026-12-25 (3), 색은 2026-12-26 (9), 해치는 2027-01-02 (5)) */
export interface Material extends EntityBase {
  readonly kind: 'material';
  readonly ifcClass: 'IfcMaterial';
  /** 잘린 면 외곽선 굵기 (출력 mm) */
  readonly cutWeight: number;
  /** 투명도 (%, 0보다 크고 100까지). 없으면 불투명. 화면의 3D·입면·단면과 IFC에 */
  readonly transparency?: number;
  /** 기본색 (#rrggbb). 없으면 회색 */
  readonly color?: string;
  /** 겉면의 무늬 (벽돌 줄눈, 타일, 판의 이음) */
  readonly surface?: SurfacePattern;
  /** 평면도·단면도에서 잘린 면의 무늬. 없으면 회색으로 채운다 */
  readonly hatch?: CutHatch;
}

/** 잘린 면의 무늬: empty = 비움, solid = 채움, 나머지는 선과 점 */
export type HatchPattern = 'empty' | 'solid' | 'concrete' | 'dots' | 'diagonal' | 'cross' | 'triangle' | 'broken' | 'double' | 'dashes' | 'parallel' | 'ladder' | 'gravel' | 'earth';
export interface CutHatch {
  readonly pattern: HatchPattern;
  /** 선 사이의 간격 (출력 mm. 축척이 달라도 종이에서 같다). 채움·비움에는 쓰이지 않는다 */
  readonly size: number;
  /** 선이나 채움의 색 (#rrggbb) */
  readonly color: string;
}

/** 되풀이하는 줄눈 (mm, 실제 크기). 결정사항 2027-01-01 (2) */
export interface SurfacePattern {
  /** 한 장의 가로. 0 = 세로 줄눈 없음 */
  readonly width: number;
  /** 한 장의 세로. 0 = 가로 줄눈 없음 */
  readonly height: number;
  /** 줄눈의 폭 */
  readonly joint: number;
  /** 한 단 올라갈 때마다 옆으로 어긋나는 비율 (0 = 통줄눈, 0.5 = 반 장씩) */
  readonly shift: number;
  /** 등분: 그 방향의 치수를 목표로 삼아, 이어진 면이 온장으로 나뉘게 장의 치수를 맞춘다 */
  readonly fit?: 'width' | 'height' | 'both';
  /** 줄눈 색 (#rrggbb). 없으면 재료의 색보다 어둡게 */
  readonly color?: string;
}

/** 표면 무늬를 맞춘 자리: 이 방향을 보는 면에서는 줄눈의 교차점이 at을 지난다 (절대 좌표) */
export interface SurfaceAnchor {
  readonly normal: Point3;
  readonly at: Point3;
}

/** 마감색: 재료와 따로 정하는 이름 있는 색. 색만 다르고 자재가 같은 곳에 쓴다 (결정사항 2026-12-26 (9)) */
export interface Finish extends EntityBase {
  readonly kind: 'finish';
  readonly ifcClass: 'IfcSurfaceStyle';
  readonly color: string;
}

export interface Site extends EntityBase {
  readonly kind: 'site';
  readonly ifcClass: 'IfcSite';
  /** 북위·동경 (도). 없으면 서울로 계산하고 IFC에는 쓰지 않는다 */
  readonly latitude?: number;
  readonly longitude?: number;
  /** 표준시: UTC에서 시간. 없으면 9 */
  readonly utcOffset?: number;
  /** 진북의 방향: 도면 위쪽(+Y)에서 시계 방향으로 (도, -180 초과 180 이하). 없으면 0 */
  readonly trueNorth?: number;
  /** 그림자가 떨어지는 땅의 높이 (mm). 없으면 보이는 모델의 가장 낮은 자리 */
  readonly ground?: number;
  /** 대지경계선 (구멍 없음, 절대 좌표). 버전 40 */
  readonly boundary?: Profile;
  /** 대지경계선의 변마다 다른 것. edge = boundary의 변 번호 */
  readonly boundarySides?: readonly SetbackSide[];
  /** 정북 방향 높이 제한. 만들 때의 숫자를 그대로 저장한다 (법이 바뀌어도 이 프로젝트의 것은 그대로) */
  readonly setback?: SiteSetback;
}

export interface SetbackSide {
  readonly edge: number;
  /** 도로 같은 것이 있을 때 이 변에서 기준이 되는 경계선까지 수직으로 잰 거리 (mm). 공동주택은 건너편까지의 절반 */
  readonly beyond?: number;
  /** 높이 제한을 받지 않는 변 */
  readonly exempt?: boolean;
}
export interface SiteSetback {
  /** src/knowledge/setbackRules.json의 id */
  readonly rule: string;
  /** [높이, 거리] mm. 높이 이하인 부분은 거리 이상 */
  readonly steps: readonly (readonly [number, number])[];
  /** 마지막 높이를 넘는 부분은 높이 × ratio 이상 */
  readonly ratio: number;
  /** 높이를 재는 지표면 (mm). 없으면 ground */
  readonly base?: number;
  /** 정남 방향으로 잰다 */
  readonly south?: boolean;
  /** 그리지 않는다 */
  readonly hidden?: boolean;
}

/** 태양의 날짜와 시각 (그 지역의 표준시). 연도는 저장하지 않는다 */
export interface SunTime {
  readonly month: number;
  readonly day: number;
  /** 0시부터 (분) */
  readonly minute: number;
}

export interface Building extends EntityBase {
  readonly kind: 'building';
  readonly ifcClass: 'IfcBuilding';
}

export interface Level extends EntityBase {
  readonly kind: 'level';
  readonly ifcClass: 'IfcBuildingStorey';
  /** 프로젝트 기준점에서의 높이 (mm) */
  readonly elevation: number;
}

/**
 * 호 변: outer[edge] → outer[edge+1] 변이 mid를 지나는 호. 시작·중간·끝 세 점으로 정해진다(IfcArcIndex와 같음).
 */
export interface ProfileArc {
  readonly edge: number;
  readonly mid: Point2;
}

/** 스플라인 변: outer[edge]에서 points를 차례로 지나 다음 꼭짓점까지. closed면 outer는 점 하나이고, 시작점에서도 매끄럽게 이어지는 닫힌 곡선 */
export interface ProfileSpline {
  readonly edge: number;
  readonly points: readonly Point2[];
  readonly closed?: true;
}

/**
 * 닫힌 선 하나(바깥 경계 또는 구멍). 마지막 점은 첫 점과 같게 반복하지 않는다.
 * arcs에 없는 변은 직선(호가 없으면 arcs를 두지 않음). 저장할 때는 늘 반시계.
 */
export interface ProfileRing {
  readonly outer: readonly Point2[];
  readonly arcs?: readonly ProfileArc[];
  /** 모델 인플레이스의 단면에만 (결정사항 2026-12-28 (11)) */
  readonly splines?: readonly ProfileSpline[];
}

/**
 * 닫힌 프로파일: 바깥 경계(outer·arcs) + 구멍(holes, 없으면 두지 않음).
 * 구멍은 바깥 경계 안에 있고, 서로·바깥 경계와 닿지 않는다. 구멍도 반시계로 저장하고, 쓰는 쪽(형상·IFC)에서 뒤집는다.
 */
export interface Profile extends ProfileRing {
  readonly holes?: readonly ProfileRing[];
}

/** 일반 익스트루전: 레벨 평면의 프로파일을 위로 높이만큼 압출 */
/**
 * 요소 구분 (결정사항 2026-12-25. 코드의 주석에서는 줄여서 "구성"): 구조 · 내부마감 · 외부마감 · 창호 · 가구 · 사이트 · 안투라지 · 구분없음. 모든 요소가 하나를 갖고(파라미터 part),
 * 모델 인플레이스는 형상마다 다르게 줄 수 있다. 순서 = 겹칠 때 이기는 순서(구조가 마감을 파낸다)와 화면에 늘어놓는 순서.
 */
/** 순서 = 화면에 늘어놓는 순서이자, 한 요소 안에서 겹칠 때 이기는 순서 */
export const PART_ROLES = ['structure', 'interior', 'exterior', 'fenestration', 'furniture', 'site', 'entourage', 'none'] as const;
export type BuiltinPart = (typeof PART_ROLES)[number];
/** 기본 구분이거나 사용자가 만든 구분(CustomPart)의 id */
export type PartRole = BuiltinPart | GlobalId;

/** 사용자가 만든 요소 구분 (결정사항 2026-12-27 (8)) */
export interface CustomPart {
  readonly kind: 'part';
  readonly id: GlobalId;
  readonly name: string;
}

/**
 * 벽·바닥·천장의 레이어 하나. 자재가 아닌 자리는 두 가지 (결정사항 2026-12-26 (11)):
 * air = 공기로 채운 자리: 유리처럼 투명한 매스가 있다. 물량과 IFC 형상에서는 뺀다 (벽의 공기층·각상)
 * gap = 비운 자리: 두께만 있고 매스가 없어 다른 부재가 들어갈 수 있다 (천장 속)
 */
export interface WallLayer {
  /** 재료. 없으면 요소 구분의 기본 재료를 따른다 */
  readonly material?: GlobalId;
  /** 마감색. 없으면 재료의 기본색 */
  readonly finish?: GlobalId;
  readonly thickness: number;
  readonly part: PartRole;
  readonly gap?: true;
  readonly air?: true;
  /** 많아야 하나. 바닥 유형: 경사를 이 레이어의 두께로 받는다 (아래 레이어는 평평하게). 천장 유형: 플레넘 — 위 슬라브 밑면까지 늘고 준다 (gap과 함께, 맨 위) */
  readonly variable?: true;
  /** 많아야 하나. 바닥 유형: 이 레이어부터 위는 건식벽을 세운 뒤에 깐다 (몰탈 등). 건식벽은 이 레이어 밑에 선다 */
  readonly afterWalls?: true;
}

/** 자재가 없는 레이어인가 (공기로 채웠거나 비운 자리) */
export const isHollow = (l: Pick<WallLayer, 'gap' | 'air'>): boolean => !!(l.gap || l.air);
/** 공기로 채운 자리의 솔리드에 붙는 표시. 마감색 자리에 넣어 자재와 섞이지 않게 묶고, 투명하게 그린다 */
export const AIR = 'air' as GlobalId;

/** 벽의 위치선: 시작 → 끝. mid가 있으면 그 점을 지나는 호 */
export interface WallLine {
  readonly a: Point2;
  readonly b: Point2;
  readonly mid?: Point2;
}

/** 벽 (IfcWall): 위치선만 저장하고, 두께는 유형의 레이어, 높이는 파라미터에서 */
export interface WallRecipe {
  readonly kind: 'wall';
  readonly line: WallLine;
  /** 정면의 모양을 고쳤으면 그것 (곧은 벽만). 없으면 길이 × 높이의 네모 */
  readonly profile?: WallProfile;
}
/** 벽 프로파일: x = 위치선의 시작에서, y = 벽 아래면에서 (src/model/wallProfile.ts) */
export interface WallProfile extends Profile {
  /** 그릴 때의 벽 높이. 이 높이 이상에 있는 점은 벽 높이가 바뀌면 따라 움직인다 */
  readonly height: number;
}

/** 바닥 (IfcSlab): 경계선만 저장하고, 두께는 유형의 레이어에서. 윗면이 기준면 */
export interface FloorRecipe {
  readonly kind: 'floor';
  readonly profile: Profile;
  /** 경사 화살표: 바닥 전체가 한 방향으로 기운다. 높이 점과 함께 쓰지 않는다 */
  readonly slope?: FloorSlope;
  /** 높이 점. 없는 꼭짓점은 높이 0 */
  readonly points?: readonly FloorPoint[];
  /** 접는 선: 높이 점 번호 두 개씩 */
  readonly folds?: readonly (readonly [number, number])[];
  /** 노출 측면: 맨 위 재료만의 경계. 높이 점과 함께 쓰지 않는다 (결정사항 2026-12-28 (3)) */
  readonly face?: Profile;
}
/** 천장 (IfcCovering CEILING): 경계선만 저장한다. 밑면 = 레벨 + 천장고(baseOffset), 레이어는 위로 쌓인다 */
export interface CeilingRecipe {
  readonly kind: 'ceiling';
  readonly profile: Profile;
  /** 노출 측면: 맨 아래 재료만의 경계 */
  readonly face?: Profile;
}
/** 두 점과 그 자리의 높이 (평평할 때의 윗면에서 mm) */
export interface FloorSlope {
  readonly a: Point2;
  readonly b: Point2;
  readonly za: number;
  readonly zb: number;
}
export interface FloorPoint {
  readonly at: Point2;
  readonly z: number;
}

export interface ExtrusionRecipe {
  readonly kind: 'extrusion';
  readonly profile: Profile;
}

/**
 * 모델 인플레이스의 형상 하나: 솔리드 또는 보이드 익스트루전 (레빗 "솔리드/보이드 익스트루전").
 * 프로파일을 요소 기준면(레벨 + 기준 간격띄우기)에서 start → end 높이로 압출한다.
 * id는 레시피 안에서 형상을 가리키는 식별자(스케치 편집·선택용, GlobalId 형식). IFC 객체는 아님.
 */
export type InPlaceForm = ExtrusionForm | PlaneExtrusionForm | RevolveForm | SweepForm | Sweep3DForm | MeshForm;

interface FormBase {
  readonly id: GlobalId;
  /** 보이드면 true (없으면 솔리드) */
  readonly void?: true;
  /** 구성. 솔리드: 없으면 요소의 구성을 따름. 보이드: 없으면 모든 구성을 자르고, 있으면 그 구성만 자름 */
  readonly part?: PartRole;
  /** 이 보이드가 자르지 않는 솔리드들의 id (보이드에만). 없으면 모두 자른다 */
  readonly uncut?: readonly GlobalId[];
  /** 재료 (솔리드). 없으면 구분을 따로 정한 솔리드는 그 구분의 기본 재료, 아니면 요소의 재료 */
  readonly material?: GlobalId;
  /** 마감색 (솔리드). 없으면 재료의 기본색 (재료도 요소를 따르면 요소의 마감색) */
  readonly finish?: GlobalId;
  readonly profile: Profile;
}

/**
 * 면 덩어리: 다른 프로그램에서 가져온 모양 가운데 밀거나 돌려서 만들 수 없는 것 (결정사항 2026-12-30 (9)). 옮기고 돌리고 키울 수는 있지만 치수로 고치지는 못한다.
 * 이 모양은 다시 계산해 낼 레시피가 없으므로 삼각형이 곧 레시피다. 보이드가 자르지 않는다
 */
export interface MeshForm extends Omit<FormBase, 'profile' | 'void'> {
  readonly kind: 'mesh';
  readonly void?: undefined;
  readonly profile?: undefined;
  /** x, y, z를 이어 적은 것 (모델 좌표, z는 요소 기준면에서) */
  readonly points: readonly number[];
  /** 점 번호를 셋씩. 겉에서 보아 반시계 */
  readonly triangles: readonly number[];
}

/** 익스트루전 (kind 없음) */
export interface ExtrusionForm extends FormBase {
  readonly kind?: undefined;
  /** 익스트루전 시작 (mm, 요소 기준면에서). 음수 가능 */
  readonly start: number;
  /** 익스트루전 끝 (mm). 음수 가능, 시작보다 작아도 됨(아래로 압출 — 레빗처럼). 시작과 같으면 안 됨 */
  readonly end: number;
}

/**
 * 작업면. 수평면 = 요소 기준면에서 높이 z, 수직면 = 평면의 두 점을 지나는 면, 그 밖의 면(경사면) = 원점·법선·X축.
 * 면 좌표: 수평면은 모델 X·Y, 수직면은 x = 첫 점에서 선 방향 거리, y = 요소 기준면에서 높이,
 * 경사면은 origin에서 xDir 방향과 normal × xDir 방향 (src/geometry/workPlane.ts)
 */
export type WorkPlane = { readonly z: number } | { readonly line: readonly [Point2, Point2] } | TiltedPlane;

/** 경사면. 반올림하면 면이 틀어져 맞붙은 형상 사이에 틈이 생기므로 origin과 방향은 반올림하지 않는다 */
export interface TiltedPlane {
  /** x·y는 모델 좌표, z는 요소 기준면에서 */
  readonly origin: Point3;
  /** 단위 벡터 */
  readonly normal: Point3;
  /** 단위 벡터, normal에 수직 (보통 수평) */
  readonly xDir: Point3;
}

/** 작업면 익스트루전: 수평이 아닌 작업면의 프로파일을 면의 법선 방향으로 start → end만큼 압출 (수평면이면 ExtrusionForm) */
export interface PlaneExtrusionForm extends FormBase {
  readonly kind: 'extrude';
  readonly plane: WorkPlane;
  readonly start: number;
  readonly end: number;
}

/** 회전: 작업면에 그린 단면을 같은 면의 회전축 둘레로 돌린다 (축 첫 점 → 둘째 점 방향의 오른손 방향, 도) */
export interface RevolveForm extends FormBase {
  readonly kind: 'revolve';
  readonly plane: WorkPlane;
  readonly axis: readonly [Point2, Point2];
  readonly startAngle: number;
  readonly endAngle: number;
}

/** 스윕 경로: 점 목록 + 호(프로파일과 같은 형식). closed면 마지막 점에서 첫 점으로 이어짐 */
export interface SweepPath {
  readonly points: readonly Point2[];
  readonly arcs?: readonly ProfileArc[];
  readonly closed?: true;
}

/** 스윕: 단면을 경로를 따라 민다. 단면 좌표는 경로 시작점이 원점, x = 진행 방향의 오른쪽, y = 위. 꺾인 곳은 마이터 */
export interface SweepForm extends FormBase {
  readonly kind: 'sweep';
  readonly plane: WorkPlane;
  readonly path: SweepPath;
  /** 끝의 단면이 다르면 그것 (레빗의 스윕 블렌드). 열린 경로만, 구멍의 수는 시작 단면과 같아야 함 */
  readonly endProfile?: Profile;
}

/** 모델 좌표 점 (z는 요소 기준면에서) */
export type Point3 = readonly [number, number, number];

/** 3D 경로: 점마다 높이가 다를 수 있다. 원호는 세 점(변의 시작·mid·끝)으로, 어느 평면에든 놓일 수 있음 */
export interface Path3D {
  readonly points: readonly Point3[];
  readonly arcs?: readonly { readonly edge: number; readonly mid: Point3 }[];
  readonly closed?: true;
}

/** 3D 경로 스윕 (난간 등). 단면 좌표는 스윕과 같고, 단면은 늘 똑바로 선다 (src/geometry/path3d.ts) */
export interface Sweep3DForm extends FormBase {
  readonly kind: 'sweep3d';
  readonly path: Path3D;
  readonly endProfile?: Profile;
}

/** 모델 인플레이스: 솔리드를 모두 합치고 보이드를 모두 뺀 형상 (보이드는 이 안의 솔리드만 자르고, uncut에 적은 솔리드는 자르지 않는다) */
export interface InPlaceRecipe {
  readonly kind: 'inPlace';
  readonly forms: readonly InPlaceForm[];
}

// ───────── 패밀리 (문·창) — 결정사항 2026-12-26 (6), src/model/family.ts ─────────
/** 숫자 또는 수식("W/2 - 틀폭"). 수식은 src/model/expr.ts */
export type Expr = number | string;
/** opening = 구멍만 있는 개구부 (문 없는 통로, 익스플로드한 문·창이 남긴 자리). 형상을 갖지 않는다 */
/** 벽에 붙는 패밀리와 바닥 위에 놓는 패밀리 (결정사항 2026-12-27 (10)) */
export const WALL_CATEGORIES = ['window', 'door', 'opening'] as const;
export const FLOOR_CATEGORIES = ['furniture', 'sanitary', 'stair', 'railing', 'generic'] as const;
export const FAMILY_CATEGORIES = [...WALL_CATEGORIES, ...FLOOR_CATEGORIES] as const;
export type FamilyCategory = (typeof FAMILY_CATEGORIES)[number];
export type FloorCategory = (typeof FLOOR_CATEGORIES)[number];
/** 되풀이: 개수와 한 번에 옮기는 거리 [가로, 앞뒤, 높이]. 몇 번째인지는 수식에서 i (0부터) */
export interface FamilyRepeat {
  readonly count: Expr;
  readonly step?: readonly [Expr, Expr, Expr];
}
export const FAMILY_DATA_TYPES = ['length', 'number', 'boolean', 'text', 'material', 'finish'] as const;
export type FamilyDataType = (typeof FAMILY_DATA_TYPES)[number];

/** 패밀리 파라미터. 값은 유형마다(type) 또는 놓은 것마다(instance) 다르게 준다 */
export interface FamilyParam {
  /** 수식에서 쓰는 이름. 폭은 W, 높이는 H (벽을 뚫는 크기) */
  readonly key: string;
  /** 화면 이름 */
  readonly name: string;
  readonly dataType: FamilyDataType;
  readonly scope: 'type' | 'instance';
  /** 정하지 않았을 때의 값. 재료·마감색은 그 GlobalId (마감색의 null = 재료의 기본색) */
  readonly value: ParamValue;
  /** 있으면 값 대신 이 수식의 결과 (유형이나 인스턴스에서 바꿀 수 없음) */
  readonly formula?: string;
}

/** 닫힌 선의 점, 또는 차례(i = 0부터)마다 되풀이하는 점 묶음 (계단의 단) */
export type FamilyPoint = readonly [Expr, Expr] | { readonly repeat: Expr; readonly points: readonly (readonly [Expr, Expr])[] };
/** 닫힌 선: 사각형 [왼쪽, 아래, 오른쪽, 위] 또는 점들. 같은 자리에 이어진 점은 하나로 본다 */
export type FamilyRing = { readonly rect: readonly [Expr, Expr, Expr, Expr] } | { readonly points: readonly FamilyPoint[] };

/**
 * 패밀리 형상: 면에 그린 단면을 밀어낸 솔리드 하나. 좌표계 = 개구부 아래 가운데가 원점,
 * x = 폭 방향(실외에서 보면 오른쪽에서 왼쪽), y = 실외 쪽이 +(0 = 벽 구조의 중심), z = 위.
 * front: 단면 (x, z)를 y로, plan: 단면 (x, y)를 z로, side: 단면 (y, z)를 x로 from → to
 */
export interface FamilyForm {
  readonly id: GlobalId;
  readonly name: string;
  readonly plane: 'front' | 'plan' | 'side';
  readonly outer: FamilyRing;
  readonly holes?: readonly FamilyRing[];
  readonly from: Expr;
  readonly to: Expr;
  /** 재료 파라미터의 key */
  readonly material?: string;
  /** 마감색 파라미터의 key */
  readonly finish?: string;
  readonly part?: PartRole;
  /** 이 식이 참일 때만 만든다 */
  readonly when?: string;
  readonly repeat?: FamilyRepeat;
  /** 재료와 마감색을 벽의 겉 마감(바깥쪽 첫 레이어)에서 가져온다. material·finish는 쓰지 않는다 */
  readonly skin?: true;
  /**
   * 있으면 밀어내지 않고 이 점들을 따라 민다 [가로, 앞뒤, 높이] (손잡이). plane·from·to는 쓰지 않는다.
   * 단면은 늘 똑바로 선다: 가로 = 나아가는 쪽의 오른쪽, 세로 = 위, 원점 = 경로
   */
  readonly path?: readonly (readonly [Expr, Expr, Expr])[];
}

/** 벽의 구조·내부·외부 요소를 따로 뚫는 보이드. rect = 정면(실외 쪽)에서 본 [왼쪽, 아래, 오른쪽, 위] */
export interface FamilyVoid {
  readonly part: 'structure' | 'interior' | 'exterior';
  readonly rect: readonly [Expr, Expr, Expr, Expr];
  /** 깊이(안팎)에 따라 더 크게 뚫는 자리. from → to는 두께 방향의 범위, when이 참일 때만 */
  readonly deep?: readonly FamilyDeepVoid[];
}
export interface FamilyDeepVoid {
  readonly rect: readonly [Expr, Expr, Expr, Expr];
  readonly from: Expr;
  readonly to: Expr;
  readonly when?: string;
}

/** 평면 기호의 선 (x, y). mid가 있으면 그 점을 지나는 호. 문 열리는 표시 */
export interface FamilyLine {
  readonly a: readonly [Expr, Expr];
  readonly b: readonly [Expr, Expr];
  readonly mid?: readonly [Expr, Expr];
  readonly when?: string;
}

/** 패밀리의 내용. 문서의 패밀리와 다른 패밀리 안에 든 패밀리가 함께 쓴다 */
export interface FamilyDef {
  readonly category: FamilyCategory;
  /** 다른 패밀리 안에 들어가도 따로 센다 (레빗의 "공유"). IFC에서 별도 부재로 나간다 */
  readonly shared?: true;
  /** 안에 든 패밀리들 */
  readonly nested?: readonly FamilyNested[];
  readonly params: readonly FamilyParam[];
  readonly forms: readonly FamilyForm[];
  /** 벽을 뚫는 보이드. 없는 부분은 폭 × 높이로 뚫는다 */
  readonly voids?: readonly FamilyVoid[];
  readonly symbol?: readonly FamilyLine[];
}

/** 패밀리: 문·창의 형상을 파라미터로 정의한 것. IFC로는 유형(IfcWindowType·IfcDoorType)이 나간다 */
export interface Family extends EntityBase, FamilyDef {
  readonly kind: 'family';
  /** 파일에서 불러온 패밀리: 원래 패밀리의 id. 같은 파일을 다시 불러오면 이것으로 찾아 바꾼다 */
  readonly sourceId?: GlobalId;
}

/** 패밀리 안에 든 패밀리의 내용: 넣을 때의 복사본. 원본을 고쳐도 저절로 바뀌지 않는다. 고른 유형의 값은 params의 기본값이 되어 있다 */
export interface NestedFamily extends FamilyDef {
  readonly name: string;
  /** 원본 패밀리의 id (다시 불러올 때 찾는다) */
  readonly sourceId: GlobalId;
}
/** 패밀리 안에 놓은 패밀리 하나 (결정사항 2026-12-27 (9)). 숫자 자리에는 바깥 패밀리의 파라미터로 쓴 수식도 된다 */
export interface FamilyNested {
  readonly id: GlobalId;
  readonly name: string;
  readonly family: NestedFamily;
  /** 넣을 때 고른 유형의 이름 */
  readonly typeName: string;
  /** 안의 원점(폭의 가운데 아래)이 놓이는 자리 [가로, 안팎, 높이] (바깥 패밀리의 좌표) */
  readonly at: readonly [Expr, Expr, Expr];
  /** 돌린 각도 (도, 반시계). 바닥 위에 놓는 패밀리만 */
  readonly angle?: Expr;
  readonly handFlipped?: true;
  /** 안의 파라미터 key → 넘겨줄 값. 길이·숫자·예/아니오는 수식, 재료와 마감색은 바깥 파라미터의 key, 문자는 그대로. 없으면 기본값 */
  readonly values?: Readonly<Record<string, Expr | boolean>>;
  readonly when?: string;
  readonly repeat?: FamilyRepeat;
}

export type FamilyValues = Readonly<Record<string, ParamValue>>;

/** 벽에 놓은 문·창. 붙은 벽은 hosts 관계, 씰 높이는 baseOffset 파라미터 */
export interface FamilyRecipe {
  readonly kind: 'family';
  /** 벽 요소가 없는 곳에 놓은 것(모델 인플레이스로 만든 벽 등): 실외 쪽의 방향(도, +X에서 반시계)과 벽 두께. at은 두께의 가운데. hosts 관계가 없다 */
  readonly free?: { readonly angle: number; readonly thickness: number };
  /** 바닥 위에 놓은 것이 돌아간 각도 (도, 반시계). 벽에 붙는 것에는 쓰지 않는다 */
  readonly angle?: number;
  /** 폭의 가운데 (레벨 평면). 벽의 선에 수직으로 내린 자리를 쓰므로 벽을 두께 방향으로 옮겨도 벽 안에 있다 */
  readonly at: Point2;
  /** 안팎을 뒤집음 */
  readonly faceFlipped?: true;
  /** 좌우를 뒤집음 */
  readonly handFlipped?: true;
  /** 벽의 두께 방향으로 옮긴 거리 (실외 쪽이 +) */
  readonly shift?: number;
  /** 벽을 뚫지 않음 (다른 문·창이 뚫은 자리에 끼운 것) */
  readonly noCut?: true;
  /** 개구부의 옆면을 벽의 내부마감 재료로 막음 (결정사항 2026-12-30) */
  readonly lining?: true;
  /** 인스턴스 파라미터 값 */
  readonly values?: FamilyValues;
}

export type Recipe = ExtrusionRecipe | InPlaceRecipe | WallRecipe | FloorRecipe | CeilingRecipe | FamilyRecipe;
export type RecipeKind = Recipe['kind'];

export type ElementClass = 'IfcBuildingElementProxy' | 'IfcWall' | 'IfcSlab' | 'IfcCovering' | 'IfcWindow' | 'IfcDoor' | 'IfcOpeningElement' | 'IfcFurniture' | 'IfcSanitaryTerminal' | 'IfcStair' | 'IfcRailing';
export type TypeClass = 'IfcBuildingElementProxyType' | 'IfcWallType' | 'IfcSlabType' | 'IfcCoveringType' | 'IfcWindowType' | 'IfcDoorType' | 'IfcFurnitureType' | 'IfcSanitaryTerminalType' | 'IfcStairType' | 'IfcRailingType' | 'IfcOpeningElementType'; // 마지막 것은 IFC에 없는 클래스라 내보내지 않는다 (유형 이름만 ObjectType으로)

export interface Element extends EntityBase {
  readonly kind: 'element';
  readonly ifcClass: ElementClass;
  /** 형상을 다시 만드는 데 필요한 구조적 입력 */
  readonly recipe: Recipe;
  /** 파라미터 레지스트리에 등록된 인스턴스 파라미터 값 */
  readonly params: ParamValues;
  readonly psets?: UserPsets;
  /** 표면 무늬를 맞춘 자리, 면의 방향마다 하나 */
  readonly surfaceAnchors?: readonly SurfaceAnchor[];
}

export interface ElementType extends EntityBase {
  readonly kind: 'type';
  readonly ifcClass: TypeClass;
  /** 벽 유형: 바깥 → 안 순서의 레이어. 바닥 유형: 위 → 아래 */
  readonly layers?: readonly WallLayer[];
  /** 문·창 유형: 어느 패밀리의 유형인가, 유형 파라미터 값(없는 것은 패밀리의 값) */
  readonly family?: GlobalId;
  readonly values?: FamilyValues;
  /** 파라미터 레지스트리에 등록된 유형 파라미터 값 */
  readonly params: ParamValues;
  readonly psets?: UserPsets;
}

/**
 * 관계 종류
 * - aggregates: 공간 구조 분해 (프로젝트 → 대지 → 건물 → 레벨). IfcRelAggregates
 * - contains: 요소가 레벨에 속함. IfcRelContainedInSpatialStructure
 * - definesByType: 요소에 유형 지정. IfcRelDefinesByType
 * - joins: 벽과 벽의 접합, 바닥 → 벽의 맞물림(src/model/floorJoin.ts) (명령이 끝날 때 자동으로 맞춘다, src/model/wallJoin.ts). IfcRelConnectsPathElements
 * - hosts: 벽 → 문·창. 벽을 뚫고 채운다. IfcRelVoidsElement + IfcRelFillsElement
 * 이후 단계: voids(자르기)
 */
export type RelationType = 'aggregates' | 'contains' | 'definesByType' | 'joins' | 'hosts';

export const RELATION_IFC_CLASS = {
  aggregates: 'IfcRelAggregates',
  contains: 'IfcRelContainedInSpatialStructure',
  definesByType: 'IfcRelDefinesByType',
  joins: 'IfcRelConnectsPathElements',
  hosts: 'IfcRelFillsElement',
} as const satisfies Record<RelationType, string>;

export interface Relation {
  readonly kind: 'relation';
  readonly id: GlobalId;
  readonly relType: RelationType;
  /** 상위 쪽: 분해되는 공간, 담는 레벨, 지정하는 유형 */
  readonly relating: GlobalId;
  /** 하위 쪽: 하위 공간, 담기는 요소, 유형이 지정되는 요소 */
  readonly related: GlobalId;
}

/**
 * 뷰 (결정사항 2026-12-21 (5)): 프로젝트 문서에 함께 저장하지만 IFC로는 내보내지 않는다 — 참조 평면과 함께 IFC 클래스가 없는 객체.
 * 명령으로만 바꾸고 실행 취소가 된다(카메라 위치는 뷰에 넣지 않음).
 */
/** 뷰에서 숨긴 모서리 하나 (결정사항 2026-12-31 (2)) */
export interface HiddenLine {
  readonly elementId: GlobalId;
  /** 두 점 = 직선, 세 점 = 원호(시작·중간·끝). x, y는 절대 좌표, z는 요소의 기준면에서 */
  readonly pts: readonly Point3[];
}

interface ViewBase {
  readonly kind: 'view';
  readonly id: GlobalId;
  readonly name: string;
  /** 구성 필터: 이 구성만 보인다 (없으면 모두) */
  readonly showParts?: readonly PartRole[];
  /** 필터로 끈 구성을 숨기지 않고 흐리게 */
  readonly dimOthers?: true;
  /** 재료의 색으로 그리기. 없으면 3D 뷰는 색, 도면 뷰는 회색 */
  readonly colored?: boolean;
  /** 모서리 선을 그리지 않는다. 도면 뷰의 잘린 선은 그대로 (결정사항 2026-12-31) */
  readonly hideEdges?: true;
  /** 와이어프레임: 면을 그리지 않고 모서리 선만 (결정사항 2027-01-01) */
  readonly wireframe?: true;
  /** 잘린 면을 재료의 해치 대신 회색으로만 채운다 (평면도·단면도. 결정사항 2027-01-02 (5)) */
  readonly hideHatch?: true;
  /** 태양빛: 'sun' = 명암만, 'shadow' = 명암과 그림자. 없으면 고른 조명 (결정사항 2026-12-31 (3)) */
  readonly shade?: 'sun' | 'shadow';
  /** 태양의 날짜와 시각, 또는 도면에서 쓰는 빛(왼쪽·오른쪽 위 45°, 3D 뷰에는 없다). 없으면 sunOf의 처음 값 */
  readonly sun?: SunTime | 'left' | 'right';
  /** 이 뷰에서 골라 숨긴 모서리들. 지운 요소의 것이 남아 있을 수 있다 (읽는 쪽에서 무시) */
  readonly hiddenLines?: readonly HiddenLine[];
  /** 이 뷰에서 숨긴 요소와 링크. 그사이 지운 것의 id가 남아 있을 수 있다 (읽는 쪽에서 무시) */
  readonly hidden?: readonly GlobalId[];
  /** 축척의 분모 (1:100이면 100). 없으면 100. 치수처럼 출력 mm로 정한 것의 크기를 정한다. 3D 뷰에는 없다 */
  readonly scale?: number;
}

/** 평면도: 레벨에서 절단면 높이로 자르고, 뷰 깊이까지 아래를 본다 (레빗 "뷰 범위"의 절단면·뷰 깊이) */
export interface PlanView extends ViewBase {
  readonly viewType: 'plan';
  readonly levelId: GlobalId;
  /** 절단면 높이 (mm, 레벨에서) */
  readonly cutHeight: number;
  /** 뷰 깊이 (mm, 레벨에서, 절단면보다 낮게. 음수면 레벨 아래까지) */
  readonly viewDepth: number;
}

/** 단면 상자 범위 (절대 좌표 mm) */
export interface ViewBox {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

/** 투시 카메라 (절대 좌표 mm) */
export interface ViewCamera {
  readonly eye: Point3;
  /** 화면 가운데에 오는 점 */
  readonly target: Point3;
  /** 렌즈 (mm, 36 × 24 필름 기준) */
  readonly lens: number;
  /** 수직선 세우기: 올려다봐도 세로선이 모이지 않게 */
  readonly upright?: true;
}

/** 3D 뷰: 단면 상자(없으면 꺼짐), 카메라(있으면 투시 뷰, 없으면 평행 투영) */
export interface View3D extends ViewBase {
  readonly viewType: '3d';
  readonly camera?: ViewCamera;
  readonly sectionBox?: ViewBox;
}

/** 단면도: 단면선 a→b를 화면 오른쪽으로 놓고 그 왼쪽(위에서 볼 때)을 바라본다. 선의 길이만큼, 뷰 깊이까지만 보인다 */
export interface SectionView extends ViewBase {
  readonly viewType: 'section';
  readonly line: readonly [Point2, Point2];
  /** 단면선에서 바라보는 쪽으로 (mm) */
  readonly depth: number;
}

/** 입면도: 바깥에서 angle 방향을 바라본다. 자르지 않고 모델 전체가 보인다 */
export interface ElevationView extends ViewBase {
  readonly viewType: 'elevation';
  /** 바라보는 방향 (도, +X에서 반시계). 90 = 정면도 */
  readonly angle: number;
}

export type View = PlanView | View3D | SectionView | ElevationView;

/**
 * 참조 평면 (레빗 "참조 평면"): 뷰에 그은 선 line을 dir 방향으로 끝없이 민 면. 이름으로 작업면을 고를 때 쓴다.
 * 평면도에서 그으면 dir = [0,0,1](수직면), 입면도·단면도에서 그으면 바라보는 방향(수평·수직·경사면).
 * 뷰처럼 문서에만 저장하고 IFC로는 내보내지 않는다. 좌표는 절대 좌표.
 */
export interface RefPlane {
  readonly kind: 'refPlane';
  readonly id: GlobalId;
  readonly name: string;
  readonly line: readonly [Point3, Point3];
  /** 단위 벡터 */
  readonly dir: Point3;
}

/** 밑그림으로 걸 수 있는 파일 형식 */
export type UnderlayFormat = 'dxf' | 'dwg' | '3dm' | 'ifc' | 'step' | 'pdf' | 'image' | 'mesh' | 'skp' | 'obm';

/**
 * 링크 파일 (레빗 "링크"): 다른 프로그램의 2D·3D 파일을 밑그림으로 놓는다. 보고 스냅하고 선을 따올 뿐 편집하지 않는다.
 * 파일 내용은 문서 밖(첨부 보관함, .obm의 links/)에 두고 fileId(SHA-256)로 가리킨다. IFC로는 내보내지 않는다.
 * 놓는 법: 파일의 base 점을 origin에 두고, unit을 곱하고, upright면 도면(XY)을 세운 뒤 Z축 둘레로 angle만큼 돌린다.
 */
export interface Underlay {
  readonly kind: 'underlay';
  readonly id: GlobalId;
  readonly name: string;
  readonly format: UnderlayFormat;
  readonly fileName: string;
  /** 파일 내용의 SHA-256 (16진수) */
  readonly fileId: string;
  /** 원본의 자리: 프로젝트 폴더에서의 상대 경로 (`/`로 나눔). 폴더가 어디인지는 컴퓨터마다 달라 저장하지 않는다 */
  readonly path?: string;
  /** 파일의 1 단위가 몇 mm인가 */
  readonly unit: number;
  /** 파일 좌표의 기준점 (파일 단위) */
  readonly base: Point3;
  /** 기준점이 놓이는 자리. z는 레벨에서 */
  readonly origin: Point3;
  readonly levelId: GlobalId;
  /** Z축 둘레 회전 (도, 반시계) */
  readonly angle: number;
  /** 도면을 세워 입면으로 (파일의 Y축이 위로) */
  readonly upright?: true;
  /** PDF의 몇 쪽 (없으면 1) */
  readonly page?: number;
  /** 요소 구분 (뷰의 표시 필터). 없으면 필터와 상관없이 늘 보인다 */
  readonly part?: PartRole;
  /** 파일과 다르게 정한 도면층(태그)의 구분 */
  readonly layerParts?: Readonly<Record<string, PartRole>>;
  /** 끈 도면층 */
  readonly hiddenLayers?: readonly string[];
  /** 안 보이게 */
  readonly hidden?: true;
  /** 원래 색으로 (기본은 흐린 회색) */
  readonly colored?: true;
  /** `.obm`만: 이 파일을 다른 파일에서 링크할 때 이 링크도 함께 보인다 (부착). 없으면 여기서만 보인다 (중첩) */
  readonly attach?: true;
  /** 고정: 자리·크기를 바꾸거나 지울 수 없다 */
  readonly pinned?: true;
}

/**
 * 치수가 재는 자리 (결정사항 2026-12-29 (3)). 숫자가 아니라 무엇을 재는지를 저장해 모델이 바뀌면 따라간다.
 * edge의 at = "변 번호/변의 수". point만 움직이지 않는 점 (뷰의 2D 좌표)
 */
export type DimensionRef =
  | { readonly kind: 'wall'; readonly id: GlobalId; readonly at: 'coreCenter' | 'wallCenter' | 'finishExterior' | 'finishInterior' | 'coreExterior' | 'coreInterior' }
  | { readonly kind: 'wallEnd'; readonly id: GlobalId; readonly at: 'a' | 'b' }
  | { readonly kind: 'wallZ'; readonly id: GlobalId; readonly at: 'top' | 'bottom' }
  | { readonly kind: 'opening'; readonly id: GlobalId; readonly at: 'left' | 'right' | 'center' | 'top' | 'bottom' }
  | { readonly kind: 'plate'; readonly id: GlobalId; readonly at: 'top' | 'slabTop' | 'slabBottom' | 'bottom' }
  | { readonly kind: 'edge'; readonly id: GlobalId; readonly at: string }
  | { readonly kind: 'level'; readonly id: GlobalId }
  | { readonly kind: 'refPlane'; readonly id: GlobalId }
  | { readonly kind: 'point'; readonly at: Point2 };

/** 치수: 그은 뷰에만 보이고 IFC로는 내보내지 않는다. 숫자는 저장하지 않고 늘 계산한다 */
export interface Dimension {
  readonly kind: 'dimension';
  readonly id: GlobalId;
  readonly viewId: GlobalId;
  readonly typeId: GlobalId;
  readonly refs: readonly DimensionRef[];
  /** 만들 때의 재는 방향 (뷰의 2D 단위 벡터). 선을 재면 늘 그 선에 수직이고, 이 값은 앞뒤와 점만 잴 때의 방향을 정한다 */
  readonly dir: Point2;
  /** 치수선이 지나는 점 */
  readonly through: Point2;
}

/** 치수 유형: 글꼴과 모양. 크기는 출력 mm */
export interface DimensionType {
  readonly kind: 'dimensionType';
  readonly id: GlobalId;
  readonly name: string;
  /** 글꼴 이름. 없으면 프로그램에 든 프리텐다드 */
  readonly font?: string;
  readonly textSize: number;
  readonly bold?: true;
  /** 글자 폭 비율 */
  readonly widthFactor: number;
  readonly tick: 'slash' | 'dot' | 'arrow';
  /** 소수 자리의 한도 (끝의 0은 뺀다) */
  readonly decimals: number;
  /** 천 단위 쉼표 끄기 */
  readonly comma?: false;
}

/** 층 바닥면적에 넣음 · 뺌 */
export const FLOOR_AREA_CHOICES = ['in', 'out'] as const;
export type FloorAreaChoice = (typeof FLOOR_AREA_CHOICES)[number];

/** 실의 종류. 층 바닥면적에 넣을지는 종류마다의 산입 규칙(`knowledge/areaRules.json`)이 정한다 */
export const ROOM_USES = ['room', 'stair', 'elevator', 'shaft', 'void'] as const;
export type RoomUse = (typeof ROOM_USES)[number];

/** 실 (결정사항 2027-01-01 (6)): 안쪽의 한 점만 저장하고 경계와 면적은 늘 벽과 실 구분선에서 계산한다. 레벨에는 aggregates 관계로 속한다 */
export interface Room {
  readonly kind: 'room';
  readonly ifcClass: 'IfcSpace';
  readonly id: GlobalId;
  readonly name: string;
  readonly description?: string;
  /** 실 번호 (정하지 않으면 없음) */
  readonly number?: string;
  /** 실 안의 한 점. 이름표도 여기 놓인다 */
  readonly at: Point2;
  /** 없으면 보통 실 */
  readonly use?: Exclude<RoomUse, 'room'>;
  /** 건축법의 거실 (거주·집무·작업·집회·오락에 쓰는 방) */
  readonly habitable?: true;
  /** 층 바닥면적에 넣을지 사용자가 정한 것. 없으면 규칙대로. 승강로는 out = 장애인용 */
  readonly floorArea?: FloorAreaChoice;
}

/**
 * 실 구분선의 끝. 벽에 붙은 끝은 벽의 어느 자리인지를 저장해 벽을 따라간다:
 * from 쪽 끝에서 선을 따라 along만큼, 벽 두께의 across(오른쪽 면 0 ~ 왼쪽 면 1) 자리
 */
export type RoomLineEnd =
  | { readonly at: Point2 }
  | { readonly wall: GlobalId; readonly from: 'a' | 'b'; readonly along: number; readonly across: number };

/** 실 구분선: 벽이 없는 곳의 실 경계. 두께가 없고 IFC로는 내보내지 않는다 */
export interface RoomLine {
  readonly kind: 'roomLine';
  readonly id: GlobalId;
  readonly levelId: GlobalId;
  readonly ends: readonly [RoomLineEnd, RoomLineEnd];
}

/** 외벽에서 재는 자리: 구조의 중심선, 벽 전체의 중심선, 안쪽·바깥쪽 마감면 */
export const AREA_BASES = ['core', 'center', 'inside', 'outside'] as const;
export type AreaBasis = (typeof AREA_BASES)[number];
/** 벽 하나에서 재는 선을 옮긴 것. outer = 외기에 면한 곳(바깥으로 +, 또는 기준), inner = 실과 실 사이(벽 선 a→b의 왼쪽으로 +). mm */
export interface AreaShift {
  readonly wall: GlobalId;
  readonly outer?: number | AreaBasis;
  readonly inner?: number;
}
/** 레벨의 법정 면적을 재는 선을 사람이 고친 것. 자동으로 정한 선과의 차이만 둔다 */
export interface AreaLine {
  readonly kind: 'areaLine';
  readonly id: GlobalId;
  readonly levelId: GlobalId;
  readonly shifts?: readonly AreaShift[];
  /** 자동 경계에 더한 조각과 뺀 조각 */
  readonly add?: readonly Profile[];
  readonly cut?: readonly Profile[];
  /** 조각을 정할 때의 자동 경계 (넓이 m², 가운데 점). 달라지면 다시 보라고 알린다 */
  readonly seen?: readonly [number, number, number];
}

export type SpatialEntity = Project | Site | Building | Level;
export type Entity = SpatialEntity | Element | ElementType | Relation | View | RefPlane | Underlay | Material | Finish | Family | CustomPart | Dimension | DimensionType | Room | RoomLine | AreaLine;
export type EntityKind = Entity['kind'];

export interface ModelDoc {
  readonly format: typeof MODEL_FORMAT;
  readonly version: number;
  readonly projectId: GlobalId;
  readonly entities: Readonly<Record<string, Entity>>;
}
