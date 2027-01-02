// 스케치 모드 (익스트루전 작성·편집)
//
// 도구: 수정, 선, 직사각형, 호(시작-끝-반지름), 중심-끝 호, 접선 끝 호, 원, 정다각형, 선 선택, 간격띄우기, 모깎기 호.
// 입력: 마우스(끝점·호 중심 스냅, Ortho 각도 스냅, 정렬 스냅, 스냅 증분) + 숫자 입력(길이 · x,y · @dx,dy · 반지름 · 각도).
// 곡선은 닫힌 루프(loops)와 열린 선(opens) 두 가지. 우클릭·Esc로 끝낸 체인과 선 선택은 열린 선이 되고,
// 끝점이 맞닿으면 자동으로 이어져 닫히면 루프가 된다(레빗과 같은 방식).
// 수정 도구는 선분(변) 단위: 직사각형도 변 하나씩 고르고, 끌어서 밀고 당기면(이웃 선은 늘어남) 지우고 자른다(src/geometry/sketchEdges.ts).
// 상태는 SketchSession(모델 밖, 자체 실행 취소)에 두고, [완료] 때 명령 1회 (결정사항 2026-12-17).
import * as THREE from 'three';
import type { CommandExecutor } from '../../commands/executor';
import { snapDirection, type DirectionSnap } from '../../geometry/directionSnap';
import { lineMeets, nearestOnLine, onLine, snapToLines, type LineSnap, type SnapLine } from '../../geometry/lineSnap';
import { CommandError, type CommandResult } from '../../commands/types';
import { t, tf, type TermKey } from '../../i18n';
import {
  arcCenters,
  bulgeByRadius,
  bulgeTangent,
  centerArc,
  circleLoop,
  deleteVertex,
  endTangent,
  filletAt,
  filletCorner,
  filletRadiusAt,
  type FilletCorner,
  moveVertex,
  offsetCurve,
  offsetLoop,
  circleInfo,
  polygonLoop,
  prepareTwoLineFillet,
  reverseChain,
  samePoint,
} from '../../geometry/sketch2d';
import {
  arcTangentCandidates,
  copyEdges,
  cornerTrim,
  curveEdges,
  deleteEdges,
  edgeJoined,
  edgeNormal,
  edgeSeg,
  findCorner,
  findEdge,
  mapPoints,
  pushEdgeBy,
  transformEdges,
  type CornerError,
  cutBetween,
  splitEdge,
} from '../../geometry/sketchEdges';
import { nearestOnSpline } from '../../geometry/spline';
import { tempDims, type DimLine, type TempDim } from '../../geometry/tempDims';
import type { GlobalId } from '../../model/globalId';
import {
  arcInfo,
  arcMid,
  arcPoints,
  bulgeOf,
  bulgeThrough,
  canCloseLoop,
  MAX_SPLINE_POINTS,
  tessellateChain,
  tessellateLoop,
  loopArea,
  reverseLoop,
  transformPoint,
  withBulge,
  loopToProfile,
  edgePoints,
  expandLoop,
  isLineEdge,
  splineOf,
  withSpline,
  xy,
  type Loop,
  type LoopVertex,
  type PlaneTransform,
} from '../../model/profile';
import { checkPath } from '../../model/forms';
import type { PartRole, Point2, ProfileArc, ProfileSpline, SweepPath } from '../../model/types';
import { SketchSession } from '../tools/sketchSession';
import { fmtS, roundTo } from '../format';
import { boxMatches, BoxSelect } from '../boxSelect';
import { calc, STARTS_NUMBER } from '../calc';
import { lineSnapLabel, parseNumbers, type LabelSpec, type NumberInput, type Overlays } from '../overlays';
import type { Viewport } from '../viewport';
import { addHighlight } from '../highlight';
import {
  clearPending,
  closeChain,
  closeSpline,
  commitSpline,
  EMPTY_SKETCH,
  type PlaneHeight,
  endChain,
  finishCommand,
  hasPending,
  cleanLoop,
  nestLoops,
  replaceOpen,
  withOpens,
  type SketchState,
} from './sketchState';

export type SketchTool =
  | 'modify'
  | 'line'
  | 'rect'
  | 'arc'
  | 'arcCenter'
  | 'arcTangent'
  | 'circle'
  | 'polygon'
  | 'spline'
  | 'pick'
  | 'offset'
  | 'fillet'
  | 'trim'
  | 'split'
  | 'axis';

/** 새 스케치를 열 때 기억해 둘 수 있는 그리기 도구 */
export const DRAW_TOOLS: readonly SketchTool[] = ['line', 'rect', 'arc', 'arcCenter', 'arcTangent', 'circle', 'polygon', 'spline', 'pick'];
/** 그리던 체인을 이어 가는 도구 (서로 바꿔도 체인 유지) */
const CHAIN_TOOLS: readonly SketchTool[] = ['line', 'arc', 'arcTangent', 'spline'];

/** 기존 요소의 모서리 (선 선택용): 평면 변 하나 + 그 변이 있는 높이들 */
export interface PickEdge {
  readonly seg: Loop; // [시작(벌지), 끝]
  readonly zs: readonly number[];
  /** 함께 골라지는 선들 (링크 파일의 원·스플라인: 조각 전체) */
  readonly whole?: readonly Loop[];
}

export interface SketchHost {
  readonly vp: Viewport;
  readonly overlays: Overlays;
  readonly numInput: NumberInput;
  toast(msg: string): void;
  ortho(): boolean;
  snapIncrement(): number;
  /** 다른 요소의 꼭짓점·호 중심 (평면 좌표) */
  elementSnapPoints(): Point2[];
  /** 다른 요소의 모서리 (선 선택) */
  elementEdges(): PickEdge[];
  /** 링크 파일의 선 가운데 마우스에서 px 안에 있는 것 (개수가 많아 매번 근처만 찾는다) */
  nearEdges?(px: number): PickEdge[];
  /** 새 요소의 구성 (열린 뷰의 구성 필터에 보이는 것으로) */
  newPart?(): PartRole | undefined;
  /** 옆에서 보이는 레벨 면 (수직 작업면) */
  levelLines?(): readonly SnapLine[];
  /** 선 선택: 지금 뷰에서 보이는 높이 범위 (평면도의 절단면, 단면 상자). 없으면 전부 */
  visibleZ?(): readonly [number, number] | null;
  /** 선 선택이 작업면 높이를 바꿨을 때 (절대 높이) */
  planeMoved?(z: number): void;
  /** 이동·복사·대칭 도구가 도는 중인가 (임시 치수를 숨긴다) */
  opActive?(): boolean;
  /** 벽 그리기: 스케치에 쌓지 않고, 선이 끝날 때마다 바로 넘긴다 */
  readonly wall?: WallDrawHost;
  /** 리본·속성창·힌트 다시 그리기 */
  changed(): void;
}

export interface WallDrawHost {
  /** 다 그린 선들 (변마다 하나, 바깥이 왼쪽). 닫힌 선은 시계 방향으로 맞춘다 = 바깥이 밖 */
  draw(edges: Loop[]): void;
  /** 그리는 중인 선들 */
  preview(edges: Loop[]): void;
  /** 그리던 것이 없을 때의 실행 취소·다시 실행 = 모델 */
  undo(): void;
  redo(): void;
  flip(): void;
  exit(): void;
}

export interface SketchOptions {
  sides: number;
  offset: number;
  /** 간격띄우기: 원래 선을 두고 복사 (끄면 그 선을 옮긴다) */
  offsetCopy: boolean;
  fillet: number;
  /** 선 선택: 첫 선의 높이로 작업면을 옮긴다 (끄면 지금 작업면에 내려 그린다) */
  pickHeight: boolean;
  /** 선 분할: 두 점 사이를 없앤다 (레빗 "내부 세그먼트 삭제") */
  splitInner: boolean;
}

export interface SketchSetup {
  readonly levelId: GlobalId;
  readonly levelName: string;
  readonly elevation: number;
  readonly typeId?: GlobalId;
  readonly tool: SketchTool;
  readonly height: number;
  readonly baseOffset: number;
  /** 스케치 편집이면 대상 요소와 그 프로파일 (인플레이스 형상 편집이면 id = 형상 id) */
  readonly editing?: { readonly id: GlobalId; readonly name: string; readonly loop: Loop; readonly holes?: readonly Loop[] };
  /** 모델 인플레이스의 형상 스케치: [완료]는 명령을 실행하지 않고 프로파일만 돌려준다(collectProfiles) */
  readonly form?: FormSketchInfo;
  /** 바닥의 경계: [완료]가 바닥을 만든다 */
  readonly floor?: { typeId(): GlobalId; readonly ceiling?: boolean; readonly face?: boolean; /** 노출 측면을 켰을 때 맨 위 재료의 경계 */ readonly top?: boolean };
  /** 처음부터 들어 있는 선 (스윕 경로 편집, 회전축) */
  readonly initial?: Partial<SketchState>;
}

/** 스케치의 종류: (인플레이스 형상) 익스트루전 단면, 회전 단면 + 축, 스윕 경로, 스윕 단면, (벽) 프로파일, 대지경계선 */
export type FormSketchKind = 'extrude' | 'revolve' | 'path' | 'profile' | 'wall' | 'lot' | 'area';
export interface FormSketchInfo {
  readonly void: boolean;
  readonly kind: FormSketchKind;
  /** 스윕의 끝 단면 */
  readonly end?: boolean;
  /** 수평 작업면이 아니면 true (속성창 표시용) */
  readonly vertical?: boolean;
  /** 작업면 이름 (참조 평면·면 선택 등, 속성창 표시용) */
  readonly planeName?: string;
}

/** 스케치 [완료]로 얻은 프로파일 (명령 인자와 같은 모양) */
export interface CollectedProfile {
  readonly profile: Point2[];
  readonly arcs?: ProfileArc[];
  readonly splines?: ProfileSpline[];
  readonly holes?: { profile: Point2[]; arcs?: ProfileArc[]; splines?: ProfileSpline[] }[];
}

/** 곡선 참조: 닫힌 루프 또는 열린 선 */
export interface CurveRef {
  readonly set: 'loops' | 'opens';
  readonly i: number;
}
interface VertexHit extends CurveRef {
  readonly vi: number;
  /** 스플라인이 지나는 점: vi에서 나가는 스플라인의 몇 번째 점인가 */
  readonly si?: number;
}
const sameEdge = (a: EdgeHit, b: EdgeHit): boolean => sameRef(a, b) && a.ei === b.ei;

export interface EdgeHit extends CurveRef {
  readonly ei: number;
}
/** 모깎기 호·코너 자르기에서 고른 선 (클릭 위치는 자를 때 남길 쪽) */
type TwoLinePick = EdgeHit & { readonly click: Point2 | null };
/** 두 선을 한 모서리로 만든 결과 */
interface TwoLineCorner {
  readonly chain: Loop;
  /** 두 선이 만나는 꼭짓점 */
  readonly vi: number;
  readonly closed: boolean;
  /** 자르기·늘이기로 이었나 (false = 원래 이웃한 두 변) */
  readonly joined: boolean;
  replace(pts: Loop): SketchState;
}

/** 선 선택으로 잡은 모서리와 그 실제 높이 (작업면에 내린 선을 잡았으면 null) */
interface PickHit {
  readonly seg: Loop;
  readonly whole?: readonly Loop[];
  readonly z: number | null;
}

/** 자동 저장하는 스케치 상태 */
export interface SketchDraft {
  readonly state: SketchState;
  readonly tool: SketchTool;
  readonly height: number;
  readonly baseOffset: number;
  readonly elevation: number;
  readonly angles: { readonly start: number; readonly end: number };
}

type ScreenXY = { x: number; y: number };

/** 선 분할에서 끊을 자리: 변과 그 위의 점, 붙은 스냅 */
interface SplitPoint extends EdgeHit {
  readonly p: Point2;
  readonly snap: 'snap.end' | 'snap.cross' | 'snap.mid' | 'snap.near';
}

interface Preview {
  p: Point2;
  snap: boolean;
  guide: { a: Point2; ang: number } | null;
  align: Point2 | null;
  /** 선에 붙은 스냅 (직각·근처점) */
  line: LineSnap | null;
  /** 주변 선과 평행·직각으로 맞춘 방향 */
  dir: DirectionSnap | null;
  /** 호의 중심에 붙었다 */
  readonly center?: boolean;
}

const SK_COLOR = 0xc800c8;
const BLUE = 0x1f6fd1;
const ORANGE = 0xf08c00;
const AXIS_COLOR = 0x2f9e44;
const ORTHO_TOL = (3 * Math.PI) / 180;
const TAU = Math.PI * 2;
const normPi = (a: number) => ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;

/** 스케치 안 단계 이름 (세션 실행 취소용) */
type StepKey =
  | 'sketch.step.spline'
  | 'sketch.step.point'
  | 'sketch.step.cancelInput'
  | 'sketch.step.endChain'
  | 'sketch.step.close'
  | 'sketch.step.loop'
  | 'sketch.step.vertex'
  | 'sketch.step.delete'
  | 'sketch.step.clear'
  | 'sketch.step.offset'
  | 'sketch.step.dim'
  | 'sketch.step.fillet'
  | 'sketch.step.trim'
  | 'sketch.step.split'
  | 'sketch.step.cut'
  | 'sketch.step.arc'
  | 'sketch.step.pick'
  | 'sketch.step.move'
  | 'sketch.step.copy'
  | 'sketch.step.mirror'
  | 'sketch.step.rotate'
  | 'sketch.step.scale'
  | 'sketch.step.push'
  | 'sketch.step.axis';

const ERROR_TERMS: Record<string, TermKey> = {
  'sketch.noLoop': 'sketch.error.noLoop',
  'sketch.openLines': 'sketch.error.openLines',
  'sketch.height': 'sketch.error.height',
  'sketch.editLoops': 'sketch.error.editLoops',
  'sketch.zeroArea': 'sketch.error.zeroArea',
  'sketch.selfIntersect': 'sketch.error.selfIntersect',
  'sketch.loopsTouch': 'sketch.error.loopsTouch',
};

const FILLET_ERRORS: Record<string, TermKey> = {
  tooLarge: 'sketch.msg.filletTooLarge',
  notLines: 'sketch.msg.filletNotLines',
  straight: 'sketch.msg.filletStraight',
  overlap: 'sketch.msg.filletOverlap',
  radius: 'sketch.msg.positive',
  endpoint: 'sketch.msg.filletEndpoint',
  parallel: 'sketch.msg.filletParallel',
  notEnds: 'sketch.msg.filletNotEnds',
  flipped: 'sketch.msg.filletFlipped',
};

const CORNER_ERRORS: Record<CornerError, TermKey> = {
  notLines: 'sketch.msg.filletNotLines',
  parallel: 'sketch.msg.filletParallel',
  flipped: 'sketch.msg.filletFlipped',
  already: 'sketch.msg.trimAlready',
};

const curvePts = (s: SketchState, r: CurveRef): Loop => (r.set === 'loops' ? s.loops[r.i]! : s.opens[r.i]!);
/** 고른 꼭짓점(또는 스플라인의 점)의 자리 */
const vertexAt = (pts: Loop, h: { readonly vi: number; readonly si?: number }): Point2 => (h.si === undefined ? xy(pts[h.vi]!) : splineOf(pts[h.vi]!)!.points[h.si]!);
/** 스플라인의 점들을 바꾼 곡선 */
const withPoints = (pts: Loop, vi: number, f: (p: readonly Point2[]) => readonly Point2[]): Loop => pts.map((v, i) => (i === vi ? withSpline(xy(v), { ...splineOf(v)!, points: f(splineOf(v)!.points) }) : v));
const sameRef = (a: CurveRef | null | undefined, b: CurveRef | null | undefined) => !!a && !!b && a.set === b.set && a.i === b.i;

/** 곡선 하나를 바꾼 상태. 열린 선은 다시 잇기까지 한다. next가 null이면 지운다 */
function setCurve(s: SketchState, r: CurveRef, next: Loop | null): SketchState {
  if (r.set === 'opens') return replaceOpen(s, r.i, next);
  return { ...s, loops: next ? s.loops.map((l, i) => (i === r.i ? next : l)) : s.loops.filter((_, i) => i !== r.i) };
}

/** 열린 선의 꼭짓점 삭제: 끝점이면 그 변을 버리고, 가운데면 앞 변이 직선으로 이어짐 */
function deleteOpenVertex(c: Loop, vi: number): LoopVertex[] {
  if (vi === 0) return c.slice(1);
  if (vi === c.length - 1) return [...c.slice(0, -2), xy(c[c.length - 2]!)];
  return c.flatMap((v, i) => (i === vi ? [] : i === vi - 1 ? [xy(v)] : [v]));
}

export class SketchController {
  session: SketchSession<SketchState>;
  private readonly newSession: (initial: SketchState) => SketchSession<SketchState>;
  readonly group = new THREE.Group();
  tool: SketchTool;
  readonly options: SketchOptions;
  height: number;
  baseOffset: number;
  /** 회전 형상의 시작·끝 각도 (도) */
  angles = { start: 0, end: 360 };
  /** 수정 도구: 선택한 꼭짓점 (vi가 null이면 쓰지 않음 — 곡선 선택은 picked) */
  selection: (CurveRef & { vi: number | null; si?: number }) | null = null;
  /** 수정 도구: 선택한 변들 (클릭, Ctrl+클릭 더하기/빼기, 박스, Tab = 이어진 선 모두). 밀기·이동·복사·대칭·삭제 대상 */
  picked: EdgeHit[] = [];
  /** 이동·복사·대칭 미리보기 */
  private ghost: { pts: Loop; closed: boolean }[] | null = null;
  private readonly box: BoxSelect;
  private hoverV: VertexHit | null = null;
  private hoverE: EdgeHit | null = null;
  /** 수정 도구: 마우스를 올린 변 (꼭짓점 위가 아닐 때). chain이면 Tab으로 이어진 선 전체 */
  private hoverEdge: { e: EdgeHit; chain: boolean } | null = null;
  /** 변 끌기(밀고 당기기) 중: 놓을 때 세션 1단계 */
  private edgeDrag: {
    e: EdgeHit;
    x: number;
    y: number;
    moved: boolean;
    grab: Point2;
    /** 이어진 선이 있으면 법선 방향으로만(밀기), 없으면 자유 이동 */
    push: boolean;
    state: SketchState;
    d: number;
    label: { text: string; at: Point2 } | null;
    /** 지금 자리에서는 이어진 선의 길이가 0이 된다. 놓으면 취소 */
    bad: boolean;
  } | null = null;
  /** 간격띄우기: Tab으로 이어진 선 전체 (같은 곡선 위에 있는 동안) */
  private offsetChain: CurveRef | null = null;
  private hoverPick: PickHit | null = null;
  private preview: Preview | null = null;
  /** 간격띄우기·모깎기 미리보기 */
  /** 선 분할: 마우스가 가리키는 끊을 자리 */
  private splitHover: SplitPoint | null = null;
  /** 선 분할(내부 세그먼트 삭제): 먼저 고른 자리 */
  private splitFirst: SplitPoint | null = null;
  private toolPreview: { pts: Loop; closed: boolean; hl: CurveRef | null } | null = null;
  private toolKey = '';
  /** 모깎기 호·코너 자르기: 첫 번째로 고른 선 */
  private filletFirst: TwoLinePick | null = null;
  /** 모깎기 호: 두 선을 고른 뒤 반지름 조정 단계 */
  private filletPair: { base: TwoLineCorner; corner: FilletCorner; R: number } | null = null;
  private filletLabel: { text: string; at: Point2 } | null = null;
  /** 시작-끝-반지름 호 세 번째 점: 이어진 선에 접하는 호로 스냅됨 */
  private arcSnap: { b: number; at: 'start' | 'end' | 'both' } | null = null;
  /** 중심-끝 호: 커서를 따라 쌓은 중심각 */
  private sweep = { acc: 0, last: 0 };
  /** 꼭짓점 드래그 중의 임시 상태 (놓을 때 세션 1단계) */
  private drag: (VertexHit & { x: number; y: number; moved: boolean; state: SketchState }) | null = null;
  private _setup: SketchSetup;
  /** 처음 작업면 높이 = 익스트루전 시작의 기준 */
  private readonly baseZ: number;
  private lastMouse = { x: 200, y: 200 };

  constructor(
    private readonly host: SketchHost,
    private readonly executor: CommandExecutor,
    setup: SketchSetup,
    options: SketchOptions,
  ) {
    this._setup = setup;
    this.baseZ = setup.elevation;
    this.options = options;
    this.tool = setup.editing || setup.initial?.opens?.length || setup.initial?.loops?.length ? 'modify' : setup.tool === 'axis' ? 'axis' : DRAW_TOOLS.includes(setup.tool) && (setup.tool !== 'spline' || this.canSpline) ? setup.tool : 'rect';
    this.height = setup.height;
    this.baseOffset = setup.baseOffset;
    const initial: SketchState = setup.editing ? { ...EMPTY_SKETCH, loops: [setup.editing.loop, ...(setup.editing.holes ?? [])], ...setup.initial } : { ...EMPTY_SKETCH, ...setup.initial };
    this.newSession = (from) => new SketchSession(from, {
      toCommand: (s) =>
        finishCommand(s, {
          levelId: this._setup.levelId,
          typeId: setup.typeId,
          editingId: setup.editing?.id ?? null,
          height: this.height,
          baseOffset: this.baseOffset,
          part: host.newPart?.(),
          floor: setup.floor?.typeId(),
          ceiling: setup.floor?.ceiling,
          top: setup.floor?.top,
        }),
    });
    this.session = this.newSession(initial);
    this.group.renderOrder = 10;
    host.vp.scene.add(this.group);
    this.box = new BoxSelect(host.vp);
    this.redraw();
  }

  /** 스플라인을 쓸 수 있는 스케치: 모델 인플레이스 형상의 단면 (결정사항 2026-12-28 (11)) */
  get canSpline(): boolean {
    return !!this._setup.form && this._setup.form.kind !== 'path' && this._setup.form.kind !== 'wall' && this._setup.form.kind !== 'lot' && this._setup.form.kind !== 'area';
  }
  /** 벽을 그리는 중인가 */
  get isWall(): boolean {
    return !!this.host.wall;
  }
  get editingId(): GlobalId | null {
    return this.setup.editing?.id ?? null;
  }
  get z(): number {
    return this._setup.elevation;
  }

  get setup(): SketchSetup {
    return this._setup;
  }

  /** 자동 저장에서 되살린 그리던 상태. 실행 취소하면 스케치를 열었을 때로 */
  restore(d: SketchDraft): void {
    this._setup = { ...this._setup, elevation: d.elevation };
    this.height = d.height;
    this.baseOffset = d.baseOffset;
    this.angles = { ...d.angles };
    this.session.apply(t('recover.step'), d.state);
    this.tool = d.tool;
    this.redraw();
  }
  get draft(): SketchDraft {
    return { state: this.session.state, tool: this.tool, height: this.height, baseOffset: this.baseOffset, elevation: this.z, angles: { ...this.angles } };
  }

  /** 작업 기준면(레벨) 바꾸기. 새 스케치에서만 — 편집 중엔 요소의 레벨을 따른다. 그린 선은 평면 좌표 그대로 옮겨 간다 */
  setWorkLevel(level: { readonly id: GlobalId; readonly name: string; readonly elevation: number }): boolean {
    if (this._setup.editing) return false;
    this._setup = { ...this._setup, levelId: level.id, levelName: level.name, elevation: level.elevation };
    this.redraw();
    return true;
  }
  /** 인플레이스 형상: 수평 작업면의 높이만 바꾼다 */
  setElevation(z: number): void {
    this._setup = { ...this._setup, elevation: z };
    this.redraw();
  }
  /** 선 선택의 높이 옵션을 쓸 수 있는 스케치: 수평 작업면에 그리는 새 인플레이스 형상과 경로 */
  get canPickHeight(): boolean {
    const f = this._setup.form;
    return !!f && f.kind !== 'lot' && f.kind !== 'area' && !f.vertical && !this._setup.editing;
  }
  /** 다음에 고르는 선이 작업면을 옮기나: 옵션이 켜져 있고 아직 그린 선이 없을 때 (회전축은 작업면을 따라간다) */
  get pickLifts(): boolean {
    const s = this.session.state;
    return this.canPickHeight && this.options.pickHeight && !s.loops.length && !s.opens.length && !hasPending(s);
  }
  private setPlane(h: PlaneHeight): void {
    this._setup = { ...this._setup, elevation: h.z };
    this.baseOffset = h.baseOffset;
    this.host.planeMoved?.(h.z);
  }
  /** 실행 취소·다시 실행: 선 선택이 옮긴 작업면도 되돌린다 */
  private followLift(before: SketchState): void {
    const now = this.session.state;
    if (now.lift === before.lift) return;
    if (now.lift) this.setPlane(now.lift.to);
    else if (before.lift) this.setPlane(before.lift.from);
  }

  /** 화면에 보이는 상태 (드래그 중이면 임시 상태) */
  get state(): SketchState {
    return this.drag?.state ?? this.edgeDrag?.state ?? this.session.state;
  }

  dispose(): void {
    this.host.numInput.close();
    this.clearGroup();
    this.host.vp.scene.remove(this.group);
    this.host.overlays.clear();
    this.host.vp.requestRender();
  }

  // ───────── 상태 바꾸기 ─────────
  /** 벽 그리기: 다 그린 선을 넘기고 스케치를 비운다 */
  private flushWalls(): void {
    const w = this.host.wall;
    const s = this.session.state;
    if (!w || !(s.loops.length || s.opens.length)) return;
    const edges = [...s.loops.flatMap(outwardEdges), ...s.opens.flatMap((c) => chainEdges(c, false))];
    this.session = this.newSession({ ...s, loops: [], opens: [] });
    w.draw(edges);
  }

  /** 벽 미리보기: 그린 체인 + 마우스까지의 선 */
  private wallEdges(): Loop[] {
    const s = this.state;
    const p = this.preview?.p;
    const chain = chainEdges(s.chain, false);
    if (!p) return chain;
    const last = s.chain.length ? xy(s.chain[s.chain.length - 1]!) : null;
    const seg = (b: number, e: Point2): Loop[] => (samePoint(last!, e) ? [] : [[withBulge(last!, b), e]]);
    switch (this.tool) {
      case 'line':
        return last ? [...chain, ...seg(0, p)] : chain;
      case 'arc':
        return last && s.arcEnd ? [...chain, ...seg(this.arcSnap?.b ?? bulgeThrough(last, s.arcEnd, p), s.arcEnd)] : chain;
      case 'arcTangent':
        return last && s.chain.length >= 2 && !samePoint(last, p) ? [...chain, ...seg(bulgeTangent(last, endTangent(s.chain)!, p), p)] : chain;
      case 'arcCenter':
        return s.center && s.arcStart && Math.abs(this.sweep.acc) > 1e-3 ? chainEdges(centerArc(s.center, s.arcStart, this.sweep.acc), false) : [];
      case 'rect': {
        const a = s.rectStart;
        return a && Math.abs(p[0] - a[0]) > 0.01 && Math.abs(p[1] - a[1]) > 0.01 ? outwardEdges([[a[0], a[1]], [p[0], a[1]], [p[0], p[1]], [a[0], p[1]]]) : [];
      }
      case 'circle':
      case 'polygon': {
        const c = s.center;
        const r = c ? Math.hypot(p[0] - c[0], p[1] - c[1]) : 0;
        if (!c || r < 0.5) return [];
        const ang = Math.atan2(p[1] - c[1], p[0] - c[0]);
        return outwardEdges(this.tool === 'circle' ? circleLoop(c, r, ang) : polygonLoop(c, r, this.options.sides, ang));
      }
      case 'pick':
        return this.hoverPick ? (this.hoverPick.whole ?? [this.hoverPick.seg]).flatMap((c) => chainEdges(c, false)) : [];
      default:
        return chain;
    }
  }

  private apply(label: StepKey, next: SketchState, repick: [Point2, Point2][] = []): void {
    this.session.apply(t(label), next);
    this.flushWalls();
    // 곡선·변 번호가 바뀔 수 있으므로 (열린 선 잇기 등) 다시 찾는다 — 밀기 뒤에도 그 선이 선택된 채로
    this.picked = repick.map(([a, b]) => findEdge(next, a, b)).filter((e): e is EdgeHit => !!e);
    this.redraw();
    this.host.changed();
  }

  private resetHover(): void {
    this.hoverV = null;
    this.hoverE = null;
    this.hoverEdge = null;
    this.hoverPick = null;
    this.toolPreview = null;
    this.toolKey = '';
    this.splitHover = null;
  }

  undo(): void {
    if (this.drag || this.edgeDrag) return;
    const before = this.session.state;
    if (!this.session.canUndo && this.host.wall) return this.host.wall.undo();
    if (!this.session.undo()) {
      this.host.toast(t('sketch.msg.nothingToUndo'));
      return;
    }
    this.followLift(before);
    this.resetHover();
    this.selection = null;
    this.picked = [];
    this.filletFirst = null;
    this.filletPair = null;
    this.splitFirst = null;
    this.redraw();
    this.host.changed();
  }

  redo(): void {
    const before = this.session.state;
    if (!this.session.canRedo && this.host.wall) return this.host.wall.redo();
    if (this.drag || this.edgeDrag || !this.session.redo()) return;
    this.followLift(before);
    this.resetHover();
    this.selection = null;
    this.picked = [];
    this.filletFirst = null;
    this.filletPair = null;
    this.splitFirst = null;
    this.redraw();
    this.host.changed();
  }

  clearAll(): void {
    this.selection = null;
    this.picked = [];
    this.filletFirst = null;
    this.filletPair = null;
    this.splitFirst = null;
    this.apply('sketch.step.clear', { ...EMPTY_SKETCH, lift: this.session.state.lift });
  }

  setTool(tool: SketchTool): void {
    if (tool === 'spline' && !this.canSpline) return this.host.toast(t('sketch.msg.splineOnly'));
    // 선·호·접선 끝 호끼리 바꾸면 체인을 이어 그리고, 다른 도구로 가면 그린 선은 열린 선으로 남긴다
    const keep = CHAIN_TOOLS.includes(tool) && CHAIN_TOOLS.includes(this.tool);
    this.tool = tool;
    this.selection = null;
    this.picked = [];
    this.filletFirst = null;
    this.filletPair = null;
    this.splitFirst = null;
    this.preview = null;
    this.resetHover();
    const s = this.session.state;
    if (hasPending(s)) {
      if (keep) {
        if (s.spline.length) this.session.apply(t('sketch.step.spline'), commitSpline(s));
        else if (s.rectStart || s.arcEnd || s.center || s.arcStart) this.session.apply(t('sketch.step.cancelInput'), clearPending(s, true));
      } else this.session.apply(t(s.chain.length >= 2 || s.spline.length ? 'sketch.step.endChain' : 'sketch.step.cancelInput'), endChain(s));
      this.flushWalls();
    }
    this.redraw();
    this.host.changed();
  }

  /** 닫힌 선들을 한 번에 넣는다 (벽 바깥선으로 바닥 경계) */
  addLoops(loops: readonly Loop[]): void {
    const s = endChain(this.session.state);
    this.apply('sketch.step.loop', { ...s, loops: [...s.loops, ...loops] });
    this.redraw();
    this.host.changed();
  }

  /** 우클릭: 그리던 선을 끝낸다 (그린 선은 열린 선으로 남음). 하던 것이 없으면 false */
  rightClick(): boolean {
    const before = this.session.state;
    const held = !!(this.filletPair || this.filletFirst || this.splitFirst);
    this.host.numInput.close();
    const s = this.session.state;
    if (s.rectStart || s.arcEnd || s.center || s.arcStart || s.axisStart) {
      // 진행 중인 직사각형·호·원 입력은 취소, 체인이 있으면 체인도 끝냄
      this.apply('sketch.step.cancelInput', s.chain.length ? endChain(s) : clearPending(s, true));
    } else if (s.chain.length) {
      const drawn = s.chain.length >= 2 || s.spline.length > 0;
      this.apply(drawn ? 'sketch.step.endChain' : 'sketch.step.cancelInput', endChain(s));
      if (drawn && !this.host.wall) this.host.toast(t('sketch.msg.chainEnded'));
    } else if (this.filletPair) {
      this.filletPair = null; // 반지름 조정 취소 (두 선 다시 고르기)
      this.filletLabel = null;
      this.toolPreview = null;
    } else if (this.filletFirst) {
      this.filletFirst = null;
    } else if (this.splitFirst) {
      this.splitFirst = null;
    }
    this.preview = null;
    this.redraw();
    return held || this.session.state !== before;
  }

  /** [완료] */
  finish(): CommandResult<unknown> {
    const r = this.session.finish(this.executor);
    if (!r.ok) this.reportError(r.reason === 'rejected' ? r.code : '');
    return r;
  }

  /**
   * 인플레이스 형상 스케치의 [완료]: 모델은 바꾸지 않고 바깥 경계마다 프로파일(구멍 포함)을 돌려준다.
   * 형상 편집 중이면 바깥 경계가 하나여야 한다. 실패하면 알리고 null(스케치는 열린 채)
   */
  collectProfiles(): CollectedProfile[] | null {
    try {
      const call = finishCommand(this.session.state, {
        levelId: this._setup.levelId,
        editingId: this._setup.editing?.id ?? null,
        height: 1, // 프로파일만 쓴다 (형상의 시작·끝은 아래로 압출이면 음수 높이일 수 있음)
        baseOffset: this.baseOffset,
      });
      const a = call.args as { profiles?: CollectedProfile[] } & CollectedProfile;
      return a.profiles ?? [{ profile: a.profile, ...(a.arcs ? { arcs: a.arcs } : {}), ...(a.splines ? { splines: a.splines } : {}), ...(a.holes?.length ? { holes: a.holes } : {}) }];
    } catch (e) {
      if (e instanceof CommandError) {
        this.reportError(e.code);
        return null;
      }
      throw e;
    }
  }

  /** 닫힌 선들을 잘게 나눈 점으로. 서로 닿거나 겹쳐도 된다 (면적 경계) */
  collectLoops(): Point2[][] | null {
    const now = this.session.state;
    const s = canCloseLoop(now.chain) && !now.opens.length ? closeChain(now) : endChain(now);
    try {
      if (s.opens.length) throw new CommandError('sketch.openLines', '닫히지 않은 선');
      if (!s.loops.length) throw new CommandError('sketch.noLoop', '닫힌 선이 없음');
      return s.loops.map((l) => tessellateLoop(cleanLoop(l)));
    } catch (e) {
      if (!(e instanceof CommandError)) throw e;
      this.reportError(e.code);
      return null;
    }
  }

  /** 이어진 선이 딱 하나인가 (3D 경로로 가져갈 수 있는가) */
  singlePath(): boolean {
    const s = endChain(this.session.state);
    return s.opens.length + s.loops.length === 1;
  }

  /** 스윕 경로 스케치의 [완료]: 이어진 선 하나(열린 선 또는 닫힌 루프) */
  collectPath(): SweepPath | null {
    const s = endChain(this.session.state);
    const n = s.opens.length + s.loops.length;
    if (n !== 1) {
      this.host.toast(n ? tf('sketch.error.onePath', { n }) : t('sketch.error.noPath'));
      return null;
    }
    const closed = s.loops.length === 1;
    const { outer, arcs } = loopToProfile(closed ? s.loops[0]! : s.opens[0]!);
    const path: SweepPath = { points: outer, ...(arcs ? { arcs } : {}), ...(closed ? { closed: true as const } : {}) };
    if (checkPath(path)) {
      this.host.toast(t('sketch.error.invalid'));
      return null;
    }
    return path;
  }

  private reportError(code: string): void {
    const key = ERROR_TERMS[code];
    if (key === 'sketch.error.editLoops') this.host.toast(tf(key, { n: this.countLoops() }));
    else if (key === 'sketch.error.openLines') this.host.toast(tf(key, { n: endChain(this.session.state).opens.length }));
    else this.host.toast(key ? t(key) : t('sketch.error.invalid'));
  }

  /** 바깥 경계 개수 (안쪽 루프는 구멍이라 세지 않음) */
  private countLoops(): number {
    const s = this.session.state;
    const { chain } = commitSpline(s);
    const loops = canCloseLoop(chain) ? [...s.loops, chain] : s.loops;
    try {
      return nestLoops(loops.map(cleanLoop)).length;
    } catch {
      return loops.length;
    }
  }

  // ───────── 스냅 ─────────
  private lastChainPoint(): Point2 | null {
    const { chain: c, spline } = this.state;
    if (spline.length) return spline[spline.length - 1]!;
    return c.length ? xy(c[c.length - 1]!) : null;
  }

  private anchor(): Point2 | null {
    const s = this.state;
    switch (this.tool) {
      case 'line':
      case 'arcTangent':
      case 'spline':
        return this.lastChainPoint();
      case 'arc':
        return s.arcEnd ?? this.lastChainPoint();
      case 'rect':
        return s.rectStart;
      case 'circle':
      case 'polygon':
      case 'arcCenter':
        return s.center;
      case 'axis':
        return s.axisStart;
      default:
        return null;
    }
  }

  private lineLike(): boolean {
    const t0 = this.tool;
    return t0 === 'line' || t0 === 'axis' || t0 === 'circle' || t0 === 'polygon' || t0 === 'arcCenter' || (t0 === 'arc' && !this.state.arcEnd);
  }

  /** 끝점 스냅 후보. except = 끌고 있는 꼭짓점 (드래그 전 상태에서 그 점만 뺀다) */
  private snapPoints(except?: VertexHit): Point2[] {
    const s = except ? this.session.state : this.state;
    const out: Point2[] = [];
    const add = (set: 'loops' | 'opens', list: readonly Loop[]) =>
      list.forEach((l, i) => {
        const own = !!except && except.set === set && except.i === i;
        out.push(...l.filter((_, vi) => !(own && vi === except!.vi && except!.si === undefined)).map(xy));
        l.forEach((v, vi) => out.push(...(splineOf(v)?.points ?? []).filter((_, si) => !(own && vi === except!.vi && si === except!.si))));
        if (!own) out.push(...arcCenters(set === 'loops' ? l : [...l.slice(0, -1), xy(l[l.length - 1]!)]));
      });
    add('loops', s.loops);
    add('opens', s.opens);
    out.push(...s.chain.flatMap((v) => [xy(v), ...(splineOf(v)?.points ?? [])]), ...s.spline);
    for (const q of [s.rectStart, s.arcEnd, s.center, s.arcStart, s.axisStart, ...(s.axis ?? [])]) if (q) out.push(q);
    out.push(...this.externalSnapPoints());
    return out;
  }

  /** 스케치 밖의 스냅 점 (작업면 좌표) */
  externalSnapPoints(): Point2[] {
    const near = (this.host.nearEdges?.(12) ?? []).flatMap((e) => [xy(e.seg[0]!), xy(e.seg[1]!), ...arcCenters([e.seg[0]!, xy(e.seg[1]!)])]);
    return [...this.host.elementSnapPoints(), ...near];
  }

  /** 스냅이 걸린 선을 연하게 강조 (레벨 면은 점선으로 끝까지) */
  private snapHighlight(l: SnapLine): void {
    const [a, b] = [l.seg[0]!, l.seg[1]!];
    if (l.infinite) return this.line([[-1e5, a[1]], [1e5, a[1]]], { color: BLUE, dashed: true, opacity: 0.45 });
    addHighlight(this.group, [xy(a), ...(bulgeOf(a) ? arcPoints(a, b, bulgeOf(a)) : []), xy(b)], this.z, 'hover', this.host.vp);
  }

  private edgeCache: { t: number; edges: PickEdge[] } | null = null;

  /** 선 스냅 대상: 그린 선, 그리는 중인 선(마지막 변 빼고), 회전축, 작업면에 놓여 보이는 모델 모서리, 레벨 면 */
  private snapLines(m: { x: number; y: number }, except?: (a: Point2, b: Point2) => boolean): SnapLine[] {
    const s = except ? this.session.state : this.state;
    const out: SnapLine[] = [];
    const add = (l: Loop, closed: boolean, upTo = l.length) => {
      for (let i = 0; i < (closed ? l.length : upTo - 1); i++) {
        const [a, b] = [l[i]!, xy(l[(i + 1) % l.length]!)];
        if (except?.(xy(a), b)) continue;
        // 스플라인은 푼 호마다
        const run = expandLoop([a, b], false);
        const part = splineOf(a) ? { part: true as const } : {};
        for (let k = 0; k < run.length - 1; k++) out.push({ seg: [run[k]!, xy(run[k + 1]!)], ...part });
      }
    };
    for (const l of s.loops) add(l, true);
    for (const l of s.opens) add(l, false);
    add(s.chain, false, s.chain.length - 1);
    if (s.axis) out.push({ seg: [...s.axis] });
    out.push(...this.outerLines());
    const z = this.z;
    // 화면에서 마우스와 멀리 떨어진 직선은 미리 뺀다
    return out.filter((l) => {
      if (l.infinite || bulgeOf(l.seg[0]!)) return true;
      const [a, b] = [l.seg[0]!, l.seg[1]!].map((p) => this.host.vp.toScreen(p[0], p[1], z)) as [ScreenXY, ScreenXY];
      return m.x > Math.min(a.x, b.x) - 9 && m.x < Math.max(a.x, b.x) + 9 && m.y > Math.min(a.y, b.y) - 9 && m.y < Math.max(a.y, b.y) + 9;
    });
  }

  /** 방향 스냅의 기준: 마우스나 앞 점에서 화면으로 250 px 안의 직선, 가까운 것부터 열 개 */
  private directionLines(m: ScreenXY, a: Point2): SnapLine[] {
    const s = this.state;
    const segs: SnapLine[] = [];
    const add = (l: Loop, closed: boolean) => {
      for (let i = 0; i < (closed ? l.length : l.length - 1); i++) if (isLineEdge(l[i]!)) segs.push({ seg: [l[i]!, xy(l[(i + 1) % l.length]!)] });
    };
    for (const l of s.loops) add(l, true);
    for (const l of [...s.opens, s.chain]) add(l, false);
    if (s.axis) segs.push({ seg: [...s.axis] });
    segs.push(...this.outerLines().filter((l) => !l.infinite && !bulgeOf(l.seg[0]!)));
    const from = this.host.vp.toScreen(a[0], a[1], this.z);
    return segs
      .map((l) => {
        const pts = [xy(l.seg[0]!), xy(l.seg[1]!)];
        return { l, d: Math.min(this.screenDist(m, pts, this.z), this.screenDist(from, pts, this.z)) };
      })
      .filter((x) => x.d < 250)
      .sort((x, y) => x.d - y.d)
      .slice(0, 10)
      .map((x) => x.l);
  }

  /** 스케치 밖의 선: 작업면에 놓여 보이는 모델 모서리, 옆에서 본 레벨 면 */
  private outerLines(): SnapLine[] {
    const out: SnapLine[] = [];
    // 모델 모서리는 움직일 때마다 모으지 않게 잠깐 담아 둔다
    const now = performance.now();
    if (!this.edgeCache || now - this.edgeCache.t > 500) this.edgeCache = { t: now, edges: this.host.elementEdges() };
    const z = this.z;
    for (const e of this.edgeCache.edges) {
      // 높이가 다른 모서리는 이 뷰에서 작업면에 내린 선과 겹쳐 보일 때만 (평면도)
      const seen = e.zs.some((ez) => {
        if (Math.abs(ez - z) < 0.02) return true;
        const p = e.seg[0]!;
        const [q, r] = [this.host.vp.toScreen(p[0], p[1], ez), this.host.vp.toScreen(p[0], p[1], z)];
        return Math.hypot(q.x - r.x, q.y - r.y) < 2;
      });
      if (seen) out.push({ seg: e.seg });
    }
    for (const e of this.host.nearEdges?.(60) ?? []) out.push({ seg: e.seg });
    out.push(...(this.host.levelLines?.() ?? []));
    return out;
  }

  // ───────── 임시 치수 ─────────
  /** 고른 선 하나의 치수: 길이·반지름, 이어진 선, 옆 선까지의 간격 */
  private dims(): TempDim[] {
    if (this.tool !== 'modify' || this.selection || this.picked.length !== 1 || this.drag || this.edgeDrag?.moved || this.ghost || this.host.opActive?.()) return [];
    const s = this.session.state;
    const others: DimLine[] = [...this.outerLines(), ...(s.axis ? [{ seg: [...s.axis], infinite: true }] : [])];
    return tempDims(s, this.picked[0]!, others);
  }

  private drawDims(labels: LabelSpec[]): void {
    const wpp = this.host.vp.worldPerPixel();
    for (const d of this.dims()) {
      const text = d.kind === 'radius' ? tf('sketch.label.radius', { r: fmtS(d.value) }) : fmtS(d.value);
      // 이름표가 선을 덮으면 그 선을 끌 수 없다: 화면에서 이름표 크기만큼 더 띄운다 (세로선이면 글자 폭만큼)
      let gap = 22;
      if (d.side) {
        const [p, q] = [this.host.vp.toScreen(d.a[0], d.a[1], this.z), this.host.vp.toScreen(d.a[0] + d.side[0] * 50 * wpp, d.a[1] + d.side[1] * 50 * wpp, this.z)];
        const l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        gap = Math.max(gap, 11 + (Math.abs(q.x - p.x) / l) * (8 + text.length * 3.6) + (Math.abs(q.y - p.y) / l) * 10);
      }
      const off = (px: number): Point2 => (d.side ? [d.side[0] * px * wpp, d.side[1] * px * wpp] : [0, 0]);
      const [o, end] = [off(gap), off(gap + 5)];
      const [a, b]: [Point2, Point2] = [[d.a[0] + o[0], d.a[1] + o[1]], [d.b[0] + o[0], d.b[1] + o[1]]];
      const style = { color: BLUE, opacity: 0.55 };
      if (d.kind !== 'radius') {
        this.line([a, b], style);
        if (d.side) for (const p of [d.a, d.b]) this.line([p, [p[0] + end[0], p[1] + end[1]]], style);
        else this.points([a, b], BLUE, 5);
      }
      labels.push({
        text, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, z: this.z,
        edit: { id: `dim-${d.role}`, title: t(`sketch.dim.${d.role}`), run: (at) => this.editDim(d, at) },
      });
    }
  }

  private editDim(d: TempDim, at: { x: number; y: number }): void {
    const size = { width: this.host.vp.width, height: this.host.vp.height };
    const from = this.session.state;
    this.host.numInput.edit(at, size, fmtS(d.value), t(d.kind === 'radius' ? 'sketch.input.radius' : 'sketch.input.dim'), (str) => {
      const v = roundTo(calc(str), 0);
      const e = this.picked[0];
      if (!str.trim() || !e || this.session.state !== from) return;
      if (!Number.isFinite(v)) return this.host.toast(t('sketch.msg.badNumber'));
      if (!(v > 0)) return this.host.toast(t('sketch.msg.positive'));
      if (Math.abs(v - d.value) < 0.005) return;
      const r = d.set(v);
      if (!r) return this.host.toast(t('sketch.msg.dimFail'));
      const next = { ...from, loops: r.loops, opens: r.opens };
      const seg = this.pushedSeg(next, e);
      this.apply('sketch.step.dim', next, seg ? [seg] : []);
    });
  }

  private sketchPoint(ev: PointerEvent | MouseEvent): Preview | null {
    const hit = this.host.vp.planePoint(ev, this.z);
    if (!hit) return null;
    const m = this.host.vp.local(ev);
    const cands = this.snapPoints();
    let p: [number, number] = [hit.x, hit.y];
    let snap = false;
    let best = 11;
    for (const c of cands) {
      const s = this.host.vp.toScreen(c[0], c[1], this.z);
      const d = Math.hypot(s.x - m.x, s.y - m.y);
      if (d < best) {
        best = d;
        p = [c[0], c[1]];
        snap = true;
      }
    }
    let guide: Preview['guide'] = null;
    let align: Point2 | null = null;
    let line: LineSnap | null = null;
    let dir: DirectionSnap | null = null;
    const a = this.anchor();
    const inc = this.host.snapIncrement();
    /** 선 스냅. 호의 볼록한 정도·중심각을 정하는 마지막 점에는 쓰지 않는다 */
    const toLine = (ortho: number | null): boolean => {
      if (this.state.arcEnd || this.state.arcStart) return false;
      line = snapToLines({
        lines: this.snapLines(m),
        mouse: m,
        at: [hit.x, hit.y],
        toScreen: (q) => this.host.vp.toScreen(q[0], q[1], this.z),
        anchor: this.lineLike() ? a : null,
        ortho,
        increment: inc,
        skipAnchorLine: this.tool !== 'arc',
        points: true,
        tangent: this.tool === 'line' || this.tool === 'axis',
      });
      if (line) p = [roundTo(line.p[0], 0), roundTo(line.p[1], 0)];
      return !!line;
    };
    if (!snap) {
      if (!a) {
        if (!toLine(null)) p = [roundTo(p[0], inc), roundTo(p[1], inc)];
      } else if (this.lineLike()) {
        const dx = p[0] - a[0];
        const dy = p[1] - a[1];
        const L = Math.hypot(dx, dy);
        const raw = Math.atan2(dy, dx);
        let ang = raw;
        let snapped = false;
        if (this.host.ortho() !== ev.shiftKey) {
          // Shift = 누르는 동안 반전
          const step = Math.PI / 4;
          const nn = Math.round(raw / step) * step;
          if (Math.abs(raw - nn) < ORTHO_TOL) {
            ang = nn;
            snapped = true;
          }
          // 주변 선과의 평행·직각이 더 가까우면 그쪽으로
          if (this.tool === 'line' || this.tool === 'axis' || this.tool === 'polygon') {
            const last = this.tool === 'line' && this.state.chain.length > 1 ? this.state.chain[this.state.chain.length - 2]! : null;
            const near = snapDirection({ anchor: a, raw, lines: this.directionLines(m, a), tangent: last && bulgeOf(last) ? endTangent(this.state.chain) : null, tol: ORTHO_TOL });
            if (near && (!snapped || near.diff < Math.abs(raw - nn) - 1e-6)) {
              dir = near;
              ang = near.ang;
              snapped = true;
            }
          }
        }
        const len = roundTo(L * Math.cos(raw - ang), inc);
        const isH = snapped && Math.abs(Math.sin(ang)) < 1e-9;
        const isV = snapped && Math.abs(Math.cos(ang)) < 1e-9;
        p = [a[0] + len * Math.cos(ang), a[1] + len * Math.sin(ang)];
        if (isH) p[1] = a[1];
        if (isV) p[0] = a[0];
        if (isH || isV) {
          // 정렬 스냅: 수평/수직 진행 중 다른 점의 X 또는 Y에 맞춤
          const tol = 8 * this.host.vp.worldPerPixel();
          for (const c of cands) {
            if (samePoint(c, a)) continue;
            if (isH && Math.abs(c[0] - p[0]) < tol) {
              p[0] = c[0];
              align = c;
              break;
            }
            if (isV && Math.abs(c[1] - p[1]) < tol) {
              p[1] = c[1];
              align = c;
              break;
            }
          }
        }
        p = [roundTo(p[0], 0), roundTo(p[1], 0)];
        if (snapped) guide = { a, ang };
        if (toLine(snapped ? ang : null)) {
          align = null;
          // Ortho 방향을 벗어난 직각점이면 안내선은 지운다
          if (Math.abs((p[0] - a[0]) * Math.sin(ang) - (p[1] - a[1]) * Math.cos(ang)) > 0.05) guide = dir = null;
        }
      } else if (!toLine(null)) {
        p = [roundTo(a[0] + roundTo(p[0] - a[0], inc), 0), roundTo(a[1] + roundTo(p[1] - a[1], inc), 0)];
      }
    }
    // 호의 중심이면 표시도 그렇게
    const center = snap && this.snapLines(m).some((l) => !!bulgeOf(l.seg[0]!) && !l.part && samePoint(arcInfo(l.seg[0]!, l.seg[1]!, bulgeOf(l.seg[0]!)).center, p));
    return { p, snap, guide, align, line, dir, ...(center ? { center } : {}) };
  }

  // ───────── 점 추가 ─────────
  addPoint(p: Point2): void {
    const s = this.session.state;
    const last = s.chain.length ? s.chain[s.chain.length - 1]! : null;
    switch (this.tool) {
      case 'line': {
        if (canCloseLoop(s.chain) && samePoint(p, s.chain[0]!)) return this.apply('sketch.step.close', closeChain(s));
        if (last && samePoint(p, last)) return;
        return this.apply('sketch.step.point', { ...s, chain: [...s.chain, p] });
      }
      case 'spline': {
        if (!last) return this.apply('sketch.step.point', { ...s, chain: [p] });
        const closing = samePoint(p, s.chain[0]!) ? closeSpline(s) : null;
        if (closing) {
          this.preview = null;
          this.apply('sketch.step.close', closing);
          return this.host.toast(t('sketch.msg.loopClosed'));
        }
        if (samePoint(p, s.spline.at(-1) ?? last)) return;
        if (s.spline.length >= MAX_SPLINE_POINTS) return this.host.toast(tf('sketch.msg.splineMax', { n: MAX_SPLINE_POINTS }));
        return this.apply('sketch.step.point', { ...s, spline: [...s.spline, p] });
      }
      case 'axis': {
        if (!s.axisStart) return this.apply('sketch.step.point', { ...s, axisStart: p });
        if (samePoint(p, s.axisStart)) return;
        this.apply('sketch.step.axis', { ...s, axis: [s.axisStart, p], axisStart: null });
        // 축을 먼저 그린 경우 바로 단면으로
        if (!s.loops.length && !s.opens.length) this.setTool('line');
        return;
      }
      case 'arc': {
        if (!last) return this.apply('sketch.step.point', { ...s, chain: [p] });
        if (!s.arcEnd) {
          if (samePoint(p, last)) return;
          return this.apply('sketch.step.point', { ...s, arcEnd: p });
        }
        // 이어진 선에 접하는 호로 스냅돼 있으면 그 호
        const b = this.arcSnap?.b ?? bulgeThrough(xy(last), s.arcEnd, p);
        if (!b) return this.host.toast(t('sketch.msg.arcCollinear'));
        this.arcSnap = null;
        return this.commitArc(b);
      }
      case 'arcTangent':
        return this.addTangentPoint(p);
      case 'arcCenter': {
        if (!s.center) return this.apply('sketch.step.point', { ...s, center: p });
        if (!s.arcStart) {
          if (Math.hypot(p[0] - s.center[0], p[1] - s.center[1]) < 0.5) return this.host.toast(t('sketch.msg.radiusSmall'));
          this.sweep = { acc: 0, last: Math.atan2(p[1] - s.center[1], p[0] - s.center[0]) };
          return this.apply('sketch.step.point', { ...s, arcStart: p });
        }
        this.trackSweep(p);
        return this.commitCenterArc(this.sweep.acc);
      }
      case 'rect': {
        if (!s.rectStart) return this.apply('sketch.step.point', { ...s, rectStart: p });
        const a = s.rectStart;
        if (Math.abs(p[0] - a[0]) < 0.01 || Math.abs(p[1] - a[1]) < 0.01) return this.host.toast(t('sketch.msg.rectZero'));
        const loop: Loop = [[a[0], a[1]], [p[0], a[1]], [p[0], p[1]], [a[0], p[1]]];
        return this.apply('sketch.step.loop', { ...s, loops: [...s.loops, loop], rectStart: null });
      }
      case 'circle':
      case 'polygon': {
        if (!s.center) return this.apply('sketch.step.point', { ...s, center: p });
        const c = s.center;
        const r = Math.hypot(p[0] - c[0], p[1] - c[1]);
        if (r < 0.5) return this.host.toast(t('sketch.msg.radiusSmall'));
        const ang = Math.atan2(p[1] - c[1], p[0] - c[0]);
        const loop = this.tool === 'circle' ? circleLoop(c, roundTo(r, 0), ang) : polygonLoop(c, r, this.options.sides, ang);
        return this.apply('sketch.step.loop', { ...s, loops: [...s.loops, loop], center: null });
      }
      default:
        return;
    }
  }

  /**
   * 시작-끝-반지름 호의 접선 스냅: 시작점·끝점에 이어진 선(그리던 체인 포함)이 있으면, 그 선에 부드럽게 이어지는 호 가까이(화면 12 px)
   * 커서가 오면 그 호로. 호 가운데 부분(양 끝 15 % 빼고)으로 잰다 — 끝점 근처에서는 어느 호나 가까우므로.
   */
  private arcTangentSnap(ev: PointerEvent): { b: number; at: 'start' | 'end' | 'both' } | null {
    const s = this.session.state;
    if (!s.arcEnd || !s.chain.length) return null;
    const S = xy(s.chain[s.chain.length - 1]!);
    const E = s.arcEnd;
    const m = this.host.vp.local(ev);
    let best = 12;
    let res: { b: number; at: 'start' | 'end' | 'both' } | null = null;
    for (const c of arcTangentCandidates(s, s.chain, S, E)) {
      const pts = arcPoints(S, E, c.b);
      const k = Math.floor(pts.length * 0.15);
      const mid = pts.slice(k, pts.length - k);
      if (mid.length < 2) continue;
      const d = this.screenDist(m, mid, this.z);
      if (d < best) {
        best = d;
        res = c;
      }
    }
    return res;
  }

  /** 호 확정: 체인 마지막 점의 벌지를 정하고 끝점을 잇는다. 시작점이면 닫힘 */
  private commitArc(bulge: number): void {
    const s = this.session.state;
    const i = s.chain.length - 1;
    const e = s.arcEnd!;
    const chain = s.chain.map((v, k) => (k === i ? withBulge(xy(v), bulge) : v));
    this.preview = null;
    if (chain.length >= 2 && samePoint(e, chain[0]!)) {
      this.apply('sketch.step.close', { ...s, loops: [...s.loops, chain], chain: [], arcEnd: null });
      this.host.toast(t('sketch.msg.loopClosed'));
    } else this.apply('sketch.step.arc', { ...s, chain: [...chain, e], arcEnd: null });
  }

  // ── 중심-끝 호 ──
  /** 커서가 중심을 돈 각도를 쌓는다 (어느 방향으로 돌렸는지로 시계·반시계가 정해짐) */
  private trackSweep(p: Point2): void {
    const s = this.state;
    const c = s.center;
    if (!c || !s.arcStart) return;
    const ang = Math.atan2(p[1] - c[1], p[0] - c[0]);
    const lim = TAU - 1e-3;
    this.sweep.acc = Math.max(-lim, Math.min(lim, this.sweep.acc + normPi(ang - this.sweep.last)));
    this.sweep.last = ang;
  }

  private commitCenterArc(sweep: number): void {
    const s = this.session.state;
    if (!s.center || !s.arcStart) return;
    if (Math.abs(sweep) < 1e-3) return this.host.toast(t('sketch.msg.arcZero'));
    const arc = centerArc(s.center, s.arcStart, sweep);
    this.preview = null;
    const before = s.loops.length;
    const next = withOpens({ ...s, center: null, arcStart: null }, [arc]);
    this.apply('sketch.step.arc', next);
    if (next.loops.length > before) this.host.toast(t('sketch.msg.loopClosed'));
  }

  // ── 접선 끝 호 ──
  private addTangentPoint(p: Point2): void {
    const s = this.session.state;
    if (s.chain.length < 2) {
      // 이어 그릴 선이 없으면 열린 선의 끝점을 골라 그 선을 이어 그린다
      const hit = this.openEndAt(p);
      if (!hit) return this.host.toast(t('sketch.msg.tangentStart'));
      const c = s.opens[hit.i]!;
      const chain = hit.end === 'end' ? [...c] : reverseChain(c);
      return this.apply('sketch.step.point', { ...s, opens: s.opens.filter((_, k) => k !== hit.i), chain });
    }
    const last = xy(s.chain[s.chain.length - 1]!);
    if (samePoint(p, last)) return;
    const tan = endTangent(s.chain)!;
    const b = bulgeTangent(last, tan, p);
    let added: LoopVertex[];
    if (!b) added = [last, p];
    else {
      const ai = arcInfo(last, p, b);
      if (Math.abs(ai.sweep) > TAU - 1e-3) return this.host.toast(t('sketch.msg.arcZero'));
      added = centerArc(ai.center, last, ai.sweep); // 180°를 넘으면 두 호로 나눔
      added[added.length - 1] = p;
    }
    const chain = [...s.chain.slice(0, -1), ...added];
    this.preview = null;
    if (samePoint(p, chain[0]!) && canCloseLoop(chain.slice(0, -1))) {
      this.apply('sketch.step.close', { ...s, loops: [...s.loops, chain.slice(0, -1)], chain: [] });
      this.host.toast(t('sketch.msg.loopClosed'));
    } else this.apply('sketch.step.arc', { ...s, chain });
  }

  /** p에 놓인 열린 선 끝점 */
  private openEndAt(p: Point2): { i: number; end: 'start' | 'end' } | null {
    const opens = this.session.state.opens;
    for (let i = 0; i < opens.length; i++) {
      const c = opens[i]!;
      if (samePoint(c[c.length - 1]!, p)) return { i, end: 'end' };
      if (samePoint(c[0]!, p)) return { i, end: 'start' };
    }
    return null;
  }

  closeChain(): void {
    const s = this.session.state;
    if (this.tool === 'spline' && s.spline.length) {
      // Enter: 스플라인을 끝낸다. 다른 선으로 이어 그릴 수 있다
      return this.apply('sketch.step.spline', commitSpline(s));
    }
    if (!canCloseLoop(s.chain)) return this.host.toast(t('sketch.msg.closeNeedsPoints'));
    this.apply('sketch.step.close', closeChain(s));
  }

  // ───────── 마우스 ─────────
  pointerDown(ev: PointerEvent): void {
    this.host.numInput.close();
    if (this.tool === 'modify') return this.modifyDown(ev);
    if (this.tool === 'offset' || this.tool === 'fillet' || this.tool === 'trim' || this.tool === 'pick') return this.toolClick(ev);
    if (this.tool === 'split') return this.splitClick(ev);
    const res = this.sketchPoint(ev);
    if (!res) return this.host.toast(t('sketch.msg.planeParallel'));
    this.addPoint(res.p);
  }

  pointerMove(ev: PointerEvent): void {
    this.lastMouse = this.host.vp.local(ev);
    if (this.tool === 'modify') return this.modifyMove(ev);
    if (this.tool === 'offset' || this.tool === 'fillet' || this.tool === 'trim' || this.tool === 'pick') return this.toolHover(ev);
    if (this.tool === 'split') {
      this.splitHover = this.splitAt(ev);
      return this.redraw();
    }
    this.preview = this.sketchPoint(ev);
    if (this.preview && this.tool === 'arcCenter') this.trackSweep(this.preview.p);
    this.arcSnap = this.tool === 'arc' ? this.arcTangentSnap(ev) : null;
    this.redraw();
  }

  pointerUp(ev: PointerEvent): void {
    if (this.box.active) return this.boxPick(ev);
    if (this.edgeDrag) return this.edgeDragEnd(ev);
    const d = this.drag;
    if (!d) return;
    // 마지막 pointermove가 pointerup에 합쳐져 오지 않을 수 있으므로 놓은 위치로 한 번 더 계산
    if (d.moved) {
      const p = this.vertexDragPoint(ev, d);
      if (p) d.state = this.movedState(d, p);
    }
    this.drag = null;
    if (d.moved) {
      // 열린 선의 끝점을 다른 끝점에 놓으면 이어진다
      const s = d.state;
      this.apply('sketch.step.vertex', withOpens({ ...s, opens: [] }, s.opens));
    } else this.redraw();
  }

  pointerLeave(): void {
    this.preview = null;
    this.resetHover();
    this.redraw();
  }

  /** 상태 표시줄 좌표 (스냅 반영) */
  cursorXY(ev: PointerEvent): Point2 | null {
    if (this.preview && this.tool !== 'modify') return this.preview.p;
    const hp = this.host.vp.planePoint(ev, this.z);
    return hp ? [hp.x, hp.y] : null;
  }

  private forEachCurve(f: (ref: CurveRef, pts: Loop, closed: boolean) => void, sets: readonly ('loops' | 'opens')[] = ['loops', 'opens']): void {
    const s = this.state;
    if (sets.includes('loops')) s.loops.forEach((l, i) => f({ set: 'loops', i }, l, true));
    if (sets.includes('opens')) s.opens.forEach((l, i) => f({ set: 'opens', i }, l, false));
  }

  private hitVertex(ev: PointerEvent, sets?: readonly ('loops' | 'opens')[]): VertexHit | null {
    const m = this.host.vp.local(ev);
    let best = 10;
    let res: VertexHit | null = null;
    this.forEachCurve((ref, pts) => {
      pts.forEach((p, vi) => {
        const q = this.host.vp.toScreen(p[0], p[1], this.z);
        const d = Math.hypot(q.x - m.x, q.y - m.y);
        if (d < best) {
          best = d;
          res = { ...ref, vi };
        }
        splineOf(p)?.points.forEach((o, si) => {
          const c = this.host.vp.toScreen(o[0], o[1], this.z);
          const e = Math.hypot(c.x - m.x, c.y - m.y);
          if (e >= best) return;
          best = e;
          res = { ...ref, vi, si };
        });
      });
    }, sets);
    return res;
  }

  /** 화면에서 마우스와 점열 사이 거리 (px) */
  private screenDist(m: { x: number; y: number }, seg: readonly Point2[], z: number): number {
    let best = Infinity;
    for (let k = 0; k < seg.length - 1; k++) {
      const a = this.host.vp.toScreen(seg[k]![0], seg[k]![1], z);
      const b = this.host.vp.toScreen(seg[k + 1]![0], seg[k + 1]![1], z);
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const L2 = vx * vx + vy * vy || 1;
      const tt = Math.min(1, Math.max(0, ((m.x - a.x) * vx + (m.y - a.y) * vy) / L2));
      best = Math.min(best, Math.hypot(a.x + vx * tt - m.x, a.y + vy * tt - m.y));
    }
    return best;
  }

  private hitEdge(ev: MouseEvent, sets?: readonly ('loops' | 'opens')[]): EdgeHit | null {
    const m = this.host.vp.local(ev);
    let best = 7;
    let res: EdgeHit | null = null;
    this.forEachCurve((ref, pts, closed) => {
      const ne = closed ? pts.length : pts.length - 1;
      for (let ei = 0; ei < ne; ei++) {
        const p = pts[ei]!;
        const q = pts[(ei + 1) % pts.length]!;
        const d = this.screenDist(m, edgePoints(p, q), this.z);
        if (d < best) {
          best = d;
          res = { ...ref, ei };
        }
      }
    }, sets);
    return res;
  }

  private modifyDown(ev: PointerEvent): void {
    const additive = ev.ctrlKey || ev.metaKey;
    const hv = additive ? null : this.hitVertex(ev);
    if (hv) {
      this.selection = { ...hv };
      this.picked = [];
      this.drag = { ...hv, x: ev.clientX, y: ev.clientY, moved: false, state: this.session.state };
      this.host.vp.canvas.setPointerCapture(ev.pointerId);
    } else {
      const he = this.hitEdge(ev);
      this.selection = null;
      if (he) {
        // Tab으로 이어진 선 전체를 가리키고 있으면 그 곡선의 변 모두
        const set: EdgeHit[] = this.hoverEdge?.chain && sameEdge(this.hoverEdge.e, he) ? curveEdges(this.session.state, he) : [he];
        const has = (e: EdgeHit) => this.picked.some((r) => sameEdge(r, e));
        // Ctrl+클릭 = 더하기/빼기, 그냥 클릭 = 그 선만
        if (additive) this.picked = set.every(has) ? this.picked.filter((r) => !set.some((e) => sameEdge(e, r))) : [...this.picked, ...set.filter((e) => !has(e))];
        else {
          this.picked = set;
          // 끌면 밀고 당기기 (선 하나일 때)
          if (set.length === 1) {
            const grab = this.planeXY(ev);
            if (grab) {
              this.edgeDrag = { e: he, x: ev.clientX, y: ev.clientY, moved: false, grab, push: edgeJoined(this.session.state, he) && !splineOf(curvePts(this.session.state, he)[he.ei]!), state: this.session.state, d: 0, label: null, bad: false };
              this.host.vp.canvas.setPointerCapture(ev.pointerId);
            }
          }
        }
      } else {
        if (!additive) this.picked = [];
        this.box.begin(ev); // 빈 곳에서 끌면 박스 선택
        this.host.vp.canvas.setPointerCapture(ev.pointerId);
      }
    }
    this.redraw();
    this.host.changed();
  }

  /** 박스 선택 결과로 곡선 고르기 */
  private boxPick(ev: PointerEvent): void {
    const b = this.box.end(ev);
    if (!b) return;
    const found: EdgeHit[] = [];
    this.forEachCurve((ref, pts, closed) => {
      for (let ei = 0; ei < (closed ? pts.length : pts.length - 1); ei++) {
        const e = { ...ref, ei };
        const pl = this.edgePts(e).map((p) => this.host.vp.toScreen(p[0], p[1], this.z));
        if (boxMatches(b, [pl])) found.push(e);
      }
    });
    const base = b.additive ? this.picked.filter((r) => !found.some((f) => sameEdge(f, r))) : [];
    this.picked = [...base, ...found];
    this.redraw();
    this.host.changed();
  }

  private movedState(d: VertexHit, p: Point2): SketchState {
    const base = this.session.state;
    if (d.si !== undefined) {
      const next = withPoints(curvePts(base, d), d.vi, (l) => l.map((q, k) => (k === d.si ? p : q)));
      return splineClash(next, d.vi) ? (this.drag?.state ?? base) : d.set === 'loops' ? { ...base, loops: base.loops.map((l, i) => (i === d.i ? next : l)) } : { ...base, opens: base.opens.map((l, i) => (i === d.i ? next : l)) };
    }
    // 같은 자리의 꼭짓점(다른 곡선에서 이어진 끝)도 함께 옮긴다. 변이 0이 되면 그 곡선만 옮긴다
    const old = xy(curvePts(base, d)[d.vi]!);
    const all = mapPoints(base, (q) => (samePoint(q, old) ? p : null));
    if (all) return { ...base, loops: all.loops, opens: all.opens };
    const moved = moveVertex(curvePts(base, d), d.vi, p);
    return d.set === 'loops'
      ? { ...base, loops: base.loops.map((l, i) => (i === d.i ? moved : l)) }
      : { ...base, opens: base.opens.map((l, i) => (i === d.i ? moved : l)) };
  }

  // ───────── 변 밀고 당기기 ─────────
  /** 커서 → 밀 거리(법선 방향, 스냅 증분·스냅 점) 또는 자유 이동량 */
  private edgeDragState(ev: PointerEvent): void {
    const g = this.edgeDrag!;
    const base = this.session.state;
    const seg = edgeSeg(base, g.e);
    const hp = this.planeXY(ev);
    if (!seg || !hp) return;
    const inc = this.host.snapIncrement();
    // 스냅 점 (다른 꼭짓점·요소 점) 위면 그 점을 지나게
    const m = this.host.vp.local(ev);
    let snapPt: Point2 | null = null;
    let best = 11;
    const a = xy(seg[0]!);
    const b = xy(seg[1]!);
    for (const c of this.snapPoints()) {
      if (samePoint(c, a) || samePoint(c, b)) continue;
      const q = this.host.vp.toScreen(c[0], c[1], this.z);
      const dd = Math.hypot(q.x - m.x, q.y - m.y);
      if (dd < best) {
        best = dd;
        snapPt = c;
      }
    }
    const bu = bulgeOf(seg[0]!);
    let next: SketchState | null = null;
    let text = '';
    let at: Point2 = hp;
    if (g.push) {
      let d: number;
      if (bu) {
        const C0 = arcInfo(a, b, bu).center;
        const r0 = Math.hypot(a[0] - C0[0], a[1] - C0[1]);
        const P = snapPt ?? hp;
        d = Math.hypot(P[0] - C0[0], P[1] - C0[1]) - (snapPt ? r0 : Math.hypot(g.grab[0] - C0[0], g.grab[1] - C0[1]));
        // 볼록한 쪽이 바깥 — 벌지 부호와 관계없이 반지름이 커지면 +
      } else {
        const n = edgeNormal(seg);
        const P = snapPt ?? hp;
        d = snapPt ? (P[0] - a[0]) * n[0] + (P[1] - a[1]) * n[1] : (P[0] - g.grab[0]) * n[0] + (P[1] - g.grab[1]) * n[1];
      }
      if (!snapPt) d = roundTo(d, inc);
      d = roundTo(d, 0);
      g.d = d;
      const r = d ? pushEdgeBy(base, g.e, d) : base;
      if (r) next = { ...base, loops: r.loops, opens: r.opens };
      text = fmtS(Math.abs(d));
      at = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    } else {
      // 이어진 데 없는 선: 자유 이동 (Ortho면 가로·세로만)
      let dx = (snapPt ? snapPt[0] - a[0] : hp[0] - g.grab[0]);
      let dy = (snapPt ? snapPt[1] - a[1] : hp[1] - g.grab[1]);
      if (!snapPt) {
        if (this.host.ortho() !== ev.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        dx = roundTo(dx, inc);
        dy = roundTo(dy, inc);
      }
      const r = transformEdges(base, [g.e], { kind: 'move', d: [roundTo(dx, 0), roundTo(dy, 0)] });
      if (r) next = { ...base, loops: r.loops, opens: r.opens };
      g.d = Math.hypot(dx, dy);
      text = fmtS(g.d);
    }
    g.bad = !next;
    if (next) g.state = next;
    else text = t('sketch.msg.pushZero');
    g.label = { text, at };
  }

  private edgeDragEnd(ev: PointerEvent): void {
    const g = this.edgeDrag!;
    if (g.moved) this.edgeDragState(ev);
    this.edgeDrag = null;
    if (g.moved && g.bad) this.host.toast(t('sketch.msg.pushDropped'));
    if (!g.moved || g.bad || g.state === this.session.state) return this.redraw();
    // 민 변을 다시 선택해 둔다 (계속 밀거나 숫자 입력)
    const seg = this.pushedSeg(g.state, g.e);
    this.apply('sketch.step.push', g.state, seg ? [seg] : []);
  }

  /** 밀고 난 상태에서 원래 변 자리의 새 끝점 (선택 유지용) */
  private pushedSeg(next: SketchState, e: EdgeHit): [Point2, Point2] | null {
    const s = edgeSeg(next, e);
    if (s && next.loops.length === this.session.state.loops.length && next.opens.length === this.session.state.opens.length) return [xy(s[0]!), xy(s[1]!)];
    return null;
  }

  /** 선택한 변 하나를 커서 쪽으로 L만큼 밀기 (숫자 입력). L이 음수면 반대쪽 */
  private pushSelected(str: string): void {
    const e = this.picked[0];
    const L = calc(str);
    if (!e || this.picked.length !== 1) return;
    if (!Number.isFinite(L)) return this.host.toast(t('sketch.msg.badNumber'));
    const s = this.session.state;
    const seg = edgeSeg(s, e);
    if (!seg) return;
    if (splineOf(seg[0]!)) return this.host.toast(t('sketch.msg.splinePush'));
    const a = xy(seg[0]!);
    const b = xy(seg[1]!);
    const cur = this.host.vp.planePoint(this.lastMouseEvent(), this.z);
    const P: Point2 = cur ? [cur.x, cur.y] : a;
    const bu = bulgeOf(seg[0]!);
    let side = 1;
    if (bu) {
      const c = arcInfo(a, b, bu);
      side = Math.hypot(P[0] - c.center[0], P[1] - c.center[1]) >= c.radius ? 1 : -1;
    } else {
      const n = edgeNormal(seg);
      side = (P[0] - a[0]) * n[0] + (P[1] - a[1]) * n[1] >= 0 ? 1 : -1;
    }
    const r = pushEdgeBy(s, e, roundTo(L, 0) * side);
    if (!r) return this.host.toast(t('sketch.msg.pushZero'));
    const next = { ...s, loops: r.loops, opens: r.opens };
    const ns = this.pushedSeg(next, e);
    this.apply('sketch.step.push', next, ns ? [ns] : []);
    this.host.toast(tf('sketch.msg.pushDone', { d: fmtS(Math.abs(L)) }));
  }

  /** 숫자 입력 때 커서 위치 계산용 (마지막 마우스 위치의 가짜 이벤트) */
  private lastMouseEvent(): MouseEvent {
    const r = this.host.vp.canvas.getBoundingClientRect();
    return { clientX: r.left + this.lastMouse.x, clientY: r.top + this.lastMouse.y } as MouseEvent;
  }

  private modifyMove(ev: PointerEvent): void {
    if (this.box.active) return this.box.move(ev);
    const g = this.edgeDrag;
    if (g) {
      if (!g.moved) {
        if (Math.hypot(ev.clientX - g.x, ev.clientY - g.y) < 3) return;
        g.moved = true;
      }
      this.edgeDragState(ev);
      this.redraw();
      return;
    }
    const d = this.drag;
    if (d) {
      if (!d.moved) {
        if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 3) return;
        d.moved = true;
      }
      const p = this.vertexDragPoint(ev, d);
      if (!p) return;
      d.state = this.movedState(d, p);
      this.redraw();
      return;
    }
    const hv = this.hitVertex(ev);
    const he = hv ? null : this.hitEdge(ev);
    // 같은 곡선 위에 머무는 동안은 Tab(이어진 선 전체) 상태 유지
    const chain = !!he && !!this.hoverEdge?.chain && sameRef(this.hoverEdge.e, he);
    const hc = he ? { e: he, chain } : null;
    if (JSON.stringify(hv) !== JSON.stringify(this.hoverV) || JSON.stringify(hc) !== JSON.stringify(this.hoverEdge)) {
      this.hoverV = hv;
      this.hoverEdge = hc;
      this.redraw();
      this.host.changed();
    }
  }

  private vertexDragPoint(ev: PointerEvent, d: VertexHit): Point2 | null {
    const hit = this.host.vp.planePoint(ev, this.z);
    if (!hit) return null;
    const pts = curvePts(this.session.state, d);
    const n = pts.length;
    const closed = d.set === 'loops';
    const inc = this.host.snapIncrement();
    const m = this.host.vp.local(ev);
    let p: Point2 = [hit.x, hit.y];
    let best = 11;
    let snapped = false;
    for (const c of this.snapPoints(d)) {
      const q = this.host.vp.toScreen(c[0], c[1], this.z);
      const dd = Math.hypot(q.x - m.x, q.y - m.y);
      if (dd < best) {
        best = dd;
        p = [c[0], c[1]];
        snapped = true;
      }
    }
    if (!snapped) {
      let ax = false;
      let ay = false;
      if (this.host.ortho() !== ev.shiftKey) {
        // 이웃 꼭짓점과 수평/수직 정렬 (±3°)
        const tn = Math.tan(ORTHO_TOL);
        const nbs = d.si !== undefined || splineOf(pts[d.vi]!) ? [] : [d.vi - 1, d.vi + 1].filter((k) => closed || (k >= 0 && k < n)).map((k) => pts[(k + n) % n]!);
        for (const nb of nbs) {
          const dx = p[0] - nb[0];
          const dy = p[1] - nb[1];
          if (!ay && Math.abs(dy) <= tn * Math.abs(dx)) {
            p = [p[0], nb[1]];
            ay = true;
          } else if (!ax && Math.abs(dx) <= tn * Math.abs(dy)) {
            p = [nb[0], p[1]];
            ax = true;
          }
        }
      }
      const old = vertexAt(pts, d);
      const own = splineOf(pts[d.vi]!) && xy(pts[d.vi]!);
      const on =
        ax || ay
          ? null
          : snapToLines({ lines: this.snapLines(m, (a, b) => samePoint(a, old) || samePoint(b, old) || (!!own && samePoint(a, own))), mouse: m, at: p, toScreen: (q) => this.host.vp.toScreen(q[0], q[1], this.z), increment: inc, points: true });
      p = on ? on.p : [ax ? p[0] : roundTo(p[0], inc), ay ? p[1] : roundTo(p[1], inc)];
    }
    return [roundTo(p[0], 0), roundTo(p[1], 0)];
  }

  /** 수정 도구: 선택한 꼭짓점 또는 곡선 삭제 */
  deleteSelection(): void {
    const sel = this.selection;
    const s = this.session.state;
    if (!sel && this.picked.length) {
      // 변 단위로 지운다: 루프의 변을 지우면 열린 선이 된다
      const r = deleteEdges(s, this.picked);
      this.picked = [];
      return this.apply('sketch.step.delete', { ...s, loops: r.loops, opens: r.opens });
    }
    if (!sel || !(sel.set === 'loops' ? s.loops[sel.i] : s.opens[sel.i])) return;
    const pts = curvePts(s, sel);
    this.selection = null;
    if (sel.vi !== null && sel.si !== undefined) {
      // 스플라인의 점 하나: 마지막 점까지 빼면 직선이 된다
      const own = splineOf(pts[sel.vi]!)!;
      if (own.points.length === 1 || (own.closed && own.points.length === 2)) {
        if (pts.length === 1 || (pts.length === 2 && sel.set === 'loops' && pts.every((v, i) => i === sel.vi || isLineEdge(v)))) return this.host.toast(t('sketch.msg.tooFewVertices'));
        return this.apply('sketch.step.delete', setCurve(s, sel, pts.map((v, i) => (i === sel.vi ? xy(v) : v))));
      }
      return this.apply('sketch.step.delete', setCurve(s, sel, withPoints(pts, sel.vi, (l) => l.filter((_, k) => k !== sel.si))));
    }
    if (sel.vi === null) return this.apply('sketch.step.delete', setCurve(s, sel, null));
    if (sel.set === 'loops') {
      const nl = deleteVertex(pts, sel.vi);
      if (!canCloseLoop(nl)) return this.host.toast(t('sketch.msg.tooFewVertices'));
      return this.apply('sketch.step.delete', setCurve(s, sel, nl));
    }
    const nl = deleteOpenVertex(pts, sel.vi);
    this.apply('sketch.step.delete', setCurve(s, sel, nl.length >= 2 ? nl : null));
  }

  // ───────── 선 선택 · 간격띄우기 · 모깎기 호 ─────────
  private pickAt(ev: MouseEvent): PickHit | null {
    const m = this.host.vp.local(ev);
    const lifts = this.pickLifts;
    const range = lifts ? this.host.visibleZ?.() : null;
    const seen = (z: number) => !range || (z >= range[0] - 0.5 && z <= range[1] + 0.5);
    const down = lifts && this.host.vp.camera.getWorldDirection(new THREE.Vector3()).z <= 0;
    let best = 7;
    let res: PickHit | null = null;
    for (const e of [...this.host.elementEdges(), ...(this.host.nearEdges?.(8) ?? [])]) {
      const [a, b] = [e.seg[0]!, e.seg[1]!];
      const pts = edgePoints(a, b);
      // 작업면을 옮길 때는 실제 높이의 모서리만 (내린 선은 높이를 알 수 없다)
      for (const z of lifts ? e.zs.filter(seen) : [...e.zs, this.z]) {
        // 화면에서 겹치면 스케치 면에 내린 선보다 실제 높이의 (보이는) 모서리를 먼저
        const d = this.screenDist(m, pts, z) + (e.zs.includes(z) ? 0 : 3);
        // 위아래 모서리가 화면에서 겹치면(평면도) 보는 쪽에 가까운 높이
        const front = lifts && res?.z != null && Math.abs(d - best) < 0.5 && (down ? z > res.z : z < res.z);
        if (d < 7 && (front || (d < best && !(lifts && res?.z != null && best - d < 0.5 && (down ? z < res.z : z > res.z))))) {
          best = d;
          res = { seg: e.seg, z: e.zs.includes(z) ? z : null, ...(e.whole ? { whole: e.whole } : {}) };
        }
      }
    }
    return res;
  }

  /** 마우스를 올린 선 하나(Tab이면 이어진 선 전체)를 커서가 있는 쪽으로 띄운 결과 */
  private offsetAt(ev: MouseEvent): { e: EdgeHit; whole: boolean; pts: LoopVertex[] | null; next: SketchState | null } | null {
    const e = this.hitEdge(ev);
    const at = this.planeXY(ev);
    if (!e || !at) return null;
    const s = this.session.state;
    const curve = curvePts(s, e);
    const closed = e.set === 'loops';
    if (this.offsetChain && !sameRef(this.offsetChain, e)) this.offsetChain = null;
    // 원은 두 호로 되어 있지만 하나로 본다
    const circle = closed && !!circleInfo(curve);
    const whole = !!this.offsetChain || circle;
    const seg = edgeSeg(s, e)!;
    const bu = bulgeOf(seg[0]!);
    const D = this.options.offset;
    // 커서가 진행 방향의 오른쪽이면 +
    let k: number;
    let out = 1; // 호: 바깥쪽이 +
    if (bu) {
      const ai = arcInfo(seg[0]!, seg[1]!, bu);
      out = Math.hypot(at[0] - ai.center[0], at[1] - ai.center[1]) >= ai.radius ? 1 : -1;
      k = D * out * Math.sign(ai.sweep);
    } else {
      const n = edgeNormal(seg);
      k = (at[0] - seg[0]![0]) * n[0] + (at[1] - seg[0]![1]) * n[1] >= 0 ? D : -D;
    }
    const pts = whole ? (closed ? offsetLoop(curve, k * (Math.sign(loopArea(curve)) || 1)) : offsetCurve(curve, k, false)) : offsetCurve(seg, k, false);
    let next: SketchState | null = null;
    if (pts) {
      if (this.options.offsetCopy) next = whole && closed ? { ...s, loops: [...s.loops, pts] } : withOpens(s, [pts]);
      else if (whole) next = setCurve(s, e, pts);
      else {
        const r = pushEdgeBy(s, e, bu ? D * out : k);
        if (r) next = { ...s, loops: r.loops, opens: r.opens };
      }
    }
    return { e, whole, pts, next };
  }

  /**
   * 두 선 → 한 모서리로: 이웃한 두 변이면 그 꼭짓점, 열린 선 끝 변끼리면 교점까지 자르거나 늘여 이은 선.
   * replace(pts)로 결과 곡선을 스케치에 넣는다. 모깎기 호와 코너 자르기/연장이 같이 쓴다.
   */
  private twoLines(s: SketchState, a: TwoLinePick, b: TwoLinePick): TwoLineCorner | { error: TermKey } {
    if (a.set === 'loops' && b.set === 'loops' && a.i !== b.i) return this.twoLinesAny(s, a, b);
    const prep = prepareTwoLineFillet(
      { pts: curvePts(s, a), closed: a.set === 'loops', ei: a.ei, click: a.click },
      { pts: curvePts(s, b), closed: b.set === 'loops', ei: b.ei, click: b.click },
      sameRef(a, b),
    );
    // 루프의 변·열린 선 가운데 변 등 끝 변끼리가 아니면: 선분 단위로 잘라 잇는다
    if (!prep.ok) return prep.reason === 'notEnds' ? this.twoLinesAny(s, a, b) : { error: FILLET_ERRORS[prep.reason]! };
    if (prep.kind === 'adjacent') {
      const closed = a.set === 'loops';
      return { chain: curvePts(s, a), vi: prep.vi, closed, joined: false, replace: (pts) => setCurve(s, a, pts) };
    }
    const base = { ...s, opens: s.opens.filter((_, k) => k !== a.i && k !== b.i) };
    return {
      chain: prep.chain,
      vi: prep.vi,
      closed: prep.closed,
      joined: true,
      replace: (pts) => (prep.closed ? { ...base, loops: [...s.loops, pts] } : withOpens(base, [pts])),
    };
  }

  /** 어느 두 직선 변이든: 교점까지 자르거나 늘여 그 점에서 잇는다 (레빗 TR 코너) */
  private twoLinesAny(s: SketchState, a: TwoLinePick, b: TwoLinePick): TwoLineCorner | { error: TermKey } {
    const r = cornerTrim(s, a, b);
    if (!r.ok) return { error: CORNER_ERRORS[r.reason] };
    const next: SketchState = { ...s, loops: r.curves.loops, opens: r.curves.opens };
    const at = findCorner(next, r.X, r.keepA, r.keepB);
    if (!at) return { error: 'sketch.msg.filletNotEnds' };
    const ref: CurveRef = { set: at.set, i: at.i };
    return { chain: curvePts(next, ref), vi: at.vi, closed: at.set === 'loops', joined: true, replace: (pts) => setCurve(next, ref, pts) };
  }

  /** 모깎기 호: 반지름 R로 계산한 결과 (R은 0.01 반올림, 범위를 넘으면 최대값으로) */
  private filletWith(R: number): { state: SketchState; pts: Loop; closed: boolean; R: number } | { error: TermKey; max?: number } {
    const fp = this.filletPair!;
    const r0 = Math.min(roundTo(R, 0), Math.floor(fp.corner.maxR * 100) / 100);
    if (!(r0 > 0)) return { error: 'sketch.msg.filletInside' };
    const r = filletAt(fp.base.chain, fp.base.vi, r0, fp.base.closed);
    if (!r.ok) return { error: FILLET_ERRORS[r.reason]!, max: r.max };
    return { state: fp.base.replace(r.loop), pts: r.loop, closed: fp.base.closed, R: r0 };
  }

  /** 커서 위치 → 반지름 (스냅 증분으로 반올림) */
  private filletRadiusFrom(ev: MouseEvent): number | null {
    const hp = this.host.vp.planePoint(ev, this.z);
    if (!hp || !this.filletPair) return null;
    return roundTo(filletRadiusAt(this.filletPair.corner, [hp.x, hp.y]), this.host.snapIncrement());
  }

  private toolHover(ev: MouseEvent): void {
    let prev: SketchController['toolPreview'] = null;
    let he: EdgeHit | null = null;
    let pick: PickHit | null = null;
    let label: { text: string; at: Point2 } | null = null;
    if (this.tool === 'offset') {
      const r = this.offsetAt(ev);
      if (r) {
        prev = { pts: r.pts ?? [], closed: r.whole && r.e.set === 'loops', hl: r.whole ? { set: r.e.set, i: r.e.i } : null };
        if (!r.whole) he = r.e;
      }
    } else if (this.tool === 'pick') {
      pick = this.pickAt(ev);
    } else if (this.filletPair) {
      // 모깎기 호 반지름 조정: 호는 늘 두 선에 접하고, 접점이 따라 움직인다
      const R = this.filletRadiusFrom(ev);
      if (R !== null) {
        const r = this.filletWith(R);
        if ('state' in r) {
          this.filletPair.R = r.R;
          prev = { pts: r.pts, closed: r.closed, hl: null };
          const c = this.filletPair.corner;
          const d = r.R * (c.k + 1);
          label = { text: tf('sketch.label.radius', { r: fmtS(r.R) }), at: [c.X[0] + c.bis[0] * (d - r.R), c.X[1] + c.bis[1] * (d - r.R)] };
        }
      }
    } else {
      he = this.hitEdge(ev);
      const first = this.filletFirst;
      if (he && first && !(sameRef(he, first) && he.ei === first.ei) && this.tool === 'trim') {
        // 코너 자르기/연장 미리보기
        const r = this.twoLines(this.state, first, { ...he, click: this.planeXY(ev) });
        if (!('error' in r) && r.joined) prev = { pts: r.chain, closed: r.closed, hl: null };
      }
    }
    const key = JSON.stringify([prev, he, pick, label?.text]);
    if (key === this.toolKey) return;
    this.toolKey = key;
    this.toolPreview = prev;
    this.hoverE = he;
    this.hoverPick = pick;
    this.filletLabel = label;
    this.redraw();
  }

  private planeXY(ev: MouseEvent): Point2 | null {
    const hp = this.host.vp.planePoint(ev, this.z);
    return hp ? [hp.x, hp.y] : null;
  }

  // ───────── 선 분할 (레빗 요소 분할 SL) ─────────
  /** 마우스가 가리키는 변 위의 끊을 자리. 다른 선의 끝점·교차점·가운데에 붙고, 아니면 시작점에서 스냅 증분 간격 */
  private splitAt(ev: PointerEvent): SplitPoint | null {
    const e = this.hitEdge(ev);
    const at = this.planeXY(ev);
    const s = this.session.state;
    const seg = e && edgeSeg(s, e);
    if (!e || !at || !seg) return null;
    const own = splineOf(seg[0]!);
    if (own) {
      const near = nearestOnSpline(this.splinePath(e), !!own.closed, at);
      return { ...e, p: roundPt(near.at), snap: 'snap.near' };
    }
    const line: SnapLine = { seg };
    const m = this.host.vp.local(ev);
    let best = 11;
    let res: SplitPoint | null = null;
    const ends = [xy(seg[0]!), xy(seg[1]!)];
    const consider = (p: Point2, snap: SplitPoint['snap']) => {
      const q = this.host.vp.toScreen(p[0], p[1], this.z);
      const d = Math.hypot(q.x - m.x, q.y - m.y);
      if (d < best && !ends.some((x) => samePoint(x, p))) {
        best = d;
        res = { ...e, p: roundPt(p), snap };
      }
    };
    for (const p of this.snapPoints()) if (onLine(line, p)) consider(p, 'snap.end');
    const same = (l: SnapLine) => samePoint(l.seg[0]!, seg[0]!) && samePoint(l.seg[1]!, seg[1]!);
    if (!res) for (const l of this.snapLines(m)) if (!same(l)) for (const p of lineMeets(line, l)) consider(p, 'snap.cross');
    if (!res) consider(bulgeOf(seg[0]!) ? arcMid(seg[0]!, seg[1]!, bulgeOf(seg[0]!)) : [(ends[0]![0] + ends[1]![0]) / 2, (ends[0]![1] + ends[1]![1]) / 2], 'snap.mid');
    return res ?? { ...e, p: roundPt(nearestOnLine(line, at, this.host.snapIncrement())), snap: 'snap.near' };
  }

  /** 스플라인 변이 지나는 점 모두 (양 끝 포함, 닫힌 것은 시작점 한 번) */
  private splinePath(e: EdgeHit): Point2[] {
    const pts = curvePts(this.session.state, e);
    const own = splineOf(pts[e.ei]!)!;
    return [xy(pts[e.ei]!), ...own.points, ...(own.closed ? [] : [xy(pts[(e.ei + 1) % pts.length]!)])];
  }

  /** 먼저 고른 자리를 버린다 (옵션을 바꿨을 때) */
  cancelSplit(): void {
    this.splitFirst = null;
    this.redraw();
  }

  private splitClick(ev: PointerEvent): void {
    const h = this.splitAt(ev);
    if (!h) return this.host.toast(t('sketch.msg.splitPick'));
    const s = this.session.state;
    const curve = curvePts(s, h);
    const own = splineOf(curve[h.ei]!);
    if (own) {
      // 스플라인: 나누지 않고 그 자리에 지나는 점을 더한다
      if (this.options.splitInner) return this.host.toast(t('sketch.msg.splineCut'));
      const { piece } = nearestOnSpline(this.splinePath(h), !!own.closed, h.p);
      const next = withPoints(curve, h.ei, (l) => [...l.slice(0, piece), h.p, ...l.slice(piece)]);
      if (own.points.length >= MAX_SPLINE_POINTS) return this.host.toast(tf('sketch.msg.splineMax', { n: MAX_SPLINE_POINTS }));
      if (splineClash(next, h.ei)) return this.host.toast(t('sketch.msg.splitEnd'));
      this.splitHover = null;
      this.apply('sketch.step.split', setCurve(s, h, next));
      return this.host.toast(t('sketch.msg.splinePoint'));
    }
    if (!this.options.splitInner) {
      const r = splitEdge(s, h, h.p);
      if (!r) return this.host.toast(t('sketch.msg.splitEnd'));
      this.splitHover = null;
      this.apply('sketch.step.split', { ...s, loops: r.loops, opens: r.opens });
      return this.host.toast(t('sketch.msg.splitDone'));
    }
    const first = this.splitFirst;
    if (!first) {
      this.splitFirst = h;
      this.redraw();
      return this.host.changed();
    }
    const r = cutBetween(s, first, h);
    if (!r) return this.host.toast(t(sameRef(first, h) ? 'sketch.msg.splitSame' : 'sketch.msg.splitOther'));
    this.splitFirst = null;
    this.splitHover = null;
    this.apply('sketch.step.cut', { ...s, loops: r.curves.loops, opens: r.curves.opens });
    this.host.toast(t('sketch.msg.cutDone'));
  }

  private toolClick(ev: PointerEvent): void {
    const s = this.session.state;
    if (this.tool === 'pick') {
      const e = this.pickAt(ev);
      if (!e) return this.host.toast(t('sketch.msg.pickNone'));
      const before = s.loops.length;
      let next = withOpens(s, e.whole ?? [e.seg]);
      if (this.pickLifts && e.z !== null) {
        const from: PlaneHeight = { z: this.z, baseOffset: this.baseOffset };
        const z = roundTo(e.z, 0);
        // 익스트루전은 시작이 작업면을 따라가고 두께는 그대로, 회전·경로는 작업면만
        const to: PlaneHeight = { z, baseOffset: this._setup.form?.kind === 'extrude' ? z - this.baseZ : this.baseOffset };
        if (to.z !== from.z || to.baseOffset !== from.baseOffset) {
          next = { ...next, lift: { from, to } };
          this.setPlane(to);
          this.host.toast(tf('sketch.msg.planeLifted', { z: fmtS(z) }));
        }
      } else if (this.canPickHeight && this.options.pickHeight && e.z !== null && Math.abs(e.z - this.z) > 0.01) {
        this.host.toast(tf('sketch.msg.planeKept', { z: fmtS(this.z) }));
      }
      this.apply('sketch.step.pick', next);
      if (next.loops.length > before) this.host.toast(t('sketch.msg.loopClosed'));
    } else if (this.tool === 'offset') {
      const r = this.offsetAt(ev);
      if (!r) return this.host.toast(t('sketch.msg.offsetPick'));
      if (r.whole ? curvePts(s, r.e).some(splineOf) : splineOf(curvePts(s, r.e)[r.e.ei]!)) return this.host.toast(t('sketch.msg.splineOffset'));
      const d = fmtS(this.options.offset);
      if (!r.pts || !r.next) return this.host.toast(tf('sketch.msg.offsetFail', { d }));
      // 같은 자리에 선이 이미 있으면 겹쳐 그리지 않는다
      if (this.options.offsetCopy && !r.whole && findEdge(s, xy(r.pts[0]!), xy(r.pts[1]!))) return this.host.toast(t('sketch.msg.offsetSame'));
      this.offsetChain = null;
      this.apply('sketch.step.offset', r.next);
      this.host.toast(tf('sketch.msg.offsetDone', { d }));
    } else if (this.filletPair) {
      // 반지름 조정 중 클릭 = 지금 반지름으로 확정
      const R = this.filletRadiusFrom(ev) ?? this.filletPair.R;
      return this.commitFillet(R);
    } else {
      // 모깎기 호 · 코너 자르기/연장: 선 두 개를 차례로
      const he = this.hitEdge(ev);
      if (!he) {
        this.filletFirst = null;
        this.filletPair = null;
        this.redraw();
        this.host.changed();
        return this.host.toast(t(this.tool === 'trim' ? 'sketch.msg.trimPick' : 'sketch.msg.filletPick'));
      }
      if (!isLineEdge(curvePts(s, he)[he.ei]!)) return this.host.toast(t('sketch.msg.filletNotLines'));
      const pickNow: TwoLinePick = { ...he, click: this.planeXY(ev) };
      if (!this.filletFirst) {
        this.filletFirst = pickNow;
        this.host.toast(t('sketch.msg.filletSecond'));
        this.toolKey = '';
        this.redraw();
        this.host.changed();
        return;
      }
      if (sameRef(he, this.filletFirst) && he.ei === this.filletFirst.ei) return;
      const r = this.twoLines(s, this.filletFirst, pickNow);
      this.filletFirst = null;
      this.filletPair = null;
      if ('error' in r) {
        this.redraw();
        this.host.changed();
        return this.host.toast(t(r.error));
      }
      if (this.tool === 'trim') {
        if (!r.joined) {
          this.redraw();
          this.host.changed();
          return this.host.toast(t('sketch.msg.trimAlready'));
        }
        const before = s.loops.length;
        const next = r.replace(r.chain);
        this.apply('sketch.step.trim', next);
        this.host.toast(t(next.loops.length > before ? 'sketch.msg.loopClosed' : 'sketch.msg.trimDone'));
      } else {
        const corner = filletCorner(r.chain, r.vi, r.closed);
        if (!corner) {
          this.redraw();
          return this.host.toast(t('sketch.msg.filletStraight'));
        }
        // 반지름 조정 단계로: 처음엔 지난번 반지름(범위 안으로), 마우스를 움직이면 따라 바뀜
        this.filletPair = { base: r, corner, R: Math.min(this.options.fillet, corner.maxR) };
        const first = this.filletWith(this.filletPair.R);
        if ('state' in first) this.toolPreview = { pts: first.pts, closed: first.closed, hl: null };
        this.redraw();
        this.host.changed();
        return;
      }
    }
    this.resetHover();
    this.redraw();
  }

  /** 모깎기 호 확정 */
  private commitFillet(R: number): void {
    const r = this.filletWith(R);
    if ('error' in r) return this.host.toast(tf(r.error, { max: fmtS(r.max ?? 0) }));
    this.filletPair = null;
    this.filletLabel = null;
    this.options.fillet = r.R;
    this.apply('sketch.step.fillet', r.state);
    this.host.toast(tf('sketch.msg.filletDone', { r: fmtS(r.R) }));
    this.resetHover();
    this.redraw();
  }

  // ───────── 키보드 · 숫자 입력 ─────────
  /** 스케치가 처리한 키면 true */
  keyDown(e: KeyboardEvent): boolean {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      this.undo();
      return true;
    }
    if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      this.redo();
      return true;
    }
    if (mod) return false;
    if (e.key === 'Tab' && this.tool === 'modify' && this.hoverEdge) {
      // Tab: 마우스를 올린 선 ↔ 이어진 선 전체 (레빗처럼)
      this.hoverEdge = { ...this.hoverEdge, chain: !this.hoverEdge.chain };
      this.redraw();
      this.host.changed();
      return true;
    }
    if (e.key === 'Tab' && this.tool === 'offset') {
      const he = this.hitEdge(this.lastMouseEvent());
      this.offsetChain = he && !this.offsetChain ? { set: he.set, i: he.i } : null;
      this.toolHover(this.lastMouseEvent());
      this.host.changed();
      return true;
    }
    if (STARTS_NUMBER.test(e.key)) {
      this.openNumberInput(e.key);
      return true;
    }
    const s = this.session.state;
    if (this.host.wall && e.key === ' ') return this.host.wall.flip(), this.redraw(), true;
    if (this.host.wall && e.key === 'Escape' && !hasPending(s)) return this.host.wall.exit(), true;
    if (e.key === 'Escape') {
      // 진행 중인 입력 취소·체인 끝내기(그린 선은 남음) → 모깎기 첫 선 해제 → 수정 도구 → 선택 해제
      if (hasPending(s) || this.filletPair || this.filletFirst || this.splitFirst) this.rightClick();
      else if (this.tool !== 'modify') return this.setTool('modify'), true;
      else {
        this.selection = null;
        this.picked = [];
      }
      this.redraw();
      this.host.changed();
      return true;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.tool === 'modify') {
      this.deleteSelection();
      return true;
    }
    if (e.key === 'Enter') {
      if (CHAIN_TOOLS.includes(this.tool) && s.chain.length && !s.arcEnd) this.closeChain();
      return true;
    }
    return false;
  }

  private openNumberInput(first: string): void {
    const at = this.lastMouse;
    const size = { width: this.host.vp.width, height: this.host.vp.height };
    if (this.tool === 'fillet' && this.filletPair) {
      // 반지름 조정 중 숫자 = 그 반지름으로 확정
      return this.host.numInput.open(at, size, first, t('sketch.input.fillet'), (v) => {
        const R = calc(v);
        if (!(R > 0)) return this.host.toast(t('sketch.msg.positive'));
        this.commitFillet(R);
      });
    }
    if (this.tool === 'offset' || this.tool === 'fillet') {
      const ph = t(this.tool === 'offset' ? 'sketch.input.offset' : 'sketch.input.fillet');
      return this.host.numInput.open(at, size, first, ph, (v) => this.applyOption(v));
    }
    if (this.tool === 'pick' || this.tool === 'trim' || this.tool === 'split') return;
    if (this.tool === 'modify') {
      // 선 하나를 골랐으면 숫자 = 커서 쪽으로 그만큼 밀기
      if (this.selection?.vi == null && this.picked.length === 1)
        return this.host.numInput.open(at, size, first, t('sketch.input.push'), (v) => this.pushSelected(v));
      if (this.selection?.vi == null) return this.host.toast(t('sketch.msg.pickVertexFirst'));
      return this.host.numInput.open(at, size, first, t('sketch.input.vertex'), (v) => this.applyVertexNumeric(v));
    }
    this.host.numInput.open(at, size, first, this.placeholder(), (v) => this.applyNumeric(v));
  }

  private placeholder(): string {
    const s = this.state;
    if (!this.anchor()) return t('sketch.input.xy');
    if (this.tool === 'arc' && s.arcEnd) return t('sketch.input.arcRadius');
    if (this.tool === 'arcCenter') return t(s.arcStart ? 'sketch.input.arcAngle' : 'sketch.input.radius');
    if (this.tool === 'arcTangent') return t('sketch.input.tangent');
    if (this.tool === 'circle' || this.tool === 'polygon') return t('sketch.input.radius');
    if (this.tool === 'rect') return t('sketch.input.rect');
    return t('sketch.input.length');
  }

  private applyOption(str: string): void {
    const v = roundTo(calc(str), 0);
    if (!str.trim()) return;
    if (!(v > 0)) return this.host.toast(t('sketch.msg.positive'));
    if (this.tool === 'offset') this.options.offset = v;
    else this.options.fillet = v;
    this.host.toast(tf(this.tool === 'offset' ? 'sketch.msg.offsetSet' : 'sketch.msg.filletSet', { v: fmtS(v) }));
    this.resetHover();
    this.redraw();
    this.host.changed();
  }

  private applyVertexNumeric(str: string): void {
    const sel = this.selection;
    if (!sel || sel.vi === null) return;
    const parsed = parseNumbers(str);
    if (!parsed || parsed.values.length !== 2) return this.host.toast(t('sketch.msg.vertexFormat'));
    const s = this.session.state;
    const cur = vertexAt(curvePts(s, sel), { vi: sel.vi, si: sel.si });
    const [a, b] = parsed.values as [number, number];
    const p: Point2 = parsed.relative ? [roundTo(cur[0] + a, 0), roundTo(cur[1] + b, 0)] : [roundTo(a, 0), roundTo(b, 0)];
    if (sel.si !== undefined) {
      const next = withPoints(curvePts(s, sel), sel.vi, (l) => l.map((q, k) => (k === sel.si ? p : q)));
      if (splineClash(next, sel.vi)) return this.host.toast(t('sketch.msg.splitEnd'));
      return this.apply('sketch.step.vertex', setCurve(s, sel, next));
    }
    this.apply('sketch.step.vertex', setCurve(s, sel, moveVertex(curvePts(s, sel), sel.vi, p)));
  }

  applyNumeric(str: string): void {
    const parsed = parseNumbers(str);
    if (!str.trim()) return;
    if (!parsed) return this.host.toast(t('sketch.msg.badNumber'));
    const { values, relative } = parsed;
    const s = this.session.state;
    const a = this.anchor();
    const pv = this.preview?.p;
    // 호 세 번째 입력의 숫자 하나 = 반지름 (커서 쪽으로 볼록한 180° 이하 호)
    if (this.tool === 'arc' && s.arcEnd && values.length === 1 && !relative) {
      const start = xy(s.chain[s.chain.length - 1]!);
      const e = s.arcEnd;
      const left = pv ? (e[0] - start[0]) * (pv[1] - start[1]) - (e[1] - start[1]) * (pv[0] - start[0]) > 0 : false;
      const b = bulgeByRadius(start, e, values[0]!, left ? -1 : 1);
      if (b === null) return this.host.toast(tf('sketch.msg.arcRadiusSmall', { min: fmtS(Math.hypot(e[0] - start[0], e[1] - start[1]) / 2) }));
      return this.commitArc(b);
    }
    // 중심-끝 호 끝: 숫자 하나 = 중심각(°). 음수면 시계, 양수면 지금 커서를 돌린 방향(없으면 반시계)
    if (this.tool === 'arcCenter' && s.arcStart && values.length === 1 && !relative) {
      const deg = values[0]!;
      const dir = deg < 0 || this.sweep.acc < 0 ? -1 : 1;
      return this.commitCenterArc(Math.min(Math.abs(deg), 359.9) * (Math.PI / 180) * dir);
    }
    const sign = (k: 0 | 1) => (pv && a && pv[k] < a[k] ? -1 : 1);
    let p: Point2;
    if (values.length === 2) {
      const [x, y] = values as [number, number];
      if (relative) {
        if (!a) return this.host.toast(t('sketch.msg.noAnchor'));
        p = [a[0] + x, a[1] + y];
      } else if (this.tool === 'rect' && a) p = [a[0] + (x < 0 ? x : x * sign(0)), a[1] + (y < 0 ? y : y * sign(1))];
      else p = [x, y];
    } else if (values.length === 1) {
      if (!a) return this.host.toast(t('sketch.msg.firstPointXY'));
      const L = values[0]!;
      if (this.tool === 'rect') p = [a[0] + L * sign(0), a[1] + L * sign(1)];
      else {
        let d: Point2 = [1, 0];
        if (pv) {
          const dx = pv[0] - a[0];
          const dy = pv[1] - a[1];
          const l = Math.hypot(dx, dy);
          if (l > 1e-9) d = [dx / l, dy / l];
        }
        p = [a[0] + L * d[0], a[1] + L * d[1]];
      }
    } else return this.host.toast(t('sketch.msg.tooManyValues'));
    this.addPoint([roundTo(p[0], 0), roundTo(p[1], 0)]);
    this.preview = null;
    this.redraw();
  }

  // ───────── 그리기 ─────────
  private clearGroup(): void {
    for (const c of this.group.children.slice()) {
      this.group.remove(c);
      const o = c as THREE.Line;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }

  private line(pts: readonly (Point2 | LoopVertex)[], o: { loop?: boolean; color?: number; dashed?: boolean; opacity?: number } = {}): void {
    if (pts.length < 2) return;
    const z = this.z;
    const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(p[0], p[1], z)));
    const wpp = this.host.vp.worldPerPixel();
    const common = { color: o.color ?? SK_COLOR, depthTest: false, transparent: true, opacity: o.opacity ?? 1 };
    const m = o.dashed ? new THREE.LineDashedMaterial({ ...common, dashSize: 6 * wpp, gapSize: 4 * wpp }) : new THREE.LineBasicMaterial(common);
    const obj = o.loop ? new THREE.LineLoop(g, m) : new THREE.Line(g, m);
    if (o.dashed) obj.computeLineDistances();
    obj.renderOrder = 10;
    this.group.add(obj);
  }

  private points(pts: readonly Point2[], color: number, size: number): void {
    if (!pts.length) return;
    const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(p[0], p[1], this.z)));
    const o = new THREE.Points(g, new THREE.PointsMaterial({ color, size, sizeAttenuation: false, depthTest: false }));
    o.renderOrder = 11;
    this.group.add(o);
  }

  private edgePts(r: EdgeHit): Point2[] {
    const pts = curvePts(this.state, r);
    if (!pts) return [];
    const p = pts[r.ei]!;
    const q = pts[(r.ei + 1) % pts.length]!;
    return edgePoints(p, q);
  }

  redraw(): void {
    this.clearGroup();
    const s = this.state;
    const pv = this.preview;
    const labels: LabelSpec[] = [];
    const label = (text: string, p: Point2, kind?: LabelSpec['kind'], dx?: number, dy?: number) =>
      labels.push({ text, x: p[0], y: p[1], z: this.z, kind, dx, dy });
    let snap: Point2 | null = null;
    const sel = this.tool === 'modify' ? this.selection : null;
    const hl = this.toolPreview?.hl ?? null;

    this.forEachCurve((ref, pts, closed) => {
      const tess = closed ? tessellateLoop(pts) : tessellateChain(pts);
      const hovered = sameRef(hl, ref);
      this.line(tess, { loop: closed, color: hovered ? BLUE : SK_COLOR });
      if (hovered) addHighlight(this.group, tess, this.z, 'hover', this.host.vp, closed);
    });
    // 수정 도구: 고른 변은 진하게, 마우스를 올린 변(Tab이면 이어진 선 전체)은 연하게
    if (this.tool === 'modify') {
      const he = this.hoverEdge;
      const hoverSet: EdgeHit[] = he && !this.drag && !this.edgeDrag ? (he.chain ? curveEdges(s, he.e) : [he.e]) : [];
      for (const e of hoverSet) {
        if (this.picked.some((r) => sameEdge(r, e)) || !edgeSeg(s, e)) continue;
        const pts = this.edgePts(e);
        this.line(pts, { color: BLUE });
        addHighlight(this.group, pts, this.z, 'hover', this.host.vp);
      }
      for (const e of this.picked) {
        if (!edgeSeg(s, e)) continue;
        const pts = this.edgePts(e);
        this.line(pts, { color: BLUE });
        addHighlight(this.group, pts, this.z, 'picked', this.host.vp);
      }
      if (this.edgeDrag?.moved && this.edgeDrag.label) label(this.edgeDrag.label.text, this.edgeDrag.label.at, 'grip');
    }
    this.drawDims(labels);
    for (const g of this.ghost ?? []) this.line(g.closed ? tessellateLoop(g.pts) : tessellateChain(g.pts), { loop: g.closed, color: BLUE, dashed: true, opacity: 0.9 });
    if (this.toolPreview?.pts.length) {
      const tp = this.toolPreview;
      this.line(tp.closed ? tessellateLoop(tp.pts) : tessellateChain(tp.pts), { loop: tp.closed, color: BLUE, dashed: true, opacity: 0.9 });
    }
    // 선 강조: 고른 선은 진하게, 마우스를 올린 선은 연하게 (레빗의 사전 강조처럼)
    if (this.filletFirst) addHighlight(this.group, this.edgePts(this.filletFirst), this.z, 'picked', this.host.vp);
    if ((this.tool === 'fillet' || this.tool === 'trim' || this.tool === 'offset') && this.hoverE && !this.filletPair && !(this.filletFirst && sameEdge(this.filletFirst, this.hoverE)))
      addHighlight(this.group, this.edgePts(this.hoverE), this.z, 'hover', this.host.vp);
    if (this.tool === 'split') {
      const [h, f] = [this.splitHover, this.splitFirst];
      if (f) this.points([f.p], BLUE, 10);
      if (h) {
        snap = h.p;
        labels.push({ text: t(h.snap), x: h.p[0], y: h.p[1], z: this.z, kind: 'ang', dx: 34, dy: 18 });
        const cut = f && cutBetween(s, f, h);
        if (cut) for (const g of cut.removed) addHighlight(this.group, [xy(g[0]!), ...(bulgeOf(g[0]!) ? arcPoints(g[0]!, g[1]!, bulgeOf(g[0]!)) : []), xy(g[1]!)], this.z, 'picked', this.host.vp);
        else addHighlight(this.group, this.edgePts(h), this.z, 'hover', this.host.vp);
        // 나뉠 두 조각의 길이
        const seg = edgeSeg(s, h)!;
        if (!bulgeOf(seg[0]!) && !f) for (const q of seg) label(fmtS(Math.hypot(q[0] - h.p[0], q[1] - h.p[1])), [(q[0] + h.p[0]) / 2, (q[1] + h.p[1]) / 2]);
      }
    }
    if (this.filletLabel && this.filletPair) label(this.filletLabel.text, this.filletLabel.at, 'grip');
    if (this.hoverPick) {
      const [a, b] = [this.hoverPick.seg[0]!, this.hoverPick.seg[1]!];
      // 선이 실제로 그려질 높이에 보여 준다
      const z = this.pickLifts && this.hoverPick.z !== null ? this.hoverPick.z : this.z;
      const pts = edgePoints(a, b);
      addHighlight(this.group, pts, z, 'hover', this.host.vp);
      if (this.pickLifts) {
        const [p, q] = [pts[Math.floor((pts.length - 1) / 2)]!, pts[Math.ceil((pts.length - 1) / 2)]!];
        const k = pts.length % 2 ? p : ([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] as const);
        labels.push({ text: `Z = ${fmtS(z)}`, x: k[0], y: k[1], z, kind: 'grip' });
      }
    }

    if (sel && sel.vi !== null) {
      const l = sel.set === 'loops' ? s.loops[sel.i] : s.opens[sel.i];
      if (l) {
        const n = l.length;
        const v = vertexAt(l, { vi: sel.vi, si: sel.si });
        const closed = sel.set === 'loops';
        for (const k of [sel.vi - 1, sel.vi + 1]) {
          // 스플라인으로 이어진 쪽은 직선 거리가 뜻이 없다
          if (sel.si !== undefined || (!closed && (k < 0 || k >= n)) || splineOf(l[(k < sel.vi ? k + n : sel.vi) % n]!)) continue;
          const nb = l[(k + n) % n]!;
          label(fmtS(Math.hypot(nb[0] - v[0], nb[1] - v[1])), [(nb[0] + v[0]) / 2, (nb[1] + v[1]) / 2]);
        }
        this.points([v], BLUE, 10);
      }
    }
    if (this.tool === 'modify' && this.hoverV && !this.drag?.moved) {
      const c = this.hoverV.set === 'loops' ? s.loops[this.hoverV.i] : s.opens[this.hoverV.i];
      if (c?.[this.hoverV.vi]) snap = vertexAt(c, this.hoverV);
    }

    // 회전축: 화면 끝까지 초록 점선 + 정한 두 점 사이는 실선
    const axis = s.axis ?? (this.tool === 'axis' && s.axisStart && pv && !samePoint(s.axisStart, pv.p) ? ([s.axisStart, pv.p] as const) : null);
    if (axis && !(this.tool === 'axis' && s.axisStart && s.axis)) {
      const [a, b] = axis;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const F = (this.host.vp.view.halfHeight * 6) / L;
      const d: Point2 = [(b[0] - a[0]) * F, (b[1] - a[1]) * F];
      this.line([[a[0] - d[0], a[1] - d[1]], [b[0] + d[0], b[1] + d[1]]], { color: AXIS_COLOR, dashed: true, opacity: 0.7 });
      this.line([a, b], { color: AXIS_COLOR });
      this.points([a, b], AXIS_COLOR, 6);
      label(t('tool.axis'), b, 'ang', 30, -14);
    }
    if (this.tool === 'axis' && s.axisStart && pv && !samePoint(s.axisStart, pv.p)) {
      const a = s.axisStart;
      this.line([a, pv.p], { color: AXIS_COLOR });
      label(fmtS(Math.hypot(pv.p[0] - a[0], pv.p[1] - a[1])), [(a[0] + pv.p[0]) / 2, (a[1] + pv.p[1]) / 2]);
    }

    const ch = tessellateChain(s.chain);
    const lastPt = s.chain.length ? xy(s.chain[s.chain.length - 1]!) : null;
    if (this.tool === 'arc') {
      if (ch.length > 1) this.line(ch);
      if (lastPt && !s.arcEnd && pv) {
        this.line([lastPt, pv.p], { dashed: true, opacity: 0.6 });
        const len = Math.hypot(pv.p[0] - lastPt[0], pv.p[1] - lastPt[1]);
        if (len > 0) label(tf('sketch.label.chord', { l: fmtS(len) }), [(lastPt[0] + pv.p[0]) / 2, (lastPt[1] + pv.p[1]) / 2]);
      }
      if (lastPt && s.arcEnd) {
        const e = s.arcEnd;
        const ts = this.arcSnap;
        const b = ts?.b ?? (pv ? bulgeThrough(lastPt, e, pv.p) : 0);
        if (b) {
          this.line([lastPt, ...arcPoints(lastPt, e, b), e], ts ? { color: BLUE } : {});
          const ai = arcInfo(lastPt, e, b);
          const text = tf('sketch.label.arc', { r: fmtS(ai.radius), deg: fmtS((Math.abs(ai.sweep) * 180) / Math.PI) });
          label(ts ? `${text} · ${t(ts.at === 'both' ? 'sketch.label.tangentBoth' : 'sketch.label.tangent')}` : text, arcMid(lastPt, e, b), ts ? 'grip' : undefined);
          // 접하는 선 쪽 끝에 점 표시
          if (ts) this.points([...(ts.at !== 'end' ? [lastPt] : []), ...(ts.at !== 'start' ? [e] : [])], BLUE, 9);
        } else this.line([lastPt, e], { dashed: true, opacity: 0.6 });
      }
    } else if (this.tool === 'arcTangent') {
      if (ch.length > 1) this.line(ch);
      if (lastPt && s.chain.length >= 2 && pv && !samePoint(pv.p, lastPt)) {
        const b = bulgeTangent(lastPt, endTangent(s.chain)!, pv.p);
        if (b) {
          this.line([lastPt, ...arcPoints(lastPt, pv.p, b), pv.p], { opacity: 0.85 });
          const ai = arcInfo(lastPt, pv.p, b);
          label(tf('sketch.label.arc', { r: fmtS(ai.radius), deg: fmtS((Math.abs(ai.sweep) * 180) / Math.PI) }), arcMid(lastPt, pv.p, b));
        } else this.line([lastPt, pv.p], { opacity: 0.85 });
      }
      if (s.chain.length < 2) for (const c of s.opens) this.points([xy(c[0]!), xy(c[c.length - 1]!)], BLUE, 9); // 이어 그릴 수 있는 끝점
    } else if (this.tool === 'arcCenter' && s.center) {
      const c = s.center;
      if (!s.arcStart && pv) {
        const r = Math.hypot(pv.p[0] - c[0], pv.p[1] - c[1]);
        this.line([c, pv.p], { dashed: true, opacity: 0.6 });
        if (r > 0) label(tf('sketch.label.radius', { r: fmtS(r) }), [(c[0] + pv.p[0]) / 2, (c[1] + pv.p[1]) / 2]);
      } else if (s.arcStart) {
        const sw = this.sweep.acc;
        this.line([c, s.arcStart], { dashed: true, opacity: 0.5 });
        if (Math.abs(sw) > 1e-3) {
          const arc = centerArc(c, s.arcStart, sw);
          this.line(tessellateChain(arc), { opacity: 0.85 });
          const end = xy(arc[arc.length - 1]!);
          this.line([c, end], { dashed: true, opacity: 0.5 });
          const r = Math.hypot(s.arcStart[0] - c[0], s.arcStart[1] - c[1]);
          label(tf('sketch.label.arc', { r: fmtS(r), deg: fmtS((sw * 180) / Math.PI) }), end, undefined, 0, -18);
        }
      }
    } else if ((this.tool === 'circle' || this.tool === 'polygon') && s.center && pv) {
      const c = s.center;
      const r = Math.hypot(pv.p[0] - c[0], pv.p[1] - c[1]);
      if (r > 0.01) {
        const ang = Math.atan2(pv.p[1] - c[1], pv.p[0] - c[0]);
        const loop = this.tool === 'circle' ? circleLoop(c, r, ang) : polygonLoop(c, r, this.options.sides, ang);
        this.line(tessellateLoop(loop), { loop: true, opacity: 0.85 });
        this.line([c, pv.p], { dashed: true, opacity: 0.6 });
        const text = this.tool === 'polygon' ? tf('sketch.label.polygon', { r: fmtS(r), n: this.options.sides }) : tf('sketch.label.radius', { r: fmtS(r) });
        label(text, [(c[0] + pv.p[0]) / 2, (c[1] + pv.p[1]) / 2]);
      }
    } else if (this.tool === 'spline') {
      if (ch.length > 1) this.line(ch);
      const closing = pv && lastPt && samePoint(pv.p, s.chain[0]!) ? closeSpline(s) : null;
      if (closing) this.line(tessellateLoop(closing.loops[closing.loops.length - 1]!), { loop: true, opacity: 0.85 });
      else if (lastPt) {
        const pts = [...s.spline, ...(pv && !samePoint(pv.p, s.spline.at(-1) ?? lastPt) ? [pv.p] : [])];
        const { chain } = commitSpline({ ...s, chain: [lastPt], spline: pts });
        this.line(tessellateChain(chain), { opacity: 0.85 });
      }
      this.points([...s.spline], SK_COLOR, 6);
    } else if (this.tool === 'line') {
      if (s.chain.length) this.line(pv ? [...ch, pv.p] : ch);
      if (lastPt && pv) {
        const len = Math.hypot(pv.p[0] - lastPt[0], pv.p[1] - lastPt[1]);
        if (len > 0) {
          label(fmtS(len), [(lastPt[0] + pv.p[0]) / 2, (lastPt[1] + pv.p[1]) / 2]);
          let deg = (Math.atan2(pv.p[1] - lastPt[1], pv.p[0] - lastPt[0]) * 180) / Math.PI;
          if (deg < 0) deg += 360;
          label(`∠ ${fmtS(deg)}°`, pv.p, 'ang', 34, -18);
        }
      }
    } else if (this.tool === 'rect' && s.rectStart && pv) {
      const a = s.rectStart;
      const b = pv.p;
      this.line([[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]], { loop: true, opacity: 0.85 });
      const w = Math.abs(b[0] - a[0]);
      const hh = Math.abs(b[1] - a[1]);
      if (w > 0) label(fmtS(w), [(a[0] + b[0]) / 2, a[1]]);
      if (hh > 0) label(fmtS(hh), [b[0], (a[1] + b[1]) / 2]);
    } else if (ch.length > 1) this.line(ch);
    if (pv?.guide) {
      const { a, ang } = pv.guide;
      const F = this.host.vp.view.halfHeight * 6;
      this.line([[a[0] - Math.cos(ang) * F, a[1] - Math.sin(ang) * F], [a[0] + Math.cos(ang) * F, a[1] + Math.sin(ang) * F]], { color: BLUE, dashed: true, opacity: 0.55 });
    }
    if (pv?.dir) {
      const { kind, line } = pv.dir;
      if (line) this.snapHighlight(line);
      labels.push({ text: t(`snap.dir.${kind}`), x: pv.p[0], y: pv.p[1], z: this.z, kind: 'ang', dx: 34, dy: pv.line ? 38 : 18 });
    }
    if (pv?.align) this.line([pv.align, pv.p], { color: ORANGE, dashed: true, opacity: 0.8 });

    const verts: Point2[] = [...s.loops.flatMap((l) => l.map(xy)), ...s.opens.flatMap((l) => l.map(xy)), ...s.chain.map(xy)];
    for (const q of [s.rectStart, s.arcEnd, s.center, s.arcStart, s.axisStart]) if (q) verts.push(q);
    if (pv && this.tool !== 'modify') verts.push(pv.p);
    this.points(verts, SK_COLOR, 5);
    // 스플라인이 지나는 점: 수정 도구로 끌 수 있다
    this.points([...s.loops, ...s.opens, s.chain].flatMap((l) => l.flatMap((v) => splineOf(v)?.points ?? [])), SK_COLOR, this.tool === 'modify' ? 7 : 4);
    if (pv?.snap) snap = pv.p;
    if (pv?.line) {
      snap = pv.p;
      labels.push(lineSnapLabel(pv.line, pv.p, this.z));
      if (pv.line.kind !== 'cross') this.snapHighlight(pv.line.line);
    }
    if (pv?.center) labels.push({ text: t('snap.center'), x: pv.p[0], y: pv.p[1], z: this.z, kind: 'ang', dx: 34, dy: 18 });

    this.host.overlays.set(labels, snap ? [snap[0], snap[1], this.z] : null, pv?.center ? 'center' : pv?.line?.kind);
    this.host.wall?.preview(this.wallEdges());
    this.host.vp.requestRender();
  }

  /** 전체 보기 범위에 넣을 점 */
  boundsPoints(): THREE.Vector3[] {
    const s = this.state;
    const pts = [...s.loops.flatMap((l) => tessellateLoop(l)), ...s.opens.flatMap((l) => tessellateChain(l)), ...tessellateChain(s.chain), ...s.spline, ...(s.axis ?? [])];
    return pts.map((p) => new THREE.Vector3(p[0], p[1], this.z));
  }

  // ───────── 안내 ─────────
  hint(): string {
    const s = this.state;
    const a = this.anchor();
    switch (this.tool) {
      case 'modify':
        if (this.selection?.si !== undefined) return t('hint.modify.splinePoint');
        if (this.selection?.vi != null) return t('hint.modify.vertex');
        if (this.edgeDrag?.moved) return t('hint.modify.push');
        if (this.picked.length) return tf(this.picked.length === 1 ? 'hint.modify.edge' : 'hint.modify.loop', { n: this.picked.length });
        if (this.hoverEdge?.chain) return t('hint.modify.chain');
        return t('hint.modify');
      case 'line':
        return t(a ? 'hint.line.next' : 'hint.line.start');
      case 'rect':
        return t(a ? 'hint.rect.next' : 'hint.rect.start');
      case 'arc':
        if (!s.chain.length) return t('hint.arc.start');
        return t(s.arcEnd ? 'hint.arc.through' : 'hint.arc.end');
      case 'arcCenter':
        if (!s.center) return t('hint.arcCenter.center');
        return t(s.arcStart ? 'hint.arcCenter.end' : 'hint.arcCenter.start');
      case 'arcTangent':
        return t(s.chain.length >= 2 ? 'hint.arcTangent.end' : 'hint.arcTangent.start');
      case 'spline':
        return t(s.spline.length >= 2 || (s.spline.length && s.chain.length > 1) ? 'hint.spline.more' : a ? 'hint.spline.next' : 'hint.spline.start');
      case 'circle':
        return t(a ? 'hint.circle.next' : 'hint.circle.start');
      case 'polygon':
        return tf(a ? 'hint.polygon.next' : 'hint.polygon.start', { n: this.options.sides });
      case 'axis':
        return t(a ? 'hint.axis.end' : 'hint.axis.start');
      case 'pick':
        return t(this.pickLifts ? 'hint.pick.height' : 'hint.pick');
      case 'offset':
        return tf(this.offsetChain ? 'hint.offset.chain' : 'hint.offset', { d: fmtS(this.options.offset) });
      case 'fillet':
        if (this.filletPair) return t('hint.fillet.radius');
        return tf(this.filletFirst ? 'hint.fillet.second' : 'hint.fillet', { r: fmtS(this.options.fillet) });
      case 'trim':
        return t(this.filletFirst ? 'hint.trim.second' : 'hint.trim');
      case 'split':
        return t(!this.options.splitInner ? 'hint.split' : this.splitFirst ? 'hint.split.second' : 'hint.split.first');
    }
  }

  // ───────── 이동 · 복사 · 대칭 (src/ui/transformTool.ts가 부름) ─────────
  /** 변환 대상 변 (미리보기는 변마다) */
  transformTargets(): { ref: EdgeHit; pts: Loop; closed: boolean }[] {
    const s = this.session.state;
    return this.picked.flatMap((r) => {
      const seg = edgeSeg(s, r);
      return seg ? [{ ref: r, pts: seg, closed: false }] : [];
    });
  }

  setGhost(ghost: { pts: Loop; closed: boolean }[] | null): void {
    this.ghost = ghost;
    this.redraw();
  }

  /** 고른 곡선에 변환 적용. copies = 0이면 제자리 변환, n이면 원본을 두고 n개 복사(이동은 1·d, 2·d …) */
  applyTransform(T: PlaneTransform, copies: number, label: 'sketch.step.move' | 'sketch.step.copy' | 'sketch.step.mirror' | 'sketch.step.rotate' | 'sketch.step.scale', again = false): void {
    const s = this.session.state;
    const targets = this.transformTargets();
    if (!targets.length) return;
    const step = (k: number): PlaneTransform => (T.kind === 'move' ? { kind: 'move', d: [T.d[0] * k, T.d[1] * k] } : T);
    const edges = targets.map((tg) => tg.ref);
    this.ghost = null;
    if (copies === 0) {
      // 제자리: 고른 변의 끝점을 옮기고, 이어진 다른 선은 늘어나 따라온다
      const r = transformEdges(s, edges, T);
      if (!r) return this.host.toast(t('sketch.msg.pushZero'));
      const moved = targets.map((tg): [Point2, Point2] => [roundPt(transformPoint(tg.pts[0]!, T)), roundPt(transformPoint(tg.pts[1]!, T))]);
      return this.apply(label, { ...s, loops: r.loops, opens: r.opens }, moved);
    }
    const r = copyEdges(s, edges, Array.from({ length: copies }, (_, k) => step(k + 1)));
    // 다중 복사: 원본을 고른 채로 두어야 다음 자리에 또 복사된다
    this.apply(label, { ...s, loops: r.loops, opens: r.opens }, again ? targets.map((tg): [Point2, Point2] => [xy(tg.pts[0]!), xy(tg.pts[1]!)]) : []);
  }

  /** 대칭축 후보: 스케치 곡선과 다른 요소의 직선 변 */
  axisCandidates(): PickEdge[] {
    const out: PickEdge[] = [];
    this.forEachCurve((_ref, pts, closed) => {
      const ne = closed ? pts.length : pts.length - 1;
      for (let i = 0; i < ne; i++) if (isLineEdge(pts[i]!)) out.push({ seg: [xy(pts[i]!), xy(pts[(i + 1) % pts.length]!)], zs: [this.z] });
    });
    return [...out, ...this.host.elementEdges().filter((e) => !bulgeOf(e.seg[0]!))];
  }

  /** 진행 중인 점 수 (속성창) */
  pendingCount(): number {
    const s = this.state;
    return s.chain.length + s.spline.length + [s.rectStart, s.arcEnd, s.center, s.arcStart, s.axisStart].filter(Boolean).length;
  }
}

/** 스플라인의 이웃한 점이 겹치는가 (곡선이 되지 않는다) */
function splineClash(pts: Loop, vi: number): boolean {
  const own = splineOf(pts[vi]!)!;
  const all = [xy(pts[vi]!), ...own.points, xy(pts[(vi + 1) % pts.length]!)];
  return all.some((p, i) => i > 0 && samePoint(p, all[i - 1]!));
}

const roundPt = (p: Point2): Point2 => [roundTo(p[0], 0), roundTo(p[1], 0)];

function insidePolygon(pt: Point2, pts: readonly Point2[]): boolean {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a[1] > pt[1] !== b[1] > pt[1] && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/** 이어진 선 → 변마다 [시작(벌지), 끝] */
function chainEdges(c: Loop, closed: boolean): Loop[] {
  return Array.from({ length: closed ? c.length : Math.max(0, c.length - 1) }, (_, i): Loop => [c[i]!, xy(c[(i + 1) % c.length]!)]);
}

/** 닫힌 선 → 시계 방향의 변들 (진행 방향의 왼쪽 = 밖) */
const outwardEdges = (l: Loop): Loop[] => chainEdges(loopArea(l) > 0 ? reverseLoop(l) : l, true);
