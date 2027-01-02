// 편집기: 모델 저장소·명령 실행기 위에 뷰포트, 리본, 속성창, 스케치, 그립을 묶는다.
// 모델은 명령으로만 바꾼다 (결정사항 2026-12-17). UI 상태(선택, 모드, 도구)는 모델 밖에 둔다.
import * as THREE from 'three';
import { failText } from './failText';
import { canScale, createDefaultCommands } from '../commands/builtin';
import { CommandExecutor } from '../commands/executor';
import type { CommandCall, CommandResult } from '../commands/types';
import { t, tf, lang, setLang, shown, stored, storedf, type Lang } from '../i18n';
import type { SnapLine } from '../geometry/lineSnap';
import { modelOsnaps, type OsnapKind } from '../geometry/osnap';
import { refCrossings, traceOf } from '../geometry/refSnap';
import { arcCenters } from '../geometry/sketch2d';
import { createEmptyModel } from '../model/factory';
import type { GlobalId } from '../model/globalId';
import { createDefaultRegistry, type ParameterRegistry } from '../model/parameters';
import { profileOf } from '../geometry/clip';
import { regionsFromLoops } from '../model/areaLine';
import { loopToProfile, profileHoleLoops, profileToLoop, tessellateChain, tessellateLoop, transformLoop, transformPoint, type Loop, type PlaneTransform } from '../model/profile';
import { ModelStore } from '../model/store';
import type { FloorAreaChoice, MeshForm, SunTime, HiddenLine, Element, Level, ModelDoc, ParamValue, PartRole, Path3D, Point3, FloorPoint, Point2, RefPlane, SweepPath, View, WorkPlane } from '../model/types';
import { roundInput } from '../model/units';
import { cross3, dirToWorld, dot3, pathLoop, planeFrame, planeFromBase, refPlaneNormal, refPlaneToWork, sweepProfileFrame, toLocal, toWorld, type Frame, type Vec3 } from '../geometry/workPlane';
import { h, retranslate } from './dom';
import { fmt, fmtS, roundTo } from './format';
import { boxMatches, BoxSelect } from './boxSelect';
import { applyGrip, gripReach, Grips, type FaceKey, type GripEdit } from './grips';
import { IfcDialog, safeName } from './ifcDialog';
import { ExportDialog, type ExportFormat } from './export/exportDialog';
import { kindName, viewDrawing } from './export/viewDrawing';
import { writeDwg } from '../io/dwg';
import { writeSkp, type SkpMaterial } from '../io/skp';
import { ModelView, type ExtrusionShape, type PartResult, type CutRange } from './modelView';
import { NO_MATERIAL_WEIGHT, SectionBox, type ClipState } from './sectionBox';
import { Dock } from './dock';
import { ProjectBrowser } from './projectBrowser';
import { InPlaceEditor, type DraftForm, type FormChange, type NewForm } from './inPlace/inPlaceEditor';
import { OcctKernelClient } from '../geometry/kernelClient';
import type { TermKey } from '../i18n';
import type { ModelQuery } from '../model/query';
import type { Entity, SurfacePattern, WallLine } from '../model/types';
import { jointsNear, pitch, surfaceOn, type SurfaceDress } from '../geometry/surface';
import { jointProps } from './propsPanel';
import { AIR, type Profile, type Underlay } from '../model/types';
import { canExplode, isCeiling, isFloor, isPlate, type CeilingElement, type FloorElement } from '../model/floor';
import { CEILING_HEIGHT, ceilingThickness } from '../model/ceiling';
import { ceilingMultiRows, ceilingPlaceProps, ceilingProps, ceilingSketchRows, ceilingTypes, currentCeilingType, type CeilingActions } from './ceilingPanel';
import { FloorJoins, roomAt, wallOutlines } from '../model/floorJoin';
import { allPoints, FloorGrips } from './floorGrips';
import { floorFacets, heightAt, SAME } from '../model/floorShape';
import { zAt } from '../geometry/prism';
import { currentFloorType, floorMultiRows, floorProps, floorSketchRows, floorTypes, type FaceActions, type FloorActions } from './floorPanel';
import { isWall, lineOf, typeLayers, wallBands, wallBaseHeight, wallHeight, wallPlan, type WallElement, type WallPlan } from '../model/wall';
import { movedWalls } from '../model/wallJoin';
import { currentWallType, wallDrawProps, wallMultiRows, wallProps, wallSettings, wallTop, wallTypes, type WallActions, type WallSettings } from './wallPanel';
import { WallGrips } from './wallGrips';
import { DEFAULT_LENS, EYE_HEIGHT } from '../geometry/camera';
import { isColored, surfaceColor } from '../model/materials';
import { openMaterialDialog } from './materialDialog';
import { openKnowledgeDialog } from './knowledgeDialog';
import { openPartDialog } from './partDialog';
import { allParts, partName } from '../model/parts';
import { openWallTypeDialog } from './wallTypeDialog';
import { checkRevolve, elementForms, elementPart, elementParts, simpleVolume, formKeyPoints, isExtrusionForm, checkEndProfile, sweepEndFrame, isExtrusionSolid, needsKernel, solidForm } from '../model/forms';
import { facingAngles, PlaneSpace } from './planeSpace';
import { normalizeProfile, profileArea, profileKeyPoints, profileToSketch } from '../model/profile';
import { NumberInput, Overlays, Toast } from './overlays';
import { help, elementProps, inPlaceEditorProps, sectionBoxProps, multiProps, opProps, projectProps, sketchProps, formSketchTitle, type KernelInfo, type PropsActions, type SketchParamKey, planeText, refPlaneProps, type PlaneChoices } from './propsPanel';
import { RIBBON, Ribbon } from './ribbon';
import { DRAW_TOOLS, SketchController, type CollectedProfile, type FormSketchKind, type PickEdge, type SketchHost, type SketchOptions, type SketchTool, type SketchDraft } from './sketch/sketchTool';
import { TransformTool, type TransformHost, type TransformOp, type TransformOptions } from './transformTool';
import { EdgePicker } from './edgePicker';
import { JointTool } from './jointTool';
import { commonPlane, edgeOnPlane, edgesToCurves, edgesToPath3d, type ModelEdge } from '../geometry/modelEdges';
import { Path3DTool } from './path3dTool';
import { path3dStartFrame } from '../geometry/path3d';
import { CAPTURE_ANGLES } from './captureAngles';
import { FileAccess, type Handle } from './fileAccess';
import { askUnsaved } from './unsavedDialog';
import { OBM_EXT, ObmError, linkedFiles, packObm, unpackObmAll, readModel } from '../io/obm';
import { DRAFT_EDIT_VERSION, DraftBox, type Draft } from '../io/drafts';
import { Autosave, type DraftContent } from './recovery/autosave';
import { askRecover } from './recovery/recoverDialog';
import { middle, RotateTool } from './rotateTool';
import { ScaleTool } from './scaleTool';
import { ViewNotes } from './viewNotes';
import { MeasureTool } from './measureTool';
import { SiteView, type SiteLook, type SiteOver } from './siteView';
import { SitePanel } from './sitePanel';
import { SunHours, type SunHit } from './sunHours';
import { planarFace } from '../geometry/planarFace';
import { DEFAULT_SUN, drawingLight, solarSite, sunOf, sunPosition, sunVector } from '../geometry/sun';
import { SunPath } from './sunPath';
import { GRID_DEFAULT, gridSettings, type GridSettings } from './gridPlane';
import { faceOffsets } from '../geometry/faceSnap';
import { mirrored, PROFILE_OVERHANG, profileAt } from '../model/wallProfile';
import { cameraTheta, elevationFrame, lookAngle, sectionFrame, type SideFrame } from '../geometry/viewPlane';
import { UnderlayFiles } from './underlay/files';
import { readIfcModel } from '../io/readIfcModel';
import type { IfcImport } from '../io/importIfc';
import { droppedFile, pickUnderlayFile, underlayFormat, type PickedFile } from './underlay/formats';
import { LinkNotice } from './underlay/linkNotice';
import { LinkSources } from './underlay/linkSources';
import { underlayProps, type UnderlayActions } from './underlay/underlayProps';
import { UnderlayView, type UnderlayStatus } from './underlay/underlayView';
import { defaultBase } from '../underlay/place';
import { askDrop } from './dropDialog';
import { forLink, linkedModels, linkLoop, mergeEntities, placedModel, placeOf } from '../io/otherModel';
import { UnderlayError, type UnderlayGeometry } from '../underlay/types';
import { FacePicker } from './facePicker';
import { ObfError, OBF_EXT, packFamily, unpackFamily } from '../io/familyFile';
import { Families, isFamily, isFloorFamily, pointOnLine, type FamilyElement } from '../model/family';
import { FamilyEditor } from './family/familyEditor';
import { openFamilyDialog } from './family/familyDialog';
import { openingMultiRows, openingPlaceProps, openingProps, type OpeningActions, type OpeningSettings, componentPlaceProps, componentProps, currentComponentType, type ComponentSettings, type WallCategory } from './family/openingPanel';
import { ComponentTool } from './family/componentTool';
import { isDrawing, sideOf, viewScale, type DrawingView } from '../model/dimension';
import { DimLayer } from './dim/dimLayer';
import { dimensionProps, dimToolProps, openDimTypeDialog, type DimActions } from './dim/dimPanel';
import { DimensionTool, type DimSettings } from './dim/dimTool';
import { RoomLayer } from './room/roomLayer';
import { roomLineProps, roomProps, roomToolProps, type RoomActions } from './room/roomPanel';
import { roomCreated, RoomTool, snapToWalls, type RoomSettings } from './room/roomTool';
import { arrangeArgs, proposalProps, RoomProposals, type Proposal, type ProposalActions, type ProposalArea } from './room/roomProposals';
import { AreaDialog } from './room/areaDialog';
import { AreaTool, areaToolProps, askFree, outlineCall, type AreaPanelActions } from './room/areaTool';
import { SplitDialog } from './room/splitDialog';
import { liftOf } from '../model/floorArea';
import { Rooms, ringsOf } from '../model/room';
import { gapLabels, OpeningTool } from './family/openingTool';
import { OpeningSymbols } from './family/shapeLines';
import { pickFile } from './pickFile';
import { RegionAsk } from './region/regionAsk';
import { ViewBar } from './viewBar';
import { ContextMenu, type MenuItem } from './contextMenu';
import { ViewCube } from './viewCube';
import { ClaudeLink, type LinkEnd, type LinkState } from './link/claudeLink';
import { LinkDialog } from './link/linkDialog';
import { ToolHost } from './link/toolHost';
import type { CaptureView } from '../mcp/tools';
import { calc } from './calc';
import { KEY_COMMANDS } from './keyCommands';
import { openFeedbackDialog } from './feedback';
import { openManualDialog } from './manualDialog';
import { viewDirection, HOME_VIEW, Viewport } from './viewport';

const SNAP_STEPS = [0, 1, 5, 10, 50, 100] as const;

/** 오른쪽 버튼 메뉴의 [반복]으로 다시 쓸 도구 */
const REPEATABLE = ['wall', 'floor', 'ceiling', 'window', 'door', 'opening', 'component', 'inPlace', 'dimension', 'room', 'refPlane', 'view-section', 'view-elevation', 'view-camera'];

/** 자동 저장하는 편집 상태: 어디를 어떻게 보며 무엇을 고치고 있었나 */
interface EditDraft {
  readonly viewId: GlobalId | null;
  readonly levelId: GlobalId | null;
  readonly cam: { readonly theta: number; readonly phi: number; readonly target: Vec3; readonly halfHeight: number };
  readonly inPlace?: { readonly editingId: GlobalId | null; readonly forms: readonly DraftForm[]; readonly selected: GlobalId | null };
  /** 형상 스케치면 그 작업 (editingId는 쓰지 않음) */
  readonly job?: FormJob;
  readonly sketch?: SketchDraft & { readonly editingId: GlobalId | null; readonly floor?: boolean; readonly ceiling?: boolean; readonly face?: boolean };
  readonly path3d?: { readonly path: Path3D; readonly drawing: boolean };
}

interface Cam {
  theta: number;
  phi: number;
  target: THREE.Vector3;
  halfHeight: number;
}

/** 인플레이스 형상 하나를 그리는 흐름 */
interface FormJob {
  readonly kind: FormSketchKind;
  readonly void: boolean;
  /** 고치는 형상 (새 형상이면 null) */
  readonly edit: Exclude<DraftForm, MeshForm> | null;
  plane: WorkPlane;
  /** 스윕 단면 단계: 그려 둔 경로 */
  readonly path?: SweepPath;
  /** 스윕 단면 단계: 3D 경로 (plane·path 대신) */
  readonly path3d?: Path3D;
  /** 작업면 이름 (면 선택·참조 평면·레벨 이름, 속성창 표시용) */
  readonly planeName?: string;
  /** 작업면을 정면으로 볼 때 화면에 담을 점들 (절대 좌표) */
  readonly focus?: readonly Vec3[];
  /** 고른 면에서 모델 안쪽이 작업면의 +쪽인가 −쪽인가 (면을 고른 경우만) */
  readonly into?: 1 | -1;
  /** 새 스윕의 단면 단계: 끝 단면을 따로 그리겠다고 함 */
  wantEnd?: boolean;
  /** 끝 단면 단계: 그려 둔 시작 단면 */
  readonly endOf?: Profile;
  /** 끝 단면에서 시작 단면으로 돌아왔을 때: 그려 두었던 것 */
  readonly start?: Profile;
  /** 경로 단계: 모서리에서 가져온 선 */
  readonly draft?: { readonly loops: readonly Loop[]; readonly opens: readonly Loop[] };
}

/** 속성창에 실 제안을 보이는 상태 */
const PROPOSALS = 'proposals';

export class App {
  /** 단축키 → 명령 (시험: 단추 없는 단축키가 없는지) */
  readonly keyCommands: Readonly<Record<string, string>> = KEY_COMMANDS;
  readonly registry = createDefaultRegistry();
  readonly store: ModelStore;
  readonly executor: CommandExecutor;
  readonly viewport: Viewport;
  readonly modelView: ModelView;
  readonly overlays: Overlays;
  readonly numInput: NumberInput;
  private readonly grips: Grips;
  private readonly wallGrips: WallGrips;
  private readonly floorGrips: FloorGrips;
  /** 단면 상자·평면도 뷰 범위 (뷰가 정함) */
  readonly sectionBox: SectionBox;
  /** 지금 열린 뷰 (앱 상태). 없거나 지워졌으면 첫 뷰(3D) */
  private activeViewId: GlobalId | null = null;
  /** 뷰마다 마지막 카메라 (파일에는 저장하지 않음) */
  private readonly cams = new Map<GlobalId, Cam>();
  private notes!: ViewNotes;
  private cameraBar!: HTMLElement;
  /** 화면에 옮겨 놓은 저장된 시점 (뷰와 눈·볼 곳) */
  private shownCam: { readonly id: GlobalId; readonly key: string } | null = null;
  /** 평면도에서 고른 단면선 */
  private sectionSel: GlobalId | null = null;
  /** 고른 참조 평면 */
  private refSel: GlobalId | null = null;
  private dimSel: GlobalId | null = null;
  /** 고른 실이나 실 구분선 */
  private roomSel: GlobalId | typeof PROPOSALS | null = null;
  private dims!: DimLayer;
  private roomLayer!: RoomLayer;
  private readonly dimSettings: DimSettings = { typeId: null, pick: 'all' };
  /** 링크 파일: 내용, 그림, 고른 것 (프로젝트 탐색기에서 고른다) */
  private under!: UnderlayView;
  private underSel: GlobalId | null = null;
  /** 마우스의 화면 자리 (링크 파일의 선은 근처만 찾는다) */
  private mouse = { x: -1e4, y: -1e4 };
  /** 인플레이스에 정해 둔 작업면 (없으면 레벨 면). z는 요소 기준면에서 */
  private ipPlane: { readonly plane: WorkPlane; readonly name: string; readonly focus: readonly Vec3[]; readonly into?: 1 | -1 } | null = null;
  /** 작업면 고르는 방법: 마지막에 쓴 것 */
  private planeMode: 'face' | 'points' | null = null;
  private refRange: THREE.Box3 | null = null;
  /** 단면도·입면도에서 레벨선을 그을 범위 */
  private sideRange: { from: Point2; to: Point2; frame: SideFrame } | null = null;
  /** 3D 뷰마다 끄기 직전 단면 상자 (다시 켜면 그대로) */
  private readonly lastBox = new Map<GlobalId, THREE.Box3>();
  private readonly dock: Dock;
  private readonly browser: ProjectBrowser;
  private vpHost!: HTMLElement;
  private viewBar!: ViewBar;
  /** 영역 묻기: 화면의 사각형과 그 안에 보이는 것 */
  region!: RegionAsk;
  /** 줄자 */
  measure!: MeasureTool;
  sunHours!: SunHours;
  siteView!: SiteView;
  sitePanel!: SitePanel;
  private readonly boxGrips: Grips;
  private readonly ribbon: Ribbon;
  private readonly props: HTMLElement;
  private readonly hintEl: HTMLElement;
  private readonly xyEl: HTMLElement;
  private readonly orthoBtn: HTMLButtonElement;
  private readonly refSnapBtn: HTMLButtonElement;
  private readonly toaster: Toast;
  private readonly ifcDialog: IfcDialog;
  private readonly exportDialog: ExportDialog;

  /** 선택한 요소들 (클릭, Ctrl+클릭, 박스) */
  selection: GlobalId[] = [];
  sketch: SketchController | null = null;
  /** 모델 인플레이스 편집 모드 */
  inPlace: InPlaceEditor | null = null;
  /** 형상 커널 (OCCT, Worker) — 처음 불리언이 필요할 때 띄운다 */
  readonly kernel = new OcctKernelClient();
  readonly underFiles = new UnderlayFiles(this.kernel);
  /** 인플레이스 새 형상의 시작·끝 기본값 */
  private formDefaults = { start: 0, end: 3000 };
  /** 지금 그리는 인플레이스 형상 (작업면 지정 → 스케치 → 스윕이면 단면) */
  private formJob: FormJob | null = null;
  /** 레벨 면이 아닌 작업면에 스케치하는 동안의 좌표 어댑터 */
  /** 이동·복사가 화면 기준(정면·측면)일 때의 작업면 */
  private opSpace: PlaneSpace | null = null;
  private space: PlaneSpace | null = null;
  /** 작업면을 정면으로 보기 전의 뷰와 3D 카메라 (형상을 끝내면 되돌림) */
  private viewBefore: { viewId: GlobalId; cam: Cam } | null = null;
  /** 진행 중인 이동·복사·대칭 */
  op: TransformTool | EdgePicker | Path3DTool | FacePicker | OpeningTool | ComponentTool | DimensionTool | RoomTool | AreaTool | JointTool | null = null;
  /** 패밀리 편집기 (처음 열 때 만든다) */
  familyEditor: FamilyEditor | null = null;
  private symbols!: OpeningSymbols;
  readonly opOptions: TransformOptions = { mirrorCopy: true, multiple: false, rotateCopy: false, detach: false };
  private box!: BoxSelect;
  ortho = true;
  snapInc = 10;
  /** 참조 평면에 스냅 */
  refSnap = true;
  /** 현재 작업 레벨 (레빗의 현재 평면도 레벨). 없거나 지워졌으면 가장 낮은 레벨 */
  private activeLevelId: GlobalId | null = null;
  private levelSel!: HTMLSelectElement;
  /** 스케치 새로 만들기 기본값 (편집 때는 요소 값을 불러오고, 이 값은 바꾸지 않음) */
  private sketchDefaults = { height: 3000, baseOffset: 0, tool: 'rect' as SketchTool };
  private readonly sketchOptions: SketchOptions = { sides: 6, offset: 100, offsetCopy: true, fillet: 300, pickHeight: false, splitInner: false };
  /** 링크의 원본 지켜보기 */
  private sources!: LinkSources;
  private notice!: LinkNotice;
  private readonly files = new FileAccess();
  /** 열린 파일 이름 (저장한 적 없으면 null) */
  private fileName: string | null = null;
  /** 마지막으로 저장했거나 연 상태 — 지금 모델과 다르면 "저장 안 됨" */
  private savedDoc!: ModelDoc;
  private fileBusy = false;
  /** 자동 저장 (이 브라우저의 보관함) */
  private readonly drafts = new DraftBox<EditDraft>();
  private autosave!: Autosave<EditDraft>;
  private autosaveWarned = false;
  private readonly cube: ViewCube;
  private linkDialog!: LinkDialog;
  /** 클로드(MCP) 연결. 사용자가 켰을 때만 */
  private link!: ClaudeLink;
  private keyBuf = '';
  private keyTime = 0;

  /** 하나만 선택했을 때 그 요소 (속성창·그립·스케치 편집) */
  get selected(): GlobalId | null {
    return this.selection.length === 1 ? this.selection[0]! : null;
  }

  constructor(root: HTMLElement) {
    this.store = new ModelStore(createEmptyModel(), this.registry);
    this.executor = new CommandExecutor(this.store, createDefaultCommands());
    this.savedDoc = this.store.doc;

    this.ribbon = new Ribbon(t('app.title'), (id) => this.onRibbon(id));
    this.props = h('div', { class: 'props', 'data-testid': 'props' });
    this.browser = new ProjectBrowser((id) => this.openView(id), (id) => this.selectUnderlay(id), { state: (u) => this.sources.info(u).state, folder: () => this.sources.folderName, chooseFolder: () => void this.chooseFolder() }, () => this.areaDialog.show(true));
    this.dock = new Dock(this.props, this.browser.el);
    const vpHost = h('main', { class: 'viewport', 'data-testid': 'viewport' });
    this.vpHost = vpHost;
    const toastEl = h('div', { class: 'toast', 'data-testid': 'toast' });
    this.hintEl = h('span', { class: 'hint', 'data-testid': 'status-hint' });
    this.xyEl = h('span', { class: 'xy', 'data-testid': 'status-xy', text: 'X —   Y —' });
    this.orthoBtn = h('button', { class: 'sbtn on', title: t('status.ortho.title'), 'data-testid': 'status-ortho' });
    this.orthoBtn.addEventListener('click', () => this.toggleOrtho());
    this.refSnapBtn = h('button', { class: 'sbtn on', title: t('status.refSnap.title'), 'data-testid': 'status-refsnap' });
    this.refSnapBtn.addEventListener('click', () => this.toggleRefSnap());
    const snapSel = h('select', { title: t('status.snap.title'), 'data-testid': 'status-snap' });
    for (const v of SNAP_STEPS) snapSel.append(h('option', { value: v, text: v ? `${v} mm` : t('status.snap.off'), selected: v === this.snapInc }));
    snapSel.addEventListener('change', () => {
      this.snapInc = Number(snapSel.value);
      snapSel.blur();
    });
    this.levelSel = h('select', { title: t('status.level.title'), 'data-testid': 'status-level' });
    this.levelSel.addEventListener('change', () => {
      this.setActiveLevel(this.levelSel.value as GlobalId);
      this.levelSel.blur();
    });
    const status = h(
      'footer',
      { class: 'status' },
      this.hintEl,
      this.xyEl,
      h('span', {}, `${t('status.level')} `, this.levelSel),
      h('span', {}, `${t('status.ortho')} `, this.orthoBtn),
      h('span', {}, `${t('status.snap')} `, snapSel),
      h('span', {}, `${t('status.refSnap')} `, this.refSnapBtn),
      h('span', { class: 'muted', 'data-testid': 'status-units', text: t('status.units') }),
    );
    this.ifcDialog = new IfcDialog(this.store, (m) => this.toast(m), this.kernel, (id) => this.underFiles.bytes.get(id));
    this.exportDialog = new ExportDialog({ toast: (m) => this.toast(m), refuse: (f) => (f === 'skp' || isDrawing(this.activeView()) ? null : t('export.dwg.viewOnly')), make: (f) => this.exportFile(f) });
    this.viewBar = new ViewBar({
      change: (c) => {
        const v = this.activeView();
        if (v) this.run({ command: 'view.edit', args: { viewId: v.id, ...c } });
      },
      sun: {
        change: (c) => {
          const v = this.activeView();
          if (v) this.run({ command: 'view.edit', args: { viewId: v.id, ...c } });
        },
        preview: (sun) => {
          this.sunDrag = sun;
          this.applySun();
        },
        site: (c) => this.run({ command: 'project.setLocation', args: c }),
        opened: () => this.applySun(),
      },
      thinLines: () => this.setThinLines(!this.thinLines),
      grid: ({ on, ...c }) => {
        const flat = !!this.flatFrame();
        this.setGrid({ ...this.grid, ...c, ...(on === undefined ? {} : flat ? { on2d: on } : { on3d: on }) });
      },
      measure: () => this.toggleMeasure(),
      sunHours: () => this.toggleSunHours(),
      editParts: () => openPartDialog(this.vpHost.parentElement!, { query: () => this.store.query(), run: (command, args) => this.run<{ partId?: GlobalId }>({ command, args }) }),
      askRegion: () => this.region.toggle(),
      hideTemp: () => this.hideSelected(false),
      isolate: () => this.hideSelected(true),
      endTemp: () => this.endTemp(),
      keepTemp: () => this.keepTemp(),
      hideLines: () => this.toggleHideLines(),
      hideInView: () => this.hideInView(),
      reveal: () => this.toggleReveal(),
      unhideInView: () => this.unhideInView(),
    });
    root.replaceChildren(this.ribbon.el, this.dock.el, vpHost, this.viewBar.el, status, this.ifcDialog.el, this.exportDialog.el);
    const tools = new ToolHost(this);
    this.link = new ClaudeLink({ tools: tools.tools, call: (name, args) => tools.call(name, args), title: () => document.title, changed: (s, end) => this.linkChanged(s, end) });
    this.linkDialog = new LinkDialog(() => (this.link.state === 'off' ? this.link.start() : this.link.stop()));
    root.append(this.linkDialog.el);
    this.linkDialog.update('off');
    root.append(this.splitDialog.el, this.areaDialog.el);
    this.ribbon.linkButton.addEventListener('click', () => this.linkDialog.show(true));
    this.ribbon.onLang = (next) => this.switchLang(next);
    this.ribbon.manualButton.addEventListener('click', () => void openManualDialog(this.vpHost.parentElement!, () => this.ribbon.markManual()));
    this.ribbon.notesButton.addEventListener('click', () => openKnowledgeDialog(this.vpHost.parentElement!));
    this.ribbon.feedbackButton.addEventListener('click', () => void openFeedbackDialog(this.vpHost.parentElement!, {
      snapshot: () => (this.familyEditor?.isOpen ? this.familyEditor.tools.capture('current') : this.viewport.snapshot()),
      toast: (m) => this.toast(m),
    }));

    this.viewport = new Viewport(vpHost);
    this.sunPath = new SunPath(this.viewport.scene);
    vpHost.append(toastEl, this.guideEl);
    this.toaster = new Toast(toastEl);
    this.overlays = new Overlays(this.viewport);
    this.numInput = new NumberInput(vpHost);
    this.viewport.pivotProvider = () => this.turnCenter();
    this.cube = new ViewCube(this.viewport, vpHost);
    this.modelView = new ModelView(this.viewport, this.store, this.kernel);
    this.symbols = new OpeningSymbols(this.viewport);
    this.sources = new LinkSources({ links: () => this.store.query().underlays(), changed: () => this.sourcesChanged() });
    this.notice = new LinkNotice({ project: () => this.store.doc.projectId, sources: this.sources, links: () => this.store.query().underlays(), reload: (list) => void this.reloadLinks(list), chooseFolder: () => void this.chooseFolder(), unlock: () => void this.sources.unlock() });
    vpHost.append(this.notice.el, this.proposalBar);
    this.under = new UnderlayView(this.viewport, this.store, this.underFiles);
    this.under.onChange = (id) => {
      if (this.under.status(id) === 'failed') this.toast(tf('underlay.msg.failed', { name: this.store.query().get(id, 'underlay')?.name ?? '' }));
      if (this.fitUnder === id) {
        this.fitUnder = null;
        if (this.under.status(id) === 'ready') this.fitUnderlay(id);
      }
      this.refresh();
    };
    // 커널 결과가 오면 속성창(체적)을 새로
    this.modelView.onKernelResult = (id) => {
      if (this.selection.includes(id)) this.renderProps();
      if (this.fitWhenReady && !this.modelView.busy) {
        this.fitWhenReady = false;
        this.viewport.fit();
      }
    };
    this.viewport.shadowBounds = () => this.shadowBox();
    this.viewport.boundsProvider = () => {
      const side = this.sideBounds();
      if (side) return side.union(this.under.bounds());
      const box = this.modelView.bounds().union(this.under.bounds()).union(this.siteView?.bounds(this.store.query().all('site')[0]) ?? new THREE.Box3());
      const ipMesh = this.inPlace?.resultMesh(); // 편집 중인 인플레이스도
      if (ipMesh) box.expandByObject(ipMesh);
      if (this.op instanceof Path3DTool) for (const p of this.op.bounds()) box.expandByPoint(p);
      const fr = this.space?.frame;
      for (const p of this.sketch?.boundsPoints() ?? []) box.expandByPoint(fr ? new THREE.Vector3(...toWorld(fr, [p.x, p.y], p.z)) : p);
      return box;
    };
    this.grips = new Grips({
      vp: this.viewport,
      // 인플레이스 편집 중이면 그립 대상은 고른 형상(id = 형상 id)
      preview: (id, edit) => (this.inPlace ? this.inPlace.previewShape(id, edit?.shape ?? null) : this.modelView.preview(id, edit?.shape ?? null)),
      commit: (id, edit) => (this.inPlace ? this.commitFormGrip(id, edit) : this.commitGrip(id, edit)),
      askDistance: (id, key, at) => this.askGripDistance(id, key, at),
      doubleClick: (id) => {
        const f = this.inPlace?.form(id);
        if (f) this.editForm(f);
        else if (!this.inPlace) this.enterSketch(id);
      },
      valid: (id, edit) => !this.inPlace || this.inPlace.canApply(id, edit.shape),
      rejected: (reach) => this.toast(reach === null ? t('grip.dropped.zero') : tf('grip.dropped', { d: fmtS(reach) })),
      labels: (specs) => this.overlays.set(specs, null),
      alignCandidates: (except) => this.alignCandidates(except),
      alignPlanes: () => (this.refSnap ? this.store.query().refPlanes().map((r) => ({ at: new THREE.Vector3(...r.line[0]), n: new THREE.Vector3(...refPlaneNormal(r)) })) : []),
      snapIncrement: () => this.snapInc,
    });
    this.wallGrips = new WallGrips({
      vp: this.viewport,
      snapPoints: (id) => [...this.elementSnapPoints(id), ...this.underlayPoints().map((p): Point2 => [p[0]!, p[1]!])],
      ortho: () => this.ortho,
      snapIncrement: () => this.snapInc,
      refLines: () => this.refLines(),
      preview: (id, line) => {
        const q = this.store.query();
        const el = q.get(id, 'element');
        if (isWall(el)) this.modelView.ghost(line && bandShapes({ ...wallPlan(el, q, this.registry), line }, q.baseZ(el, this.registry), wallHeight(el, q, this.registry)));
      },
      commit: (elementId, line) => void this.run({ command: 'wall.edit', args: { elementId, line } }),
      toggleJoin: (id, end) => {
        const key = end === 'a' ? 'noJoinStart' : 'noJoinEnd';
        const off = this.store.query().get(id, 'element')?.params[key] === true;
        if (this.run({ command: 'params.set', args: { id, params: { [key]: off ? null : true } } }).ok) this.toast(t(off ? 'msg.joinOn' : 'msg.joinOff'));
      },
      labels: (specs) => this.overlays.set(specs, null),
    });
    this.floorGrips = new FloorGrips({
      vp: this.viewport,
      numInput: this.numInput,
      snapPoints: (id) => [...this.elementSnapPoints(id), ...this.underlayPoints().map((p): Point2 => [p[0]!, p[1]!])],
      snapIncrement: () => this.snapInc,
      refLines: () => this.refLines(),
      preview: (id, recipe) => {
        const el = this.store.query().get(id, 'element');
        if (!recipe || !el) return this.modelView.ghost(null);
        const z = this.store.query().baseZ(el, this.registry);
        const segs = floorFacets(recipe).flatMap((f) => [f.region.outer, ...f.region.holes].flatMap((r) => r.flatMap((p, i) => [p, r[(i + 1) % r.length]!].flatMap((v) => [v[0], v[1], z + zAt(f.h, v[0], v[1])]))));
        this.modelView.ghost([], [new Float32Array(segs)]);
      },
      commitPoints: (id, points, folds) => this.setFloorPoints(id, points, folds),
      commitSlope: (elementId, slope) => void this.run({ command: 'floor.setSlope', args: { elementId, slope } }),
      selected: () => this.refresh(),
      toast: (m) => this.toast(m),
    });
    this.sectionBox = new SectionBox(this.viewport);
    this.modelView.onMeshesChanged = () => this.updateSectionCaps();
    this.setThinLines(remembered(THIN_KEY));
    this.setGrid(rememberedGrid());
    // 단면 상자 면 그립: 놓을 때·드래그 중 모두 뷰 상태만 바뀜 (모델·실행 취소와 무관)
    let boxBefore: ExtrusionShape | null = null;
    this.boxGrips = new Grips(
      {
        vp: this.viewport,
        preview: (_id, edit) => {
          boxBefore ??= this.sectionBox.shape();
          if (!this.sectionBox.setFromShape(edit?.shape ?? boxBefore)) this.sectionBox.setFromShape(boxBefore);
          if (!edit) boxBefore = null;
        },
        commit: (_id, edit) => {
          boxBefore = null;
          if (!this.sectionBox.setFromShape(edit.shape)) this.toast(t('msg.sectionBoxTooSmall'));
          else this.saveSectionBox(this.sectionBox.box.clone());
          this.refresh();
        },
        askDistance: (_id, key, at) =>
          this.numInput.open(at, { width: this.viewport.width, height: this.viewport.height }, '', t('grip.input'), (str) => {
            const v = calc(str);
            if (!str.trim()) return;
            if (!Number.isFinite(v)) return this.toast(t('msg.needNumber'));
            const edit = applyGrip(this.sectionBox.shape(), key, roundTo(v, 0));
            if (!edit || !this.sectionBox.setFromShape(edit.shape)) return this.toast(t('msg.sectionBoxTooSmall'));
            this.saveSectionBox(this.sectionBox.box.clone());
          }),
        doubleClick: () => {},
        rejected: () => this.toast(t('msg.sectionBoxTooSmall')),
        labels: (specs) => this.overlays.set(specs, null),
        alignCandidates: () => this.alignCandidates('' as GlobalId),
        snapIncrement: () => this.snapInc,
      },
      'sbox',
    );
    this.notes = new ViewNotes({
      vp: this.viewport,
      sections: () => {
        const q = this.store.query();
        return this.activeView()?.viewType === 'plan' ? q.views().filter((v) => v.viewType === 'section') : [];
      },
      cameras: () => {
        const v = this.activeView();
        const q = this.store.query();
        if (v?.viewType !== 'plan') return [];
        // 눈이 이 층(다음 레벨 아래)에 있는 것. 맨 아래층에는 그보다 낮은 것도
        const levels = q.levels();
        const i = levels.findIndex((l) => l.id === v.levelId);
        const [lo, hi] = [i > 0 ? levels[i]!.elevation : -Infinity, levels[i + 1]?.elevation ?? Infinity];
        return q.views().flatMap((x) => (x.viewType === '3d' && x.camera && x.camera.eye[2] >= lo && x.camera.eye[2] < hi ? [{ ...x, camera: x.camera }] : []));
      },
      commitCamera: (id, camera) => {
        const c = this.store.query().get(id, 'view');
        const now = c?.viewType === '3d' ? c.camera : undefined;
        const [eye, target] = [camera.eye ?? now?.eye, camera.target ?? now?.target];
        if (eye && target && Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]) < 1) return this.toast(t('msg.cameraNear'));
        this.run({ command: 'view.edit', args: { viewId: id, camera } });
      },
      levels: () => {
        const r = this.sideRange;
        return r && this.sideFrame() ? { ...r, list: this.store.query().levels() } : null;
      },
      refPlanes: () => this.store.query().refPlanes(),
      refExtent: (r) => this.refExtent(r),
      showAllRefs: () => this.op?.op === 'pickFace' || this.op?.op === 'workPlane',
      selectRef: (id) => this.selectRef(id),
      commitRef: (id, line) => this.run({ command: 'refPlane.edit', args: { refPlaneId: id, line } }),
      alignRef: (r, d, e) => this.alignRef(r, d) ?? this.throughPoint(r, e),
      snapPoint: (e) => this.pointNear(e),
      selected: () => this.sectionSel ?? this.refSel,
      interactive: () => !this.op && !this.sketch && !this.inPlace,
      ortho: () => this.ortho,
      snapIncrement: () => this.snapInc,
      select: (id) => this.selectSection(id),
      open: (id) => this.openView(id),
      commit: (id, change) => this.run({ command: 'view.edit', args: { viewId: id, ...change } }),
      editLevel: (id, z, at) =>
        this.numInput.edit(at, { width: this.viewport.width, height: this.viewport.height }, fmtS(z), t('props.level.elevation'), (str) => {
          const v = calc(str);
          if (!str.trim() || !Number.isFinite(v)) return this.toast(t('msg.needNumber'));
          if (v !== z) this.run({ command: 'level.edit', args: { levelId: id, elevation: roundTo(v, 0) } });
        }),
    });
    this.dims = new DimLayer({
      vp: this.viewport,
      query: () => this.store.query(),
      registry: this.registry,
      view: () => (this.inPlace ? undefined : this.activeView()),
      selected: () => this.dimSel,
      interactive: () => !this.op && !this.sketch && !this.inPlace && !this.region?.armed && !this.measure?.on && !this.sunHours?.on,
      select: (id) => this.selectDim(id),
      move: (dimensionId, through) => void this.run({ command: 'dimension.edit', args: { dimensionId, through } }),
    });
    this.roomLayer = new RoomLayer({
      vp: this.viewport,
      query: () => this.store.query(),
      registry: this.registry,
      view: () => (this.inPlace || this.sketch ? undefined : this.activeView()),
      selected: () => (this.roomSel === PROPOSALS ? null : this.roomSel),
      proposals: () => this.proposals(),
      openProposals: () => this.showProposals(),
      interactive: () => !this.op && !this.sketch && !this.inPlace && !this.region?.armed && !this.measure?.on && !this.sunHours?.on,
      select: (id) => this.selectRoom(id),
      rename: (id) => this.nameRoom(id),
      moveLabel: (roomId, at) => void this.run({ command: 'room.edit', args: { roomId, at } }),
      moveLine: (roomLineId, [a, b]) => void this.run({ command: 'roomLine.edit', args: { roomLineId, a, b } }),
      snap: (p, from) => {
        const v = this.activeView();
        return v?.viewType === 'plan' ? snapToWalls(p, from, Rooms.of(this.store.query(), this.registry), v.levelId, 10 * this.viewport.worldPerPixel()) : p;
      },
    });
    this.box = new BoxSelect(this.viewport);
    this.measure = new MeasureTool(
      {
        vp: this.viewport,
        edges: () => {
          const sk = this.sketch;
          const f = this.space?.frame ?? planeFrame({ z: sk?.z ?? 0 });
          const drawn = sk ? [...sk.session.state.loops.map((l) => [...l, l[0]!]), ...sk.session.state.opens].flatMap((l) => ((p) => p.slice(1).map((q, i): ModelEdge => ({ owner: 'sketch', pts: [toWorld(f, p[i]!), toWorld(f, q)] })))(tessellateChain(l))) : [];
          return [...this.modelEdges().filter((e) => e.owner === 'inPlace' || this.modelView.isShown(e.owner as GlobalId)), ...drawn];
        },
        nearEdges: (m) => this.under.near(m, 14).map((n) => n.edge),
        points: () => this.underlayPoints(),
        joints: (e) => this.nearJoints(e),
        surface: (e) => this.modelView.surfaceAt(e),
        plane: (e) => {
          const { frame: f } = this.viewport.gridState;
          const ray = this.viewport.ray(e);
          const n = new THREE.Vector3(...f.w);
          // 작업면을 옆에서 보면 화면과 나란한 면에
          const on = Math.abs(ray.direction.dot(n)) > 0.02 ? new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(...f.o)) : new THREE.Plane().setFromNormalAndCoplanarPoint(ray.direction, this.viewport.view.target);
          const p = ray.intersectPlane(on, new THREE.Vector3());
          return p && [p.x, p.y, p.z];
        },
        facing: () => {
          if (this.viewport.isPerspective) return null;
          const d = viewDirection(this.viewport.view.theta, this.viewport.view.phi);
          const axes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], ...(this.space ? [this.space.frame.w] : [])];
          return axes.find((a) => Math.abs(d.x * a[0] + d.y * a[1] + d.z * a[2]) > 1 - 1e-6) ?? (this.viewport.lockRotation ? [d.x, d.y, d.z] : null);
        },
        ortho: () => this.ortho,
        changed: () => {
          this.viewBar.setMeasure(this.measure.on);
          this.refresh();
        },
      },
      this.vpHost,
    );
    this.sunHours = new SunHours(
      {
        vp: this.viewport,
        signature: () => [...this.modelView.visibleMeshes(), ...this.under.solidMeshes()].map((m) => `${m.geometry.uuid}@${m.position.z}:${m.parent?.matrix.elements.join() ?? ''}`).join('|') + `|${this.clearMaterials()}`,
        blockers: () => this.sunBlockers(),
        hit: (e) => this.sunHit(e),
        site: () => this.store.query().all('site')[0],
        toast: (m) => this.toast(m),
        changed: () => {
          this.viewBar.setSunHours(this.sunHours.on);
          this.refresh();
        },
      },
      this.vpHost,
    );
    this.siteView = new SiteView(this.viewport);
    this.sitePanel = new SitePanel(
      {
        vp: this.viewport,
        site: () => this.store.query().all('site')[0],
        draw: () => this.enterLot(),
        location: (c) => void this.run({ command: 'project.setLocation', args: c }),
        removeBoundary: () => void this.run({ command: 'site.setBoundary', args: { remove: true } }),
        setback: (c) => void this.run({ command: 'site.setSetback', args: c ? (c as object) : { off: true } }),
        sides: (sides) => void this.run({ command: 'site.setSides', args: { sides } }),
        nameOf: (id) => this.store.query().get(id, 'element')?.name ?? '',
        select: (id) => this.select(id),
        changed: () => this.refresh(),
      },
      this.vpHost,
    );
    this.region = new RegionAsk({
      vp: this.viewport,
      model: this.modelView,
      query: () => this.store.query(),
      view: () => this.activeView(),
      camera: () => this.camNow(),
      goTo: (viewId, cam) => this.goTo(viewId, cam),
      linked: () => this.link.state === 'on',
      toast: (m) => this.toast(m),
      armed: (on) => this.viewBar.setRegion(on),
    }, this.vpHost);
    // 투시 뷰: 저장한 시점에서 움직이면 저장·되돌리기 단추
    const camButton = (text: string, id: string, run: () => void) => {
      const b = h('button', { class: 'lv-add', text, 'data-testid': id });
      b.addEventListener('click', () => (b.blur(), run()));
      return b;
    };
    this.cameraBar = h('div', { class: 'camera-bar', 'data-testid': 'camera-bar' }, camButton(t('camera.save'), 'camera-save', () => this.saveCamera()), camButton(t('camera.back'), 'camera-back', () => ((this.shownCam = null), this.applyCamera(this.activeView()))));
    this.vpHost.append(this.cameraBar);
    this.viewport.onCamera(() => this.syncCameraBar());
    window.addEventListener('keyup', (e) => this.viewport.walkKey(e.key, false));
    window.addEventListener('blur', () => this.viewport.stopWalking());
    this.store.subscribe(() => {
      const q = this.store.query();
      if (this.sectionSel && !q.get(this.sectionSel, 'view')) this.sectionSel = null;
      if (this.refSel && !q.get(this.refSel, 'refPlane')) this.refSel = null;
      if (this.dimSel && !q.get(this.dimSel, 'dimension')) this.dimSel = null;
      if (this.roomSel && this.roomSel !== PROPOSALS && !q.get(this.roomSel, 'room') && !q.get(this.roomSel, 'roomLine')) this.roomSel = null;
      this.checkProposals();
      if (this.areaDialog.isOpen) this.areaDialog.render();
      if (this.op instanceof RoomTool || this.op instanceof AreaTool) this.op.redraw();
      if (this.underSel && !q.get(this.underSel, 'underlay')) this.underSel = null;
      // 열린 뷰가 없어졌으면(지우기, 실행 취소) 첫 뷰로
      if (this.activeViewId && !q.get(this.activeViewId, 'view')) {
        this.activeViewId = null;
        const first = q.views()[0];
        if (first) this.openView(first.id);
      }
      const alive = this.selection.filter((id) => q.get(id, 'element'));
      if (alive.length !== this.selection.length) this.setSelection(alive);
      this.refresh();
    });
    this.bindCanvas();
    window.addEventListener('keydown', (e) => this.onKey(e));
    // 저장 안 한 변경이 있으면 탭을 닫거나 새로고침할 때 브라우저가 묻는다
    window.addEventListener('beforeunload', (e) => {
      if (this.dirty || this.sketch || this.inPlace || this.familyEditor?.changed) e.preventDefault();
    });
    this.autosave = new Autosave(this.drafts, {
      stamp: () => {
        const sk = this.sketch;
        const op = this.op instanceof Path3DTool ? this.op : null;
        const sp = this.savedDoc.entities;
        return [this.store.doc.entities, sp, this.fileName, this.inPlace?.session.state, sk?.session.state, sk?.height, sk?.baseOffset, sk?.angles.start, sk?.angles.end, sk?.z, op?.points, op?.closed];
      },
      content: () => this.draftContent(),
      files: (c) => linkedFiles(c.doc).flatMap((id) => (this.underFiles.bytes.has(id) ? [[id, this.underFiles.bytes.get(id)!] as const] : [])),
      saved: (at) => this.ribbon.setAutosave(at),
      failed: (e) => {
        console.warn('자동 저장 실패', e);
        this.ribbon.setAutosave(null);
        if (!this.autosaveWarned) this.toast(t('recover.failed'));
        this.autosaveWarned = true;
      },
    });
    // .obm 파일을 창에 끌어다 놓아 열기
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      const f = e.dataTransfer?.files[0];
      if (f && ['obm', 'ifc'].includes(underlayFormat(f.name) ?? '')) return void this.dropModel(droppedFile(e.dataTransfer)!, f.name);
      if (f && underlayFormat(f.name)) return void this.linkFile(droppedFile(e.dataTransfer)!);
      if (f) void this.openFile(async () => ({ name: f.name, bytes: await f.arrayBuffer(), handle: null }));
    });
    this.refresh();
    void this.sources.open(this.store.doc.projectId);
    void this.offerRecovery();
  }

  // ───────── 자동 저장 · 복구 ─────────
  /** 저장 안 한 것이 없으면 null */
  private draftContent(): DraftContent<EditDraft> | null {
    const { inPlace: ip } = this;
    const sk = this.drawingWall || this.sketch?.setup.form?.kind === 'lot' || this.sketch?.setup.form?.kind === 'area' ? null : this.sketch; // 그리던 벽은 끝나는 대로 모델에 들어간다
    const path = this.op instanceof Path3DTool ? this.op.draft : null;
    const editing = !!(ip?.session.canUndo || sk?.session.canUndo || path?.path.points.length);
    if (!this.dirty && !editing) return null;
    const cam = this.viewBefore?.cam ?? this.camNow();
    const edit: EditDraft = {
      viewId: this.viewBefore?.viewId ?? this.activeView()?.id ?? null,
      levelId: this.activeLevelId,
      cam: { theta: cam.theta, phi: cam.phi, target: cam.target.toArray(), halfHeight: cam.halfHeight },
      ...(ip ? { inPlace: { editingId: ip.editingId, forms: ip.forms, selected: ip.selected } } : {}),
      ...(this.formJob && (sk || path) ? { job: this.formJob } : {}),
      ...(sk ? { sketch: { ...sk.draft, editingId: sk.editingId, ...(sk.setup.floor?.ceiling ? { ceiling: true } : sk.setup.floor ? { floor: true } : {}), ...(sk.setup.floor?.face ? { face: true } : {}) } } : {}),
      ...(path ? { path3d: path } : {}),
    };
    return { fileName: this.fileName, dirty: this.dirty, doc: this.store.doc, ...(this.files.current ? { handle: this.files.current } : {}), edit };
  }

  /** 시작할 때: 주인을 잃은 초안(죽거나 닫힌 탭의 작업)이 있으면 묻는다 */
  private async offerRecovery(): Promise<void> {
    try {
      await this.drafts.own();
      const list = await this.drafts.orphans();
      if (!list.length) return;
      const items = list.map((d) => ({ id: d.id, name: d.fileName ?? t('file.untitled'), savedAt: d.savedAt, detail: draftDetail(d) }));
      const id = await askRecover(this.vpHost.parentElement!, items, (x) => this.drafts.remove(x));
      const d = list.find((x) => x.id === id);
      if (!d) return;
      if (!(await this.drafts.own(d.id))) return this.toast(t('recover.taken'));
      for (const id of linkedFilesSafe(d.doc)) {
        const b = await this.drafts.getFile(id);
        if (b) this.underFiles.bytes.set(id, b);
      }
      this.restoreDraft(d);
    } catch (e) {
      console.warn('자동 저장 보관함을 쓸 수 없음', e);
    } finally {
      this.autosave.paused = false;
      this.autosave.touch();
    }
  }

  private restoreDraft(d: Draft<EditDraft>): void {
    let doc: ModelDoc;
    try {
      doc = readModel(d.doc);
    } catch (e) {
      console.warn('복구 실패', e);
      return this.toast(t('recover.broken'));
    }
    this.autosave.adopt();
    this.loadDoc(doc, d.fileName);
    // 파일에 저장한 상태가 아니다
    if (d.dirty) this.savedDoc = { ...doc, entities: {} };
    this.files.adopt((d.handle as Handle | undefined) ?? null);
    let whole = d.editVersion === DRAFT_EDIT_VERSION;
    if (whole && d.edit) {
      try {
        this.restoreEdit(d.edit);
      } catch (e) {
        // 편집 상태만 못 되살리면 모델이라도
        console.warn('편집 상태 복구 실패', e);
        whole = false;
        this.endOp();
        if (this.sketch) this.cancelSketch();
        if (this.inPlace) this.cancelInPlace();
      }
    }
    this.refresh();
    this.toast(t(whole ? 'recover.done' : 'recover.modelOnly'));
  }

  private restoreEdit(e: EditDraft): void {
    const q = this.store.query();
    if (e.levelId && q.get(e.levelId, 'level')) this.activeLevelId = e.levelId;
    if (e.viewId && e.viewId !== this.activeView()?.id && q.get(e.viewId, 'view')) this.openView(e.viewId);
    const vw = this.viewport.view;
    vw.theta = e.cam.theta;
    vw.phi = e.cam.phi;
    vw.target.set(...e.cam.target);
    vw.halfHeight = e.cam.halfHeight;
    this.viewport.updateCamera();
    this.fitWhenReady = false;
    if (e.inPlace) {
      this.enterInPlace(e.inPlace.editingId);
      const ip = this.inPlace;
      if (!ip) throw new Error('인플레이스 편집을 열 수 없음');
      ip.restore(e.inPlace.forms);
      if (e.job && e.path3d) {
        this.drawPath3d(e.job, e.path3d.path);
        if (e.path3d.drawing && this.op instanceof Path3DTool) this.op.resume();
      } else if (e.job && e.sketch) this.openFormSketch(e.job);
      else ip.select(e.inPlace.selected);
    } else if (e.sketch) this.enterSketch(e.sketch.editingId, e.sketch.ceiling ? 'ceiling' : !!e.sketch.floor, !!e.sketch.face);
    if (e.sketch) {
      if (!this.sketch) throw new Error('스케치를 열 수 없음');
      this.sketch.restore(e.sketch);
    }
  }

  // ───────── 명령 ─────────
  /** 명령 실행. 실패하면 알림 */
  run<R = unknown>(call: CommandCall): CommandResult<R> {
    const r = this.executor.execute<R>(call);
    const bad = !r.ok && r.reason === 'invalidModel' ? r.issues.find((i) => i.severity === 'error') : undefined;
    if (!r.ok) this.toast(r.reason === 'invalidModel' ? (/^(family|opening)\./.test(bad?.code ?? '') ? failText(r) : t(WALL_ERRORS[bad?.code ?? ''] ?? 'msg.invalidModel')) : failText(r));
    return r;
  }

  toast(msg: string, ms?: number): void {
    this.toaster.show(msg, ms);
  }

  // ───────── 클로드 연결 ─────────
  /** 화면의 언어를 바꾼다. 모델과 하던 편집은 그대로 (결정사항 2026-12-28 (5)) */
  private switchLang(next: Lang): void {
    if (next === lang()) return;
    setLang(next);
    document.documentElement.lang = next;
    retranslate(document.body);
    this.ribbon.relabel();
    this.toaster.hide(); // 앞의 언어로 남은 알림
    this.linkDialog.update(this.link.state);
    this.cube.relabel();
    this.familyEditor?.relabel();
    this.region.relabel();
    this.measure.relabel();
    this.sunHours.relabel();
    this.sitePanel.render();
    this.refresh();
    this.renderPropsForce();
    this.op?.redraw?.();
    this.viewport.requestRender();
  }

  private linkChanged(state: LinkState, end?: LinkEnd): void {
    this.linkDialog.update(state, end === 'blocked');
    this.ribbon.setLink(state);
    this.region?.render();
    if (this.splitDialog.isOpen) this.splitDialog.render();
    if (end === 'blocked') return;
    if (end) this.toast(t(end === 'replaced' ? 'link.toast.replaced' : 'link.toast.version'));
    else if (state === 'on') {
      this.linkDialog.show(false);
      this.toast(t('link.toast.on'));
    }
  }

  /** 형상 커널 계산이 끝날 때까지 기다린다. 시간 안에 끝나면 true */
  async whenDrawn(timeout: number): Promise<boolean> {
    const end = performance.now() + timeout;
    while (this.modelView.busy || this.under.busy) {
      if (performance.now() > end) return false;
      await new Promise((r) => setTimeout(r, 50));
    }
    return true;
  }

  /** 화면을 PNG(base64)로. current가 아니면 그 방향에서 모델(또는 box)을 맞춰 그린 뒤 사용자 화면을 그대로 되돌린다 */
  capture(view: CaptureView, box: THREE.Box3 | null): string {
    const vp = this.viewport;
    // 그리거나 옮기는 중에는 카메라를 돌리면 도구가 흔들리므로 지금 화면만
    if (view === 'current' || this.sketch || this.op) return vp.snapshot();
    const cam = this.camNow();
    const bounds = vp.boundsProvider;
    const plan = this.activeView()?.viewType !== '3d';
    const [theta, phi] = CAPTURE_ANGLES[view];
    try {
      if (plan && this.sectionBox.apply({ kind: 'off' })) this.updateSectionCaps(); // 평면도의 절단면은 다른 방향에서 뜻이 없다
      if (box) vp.boundsProvider = () => box;
      vp.view.theta = theta;
      vp.view.phi = phi;
      vp.fit();
      return vp.snapshot();
    } finally {
      vp.boundsProvider = bounds;
      vp.view.theta = cam.theta;
      vp.view.phi = cam.phi;
      vp.view.target.copy(cam.target);
      vp.view.halfHeight = cam.halfHeight;
      vp.updateCamera();
      this.applyView();
    }
  }

  // ───────── 파일 (.obm) ─────────
  /** 저장하지 않은 변경이 있는가. 실행 취소로 저장한 상태로 돌아오면 다시 false */
  get dirty(): boolean {
    const a = this.savedDoc.entities;
    const b = this.store.doc.entities;
    if (a === b) return false;
    const keys = Object.keys(b);
    return keys.length !== Object.keys(a).length || keys.some((k) => a[k] !== b[k]);
  }

  /** 스케치·인플레이스 편집 중이면 파일 작업을 막는다 (편집 세션은 아직 모델이 아니라서 빠진 채 저장됨) */
  private fileBlocked(): boolean {
    if (this.sketch || this.inPlace) this.toast(t('msg.fileInEdit'));
    return this.fileBusy || !!this.sketch || !!this.inPlace;
  }

  async saveFile(as = false): Promise<boolean> {
    (document.activeElement as HTMLElement | null)?.blur(); // 입력 중이던 속성 값도 넣고 저장
    if (this.fileBlocked()) return false;
    this.endOp();
    this.fileBusy = true;
    const doc = this.store.doc;
    try {
      const base = this.fileName ?? `${safeName(shown(this.store.query().project().name))}${OBM_EXT}`;
      const name = await this.files.save(base, as, () => packObm(doc, t('app.title'), new Date(), this.underFiles.bytes));
      if (name === null) return false;
      this.savedDoc = doc;
      this.fileName = name;
      this.toast(tf('msg.fileSaved', { name }));
      return true;
    } catch (e) {
      console.warn('저장 실패', e);
      this.toast(t('msg.fileSaveFailed'));
      return false;
    } finally {
      this.fileBusy = false;
      this.refresh();
    }
  }

  /** 저장 안 한 변경이 있으면 묻는다. 계속해도 되면 true */
  private async confirmLeave(): Promise<boolean> {
    if (!this.dirty) return true;
    const a = await askUnsaved(this.vpHost.parentElement!);
    return a === 'discard' || (a === 'save' && (await this.saveFile()));
  }

  async openFile(pick = () => this.files.open()): Promise<void> {
    if (this.fileBlocked()) return;
    if (!(await this.confirmLeave())) return;
    try {
      const f = await pick();
      if (!f) return;
      const { doc, files } = await unpackObmAll(f.bytes);
      for (const [id, b] of files) this.underFiles.bytes.set(id, b);
      this.loadDoc(doc, f.name);
      this.files.adopt(f.handle);
      const bad = this.store.issues.filter((i) => i.severity === 'error').length;
      if (bad) console.warn('연 파일의 문제', this.store.issues);
      this.toast(bad ? tf('msg.fileOpenedIssues', { name: f.name, n: bad }) : tf('msg.fileOpened', { name: f.name }));
    } catch (e) {
      console.warn('열기 실패', e);
      const code = e instanceof ObmError ? e.code : 'damaged';
      this.toast(t(code === 'tooNew' ? 'msg.fileTooNew' : code === 'notObm' ? 'msg.fileNotObm' : 'msg.fileDamaged'));
    }
  }

  async newFile(): Promise<void> {
    if (this.fileBlocked() || !(await this.confirmLeave())) return;
    this.loadDoc(createEmptyModel(), null);
    this.toast(t('msg.fileNew'));
  }

  /** 모델 전체를 바꾼다. 화면 상태(선택·뷰·카메라)는 처음으로, 실행 취소 기록은 비움 */
  private loadDoc(doc: ModelDoc, name: string | null): void {
    this.endOp();
    this.selection = [];
    this.modelView.setSelected([]);
    this.sectionBox.select(false);
    this.activeViewId = null;
    this.activeLevelId = null;
    this.cams.clear();
    this.lastBox.clear();
    this.savedDoc = doc;
    this.fileName = name;
    this.files.adopt(null);
    this.store.reset(doc);
    const vw = this.viewport.view;
    this.viewport.stopAnimation();
    this.viewport.setLens(null);
    this.shownCam = null;
    vw.theta = HOME_VIEW.theta;
    vw.phi = HOME_VIEW.phi;
    this.viewport.fit();
    this.refresh();
    // 불리언·회전·스윕은 커널 계산이 끝나야 크기를 안다
    this.fitWhenReady = this.modelView.busy;
    this.notice.reset();
    this.sunHours.clear();
    this.siteSig = '';
    void this.sources.open(doc.projectId);
  }
  private fitWhenReady = false;

  // ───────── 상태 표시 ─────────
  refresh(): void {
    this.autosave.touch();
    this.notes?.sync();
    this.syncProposalBar();
    this.applyView();
    this.sunHours?.sync();
    this.syncSite();
    this.inPlace?.repaint(); // 뷰의 [재료 색]이나 재료의 색이 바뀌었을 때
    const sk = this.sketch;
    const ip = this.inPlace;
    const mode = sk ? 'sketch' : ip ? 'inPlace' : 'idle';
    const on: string[] = sk ? [`tool-${sk.tool}`] : [];
    if (this.sectionBox.enabled && !this.sectionBox.planMode) on.push('sectionBox', 'ip-sectionBox');
    if (this.op?.op === 'section' || this.op?.op === 'elevation' || this.op?.op === 'camera') on.push(`view-${this.op.op}`);
    if (this.cutMode) on.push(`ip-${this.cutMode}`);
    if (this.op instanceof OpeningTool || this.op instanceof ComponentTool || this.op?.op === 'ceiling' || this.op?.op === 'dimension' || this.op?.op === 'room') on.push(this.op.op);
    if (this.sitePanel?.on) on.push('site');
    if (this.op?.op === 'refPlane') on.push('refPlane', 'ip-refPlane');
    if (ip && !this.formJob && (this.op?.op === 'pickFace' || this.op?.op === 'workPlane')) on.push('ip-plane');
    if (!this.op && !sk && !this.cutMode) on.push('select', 'ip-select');
    if (this.op) on.push(`${sk ? 'sk-' : ip ? 'ip-' : ''}op-${this.op.op}`);
    const disabled: string[] = [];
    const noTargets = sk ? !sk.picked.length : !this.selection.length;
    const loose = !!this.underSel && !this.store.query().get(this.underSel, 'underlay')?.pinned;
    if (noTargets && !(this.refSel && !sk && !ip) && (!this.op || this.underSel)) for (const o of ['move', 'copy', 'rotate', 'scale', 'mirrorPick', 'mirrorDraw']) if (!(!!this.underSel && !sk && (o === 'copy' || (loose && (o === 'move' || o === 'rotate' || o === 'scale'))))) disabled.push(`op-${o}`, `sk-op-${o}`);
    if (!this.store.canUndo) disabled.push('undo');
    if (!this.store.canRedo) disabled.push('redo');
    if (!this.selected) disabled.push('editModel');
    if (!this.selection.length && !(this.refSel && !ip)) disabled.push('delete');
    if (!this.selection.some((id) => canExplode(this.store.query().get(id, 'element')))) disabled.push('explode');
    if (sk && !sk.session.canUndo) disabled.push('sk-undo');
    if (sk && !sk.session.canRedo) disabled.push('sk-redo');
    if (ip && !ip.session.canUndo) disabled.push('ip-undo');
    if (ip && !ip.session.canRedo) disabled.push('ip-redo');
    if (ip && !ip.selected) disabled.push('ip-editForm');
    if (ip && !ip.picked.length) disabled.push('ip-delete', 'ip-op-move', 'ip-op-copy', 'ip-op-rotate', 'ip-op-scale');
    if (!ip?.form(ip.selected)?.kind?.startsWith('sweep')) disabled.push('ip-editPath');
    const job = this.formJob;
    if (!sk || !this.canChangePlane(sk)) disabled.push('sk-plane', 'sk-pickEdges');
    if (!sk || (!this.canChangePlane(sk) && !sk.singlePath())) disabled.push('sk-path3d');
    const context = sk?.isWall
      ? t('wall.drawing')
      : sk?.setup.floor
      ? t(sk.setup.floor.face ? 'plate.face.editing' : sk.setup.floor.ceiling ? (sk.editingId ? 'ceiling.editing' : 'ceiling.drawing') : sk.editingId ? 'floor.editing' : 'floor.drawing')
      : sk?.setup.form
      ? t(formSketchTitle(sk.setup.form, !!job?.edit))
      : sk
        ? t(sk.editingId ? 'ribbon.tab.editExtrusion' : 'ribbon.tab.createExtrusion')
        : ip
          ? t(ip.editingId ? 'ribbon.tab.inPlaceEdit' : 'ribbon.tab.inPlaceCreate')
          : '';
    // 회전축은 회전 스케치에서만, 작업면 지정은 회전·경로 스케치에서만 보인다
    const hidden = [...(sk?.canSpline ? [] : ['tool-spline']), ...(job?.kind === 'revolve' ? [] : ['tool-axis']), ...(job && job.kind !== 'profile' ? [] : ['sk-plane']), ...(job?.kind === 'path' ? [] : ['sk-pickEdges', 'sk-path3d']), ...(job?.kind === 'path' ? PATH_HIDDEN : [])];
    if (sk?.isWall) {
      hidden.push(...WALL_HIDDEN);
      if (this.store.canUndo) disabled.splice(0, disabled.length, ...disabled.filter((d) => d !== 'sk-undo'));
      if (this.store.canRedo) disabled.splice(0, disabled.length, ...disabled.filter((d) => d !== 'sk-redo'));
    }
    if (sk?.setup.floor) hidden.push('sk-plane', 'sk-pickEdges', 'sk-path3d');
    this.ribbon.update(mode, context, { on, disabled, hidden });
    const undoBtn = document.querySelector<HTMLButtonElement>('[data-testid="rb-undo"]');
    if (undoBtn) undoBtn.title = this.store.undoLabel ? tf('ribbon.undo.titleWith', { name: this.store.undoLabel }) : t('ribbon.undo.title');
    this.orthoBtn.textContent = t(this.ortho ? 'status.on' : 'status.off');
    this.orthoBtn.classList.toggle('on', this.ortho);
    this.refSnapBtn.textContent = t(this.refSnap ? 'status.on' : 'status.off');
    this.refSnapBtn.classList.toggle('on', this.refSnap);
    this.hintEl.textContent = this.measure?.on
      ? this.measure.hint()
      : this.sunHours?.on
      ? this.sunHours.hint()
      : this.op
      ? this.op.hint()
      : sk
        ? sk.hint()
        : this.sectionBox.selected
          ? t('hint.sectionBox')
        : ip
          ? this.cutMode
            ? t(this.cutMode === 'uncut' ? 'hint.uncut' : 'hint.cut')
            : ip.picked.length > 1
              ? tf('hint.inPlaceMany', { n: ip.picked.length })
              : t(ip.selected ? 'hint.inPlaceSelected' : 'hint.inPlace')
          : this.selection.length > 1
          ? tf('hint.selectedMany', { n: this.selection.length })
          : this.selected
            ? t(this.selectedWalls().length ? 'hint.wallSelected' : 'hint.selected')
            : t('hint.idle');
    const title = `${this.dirty ? '● ' : ''}${this.fileName ?? t('file.untitled')}`;
    this.ribbon.setFile(title);
    document.title = `${title} — ${t('app.title')}`;
    this.viewport.canvas.parentElement!.classList.toggle('sketch', !!sk);
    this.refreshLevels();
    this.renderBrowser();
    this.notice?.render();
    this.renderProps();
    this.updateGuide();
    this.updateGrips();
  }

  // ───────── 레벨 ─────────
  activeLevel(): Level | undefined {
    const q = this.store.query();
    return (this.activeLevelId ? q.get(this.activeLevelId, 'level') : undefined) ?? q.levels()[0];
  }

  /** 상태 표시줄 레벨 목록과 그리드 높이를 모델에 맞춘다 */
  private refreshLevels(): void {
    const q = this.store.query();
    const active = this.activeLevel();
    const sel = this.levelSel;
    const opts = q.levels().map((l) => [l.id, tf('props.levelOption', { name: l.name, z: fmtS(l.elevation) })] as const);
    const same = sel.options.length === opts.length && opts.every(([id, text], i) => sel.options[i]!.value === id && sel.options[i]!.text === text);
    if (!same) sel.replaceChildren(...opts.map(([id, text]) => h('option', { value: id, text })));
    sel.value = active?.id ?? '';
    // 스케치 중엔 스케치 작업면, 아니면 현재 레벨에 그리드
    const sk = this.sketch;
    // 새 스케치의 작업면은 현재 레벨을 따른다(레벨 높이·이름이 바뀐 경우 포함)
    if (sk && !sk.editingId && !sk.setup.form && active && (sk.setup.levelId !== active.id || sk.setup.elevation !== active.elevation || sk.setup.levelName !== active.name)) sk.setWorkLevel(active);
    sel.disabled = !!sk?.editingId || !!sk?.setup.form;
    this.gridLevel = sk && !this.space ? sk.z : (active?.elevation ?? 0);
    this.placeGrid();
  }

  setActiveLevel(id: GlobalId): void {
    const level = this.store.query().get(id, 'level');
    if (!level) return;
    if (this.sketch?.editingId) return this.toast(t('msg.editKeepsLevel'));
    // 평면도가 열려 있으면 그 레벨의 평면도로 (평면도의 레벨 = 작업 레벨)
    const v = this.activeView();
    if (v?.viewType === 'plan' && v.levelId !== id && !this.sketch) {
      const plan = this.store.query().views().find((w) => w.viewType === 'plan' && w.levelId === id);
      if (plan) return this.openView(plan.id);
    }
    this.activeLevelId = id;
    this.sketch?.setWorkLevel(level);
    this.toast(tf('msg.levelActive', { name: level.name }));
    this.refresh();
  }

  /** 레벨 추가: 맨 위 레벨 + 위 두 레벨의 층고(하나뿐이면 3000) */
  private addLevel(): void {
    const ls = this.store.query().levels();
    const top = ls.at(-1);
    const below = ls.at(-2);
    const step = top && below && top.elevation - below.elevation > 0 ? top.elevation - below.elevation : 3000;
    const r = this.run<{ levelId: GlobalId }>({ command: 'level.create', args: { elevation: (top?.elevation ?? 0) + step } });
    if (!r.ok) return;
    this.activeLevelId = r.result.levelId;
    this.toast(tf('msg.levelAdded', { name: this.store.query().get(r.result.levelId, 'level')!.name }));
    this.refresh();
  }

  private setElementLevel(ids: GlobalId[], levelId: GlobalId): void {
    const r = this.run({ command: 'elements.setLevel', args: { ids, levelId } });
    if (r.ok) this.toast(tf('msg.levelChanged', { n: ids.length, name: this.store.query().get(levelId, 'level')!.name }));
  }

  private renderProps(): void {
    const focused = document.activeElement;
    // 입력 중엔 다시 그리지 않음 (버튼은 입력이 아님)
    if (focused && focused !== this.props && this.props.contains(focused) && focused.matches('input, select, textarea')) return;
    const q = this.store.query();
    const act: PropsActions = {
      setParam: (id, key, value) => this.setParam(id, key, value),
      rename: (id, name) => {
        if (!name.trim()) return this.renderPropsForce();
        this.run({ command: 'entity.rename', args: { id, name } });
      },
      sketchParam: (key, v) => this.setSketchParam(key, v),
      toast: (m) => this.toast(m),
      refresh: () => this.refresh(),
      activeLevelId: this.activeLevel()?.id ?? null,
      setActiveLevel: (id) => this.setActiveLevel(id),
      addLevel: () => this.addLevel(),
      editLevel: (id, change) => this.run({ command: 'level.edit', args: { levelId: id, ...change } }),
      deleteLevel: (id) => this.run({ command: 'level.delete', args: { levelId: id } }),
      setElementLevel: (ids, levelId) => this.setElementLevel(ids, levelId),
      setMaterial: (ids, materialId) => {
        const had = ids.some((id) => this.store.query().get(id, 'element')?.params.finish);
        if (this.run({ command: 'elements.setMaterial', args: { ids, materialId } }).ok && had && !ids.some((id) => this.store.query().get(id, 'element')?.params.finish)) this.toast(t('msg.finishCleared'));
      },
      setFinish: (ids, finishId) => this.run({ command: 'elements.setFinish', args: { ids, finishId } }),
      setPart: (ids, part) => this.run({ command: 'elements.setPart', args: { ids, part } }),
      formParam: (change) => this.setFormParam(change),
      editEnd: () => {
        const ip = this.inPlace;
        const f = ip?.form(ip.selected);
        if (f) this.editForm(f, false, true);
      },
      dropEnd: () => {
        const ip = this.inPlace;
        if (ip?.selected) ip.setEndProfile(ip.selected, null);
        this.refresh();
      },
      cutAll: () => {
        if (this.inPlace?.selected) this.inPlace.cutAll(this.inPlace.selected);
        this.refresh();
      },
      activeView: this.shownView(),
      openView: this.sectionSel ? () => this.openView(this.sectionSel!) : null,
      deleteView: () => this.deleteView(this.shownView()?.id ?? null),
      makeCamera: () => this.makeCamera(),
      editView: (change) => {
        const v = this.shownView();
        if (v) this.run({ command: 'view.edit', args: { viewId: v.id, ...change } });
      },
      toggleSectionBox: () => this.toggleSectionBox(),
      planeLabel: this.ipPlane?.name ?? null,
      resetPlane: () => {
        this.ipPlane = null;
        this.refresh();
      },
      planeZ: this.formJob && 'z' in this.formJob.plane ? this.formJob.plane.z : null,
    };
    if (this.op instanceof OpeningTool) return this.props.replaceChildren(...openingPlaceProps(this.opening, this.op.op, q, act, this.openingActions, () => (this.op?.redraw(), this.refresh())));
    if (this.op instanceof ComponentTool) return this.props.replaceChildren(...componentPlaceProps(this.component, q, act, this.openingActions, () => (this.op?.redraw(), this.refresh())));
    if (this.op instanceof DimensionTool) return this.props.replaceChildren(...dimToolProps(this.dimSettings, q, this.dimActions));
    if (this.op instanceof RoomTool) return this.props.replaceChildren(...roomToolProps(this.roomSettings, this.roomActions));
    if (this.op instanceof AreaTool) return this.props.replaceChildren(...areaToolProps(this.op, this.areaActions));
    if (this.op?.op === 'ceiling') return this.props.replaceChildren(...ceilingPlaceProps(q, act, this.ceilingActions, this.ceilingType, this.ceilingHeight));
    const el = this.selected ? q.get(this.selected, 'element') : undefined;
    const kr = el ? this.modelView.kernelResult(el.id) : undefined;
    const walls = this.selectedWalls();
    const picked = this.selection.map((id) => q.get(id, 'element'));
    const floors = picked.every(isFloor) ? (picked as FloorElement[]) : [];
    const ceilings = picked.every(isCeiling) ? (picked as CeilingElement[]) : [];
    const nodes = this.sketch
      ? this.sketch.isWall
        ? wallDrawProps(this.sketch, this.wall, q, act, this.wallActions)
        : sketchProps(this.sketch, q, act, this.sketch.setup.floor?.face ? { title: t('plate.face.editing'), rows: [help(t('help.plate.face.sketch'))] } : this.sketch.setup.floor?.ceiling ? { title: t(this.sketch.editingId ? 'ceiling.editing' : 'ceiling.drawing'), rows: ceilingSketchRows(this.sketch, q, act, this.ceilingActions, this.ceilingType) } : this.sketch.setup.floor ? { title: t(this.sketch.editingId ? 'floor.editing' : 'floor.drawing'), rows: floorSketchRows(this.sketch, q, act, this.floorActions, this.floorType) } : undefined)
      : this.sectionBox.selected
        ? sectionBoxProps(this.sectionBox, { fit: () => this.fitSectionBox(), off: () => this.toggleSectionBox(), set: (b) => this.setSectionBox(b) })
      : this.inPlace
        ? inPlaceEditorProps(this.inPlace, q, act)
        : this.underSel
        ? underlayProps(q.get(this.underSel, 'underlay')!, q, this.under.status(this.underSel), this.under.geometry(this.underSel), this.sources.info(q.get(this.underSel, 'underlay')!), this.underlayActions(this.underSel))
        : this.dimSel
        ? dimensionProps(q.get(this.dimSel, 'dimension')!, q, this.registry, this.dimActions)
        : this.roomSel === PROPOSALS
        ? proposalProps(this.proposals(), q, this.proposalActions)
        : this.roomSel
        ? q.get(this.roomSel, 'room')
          ? roomProps(q.get(this.roomSel, 'room')!, q, this.registry, this.roomActions)
          : roomLineProps(q.get(this.roomSel, 'roomLine')!, q, this.registry, this.roomActions)
        : this.refSel
        ? refPlaneProps(q.get(this.refSel, 'refPlane')!, { edit: (c) => this.run({ command: 'refPlane.edit', args: { refPlaneId: this.refSel!, ...c } }).ok || this.renderPropsForce(), remove: () => this.deleteRef() })
        : isWall(el)
        ? wallProps(el, q, this.registry, act, this.wallActions, simpleSolid(el, this.registry, q))
        : isFloor(el)
        ? floorProps(el, q, this.registry, act, this.floorActions, simpleSolid(el, this.registry, q), this.floorEditing === el.id)
        : isCeiling(el)
        ? ceilingProps(el, q, this.registry, act, this.ceilingActions, simpleSolid(el, this.registry, q))
        : isFamily(el) && isFloorFamily(el)
        ? componentProps(el, q, this.registry, act, this.openingActions)
        : isFamily(el)
        ? openingProps(el, q, this.registry, act, this.openingActions)
        : el
        ? elementProps(el, q, this.registry, act, kr ? kernelInfo(kr) : simpleSolid(el, this.registry, q))
        : this.selection.length > 1
          ? multiProps(this.selection.map((id) => q.get(id, 'element')!).filter(Boolean), q, this.registry, act, walls.length ? wallMultiRows(walls, q, this.wallActions) : floors.length ? floorMultiRows(floors, q, this.floorActions) : ceilings.length ? ceilingMultiRows(ceilings, q, this.ceilingActions) : picked.every(isFamily) ? openingMultiRows(picked as FamilyElement[], q, this.openingActions) : [])
          : projectProps(q, act);
    nodes.push(...this.surfaceRows());
    if (this.op instanceof JointTool) nodes.unshift(...jointProps(this.op, () => this.refresh(), () => (this.endOp(), this.refresh())));
    else if (this.op) nodes.unshift(...opProps(this.op, this.opOptions, () => this.refresh(), () => (this.op instanceof EdgePicker || this.op instanceof Path3DTool ? this.op.finish() : this.useLevelPlane()), this.planeChoices(), { count: this.activeView()?.hiddenLines?.length ?? 0, clear: () => this.unhideLines() }));
    this.props.replaceChildren(...nodes);
  }

  private renderPropsForce(): void {
    (document.activeElement as HTMLElement | null)?.blur();
    this.renderProps();
  }

  private setParam(id: GlobalId, key: string, value: ParamValue): void {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      this.toast(t('msg.needNumber'));
      return this.renderPropsForce();
    }
    const r = this.run({ command: 'params.set', args: { id, params: { [key]: value } } });
    if (!r.ok) this.renderPropsForce();
  }

  private setSketchParam(key: SketchParamKey, v: number): void {
    const sk = this.sketch;
    if (!sk) return;
    if (!Number.isFinite(v)) this.toast(t('msg.needNumber'));
    else if (key === 'formStart' || key === 'formEnd') {
      // 인플레이스 형상: 시작·끝 → 스케치의 간격띄우기·높이
      const start = key === 'formStart' ? roundTo(v, 0) : sk.baseOffset;
      const end = key === 'formEnd' ? roundTo(v, 0) : sk.baseOffset + sk.height;
      const z = this.formJob && 'z' in this.formJob.plane ? this.formJob.plane.z : 0; // 작업면 높이만큼은 다음 스케치에 이어지지 않는다
      if (end === start) this.toast(t('msg.inPlaceRange')); // 끝이 시작보다 아래면 아래로 압출
      else {
        sk.baseOffset = start;
        sk.height = end - start;
        // 선 선택으로 작업면을 옮긴 스케치는 시작을 따라 작업면도 움직인다
        if (sk.session.state.lift && this.inPlace) sk.setElevation(this.inPlace.setup.baseZ + start);
        const k = this.extrudeSign(this.formJob);
        this.formDefaults = { start: k * (start - z) || 0, end: k * (end - z) || 0 };
      }
    } else if (key === 'angleStart' || key === 'angleEnd') {
      const next = { ...sk.angles, [key === 'angleStart' ? 'start' : 'end']: roundTo(v, 0) };
      const span = Math.abs(next.end - next.start);
      if (!(span > 0 && span <= 360)) this.toast(t('msg.revolveAngle'));
      else sk.angles = next;
    } else if (key === 'planeZ') {
      if (this.formJob && this.inPlace && 'z' in this.formJob.plane) {
        this.formJob.plane = { z: roundTo(v, 0) };
        sk.setElevation(this.inPlace.setup.baseZ + this.formJob.plane.z);
      }
    } else if (key === 'height') {
      if (v <= 0) this.toast(t('sketch.error.height'));
      else sk.height = roundTo(v, 0);
    } else if (key === 'baseOffset') sk.baseOffset = roundTo(v, 0);
    else if (key === 'sides') {
      const n = Math.round(v);
      if (n < 3 || n > 64) this.toast(t('msg.sidesRange'));
      else sk.options.sides = n;
    } else if (v <= 0) this.toast(t('sketch.msg.positive'));
    else sk.options[key] = roundTo(v, 0);
    if (!sk.editingId && !sk.setup.form && !sk.setup.floor && (key === 'height' || key === 'baseOffset')) this.sketchDefaults[key] = key === 'height' ? sk.height : sk.baseOffset;
    sk.redraw();
    (document.activeElement as HTMLElement | null)?.blur();
    this.refresh();
  }

  // ───────── 선택 · 그립 ─────────
  select(id: GlobalId | null): void {
    this.setSelection(id ? [id] : []);
  }

  setSelection(ids: readonly GlobalId[]): void {
    this.selection = [...new Set(ids)];
    this.sectionSel = this.refSel = this.underSel = this.dimSel = this.roomSel = null;
    this.sectionBox.select(false); // 요소를 고르면 단면 상자는 놓는다
    this.modelView.setSelected(this.selection);
    this.refresh();
  }

  /** 박스 선택: 요소의 위·아래 외곽을 화면에 투영해 윈도우/크로싱 판정 */
  /** 박스 선택을 시작하기 전에 고르고 있던 것 (Ctrl로 더할 때) */
  private boxFrom: readonly GlobalId[] = [];
  private boxSelectElements(ev: PointerEvent): void {
    const b = this.box.end(ev);
    if (!b) return this.clickLink(ev);
    const found: GlobalId[] = [];
    const ip = this.inPlace;
    if (ip) {
      for (const { id, lines } of ip.meshLines()) if (boxMatches(b, lines.map((l) => l.map((p) => this.viewport.toScreen(...p))))) found.push(id);
      ip.select(b.additive ? [...this.boxFrom.filter((id) => !found.includes(id)), ...found] : found);
      return this.refresh();
    }
    for (const id of this.modelView.ids()) {
      if (this.modelView.isCurved(id)) {
        // 회전·스윕: 화면 메시의 삼각형 변으로 판정
        const p = this.modelView.segments(id, true);
        const pl = [];
        for (let i = 0; i < p.length; i += 6) pl.push([this.viewport.toScreen(p[i]!, p[i + 1]!, p[i + 2]!), this.viewport.toScreen(p[i + 3]!, p[i + 4]!, p[i + 5]!)]);
        if (pl.length && boxMatches(b, pl)) found.push(id);
        continue;
      }
      const shapes = this.modelView.shapesOf(id).filter((s) => !s.void);
      if (!shapes.length) continue;
      const pl = shapes.flatMap((s) => {
        const ring = [...tessellateLoop(s.loop), s.loop[0]!];
        return [s.baseZ, s.baseZ + s.height].map((z) => ring.map((p) => this.viewport.toScreen(p[0], p[1], z)));
      });
      if (boxMatches(b, pl)) found.push(id);
    }
    this.setSelection(b.additive ? [...this.boxFrom.filter((id) => !found.includes(id)), ...found] : found);
  }

  private updateGrips(): void {
    this.showGaps();
    // 단면 상자 그립: 상자를 골랐을 때만 (레빗처럼)
    const sb = this.sectionBox;
    this.boxGrips.show(sb.enabled && sb.selected && !this.sketch && !this.op ? { id: 'sectionBox' as GlobalId, shape: sb.shape() } : null);
    // 스케치 중·이동/복사/대칭 중에는 그립을 숨긴다 (그립이 클릭을 가로채지 않게)
    const wall = !this.sketch && !this.op && !this.inPlace && this.selected ? this.store.query().get(this.selected, 'element') : undefined;
    this.wallGrips.show(isWall(wall) && this.modelView.isShown(wall.id) ? { id: wall.id, line: wall.recipe.line, z: this.store.query().baseZ(wall, this.registry), off: { a: wall.params.noJoinStart === true, b: wall.params.noJoinEnd === true } } : null);
    const fl = !this.sketch && !this.inPlace && this.selected ? this.store.query().get(this.selected, 'element') : undefined;
    const tool = this.op?.op.startsWith('floor') ?? false;
    if (this.floorEditing && this.floorEditing !== this.selected) this.floorEditing = null;
    this.floorGrips.show(isFloor(fl) && (!this.op || tool) && this.modelView.isShown(fl.id) ? { id: fl.id, recipe: fl.recipe, z: this.store.query().baseZ(fl, this.registry), points: !!fl.recipe.points || this.floorEditing === fl.id, passive: tool } : null);
    if (this.sketch || this.op) return this.grips.show(null);
    const ip = this.inPlace;
    if (ip) {
      // 인플레이스 편집: 고른 솔리드·보이드 형상에 밀고 당기는 그립
      return this.grips.show(ip.selected && !this.cutMode ? ip.gripTarget(ip.selected) : null);
    }
    const shape = this.selected ? this.modelView.shapeOf(this.selected) : null;
    this.grips.show(shape && this.selected ? { id: this.selected, shape } : null);
  }

  /**
   * [절단]: 솔리드 → 보이드 차례로 클릭. 고른 채 시작하면 반대쪽만 클릭하고, 둘 다 골라 두었으면 바로 자른다.
   * [절단 해제]: 클릭한 것과 걸친 절단을 모두 푼다. 고른 채 시작하면 그것부터 푼다.
   */
  private cutMode: 'cut' | 'uncut' | null = null;
  private setCutMode(mode: 'cut' | 'uncut' | null): void {
    const ip = this.inPlace;
    if (mode && ip) {
      this.endOp();
      if (!ip.forms.some((f) => f.void) || !ip.forms.some((f) => !f.void)) return this.toast(t('msg.cut.needBoth'));
      const [voids, solids] = [true, false].map((v) => ip.picked.filter((id) => !!ip.form(id)?.void === v)) as [GlobalId[], GlobalId[]];
      if (mode === 'uncut' && ip.picked.length) this.uncutForms(ip.picked);
      else if (voids.length && solids.length) this.cutForms(voids, solids);
    }
    if (!mode && this.cutMode) ip?.select(null); // 끝내면 고른 것도 놓는다 (남은 그립이 다음 클릭을 가로채지 않게)
    this.cutMode = ip ? mode : null;
    this.refresh();
  }

  private uncutForms(ids: readonly GlobalId[]): void {
    const ip = this.inPlace!;
    const n = ip.releaseCuts(ids);
    ip.select(null);
    this.toast(n ? tf('msg.uncut.done', { n }) : t('msg.uncut.none'));
  }

  private cutForms(voids: readonly GlobalId[], solids: readonly GlobalId[]): void {
    const ip = this.inPlace!;
    const blocked = voids.map((id) => ip.form(id)!).find((v) => !ip.cuttable(v).some((s) => solids.includes(s.id)));
    if (blocked) return this.toast(tf('msg.cut.part', { part: partName(this.store.query(), blocked.part!) }));
    const n = ip.addCuts(voids, solids);
    const apart = !voids.some((v) => ip.touching(v).some((s) => solids.includes(s.id)));
    this.toast(t(apart ? 'msg.cut.apart' : n ? 'msg.cut.on' : 'msg.cut.already'));
  }

  private pickCut(e: PointerEvent): void {
    const ip = this.inPlace!;
    if (this.cutMode === 'uncut') {
      const id = ip.pick(e);
      if (id) this.uncutForms([id]);
      return this.refresh();
    }
    const first = ip.form(ip.picked[0] ?? null);
    const id = ip.pick(e, first && !first.void ? 'void' : 'solid');
    if (!first || !id) ip.select(id); // 빈 곳 = 솔리드부터 다시
    else if (first.void) this.cutForms(ip.picked, [id]);
    else this.cutForms([id], ip.picked);
    this.refresh();
  }

  /** 화면 위 가운데의 안내: 여러 단계로 된 도구가 지금 무엇을 기다리는지 */
  private readonly guideEl = h('div', { class: 'guide', 'data-testid': 'guide', hidden: true });
  private updateGuide(): void {
    const job = this.formJob;
    const ip = this.inPlace;
    let text = '';
    const extra: HTMLElement[] = [];
    if (this.cutMode && ip) {
      const first = ip.form(ip.picked[0] ?? null);
      text = t(this.cutMode === 'uncut' ? 'guide.uncut' : !first ? 'guide.cut.first' : first.void ? 'guide.cut.solid' : 'guide.cut.void');
    } else if (job && (job.kind === 'path' || job.kind === 'profile') && this.op?.op !== 'workPlane' && this.op?.op !== 'pickFace') {
      const step = job.kind === 'path' ? 'path' : job.endOf ? 'end' : 'profile';
      if (job.edit) text = t(`guide.sweep.${step}.edit`);
      else {
        text = tf(`guide.sweep.${step}`, { i: { path: 1, profile: 2, end: 3 }[step], n: job.wantEnd ? 3 : 2 });
        const closed = !!(job.path3d ?? job.path)?.closed;
        if (step === 'profile' && !closed) {
          const box = h('input', { type: 'checkbox', 'data-testid': 'guide-end' });
          box.checked = !!job.wantEnd;
          box.addEventListener('change', () => {
            job.wantEnd = box.checked;
            this.refresh();
          });
          extra.push(h('label', {}, box, t('guide.sweep.wantEnd')));
        }
      }
    }
    if (this.op instanceof RotateTool || this.op instanceof ScaleTool) {
      text = this.op.guide();
      extra.length = 0;
    } else if (this.wallJob && !this.op) text = t('guide.wallProfile');
    else if (this.sketch?.setup.form?.kind === 'lot' && !this.op) text = t('guide.lot');
    else if (this.sketch?.setup.form?.kind === 'area' && !this.op) text = t('guide.area');
    this.guideEl.hidden = !text;
    if (text) this.guideEl.replaceChildren(h('span', { text }), ...extra);
  }

  /** 인플레이스 형상 그립을 놓았을 때: 편집 세션 한 단계 (모델은 [모델 완료] 때) */
  private commitFormGrip(id: GlobalId, edit: GripEdit): void {
    const ip = this.inPlace;
    if (!ip) return;
    if (!ip.applyShape(id, edit.shape)) {
      ip.previewShape(id, null);
      this.toast(t('grip.dropped.plain'));
    }
    this.refresh();
  }

  private commitGrip(id: GlobalId, edit: GripEdit): void {
    const el = this.store.query().get(id, 'element');
    if (!el) return;
    const args: Record<string, unknown> = { elementId: id };
    const cur = this.modelView.shapeOf(id)!;
    if (edit.shape.height !== cur.height) args.height = edit.shape.height;
    if (edit.baseDelta) args.baseOffset = Number(this.registry.valueOf(el.params, 'baseOffset')) + edit.baseDelta;
    if (edit.shape.loop !== cur.loop) {
      const p = loopToProfile(edit.shape.loop);
      args.profile = p.outer;
      if (p.arcs) args.arcs = p.arcs;
    }
    const r = this.run({ command: 'extrusion.edit', args });
    if (!r.ok) this.modelView.preview(id, null);
  }

  private askGripDistance(id: GlobalId, key: FaceKey, at: { x: number; y: number }): void {
    this.numInput.open(at, { width: this.viewport.width, height: this.viewport.height }, '', t('grip.input'), (str) => {
      if (!str.trim()) return;
      const v = calc(str);
      if (!Number.isFinite(v)) return this.toast(t('msg.needNumber'));
      const shape = this.inPlace ? this.inPlace.gripTarget(id)?.shape : this.modelView.shapeOf(id);
      if (!shape) return;
      const tryAt = (s: number) => {
        const r = applyGrip(shape, key, s);
        return r && (!this.inPlace || this.inPlace.canApply(id, r.shape)) ? r : null;
      };
      const edit = tryAt(roundTo(v, 0));
      if (!edit) {
        const reach = v ? gripReach(v, (s) => !!tryAt(s)) : null;
        return this.toast(reach === null ? t('grip.broken.zero') : tf('grip.broken', { d: fmtS(reach) }));
      }
      if (this.inPlace) this.commitFormGrip(id, edit);
      else this.commitGrip(id, edit);
      this.toast(tf('grip.moved', { d: `${v > 0 ? '+' : ''}${fmtS(v)}` }));
    });
  }

  private alignCandidates(except: GlobalId): THREE.Vector3[] {
    const out = [new THREE.Vector3()];
    const q = this.store.query();
    // 인플레이스 편집 중: 같은 인플레이스의 다른 형상에도 맞춘다
    for (const g of this.inPlace?.forms.filter((f) => f.id !== except).flatMap((f) => this.inPlace!.gripTarget(f.id) ?? []) ?? []) {
      const { shape: s, frame } = g;
      for (const [x, y] of s.loop) for (const z of [s.baseZ, s.baseZ + s.height]) out.push(frame ? new THREE.Vector3(...toWorld(frame, [x, y], z)) : new THREE.Vector3(x, y, z));
    }
    for (const el of q.all('element')) {
      if (el.id === except || el.id === this.inPlace?.editingId) continue;
      for (const s of this.modelView.shapesOf(el.id)) {
        for (const [x, y] of s.loop) out.push(new THREE.Vector3(x, y, s.baseZ), new THREE.Vector3(x, y, s.baseZ + s.height));
      }
    }
    return out;
  }

  // ───────── 벽 ─────────
  private readonly wall: WallSettings = wallSettings();
  /** 벽 그리기: 스케치의 그리기 도구를 쓰되, 선이 끝날 때마다 벽이 된다 (레빗처럼 [완료] 없이) */
  private startWall(): void {
    if (this.sketch || this.inPlace) return;
    this.endOp();
    const level = this.activeLevel();
    if (!level || !currentWallType(this.wall, this.store.query())) return;
    if (this.sideFrame()) return this.toast(t('msg.wallPlanOnly'));
    this.select(null);
    this.sketch = new SketchController(
      {
        vp: this.viewport,
        overlays: this.overlays,
        numInput: this.numInput,
        toast: (m) => this.toast(m),
        ortho: () => this.ortho,
        snapIncrement: () => this.snapInc,
        elementSnapPoints: () => [...this.elementSnapPoints(null), ...refCrossings(this.refLines())],
        levelLines: () => this.refLines(),
        elementEdges: () => this.elementEdges(null),
        nearEdges: (px) => this.underlayEdges(px, null),
        changed: () => this.refresh(),
        wall: {
          draw: (edges) => this.createWalls(edges),
          preview: (edges) => this.modelView.ghost(edges.length ? this.wallShapes(edges.map(lineOf)) : null),
          undo: () => this.undo(),
          redo: () => this.redo(),
          flip: () => this.setWall({ flipped: !this.wall.flipped }),
          exit: () => this.finishSketch(),
        },
      },
      this.executor,
      { levelId: level.id, levelName: level.name, elevation: level.elevation, tool: 'line', height: 3000, baseOffset: 0 },
      this.sketchOptions,
    );
    this.refresh();
  }

  private get drawingWall(): boolean {
    return !!this.sketch?.isWall;
  }

  private createWalls(edges: Loop[]): void {
    const sk = this.sketch;
    const q = this.store.query();
    const type = currentWallType(this.wall, q);
    if (!sk || !type) return;
    const { locationLine, flipped, baseOffset, topOffset, height, capTop } = this.wall;
    const top = wallTop(this.wall, q, q.get(sk.setup.levelId, 'level')!);
    const lines = edges.map(lineOf).filter((l) => Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]) >= 1);
    if (lines.length) this.run({ command: 'wall.create', args: { levelId: sk.setup.levelId, typeId: type.id, lines, locationLine, flipped, baseOffset, ...(top ? { topLevelId: top.id, topOffset } : {}), height, ...(capTop ? { capTop } : {}) } });
  }

  /** 그리기 설정대로의 벽 형상 (미리보기) */
  private wallShapes(lines: readonly WallLine[]): ExtrusionShape[] {
    const q = this.store.query();
    const base = q.get(this.sketch!.setup.levelId, 'level')!;
    const s = this.wall;
    const top = wallTop(s, q, base);
    const z = base.elevation + s.baseOffset;
    const height = top ? top.elevation + s.topOffset - z : s.height;
    if (!(height > 0)) return [];
    const layers = typeLayers(currentWallType(s, q));
    return lines.flatMap((line) => bandShapes({ line, layers, location: s.locationLine, flipped: s.flipped }, z, height));
  }

  private setWall(change: Partial<WallSettings>): void {
    Object.assign(this.wall, change);
    (document.activeElement as HTMLElement | null)?.blur();
    this.sketch?.redraw();
    this.refresh();
  }

  private readonly wallActions: WallActions = {
    editProfile: (id) => this.enterSketch(id),
    resetProfile: (id) => void this.run({ command: 'wall.setProfile', args: { elementId: id, profile: null } }),
    settings: (c) => this.setWall(c),
    setType: (ids, typeId) => void this.run({ command: 'wall.setType', args: { ids, typeId } }),
    flip: (ids) => void this.run({ command: 'wall.flip', args: { ids } }),
    setLocation: (elementId, locationLine) => void this.run({ command: 'wall.edit', args: { elementId, locationLine } }),
    editType: (id) => this.editLayers(id),
  };

  // ───────── 문 · 창 · 패밀리 ─────────
  private readonly opening: OpeningSettings = { type: {}, sill: { window: 900, door: 0, opening: 0 }, faceFlipped: false, handFlipped: false, lining: true };
  private startOpening(category: WallCategory): void {
    if (this.sketch || this.inPlace) return;
    const again = this.op instanceof OpeningTool && this.op.op === category;
    this.endOp();
    if (again) return;
    this.select(null);
    this.op = new OpeningTool(
      {
        vp: this.viewport,
        registry: this.registry,
        query: () => this.store.query(),
        meshes: () => this.modelView.visibleMeshes(),
        levelId: () => this.activeLevel()?.id ?? null,
        snapIncrement: () => this.snapInc,
        refLines: () => this.refLines(),
        settings: this.opening,
        labels: (specs) => this.overlays.set(specs, null),
        ghost: (segs) => this.modelView.ghost([], segs),
        place: (args) => this.run({ command: 'opening.place', args }).ok,
        toast: (m) => this.toast(m),
        done: () => this.endOp(),
        changed: () => {
          this.hintEl.textContent = this.op?.hint() ?? '';
        },
      },
      category,
    );
    this.refresh();
  }

  // ───────── 구성요소 (바닥 위에 놓는 패밀리) ─────────
  private readonly component: ComponentSettings = { typeId: null, angle: 0, offset: 0, handFlipped: false };
  private startComponent(typeId: GlobalId | null = null): void {
    if (this.sketch || this.inPlace) return;
    const again = this.op instanceof ComponentTool && !typeId;
    this.endOp();
    if (again) return;
    if (this.sideFrame()) return this.toast(t('msg.component.planOnly'));
    if (typeId) this.component.typeId = typeId;
    if (!currentComponentType(this.component, this.store.query())) return this.toast(t('msg.component.none'));
    this.select(null);
    this.op = new ComponentTool({
      vp: this.viewport,
      query: () => this.store.query(),
      levelId: () => this.activeLevel()?.id ?? null,
      snapIncrement: () => this.snapInc,
      snapPoints: () => [...this.elementSnapPoints(null), ...this.underlayPoints().map((p): Point2 => [p[0]!, p[1]!])],
      refLines: () => this.refLines(),
      labels: (specs) => this.overlays.set(specs, null),
      settings: this.component,
      ghost: (segs) => this.modelView.ghost([], segs),
      place: (args) => this.run({ command: 'component.place', args }).ok,
      toast: (m) => this.toast(m),
      turned: () => this.refresh(),
      done: () => this.endOp(),
      changed: () => {
        this.hintEl.textContent = this.op?.hint() ?? '';
      },
    });
    this.refresh();
  }

  // ───────── 치수 ─────────
  private startDimension(): void {
    if (this.sketch || this.inPlace) return;
    const again = this.op instanceof DimensionTool;
    this.endOp();
    if (again) return;
    if (!isDrawing(this.activeView())) return this.toast(t('msg.dimension.view'));
    this.select(null);
    this.op = new DimensionTool({
      vp: this.viewport,
      layer: this.dims,
      registry: this.registry,
      settings: this.dimSettings,
      query: () => this.store.query(),
      view: () => this.activeView() as DrawingView,
      shown: (id) => this.modelView.isShown(id),
      pick: (ev) => this.modelView.pick(ev),
      points: () => {
        const side = sideOf(this.activeView() as DrawingView);
        if (!side) return [...this.elementSnapPoints(null), ...this.underlayPoints().map((p): Point2 => [p[0]!, p[1]!])];
        return [...this.keyPoints(null, null), ...this.underlayPoints()].map((p): Point2 => [p[0]! * side.u[0] + p[1]! * side.u[1], p[2] ?? 0]);
      },
      labels: (specs) => this.overlays.set(specs, null),
      place: (args) => this.run({ command: 'dimension.create', args }).ok,
      done: () => this.endOp(),
      changed: () => {
        this.hintEl.textContent = this.op?.hint() ?? '';
      },
    });
    this.refresh();
  }

  // ───────── 실 ─────────
  private readonly roomSettings: RoomSettings = { mode: 'room', name: '', use: 'room', habitable: false };
  private startRoom(): void {
    if (this.sketch || this.inPlace) return;
    const again = this.op instanceof RoomTool;
    this.endOp();
    if (again) return;
    if (this.activeView()?.viewType !== 'plan') return this.toast(t('msg.room.view'));
    this.select(null);
    this.roomSettings.mode = 'room';
    this.op = new RoomTool({
      vp: this.viewport,
      layer: this.roomLayer,
      registry: this.registry,
      settings: this.roomSettings,
      query: () => this.store.query(),
      levelId: () => (this.activeView() as Extract<View, { viewType: 'plan' }>).levelId,
      place: (at) => {
        const levelId = (this.activeView() as Extract<View, { viewType: 'plan' }>).levelId;
        const { name, use, habitable } = this.roomSettings;
        const r = this.run<{ roomId: GlobalId }>({ command: 'room.create', args: { levelId, at, ...(name ? { name } : {}), use, habitable } });
        const room = r.ok && this.store.query().get(r.result.roomId, 'room');
        if (room) this.toast(roomCreated(shown(room.name), Rooms.of(this.store.query(), this.registry).of(room)!));
      },
      line: (lines) => this.run({ command: 'roomLine.create', args: { levelId: (this.activeView() as Extract<View, { viewType: 'plan' }>).levelId, lines } }).ok,
      toast: (m) => this.toast(m),
      done: () => this.endOp(),
      changed: () => {
        this.hintEl.textContent = this.op?.hint() ?? '';
      },
    });
    this.refresh();
  }

  // ───────── 면적선 (법정 면적을 재는 선) ─────────
  /** 평면도에서 면적선을 보고 고친다. 레벨을 주면 그 평면도로 간다 */
  private startArea(levelId?: GlobalId): void {
    if (this.sketch || this.inPlace || (levelId && !this.openPlan(levelId))) return;
    this.endOp();
    if (this.activeView()?.viewType !== 'plan') return this.toast(t('msg.room.view'));
    this.select(null);
    const level = () => (this.activeView() as Extract<View, { viewType: 'plan' }>).levelId;
    this.op = new AreaTool({
      vp: this.viewport,
      layer: this.roomLayer,
      registry: this.registry,
      query: () => this.store.query(),
      levelId: level,
      step: () => this.snapInc,
      run: (call) => this.run(call).ok,
      free: (asked) => void this.freeArea(asked),
      toast: (m) => this.toast(m),
      done: () => (this.endOp(), this.refresh()),
      changed: () => this.renderPropsForce(),
      hint: (text) => (this.hintEl.textContent = text),
    });
    this.op.redraw();
    this.dock.show('props');
    this.refresh();
  }
  private readonly areaActions: AreaPanelActions = {
    mode: (m) => this.roomActions.mode(m),
    free: () => void this.freeArea(false),
    reset: () => void (this.op instanceof AreaTool && this.run({ command: 'areaLine.reset', args: { levelId: (this.activeView() as Extract<View, { viewType: 'plan' }>).levelId } })),
    confirm: () => void (this.op instanceof AreaTool && this.run({ command: 'areaLine.confirm', args: { levelId: (this.activeView() as Extract<View, { viewType: 'plan' }>).levelId } })),
    areas: () => this.areaDialog.show(true),
  };
  /** 꼭짓점이 늘거나 줄어드는 수정: 물어본 뒤 실을 나누는 선은 감추고 바깥 경계만 스케치로 연다 */
  private async freeArea(asked: boolean): Promise<void> {
    const v = this.activeView();
    if (v?.viewType !== 'plan' || this.sketch) return;
    const level = this.store.query().get(v.levelId, 'level')!;
    const { regions } = Rooms.of(this.store.query(), this.registry).outline(level.id);
    if (!regions.length) return this.toast(t('msg.areaLine.empty'));
    const { doc } = this.store;
    if (!(await askFree(this.vpHost.parentElement!, asked)) || this.store.doc !== doc || this.activeView() !== v || this.sketch) return;
    this.endOp();
    this.grips.show(null);
    const loops = regions.flatMap(ringsOf).map((outer) => profileToLoop({ outer }));
    this.sketch = new SketchController(
      {
        vp: this.viewport,
        overlays: this.overlays,
        numInput: this.numInput,
        toast: (m) => this.toast(m),
        ortho: () => this.ortho,
        snapIncrement: () => this.snapInc,
        elementSnapPoints: () => [...this.elementSnapPoints(null), ...refCrossings(this.refLines())],
        levelLines: () => this.refLines(),
        elementEdges: () => this.elementEdges(null),
        nearEdges: (px) => this.underlayEdges(px, null),
        opActive: () => !!this.op,
        changed: () => this.refresh(),
      },
      this.executor,
      { levelId: level.id, levelName: level.name, elevation: level.elevation, form: { void: false, kind: 'area' }, tool: 'line', height: 1, baseOffset: 0, initial: { loops } },
      this.sketchOptions,
    );
    this.selection = [];
    this.modelView.setSelected([]);
    this.refresh();
  }
  private finishArea(sk: SketchController): void {
    const loops = sk.collectLoops();
    if (!loops) return;
    const levelId = sk.setup.levelId;
    const profiles = regionsFromLoops(loops).map(profileOf);
    if (!this.run(outlineCall(levelId, profiles)).ok) return;
    sk.session.cancel();
    this.exitSketch();
    this.startArea();
    this.toast(t('msg.areaLine.done'));
  }

  // ───────── 클로드의 실 제안 ─────────
  private readonly roomProposals = new RoomProposals();
  private readonly splitDialog: SplitDialog = new SplitDialog({
    level: () => ((v) => shown((v?.viewType === 'plan' ? this.store.query().get(v.levelId, 'level') : this.activeLevel())?.name ?? ''))(this.activeView()),
    linked: () => this.link.state === 'on',
    rule: () => this.splitByRule(),
    connect: () => this.linkDialog.show(true),
    toast: (m) => this.toast(m),
  });
  private readonly areaDialog: AreaDialog = new AreaDialog({
    query: () => this.store.query(),
    registry: this.registry,
    choose: (roomId, floorArea) => void (this.chooseFloorArea(roomId, floorArea) || this.areaDialog.render()),
    showRoom: (id, levelId) => {
      if (!this.openPlan(levelId)) return;
      const at = this.store.query().get(id, 'room')?.at;
      this.selectRoom(id);
      if (at) this.lookAt(at);
    },
    showLines: (levelId) => this.startArea(levelId),
    showPlace: (at, levelId) => {
      if (!this.openPlan(levelId)) return;
      this.lookAt(at);
      if (!(this.op instanceof RoomTool)) this.startRoom();
    },
  });
  /** 승강로는 위아래 층의 같은 승강로까지 함께 정한다 */
  private chooseFloorArea(roomId: GlobalId, floorArea: FloorAreaChoice | null): boolean {
    const ids = liftOf(this.store.query(), this.registry, roomId);
    const { ok } = this.run({ command: 'room.setFloorArea', args: { ids, floorArea } });
    if (ok && ids.length > 1) ((text) => (this.areaDialog.isOpen ? this.areaDialog.say(text) : this.toast(text)))(tf('msg.room.liftTogether', { n: ids.length }));
    return ok;
  }
  /** 그 레벨의 평면도를 연다. 이미 보고 있으면 그대로 */
  private openPlan(levelId: GlobalId): boolean {
    const v = this.activeView();
    if (this.sketch || this.inPlace) return false;
    this.endOp();
    if (v?.viewType === 'plan' && v.levelId === levelId) return true;
    const plan = this.store.query().views().find((x) => x.viewType === 'plan' && x.levelId === levelId);
    if (plan) this.openView(plan.id);
    else this.toast(t('area.noPlan'));
    return !!plan;
  }
  /** 화면 밖이면 그 자리를 가운데로 */
  private lookAt([x, y]: Point2): void {
    const s = this.viewport.toScreen(x, y, 0);
    if (s.x > 60 && s.y > 60 && s.x < this.viewport.width - 60 && s.y < this.viewport.height - 60) return;
    this.viewport.view.target.set(x, y, this.viewport.view.target.z);
    this.viewport.updateCamera();
  }
  /** 프로그램의 규칙으로 열린 평면도의 층을 나눈 안을 보인다 */
  private splitByRule(): void {
    const v = this.activeView();
    if (v?.viewType !== 'plan') return;
    const n = this.roomProposals.addRules(this.store.query(), this.registry, v.levelId);
    this.proposalCount = this.proposals().length;
    if (!n) this.toast(t('split.none'));
    if (this.proposalCount) this.showProposals();
  }
  private readonly proposalBar = h('div', { class: 'link-notice room-notice', 'data-testid': 'proposal-notice', role: 'status' });
  private proposalCount = 0;
  private proposals(): Proposal[] {
    return this.roomProposals.visible(this.store.query(), this.registry);
  }

  /** 클로드 연결이 부른다. 맞지 않으면 PlanError */
  propose(levelId: GlobalId, areas: readonly ProposalArea[]): Proposal[] {
    const made = this.roomProposals.add(this.store.query(), this.registry, levelId, areas);
    this.proposalCount = this.proposals().length;
    this.viewport.requestRender();
    // 사용자가 하던 일이 없을 때만 속성창을 바꾼다. 아니면 위쪽 띠로 알린다
    if (!this.op && !this.sketch && !this.inPlace && !this.selection.length && !this.roomSel && !this.dimSel && !this.refSel && !this.underSel && !this.sectionSel && !this.sectionBox.selected) this.roomSel = PROPOSALS;
    this.refresh();
    return made;
  }

  private showProposals(): void {
    const list = this.proposals();
    if (!list.length) return;
    this.endOp();
    const v = this.activeView();
    if (v?.viewType !== 'plan' || !list.some((p) => p.levelId === v.levelId)) {
      const plan = this.store.query().views().find((x) => x.viewType === 'plan' && x.levelId === list[0]!.levelId);
      if (plan) this.openView(plan.id);
    }
    if (this.selection.length) this.setSelection([]);
    this.sectionBox.select(false);
    this.sectionSel = this.refSel = this.underSel = this.dimSel = null;
    this.roomSel = PROPOSALS;
    this.dock.show('props');
    this.refresh();
  }

  /** 모델이 바뀌어 맞지 않게 된 제안은 접는다 */
  private checkProposals(): void {
    const n = this.proposals().length;
    if (n < this.proposalCount) this.toast(t('msg.proposal.stale'));
    this.proposalCount = n;
    if (!n && this.roomSel === PROPOSALS) this.roomSel = null;
  }

  private syncProposalBar(): void {
    const v = this.activeView();
    const list = this.proposals();
    const seen = this.roomSel === PROPOSALS && v?.viewType === 'plan' && list.some((p) => p.levelId === v.levelId);
    const show = list.length > 0 && !seen && !this.sketch && !this.inPlace;
    this.proposalBar.classList.toggle('show', show);
    const key = show ? `${list.length}${t('proposal.show')}` : '';
    if (this.proposalBar.dataset.key === key) return;
    this.proposalBar.dataset.key = key;
    if (!show) return this.proposalBar.replaceChildren();
    const b = h('button', { class: 'pbtn primary', text: t('proposal.show'), 'data-testid': 'proposal-show' });
    b.addEventListener('click', () => this.showProposals());
    this.proposalBar.replaceChildren(h('span', { text: tf('proposal.notice', { n: list.length }) }), b);
  }

  private readonly proposalActions: ProposalActions = {
    accept: (list) => {
      const n = this.proposalCount;
      this.proposalCount = 0; // 받아들인 것은 접혔다고 알리지 않는다
      const r = this.run<{ roomIds: GlobalId[] }>({ command: 'room.arrange', args: arrangeArgs(list) });
      if (r.ok) this.toast(tf('msg.proposal.accepted', { n: r.result.roomIds.length }));
      else this.proposalCount = n;
    },
    drop: (list) => {
      this.roomProposals.drop(list.map((p) => p.key));
      this.proposalCount = this.proposals().length;
      if (!this.proposalCount && this.roomSel === PROPOSALS) this.roomSel = null;
      this.viewport.requestRender();
      this.refresh();
    },
    changed: () => {
      this.viewport.requestRender();
      this.refresh();
    },
  };

  private selectRoom(id: GlobalId): void {
    if (this.selection.length) this.setSelection([]);
    this.sectionBox.select(false);
    this.sectionSel = this.refSel = this.underSel = this.dimSel = this.roomSel = null;
    this.roomSel = id;
    this.dock.show('props');
    this.refresh();
  }

  /** 이름표를 더블클릭하면 그 자리에서 이름을 바꾼다 */
  private nameRoom(id: GlobalId): void {
    const r = this.store.query().get(id, 'room');
    if (!r) return;
    const at = this.viewport.toScreen(r.at[0], r.at[1], 0);
    this.numInput.edit({ x: at.x, y: at.y }, { width: this.viewport.width, height: this.viewport.height }, shown(r.name), t('room.name.title'), (str) => {
      const name = str.trim();
      if (name && name !== r.name && name !== shown(r.name)) this.run({ command: 'room.edit', args: { roomId: id, name } });
    });
  }

  private readonly roomActions: RoomActions = {
    split: () => this.splitDialog.show(true),
    areas: () => this.areaDialog.show(true),
    count: (id, choice) => void (this.chooseFloorArea(id, choice) || this.renderPropsForce()),
    mode: (m) => {
      if (m === 'area') return this.startArea();
      if (!(this.op instanceof RoomTool)) this.startRoom();
      this.roomActions.settings({ mode: m });
    },
    settings: (change) => {
      if (change.mode && this.op instanceof RoomTool) this.op.setMode(change.mode);
      Object.assign(this.roomSettings, change);
      this.refresh();
    },
    edit: (roomId, change) => void (this.run({ command: 'room.edit', args: { roomId, ...change } }).ok || this.renderPropsForce()),
    remove: (id) => {
      const room = !!this.store.query().get(id, 'room');
      if (this.run({ command: room ? 'room.delete' : 'roomLine.delete', args: { ids: [id] } }).ok) this.toast(t(room ? 'msg.room.deleted' : 'msg.roomLine.deleted'));
    },
  };

  private selectDim(id: GlobalId): void {
    if (this.selection.length) this.setSelection([]);
    this.sectionBox.select(false);
    this.sectionSel = this.refSel = this.underSel = this.dimSel = this.roomSel = null;
    this.dimSel = id;
    this.dock.show('props');
    this.refresh();
  }

  private readonly dimActions: DimActions = {
    setType: (dimensionId, typeId) => void this.run({ command: 'dimension.edit', args: { dimensionId, typeId } }),
    remove: (dimensionId) => {
      if (this.run({ command: 'dimension.delete', args: { dimensionId } }).ok) this.toast(t('msg.dimensionDeleted'));
    },
    editType: (typeId) => openDimTypeDialog(this.vpHost.parentElement!, { query: () => this.store.query(), run: (command, args) => this.run({ command, args }) }, typeId, (id) => {
      if (this.op instanceof DimensionTool) this.dimSettings.typeId = id;
      this.refresh();
    }),
    settings: (change) => {
      Object.assign(this.dimSettings, change);
      this.op?.redraw();
      this.refresh();
    },
  };

  private readonly openingActions: OpeningActions = {
    setType: (ids, typeId) => void (this.run({ command: 'opening.setType', args: { ids, typeId } }).ok || this.renderPropsForce()),
    setTypeValue: (typeId, key, v) => {
      if (!this.run({ command: 'familyType.edit', args: { typeId, values: { [key]: v } } }).ok) this.renderPropsForce();
      this.op?.redraw();
    },
    newType: (typeId, ids) => {
      const q = this.store.query();
      const type = q.get(typeId, 'type')!;
      let name = storedf('wallType.copyName', { name: type.name });
      while (q.familyTypes(type.family!).some((x) => x.name === name)) name = storedf('wallType.copyName', { name });
      const r = this.run<{ typeId: GlobalId }>({ command: 'familyType.create', args: { familyId: type.family!, name, values: type.values ?? {} } });
      if (!r.ok) return;
      if (ids.length) this.run({ command: 'opening.setType', args: { ids, typeId: r.result.typeId } });
      else if (this.op instanceof OpeningTool) this.opening.type[this.op.op] = r.result.typeId;
      else if (this.op instanceof ComponentTool) this.component.typeId = r.result.typeId;
      this.refresh();
    },
    edit: (elementId, change) => void (this.run({ command: 'opening.edit', args: { elementId, ...change } }).ok || this.renderPropsForce()),
    editFamily: (familyId, typeId) => this.editFamily(familyId, typeId),
    editComponent: (elementId, change) => void (this.run({ command: 'component.edit', args: { elementId, ...change } }).ok || this.renderPropsForce()),
  };

  /** 고른 문·창 하나: 벽 끝에서의 거리. 눌러서 고친다 */
  private gapsShown = false;
  private showGaps(): void {
    const q = this.store.query();
    const el = !this.op && !this.sketch && !this.inPlace && this.selected ? q.get(this.selected, 'element') : undefined;
    const all = Families.of(q, this.registry);
    const shape = isFamily(el) && this.modelView.isShown(el.id) ? all.shape(el) : null;
    if (!isFamily(el) || !shape) {
      if (this.gapsShown) this.overlays.set([], null);
      this.gapsShown = false;
      return;
    }
    this.gapsShown = true;
    const f = all.frame(el)!;
    const wall = all.host(el.id);
    if (!wall) return this.overlays.set([], null); // 벽 없이 놓은 것은 잴 벽 끝이 없다
    this.overlays.set(gapLabels(f, wall, shape.width, q.baseZ(el, this.registry), (side, at) => {
      const now = side === 'a' ? f.s - shape.width / 2 : f.length - f.s - shape.width / 2;
      this.numInput.edit(at, { width: this.viewport.width, height: this.viewport.height }, fmtS(roundTo(now, 0)), t('opening.gap.title'), (str) => {
        const v = calc(str);
        if (!str.trim() || !Number.isFinite(v)) return this.toast(t('msg.needNumber'));
        const s = side === 'a' ? v + shape.width / 2 : f.length - v - shape.width / 2;
        this.run({ command: 'opening.edit', args: { elementId: el.id, at: pointOnLine(wall.recipe.line, s) } });
      });
    }), null);
  }

  /** 패밀리 편집기 열기. copyName이 있으면 본떠 새로 만든다 */
  editFamily(familyId: GlobalId, typeId: GlobalId | null = null, copyName?: string): void {
    if (this.sketch || this.inPlace) return;
    this.openEditor().open(familyId, typeId, copyName);
  }

  private openEditor(): FamilyEditor {
    this.endOp();
    return (this.familyEditor ??= new FamilyEditor({
      root: this.vpHost.parentElement!,
      kernel: this.kernel,
      registry: this.registry,
      query: () => this.store.query(),
      finish: (args) => {
        const r = this.executor.execute({ command: 'family.save', args });
        if (!r.ok) this.familyEditor!.say(failText(r), true);
        else this.toast(tf('msg.family.saved', { name: args.family.name }));
        return r.ok;
      },
      closed: () => this.refresh(),
      linked: () => this.link.state === 'on',
      toast: (m) => this.toast(m),
    }));
  }

  private openFamilies(): void {
    const free = (id: GlobalId) => {
      const q = this.store.query();
      const f = q.get(id, 'family')!;
      let name = storedf('wallType.copyName', { name: f.name });
      while (q.families(f.category).some((x) => x.name === name)) name = storedf('wallType.copyName', { name });
      return name;
    };
    openFamilyDialog(this.vpHost.parentElement!, {
      query: () => this.store.query(),
      edit: (id) => this.editFamily(id),
      copy: (id) => this.editFamily(id, null, free(id)),
      create: (category) => {
        const q = this.store.query();
        let name = storedf('family.new.name', { category: stored(`element.${category}`) });
        while (q.families(category).some((x) => x.name === name)) name = storedf('wallType.copyName', { name });
        this.openEditor().openNew(category, name);
      },
      save: (id) => {
        const q = this.store.query();
        const url = URL.createObjectURL(new Blob([packFamily(q, id)], { type: 'application/json' }));
        h('a', { href: url, download: `${safeName(shown(q.get(id, 'family')!.name))}${OBF_EXT}` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      },
      load: async () => {
        const f = await pickFile(OBF_EXT, 'family-file');
        return !!f && this.loadFamily(await f.text());
      },
      openFile: () => void this.openEditor().openFile(),
      remove: (familyId) => this.run({ command: 'family.delete', args: { familyId } }).ok,
    });
  }

  /** 패밀리 파일 불러오기. 전에 같은 파일에서 온 것이 있으면 새 내용으로 바꾼다 */
  loadFamily(text: string): boolean {
    try {
      const { args, replaced } = unpackFamily(text, this.store.query(), (name) => tf('wallType.copyName', { name }));
      if (!this.run({ command: 'family.save', args }).ok) return false;
      this.toast(tf(replaced ? 'msg.family.updated' : 'msg.family.loaded', { name: args.family.name }));
      return true;
    } catch (e) {
      if (!(e instanceof ObfError)) throw e;
      this.toast(t(`msg.family.${e.code}`));
      return false;
    }
  }

  // ───────── 바닥 ─────────
  /** 새 바닥에 쓸 유형 (마지막에 고른 것) */
  private floorType: GlobalId | null = null;
  private startFloor(): void {
    if (!this.sketch && !this.inPlace) this.enterSketch(null, true);
  }

  /** 바닥·천장의 노출 측면 */
  private readonly faceActions: FaceActions = {
    setFace: (elementId, on) => {
      this.run({ command: 'plate.setFace', args: { elementId, ...(on ? {} : { off: true }) } });
      this.renderPropsForce();
    },
    editFace: (id) => this.enterSketch(id, false, true),
  };

  private readonly floorActions: FloorActions = {
    pickType: (id) => {
      this.floorType = id;
      this.refresh();
    },
    setType: (ids, typeId) => void this.run({ command: 'floor.setType', args: { ids, typeId } }),
    editType: (id) => this.editLayers(id),
    fromWalls: () => {
      const sk = this.sketch;
      if (!sk) return;
      const loops = wallOutlines(this.store.query(), this.registry, sk.setup.levelId);
      if (!loops.length) return this.toast(t('msg.floorNoRoom'));
      sk.addLoops(loops);
    },
    editSketch: (id) => this.enterSketch(id),
    ...this.faceActions,
    detachSides: (elementId: GlobalId) => {
      const r = this.run<{ elementIds: GlobalId[] }>({ command: 'floor.detachSides', args: { elementId } });
      if (!r.ok) return;
      this.toast(tf('floor.sides.done', { n: r.result.elementIds.length }));
      this.setSelection(r.result.elementIds);
    },
    drawSlope: (id) => this.startFloorOp(id, 'floorSlope'),
    setSlope: (elementId, slope) => {
      if (!slope) this.floorEditing = null;
      if (!this.run({ command: 'floor.setSlope', args: { elementId, slope } }).ok) this.renderPropsForce();
      else this.refresh();
    },
    editPoints: (id) => {
      this.floorEditing = id;
      this.refresh();
    },
    addPoints: (id) => this.startFloorOp(id, 'floorPoint'),
    addFolds: (id) => this.startFloorOp(id, 'floorFold'),
    picked: () => this.floorGrips.picked,
    setHeight: (i, z) => this.floorGrips.setHeight(i, z),
    removePicked: () => void this.floorGrips.removePicked(),
  };
  /** 아직 높이 점이 없어도 꼭짓점을 보여 주는 바닥 ([높이 점 편집]을 누름) */
  private floorEditing: GlobalId | null = null;

  private setFloorPoints(elementId: GlobalId, points: readonly FloorPoint[], folds: readonly (readonly [number, number])[]): boolean {
    this.floorEditing = elementId;
    const ok = this.run({ command: 'floor.setPoints', args: { elementId, points: points.map((p) => ({ at: [...p.at], z: p.z })), folds: folds.map((f) => [...f]) } }).ok;
    this.refresh();
    return ok;
  }

  /** 경사 화살표 그리기, 높이 점 찍기, 접는 선 긋기 */
  private startFloorOp(id: GlobalId, op: 'floorSlope' | 'floorFold' | 'floorPoint'): void {
    const get = () => this.store.query().get(id, 'element');
    const el = get();
    if (this.sketch || this.inPlace || !isFloor(el)) return;
    if (this.sideFrame()) return this.toast(t('msg.floorPlanOnly'));
    this.endOp();
    this.select(id);
    this.floorEditing = id;
    const z = this.store.query().baseZ(el, this.registry);
    const now = () => allPoints((get() as FloorElement).recipe);
    this.op = new TransformTool(
      {
        ...this.viewOpHost(),
        planeZ: () => z,
        snapPoints: () => (op === 'floorFold' ? now().map((p) => [p.at[0], p.at[1], z + p.z] as const) : [...this.elementSnapPoints(null), ...this.underlayPoints()].map((p) => [p[0]!, p[1]!, z] as const)),
        axisEdges: () => [],
        preview: () => {},
        commit: (T) => {
          const cur = get();
          if (!isFloor(cur)) return false;
          if (T.kind === 'mirror' && op === 'floorSlope') {
            const L = Math.hypot(T.b[0] - T.a[0], T.b[1] - T.a[1]);
            return this.run({ command: 'floor.setSlope', args: { elementId: id, slope: { a: [...T.a], b: [...T.b], za: 0, zb: -L / 100 } } }).ok;
          }
          const { points = [], folds = [] } = cur.recipe;
          if (T.kind === 'move') {
            if (points.length + folds.length === 0 && cur.recipe.slope) this.toast(t('msg.floorSlopeGone'));
            if (now().some((p) => Math.hypot(p.at[0] - T.d[0], p.at[1] - T.d[1]) < SAME)) return this.toast(t('msg.floorPointSame')), false;
            const h = heightAt({ ...cur.recipe, slope: undefined }, T.d);
            if (h === null) return this.toast(t('msg.floorPointOut')), false;
            if (!this.setFloorPoints(id, [...points, { at: T.d, z: roundTo(h, 0) }], folds)) return false;
            setTimeout(() => this.op?.op === 'floorPoint' && this.floorGrips.askHeight(points.length)); // 클릭이 지나간 뒤에
            return true;
          }
          if (T.kind !== 'mirror') return false;
          // 높이를 정하지 않은 꼭짓점도 접는 선의 끝이 될 수 있다: 높이 0인 점으로 더한다
          const all = now();
          const next = [...points];
          const at = (p: Point2): number => {
            const i = all.findIndex((x) => Math.hypot(x.at[0] - p[0], x.at[1] - p[1]) < 1);
            if (i < points.length) return i;
            next.push(all[i]!);
            return next.length - 1;
          };
          const [a, b] = [at(T.a), at(T.b)];
          if (a < 0 || b < 0) return this.toast(t('msg.floorFoldEnds')), false;
          return this.setFloorPoints(id, next, [...folds, [a, b]]);
        },
        done: () => this.endOp(),
      },
      op,
      this.opOptions,
    );
    this.refresh();
  }

  // ───────── 천장 ─────────
  private ceilingType: GlobalId | null = null;
  private ceilingHeight = CEILING_HEIGHT;
  private readonly ceilingActions: CeilingActions = {
    ...this.faceActions,
    pickType: (id) => {
      this.ceilingType = id;
      this.refresh();
    },
    setType: (ids, typeId) => void this.run({ command: 'ceiling.setType', args: { ids, typeId } }),
    editType: (id) => this.editLayers(id),
    setHeight: (v) => {
      this.ceilingHeight = v;
      this.refresh();
    },
    draw: () => {
      this.endOp();
      this.enterSketch(null, 'ceiling');
    },
    editSketch: (id) => this.enterSketch(id),
  };

  /** 방을 클릭할 때마다 천장 하나. 벽으로 둘러싸이지 않았으면 경계를 그리게 안내 */
  private startCeiling(): void {
    if (this.sketch || this.inPlace) return;
    if (this.sideFrame()) return this.toast(t('msg.ceilingPlanOnly'));
    this.endOp();
    this.setSelection([]);
    const level = this.activeLevel();
    if (!level) return;
    const z = level.elevation;
    const roomOf = (p: Point2) => {
      const q = this.store.query();
      const type = currentCeilingType(this.ceilingType, q);
      return type ? roomAt(q, this.registry, p, z + this.ceilingHeight + ceilingThickness(typeLayers(type)) / 2) : null;
    };
    this.op = new TransformTool(
      {
        ...this.commonOpHost(),
        planeZ: () => z,
        ortho: () => false,
        snapIncrement: () => 0,
        levelLines: () => [], // 방 안의 아무 자리나 가리키는 것
        snapPoints: () => [],
        axisEdges: () => [],
        preview: (T) => {
          const room = T?.kind === 'move' ? roomOf(T.d) : null;
          this.modelView.ghost(room && [{ loop: room.outer, holes: room.holes, baseZ: z + this.ceilingHeight, height: 1 }]);
        },
        commit: (T) => {
          if (T.kind !== 'move') return false;
          const q = this.store.query();
          const typeId = currentCeilingType(this.ceilingType, q)!.id;
          const room = roomOf(T.d);
          if (!room) return this.toast(t('msg.ceilingNoRoom')), false;
          const area = profileArea(loopToProfile(room.outer));
          const twice = q.elementsOn(level.id).some((e) => isCeiling(e) && Math.abs(q.baseZ(e, this.registry) - z - this.ceilingHeight) < 1 && Math.abs(profileArea({ outer: e.recipe.profile.outer, ...(e.recipe.profile.arcs ? { arcs: e.recipe.profile.arcs } : {}) }) - area) < 100 && e.recipe.profile.outer.every((p) => room.outer.some((v) => Math.hypot(v[0] - p[0], v[1] - p[1]) < 1)));
          if (twice) return this.toast(t('msg.ceilingTwice')), false;
          const r = this.run<{ elementId: GlobalId }>({ command: 'ceiling.createInRoom', args: { levelId: level.id, typeId, at: [...T.d], height: this.ceilingHeight } });
          if (r.ok) this.toast(this.activeView()?.viewType === 'plan' ? t('msg.ceilingHidden') : tf('msg.ceilingCreated', { n: 1 }));
          return r.ok;
        },
        done: () => {
          this.modelView.ghost(null);
          this.endOp();
        },
      },
      'ceiling',
      this.opOptions,
    );
    this.refresh();
  }

  /** 재료 창. 바꿀 때마다 명령 1회 */
  private openMaterials(done?: () => void): void {
    openMaterialDialog(this.vpHost.parentElement!, { query: () => this.store.query(), run: (command, args) => this.run<{ materialId?: GlobalId }>({ command, args }), closed: done });
  }

  /** 벽·바닥·천장 유형의 레이어 편집 창 */
  private editLayers(typeId: GlobalId): void {
    const q = this.store.query();
    const type = q.get(typeId, 'type');
    if (!type?.layers) return;
    const floor = type.ifcClass === 'IfcSlabType';
    const ceiling = type.ifcClass === 'IfcCoveringType';
    const cmd = ceiling ? 'ceilingType' : floor ? 'floorType' : 'wallType';
    const acts = ceiling ? this.ceilingActions : this.floorActions;
    openWallTypeDialog(this.vpHost.parentElement!, {
      type,
      floor,
      ceiling,
      names: (ceiling ? ceilingTypes(q) : floor ? floorTypes(q) : wallTypes(q)).filter((x) => x.id !== typeId).map((x) => x.name),
      used: q.instancesOf(typeId).length,
      query: () => this.store.query(),
      materials: (done) => this.openMaterials(done),
      save: (name, layers, asNew) => {
        if (!asNew) return this.run({ command: `${cmd}.edit`, args: { typeId, name, layers } }).ok && (this.sketch?.redraw(), true);
        const r = this.run<{ typeId: GlobalId }>({ command: `${cmd}.create`, args: { name, layers } });
        if (!r.ok) return false;
        // 새 유형은 고른 것(그리는 중이면 앞으로 그릴 것)에 바로 쓴다
        const id = r.result.typeId;
        if ((floor || ceiling) && this.sketch) this.sketch.editingId ? acts.setType([this.sketch.editingId], id) : acts.pickType(id);
        else if (ceiling && this.op?.op === 'ceiling') acts.pickType(id);
        else if (this.drawingWall) this.setWall({ typeId: id });
        else if (this.selection.length) (floor || ceiling ? acts : this.wallActions).setType(this.selection, id);
        return true;
      },
      remove: () => this.run({ command: `${cmd}.delete`, args: { typeId } }).ok,
    });
  }

  /** 고른 것이 모두 벽이면 그 벽들 */
  private selectedWalls(): WallElement[] {
    const q = this.store.query();
    const els = this.selection.map((id) => q.get(id, 'element'));
    return els.every(isWall) ? (els as WallElement[]) : [];
  }

  // ───────── 스케치 ─────────
  /** face: 노출 측면을 켠 바닥·천장에서 맨 위 재료를 뺀 나머지의 경계. 켠 바닥의 보통 편집은 맨 위 재료의 경계다 */
  enterSketch(editId: GlobalId | null = null, newFloor: boolean | 'ceiling' = false, face = false): void {
    if (this.sketch || this.inPlace) return;
    this.endOp();
    const q = this.store.query();
    const el = editId ? q.get(editId, 'element') : undefined;
    if (el?.recipe.kind === 'inPlace') return this.enterInPlace(el.id);
    const type0 = isFamily(el) ? q.typeOf(el.id) : undefined;
    if (type0?.family) return this.editFamily(type0.family, type0.id);
    if (isWall(el)) return this.enterWallProfile(el);
    const ceiling = newFloor === 'ceiling' || isCeiling(el);
    const floor = !!newFloor || isPlate(el);
    if (floor && this.sideFrame()) return this.toast(t(ceiling ? 'msg.ceilingPlanOnly' : 'msg.floorPlanOnly'));
    const typeNow = () => (ceiling ? currentCeilingType(this.ceilingType, this.store.query()) : currentFloorType(this.floorType, this.store.query()));
    if (floor && !el && !typeNow()) return;
    const level = el ? q.levelOf(el.id) : this.activeLevel();
    if (!level) return;
    const type = q.all('type').find((ty) => ty.ifcClass === 'IfcBuildingElementProxyType' && !ty.family);
    this.grips.show(null);
    this.sketch = new SketchController(
      {
        vp: this.viewport,
        overlays: this.overlays,
        numInput: this.numInput,
        toast: (m) => this.toast(m),
        ortho: () => this.ortho,
        snapIncrement: () => this.snapInc,
        // 노출 측면을 그릴 때는 바닥 자신의 가장자리에도 스냅한다
        elementSnapPoints: () => [...this.elementSnapPoints(face ? null : editId), ...refCrossings(this.refLines())],
        levelLines: () => this.refLines(),
        elementEdges: () => this.elementEdges(face ? null : editId),
        nearEdges: (px) => this.underlayEdges(px, null),
        newPart: () => this.newPart(),
        opActive: () => !!this.op,
        changed: () => this.refresh(),
      },
      this.executor,
      {
        levelId: level.id,
        levelName: level.name,
        elevation: level.elevation,
        typeId: type?.id,
        ...(floor ? { floor: { typeId: () => typeNow()!.id, ...(ceiling ? { ceiling } : {}), ...(face ? { face } : {}), ...(!face && isPlate(el) && el.recipe.face ? { top: true } : {}) } } : {}),
        tool: floor ? 'line' : this.sketchDefaults.tool,
        height: floor ? 1 : el ? Number(this.registry.valueOf(el.params, 'height')) : this.sketchDefaults.height,
        baseOffset: el ? Number(this.registry.valueOf(el.params, 'baseOffset')) : ceiling ? this.ceilingHeight : floor ? 0 : this.sketchDefaults.baseOffset,
        editing: el && (el.recipe.kind === 'extrusion' || isPlate(el)) && el.recipe.kind !== 'wall' && 'profile' in el.recipe ? { id: el.id, name: el.name, ...((p) => ({ loop: profileToLoop(p), holes: profileHoleLoops(p) }))((!face && isPlate(el) && el.recipe.face) || el.recipe.profile) } : undefined,
      },
      this.sketchOptions,
    );
    if (el && !face) this.modelView.setVisible(el.id, false);
    this.updateSectionCaps();
    this.selection = [];
    this.modelView.setSelected([]);
    this.refresh();
  }

  // ───────── 벽 프로파일 (결정사항 2026-12-29 (14)) ─────────
  /** 고치는 벽. back = 화면의 왼쪽이 벽의 끝점인가 (바깥에서 보므로) */
  private wallJob: { readonly id: GlobalId; readonly back: boolean; readonly length: number } | null = null;

  /** 벽을 바깥에서 정면으로 보며 모양을 고친다 */
  private enterWallProfile(el: WallElement): void {
    const { line } = el.recipe;
    if (line.mid) return this.toast(t('msg.wallProfileArc'));
    const q = this.store.query();
    const level = q.levelOf(el.id);
    if (!level) return;
    const L = Math.hypot(line.b[0] - line.a[0], line.b[1] - line.a[1]);
    const H = wallBaseHeight(el, q, this.registry);
    const back = this.registry.valueOf(el.params, 'flipped') !== true; // 바깥은 그린 방향의 왼쪽
    const z = q.baseZ(el, this.registry);
    const on = planeFrame({ line: back ? [line.b, line.a] : [line.a, line.b] });
    const frame: Frame = { ...on, o: [on.o[0], on.o[1], z] };
    const own: Profile = el.recipe.profile ? profileAt(el.recipe.profile, H) : { outer: [[0, 0], [L, 0], [L, H], [0, H]] };
    const p = back ? mirrored(own, L) : own;
    this.wallJob = { id: el.id, back, length: L };
    this.grips.show(null);
    this.faceFrame(frame, [[0, 0], [L, H * 1.5], ...tessellateLoop(profileToLoop(p))], 1000, null);
    this.space = new PlaneSpace(this.viewport, this.overlays, frame);
    // 원래의 네모와 문·창 자리를 점선으로 깔아 둔다
    const box = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y0], [x1, y1], [x1, y1], [x0, y1], [x0, y1], [x0, y0]];
    this.space.guide(box(0, 0, L, H), 0x8d969e, 60);
    const holes = Families.of(q, this.registry).openings(el.id).map((o) => ((s) => box(s - o.width / 2, o.z0 - z, s + o.width / 2, o.z1 - z))(back ? L - o.s : o.s));
    for (const h of holes) this.space.guide(h, 0x1f6fd1, 40);
    const corners = [...box(0, 0, L, H), ...holes.flat()];
    const edges = this.projectedEdges(frame, el.id);
    const lines = () => [...this.levelLines(frame), ...this.refLines(frame)];
    this.sketch = new SketchController(
      {
        vp: this.space.vp,
        overlays: this.space.overlays,
        numInput: this.numInput,
        toast: (m) => this.toast(m),
        ortho: () => this.ortho,
        snapIncrement: () => this.snapInc,
        elementSnapPoints: () => [...corners, ...this.keyPoints(el.id, null).map((v) => toLocal(frame, v)), ...refCrossings(lines())],
        levelLines: lines,
        elementEdges: () => edges,
        nearEdges: (px) => this.underlayEdges(px, frame),
        opActive: () => !!this.op,
        changed: () => this.refresh(),
      },
      this.executor,
      {
        levelId: level.id,
        levelName: level.name,
        elevation: 0,
        tool: 'line',
        height: 1,
        baseOffset: 0,
        editing: { id: el.id, name: el.name, loop: profileToLoop(p), holes: profileHoleLoops(p) },
        form: { void: false, kind: 'wall', vertical: true, planeName: t('props.workPlane.wall') },
      },
      this.sketchOptions,
    );
    this.modelView.setVisible(el.id, false);
    this.updateSectionCaps();
    this.selection = [];
    this.modelView.setSelected([]);
    this.refresh();
  }

  private finishWallProfile(sk: SketchController, job: NonNullable<App['wallJob']>): void {
    const got = sk.collectProfiles();
    if (!got) return;
    const c = got[0]!;
    const drawn = normalizeProfile(c.profile, c.arcs ?? [], c.holes ?? []);
    const p = job.back ? mirrored(drawn, job.length) : drawn;
    const xs = tessellateLoop(profileToLoop(p)).map((v) => v[0]);
    if (Math.min(...xs) < -PROFILE_OVERHANG || Math.max(...xs) > job.length + PROFILE_OVERHANG) return this.toast(t('msg.wallProfileLong'));
    const ring = (l: Pick<Profile, 'outer' | 'arcs'>) => ({ profile: [...l.outer], ...(l.arcs?.length ? { arcs: [...l.arcs] } : {}) });
    const res = this.run({ command: 'wall.setProfile', args: { elementId: job.id, ...ring(p), ...(p.holes?.length ? { holes: p.holes.map(ring) } : {}) } });
    if (!res.ok) return; // 스케치를 그대로 두고 고치게 한다
    sk.session.cancel();
    this.exitSketch();
    this.restoreView();
    this.toast(t('msg.wallProfileDone'));
    this.select(job.id);
  }

  private elementSnapPoints(except: GlobalId | null): Point2[] {
    const out: Point2[] = [];
    for (const el of this.store.query().all('element')) {
      if (el.id === except) continue;
      for (const f of this.modelView.formsOf(el)) {
        if (!isExtrusionSolid(f)) {
          out.push(...formKeyPoints(f).map((p): Point2 => [p[0], p[1]]));
          continue;
        }
        out.push(...profileKeyPoints(f.profile));
      }
    }
    return out;
  }

  /** 선 선택용: 다른 요소의 평면 변(호 포함)과 그 변이 놓인 아래·위 높이 */
  private elementEdges(except: GlobalId | null): PickEdge[] {
    const out: PickEdge[] = [];
    for (const el of this.store.query().all('element')) {
      if (el.id === except) continue;
      if (!this.modelView.isShown(el.id)) continue;
      if (this.modelView.kernelResult(el.id)) {
        // 불리언·회전·스윕: 보이는 그대로의 수평 모서리
        out.push(...flatEdges(this.modelView.edgesOf(el.id)));
        continue;
      }
      for (const shape of this.modelView.shapesOf(el.id)) {
        for (const loop of [shape.loop, ...shape.holes]) {
          loop.forEach((v, i) => {
            const w = loop[(i + 1) % loop.length]!;
            out.push({ seg: [v, [w[0], w[1]]], zs: [shape.baseZ, shape.baseZ + shape.height] });
          });
        }
      }
    }
    return out;
  }

  private exitSketch(): void {
    const sk = this.sketch;
    if (!sk) return;
    this.endOp();
    if (this.wallJob) {
      this.modelView.setVisible(this.wallJob.id, true);
      this.updateSectionCaps();
      this.wallJob = null;
    } else if (sk.setup.form) {
      if (this.inPlace) {
        this.inPlace.hidden = null;
        this.inPlace.redraw();
      }
      if (!sk.editingId && this.formJob?.kind === 'extrude' && DRAW_TOOLS.includes(sk.tool)) this.sketchDefaults.tool = sk.tool;
    } else if (sk.isWall) this.modelView.ghost(null);
    else {
      if (!sk.editingId && !sk.setup.floor && DRAW_TOOLS.includes(sk.tool)) this.sketchDefaults.tool = sk.tool;
      if (sk.editingId) {
        this.modelView.setVisible(sk.editingId, true);
        this.updateSectionCaps();
      }
    }
    sk.dispose();
    this.sketch = null;
    this.space?.dispose();
    this.space = null;
  }

  finishSketch(): void {
    const sk = this.sketch;
    if (!sk) return;
    if (this.wallJob) return this.finishWallProfile(sk, this.wallJob);
    if (sk.setup.form?.kind === 'lot') return this.finishLot(sk);
    if (sk.setup.form?.kind === 'area') return this.finishArea(sk);
    if (sk.setup.form) return this.finishFormSketch(sk);
    if (sk.isWall) {
      sk.rightClick(); // 그리던 선까지 벽으로
      this.exitSketch();
      return this.refresh();
    }
    const r = sk.finish();
    if (!r.ok) return;
    const editing = sk.editingId;
    this.exitSketch();
    const res = r.result as { elementId?: GlobalId; elementIds?: GlobalId[] };
    const last = editing ?? res.elementId ?? res.elementIds?.at(-1) ?? null;
    this.toast(editing ? t('msg.sketchEdited') : tf(sk.setup.floor?.ceiling ? 'msg.ceilingCreated' : sk.setup.floor ? 'msg.floorCreated' : 'msg.created', { n: res.elementIds?.length ?? 1 }));
    this.select(last);
  }

  cancelSketch(): void {
    if (!this.sketch) return;
    if (this.sketch.isWall) this.modelView.ghost(null);
    const lot = this.sketch.setup.form?.kind === 'lot';
    const area = this.sketch.setup.form?.kind === 'area';
    this.sketch.session.cancel();
    this.exitSketch();
    if (lot) return this.sitePanel.toggle(true);
    if (area) return this.startArea();
    const job = this.formJob;
    if (job?.kind === 'profile' && !job.edit && job.path3d) {
      this.restoreView();
      if (job.endOf) return this.openFormSketch({ ...job, endOf: undefined, start: job.endOf });
      return this.drawPath3d(job, job.path3d);
    }
    if (job?.kind === 'profile' && !job.edit && job.path) {
      // 새 스윕의 단면을 취소하면 그려 둔 경로로 돌아간다
      this.restoreView();
      if (job.endOf) return this.openFormSketch({ ...job, endOf: undefined, start: job.endOf });
      return this.openFormSketch({ ...job, kind: 'path', start: undefined });
    }
    this.endFormJob();
    this.refresh();
  }

  // ───────── 모델 인플레이스 ─────────
  /** 인플레이스 편집 모드로: 새로 만들기(현재 작업 레벨) 또는 기존 요소 고치기 */
  enterInPlace(editId: GlobalId | null = null): void {
    if (this.sketch || this.inPlace) return;
    this.endOp();
    const q = this.store.query();
    const el = editId ? q.get(editId, 'element') : undefined;
    if (el && el.recipe.kind !== 'inPlace') return;
    const level = el ? q.levelOf(el.id) : this.activeLevel();
    if (!level) return;
    const baseOffset = el ? Number(this.registry.valueOf(el.params, 'baseOffset')) : 0;
    this.grips.show(null);
    this.kernel.warm(); // 첫 형상을 스케치하는 동안 준비되게
    this.inPlace = new InPlaceEditor({ vp: this.viewport, kernel: this.kernel, shows: (p) => this.modelView.shows(p), newPart: () => this.newPart(), defaultMaterial: (p) => this.store.query().defaultMaterial(p), paintOf: this.modelView.paintOf, changed: () => (this.updateSectionCaps(), this.refresh()) }, this.executor, {
      levelId: level.id,
      levelName: level.name,
      baseZ: level.elevation + baseOffset,
      baseOffset,
      ...(el ? { part: elementPart(el, this.registry), material: this.registry.valueOf(el.params, 'material') as GlobalId | null, finish: this.registry.valueOf(el.params, 'finish') as GlobalId | null } : {}),
      editing: el && el.recipe.kind === 'inPlace' ? { id: el.id, name: el.name, forms: el.recipe.forms } : undefined,
    });
    if (el) this.modelView.setVisible(el.id, false);
    this.updateSectionCaps();
    this.selection = [];
    this.modelView.setSelected([]);
    this.refresh();
  }

  private exitInPlace(): void {
    const ip = this.inPlace;
    if (!ip) return;
    if (this.sketch) this.cancelSketch();
    if (ip.editingId) this.modelView.setVisible(ip.editingId, true);
    ip.dispose();
    this.inPlace = null;
    this.cutMode = null;
    this.ipPlane = null;
    this.updateSectionCaps();
  }

  finishInPlace(): void {
    const ip = this.inPlace;
    if (!ip || this.sketch) return;
    if (ip.computing) {
      // 만들 수 있는 형상인지 확인된 뒤에 완료한다
      this.toast(t('msg.formComputing'));
      return ip.whenReady(() => this.inPlace === ip && this.finishInPlace());
    }
    const bad = ip.badForm();
    if (bad) {
      ip.select(bad.id);
      this.toast(t('msg.formInvalid'));
      return this.refresh();
    }
    const r = ip.finish();
    if (!r.ok) {
      this.toast(r.reason === 'rejected' && r.code === 'inPlace.noSolid' ? t('msg.inPlaceNoSolid') : r.reason === 'rejected' ? failText(r) : t('msg.invalidModel'));
      return;
    }
    this.exitInPlace();
    this.toast(t('msg.inPlaceDone'));
    this.select(r.result.elementId);
  }

  cancelInPlace(): void {
    if (!this.inPlace) return;
    this.inPlace.cancel();
    this.exitInPlace();
    this.refresh();
  }

  // ── 형상 그리기: 익스트루전 · 회전 · 스윕 ──
  /** 새 형상. 회전은 작업면부터 정하고, 스윕은 레벨 면에서 경로부터 그린다([작업면 지정]으로 바꿀 수 있음) */
  startForm(kind: 'extrude' | 'revolve' | 'path', isVoid: boolean): void {
    if (!this.inPlace || this.sketch) return;
    this.endOp();
    const set = this.ipPlane;
    const job: FormJob = { kind, void: isVoid, edit: null, plane: set?.plane ?? { z: 0 }, ...(set ? { planeName: set.name, focus: set.focus, into: set.into } : {}) };
    if (set && !('z' in set.plane)) return this.openFormSketch(job);
    const v = this.activeView();
    if (!set && v?.viewType === 'section' && kind !== 'extrude') return this.openFormSketch({ ...job, plane: { line: v.line } }); // 단면도의 면에 바로 그린다
    if (this.sideFrame()) {
      // 레벨 면을 옆에서 보고 있으면 그릴 수 없다 → 그 레벨의 평면도로
      const plan = this.store.query().views().find((w) => w.viewType === 'plan' && w.levelId === this.inPlace!.setup.levelId);
      if (plan) {
        this.openView(plan.id);
        this.toast(tf('msg.toPlan', { name: plan.name }));
      }
    }
    if (kind === 'revolve' && !set) this.pickPlane(job);
    else this.openFormSketch(job);
  }

  /** 고른 형상의 스케치 고치기. 스윕은 단면(path면 경로, end면 끝 단면) */
  editForm(f: DraftForm, path = false, end = false): void {
    if (!this.inPlace || this.sketch) return;
    if (f.kind === 'mesh') return this.toast(t('msg.meshNoSketch'));
    this.endOp();
    const base = { void: !!f.void, edit: f, ...(end ? { endOf: f.profile } : {}) };
    if (f.kind === 'revolve') this.openFormSketch({ ...base, kind: 'revolve', plane: f.plane });
    else if (f.kind === 'extrude') this.openFormSketch({ ...base, kind: 'extrude', plane: f.plane });
    else if (f.kind === 'sweep3d') {
      const job: FormJob = { ...base, kind: path ? 'path' : 'profile', plane: { z: 0 }, path3d: f.path };
      if (path) this.drawPath3d(job, f.path);
      else this.openFormSketch(job);
    } else if (f.kind === 'sweep') this.openFormSketch({ ...base, kind: path ? 'path' : 'profile', plane: f.plane, path: f.path });
    else this.openFormSketch({ ...base, kind: 'extrude', plane: { z: 0 } });
  }

  /**
   * 작업면 고르기: 모델의 면(또는 참조 평면) 클릭, 두 점을 지나는 수직면, 이름(레벨·참조 평면), Enter = 레벨 면.
   * job이 있으면 그 형상의 스케치로 이어지고, 없으면([작업면 설정]) 다음 형상들의 작업면으로 정해 둔다.
   */
  private pickPlane(job: FormJob | null, mode = this.planeMode ?? (job ? 'points' : 'face')): void {
    const ip = this.inPlace;
    if (!ip) return;
    this.endOp();
    this.formJob = job;
    this.grips.show(null);
    ip.select(null);
    if (mode === 'face') {
      this.op = new FacePicker({
        vp: this.viewport,
        toast: (m) => this.toast(m),
        meshes: () => [...this.modelView.visibleMeshes(), ...[ip.resultMesh()].filter((m): m is THREE.Mesh => !!m), ...this.under.solidMeshes()],
        faceData: (m, i) => this.under.faceData(m, i),
        exactPoints: (m) => (m === ip.resultMesh() ? ip.edges() : this.modelView.edgesOf(m.userData.id as GlobalId)).flatMap((e) => [...e.pts]),
        onArc: (m, p, n) => m !== ip.resultMesh() && !!m.userData.id && this.onArcSide(m.userData.id as GlobalId, p, n),
        refPlaneAt: (ev) => this.notes.refAt(ev),
        hoverRef: (r) => this.notes.hoverRef(r?.id ?? null),
        face: (plane, pts, n) => this.usePlane(planeFromBase(plane, ip.setup.baseZ), t('props.workPlane.face'), pts, dot3(planeFrame(plane).w, n) > 0 ? -1 : 1),
        ref: (r) => this.choosePlane(r.id),
        cancel: () => {
          this.endOp();
          this.endFormJob();
        },
        changed: () => this.refresh(),
      });
      return this.refresh();
    }
    let picked: readonly [Point2, Point2] | null = null;
    this.op = new TransformTool(
      {
        ...this.commonOpHost(),
        planeZ: () => ip.setup.baseZ,
        snapPoints: () => [...this.elementSnapPoints(ip.editingId), ...this.formSnapPoints(null), ...this.underlayPoints()].map((p) => [p[0]!, p[1]!, ip.setup.baseZ] as const),
        axisEdges: () => [],
        preview: () => {},
        commit: (T) => {
          if (T.kind === 'mirror') picked = [T.a, T.b];
          return true;
        },
        done: () => {
          this.endOp();
          if (picked) this.usePlane({ line: picked }, t('props.workPlane.vertical'), []);
          else this.endFormJob();
        },
      },
      'workPlane',
      this.opOptions,
    );
    this.refresh();
  }

  /** 압출 요소의 호 옆면인가 (화면 메시는 짧은 평면들로 나뉘어 있다) */
  private onArcSide(id: GlobalId, p: Vec3, n: Vec3): boolean {
    if (Math.abs(n[2]) > 1e-3) return false;
    return this.modelView.shapesOf(id).some((s) =>
      [s.loop, ...s.holes].some((l) =>
        l.some((v, i) => {
          if (!v[2]) return false;
          const c = tessellateChain([v, l[(i + 1) % l.length]!]);
          return c.some((a, k) => {
            const b = c[k + 1];
            if (!b) return false;
            const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
            const u = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
            return Math.hypot(a[0] + dx * u - p[0], a[1] + dy * u - p[1]) < 0.1;
          });
        }),
      ),
    );
  }

  /** 고른 면에 그리는 새 익스트루전의 방향: 솔리드는 바깥으로 돌출, 보이드는 안으로 파낸다 */
  private extrudeSign(job: FormJob | null): 1 | -1 {
    if (!job?.into || job.edit) return 1;
    return job.void ? job.into : job.into === 1 ? -1 : 1;
  }

  /** 작업면을 골랐다 (z는 요소 기준면에서) */
  private usePlane(plane: WorkPlane, name: string, focus: readonly Vec3[], into?: 1 | -1): void {
    const job = this.formJob;
    this.endOp();
    const label = name === t('props.workPlane.face') ? `${name} · ${planeText(plane)}` : name;
    if (job) return this.openFormSketch({ ...job, plane, planeName: label, focus, into });
    this.ipPlane = 'z' in plane && !plane.z ? null : { plane, name: label, focus, into };
    this.toast(tf('msg.planeSet', { name: this.ipPlane?.name ?? t('op.workPlane.level') }));
    this.refresh();
  }

  /** 이름으로 고르기: 레벨 또는 참조 평면 */
  private choosePlane(id: GlobalId): void {
    const q = this.store.query();
    const ip = this.inPlace;
    if (!ip) return;
    const level = q.get(id, 'level');
    if (level) return this.usePlane({ z: roundTo(level.elevation - ip.setup.baseZ, 0) }, level.name, []);
    const r = q.get(id, 'refPlane');
    if (r) this.usePlane(planeFromBase(refPlaneToWork(r), ip.setup.baseZ), r.name, this.refCorners(r));
  }

  private planeChoices(): PlaneChoices {
    const q = this.store.query();
    return {
      setMode: (mode) => {
        this.planeMode = mode;
        this.pickPlane(this.formJob, mode);
      },
      levels: q.levels().map((l) => ({ id: l.id, text: tf('props.levelOption', { name: l.name, z: fmtS(l.elevation) }) })),
      refs: q.refPlanes().map((r) => ({ id: r.id, text: r.name })),
      choose: (id) => this.choosePlane(id),
    };
  }

  /** 작업면을 고르는 중 레벨 면(수평)을 고름 */
  useLevelPlane(): void {
    if (this.op?.op !== 'workPlane' && this.op?.op !== 'pickFace') return;
    const job = this.formJob;
    if (!job) return this.usePlane({ z: 0 }, '', []);
    this.endOp();
    this.openFormSketch({ ...job, plane: { z: 0 }, planeName: undefined, focus: undefined, into: undefined });
  }

  // ───────── 링크 파일 (밑그림) ─────────
  /** 마우스 근처의 링크 선을 작업면에 내린 것 (frame이 없으면 수평 작업면) */
  private underlayEdges(px: number, frame: Frame | null): PickEdge[] {
    const seg = (e: ModelEdge) => edgeOnPlane(e, frame ?? LEVEL_FRAME);
    const had = new Set<string>();
    return this.under.near(this.mouse, px, 60).flatMap(({ edge, whole }) => {
      const s = seg(edge);
      if (!s) return [];
      // 위아래로 겹친 모서리는 하나만
      const k = [s[0]!.slice(0, 2).join(), s[1]!.slice(0, 2).join()].sort().join('|') + (s[0]![2] ?? 0).toFixed(4);
      if (had.has(k)) return [];
      had.add(k);
      const z = edge.pts[0]![2];
      const flat = edge.pts.every((p) => Math.abs(p[2] - z) < 0.02);
      const all = whole?.map(seg).filter((x): x is Loop => !!x);
      return [{ seg: s, zs: frame ? [0] : flat ? [z] : [], ...(all ? { whole: all } : {}) }];
    });
  }

  /** 마우스 근처의 링크 끝점·호 중심 (절대 좌표) */
  private underlayPoints(except: GlobalId | null = null): Vec3[] {
    return this.under.near(this.mouse, 12, 40, except).flatMap(({ edge }) => {
      const ends = [edge.pts[0]!, edge.pts.at(-1)!].map((p): Vec3 => [roundTo(p[0], 0), roundTo(p[1], 0), roundTo(p[2], 0)]);
      const f = edge.pts.length === 3 && edge.pts.every((p) => Math.abs(p[2] - edge.pts[0]![2]) < 0.02) ? edgeOnPlane(edge, LEVEL_FRAME) : null;
      return [...ends, ...(f ? arcCenters([f[0]!, [f[1]![0], f[1]![1]]]).map((c): Vec3 => [c[0], c[1], edge.pts[0]![2]]) : [])];
    });
  }

  private fitUnder: GlobalId | null = null;
  private fitUnderlay(id: GlobalId): void {
    const box = this.under.bounds(id);
    if (box.isEmpty()) return;
    const before = this.viewport.boundsProvider;
    this.viewport.boundsProvider = () => box;
    this.viewport.fit();
    this.viewport.boundsProvider = before;
  }

  /** 끌어다 놓은 .obm이나 IFC */
  private async dropModel(pick: () => Promise<PickedFile>, name: string): Promise<void> {
    if (this.sketch || this.inPlace) return this.toast(t('msg.fileInEdit'));
    const a = await askDrop(this.vpHost.parentElement!, name, underlayFormat(name) === 'obm');
    if (a === 'open') await this.openFile(async () => ({ name, bytes: (await pick()).bytes.slice().buffer, handle: null }));
    else if (a === 'link') await this.linkFile(pick);
    else if (a === 'import') await this.importFile(pick);
  }

  // ───────── 가져오기: 다른 .obm과 IFC의 요소를 우리 것으로 (결정사항 2026-12-30 (8), (9)) ─────────
  async importFile(pick: () => Promise<PickedFile | null> = () => pickUnderlayFile(this.sources.startIn, ['obm', 'ifc'], t('picker.import'))): Promise<void> {
    if (this.sketch || this.inPlace) return this.toast(t('msg.fileInEdit'));
    this.endOp();
    const f = await pick();
    if (!f) return;
    const format = underlayFormat(f.name);
    if (format === 'ifc') return this.importIfc(f.bytes, f.name, null);
    if (format !== 'obm') return this.toast(t('import.msg.only'));
    await this.importModel(f.bytes, f.name, null);
  }

  /** 링크한 .obm이나 IFC를 우리 요소로 바꾼다. 링크는 없어지고 원본과 끊어진다 */
  private async bindLink(id: GlobalId): Promise<void> {
    const u = this.store.query().get(id, 'underlay');
    const bytes = u && this.underFiles.bytes.get(u.fileId);
    if (!u || !bytes) return;
    this.endOp();
    if (u.format === 'ifc') await this.importIfc(bytes, u.fileName, u);
    else await this.importModel(bytes, u.fileName, u);
  }

  private async importIfc(bytes: Uint8Array, fileName: string, link: Underlay | null): Promise<void> {
    // 크기를 바꾸거나 세운 링크는 벽과 바닥이 될 수 없다
    if (link && (link.unit !== 1 || link.upright)) return this.toast(t('import.msg.ifcScaled'));
    this.toast(tf('underlay.msg.reading', { name: fileName }));
    const from = this.store.doc;
    let entities: Entity[];
    let got: IfcImport;
    try {
      got = await readIfcModel(bytes, link ? [-link.base[0], -link.base[1]] : undefined);
      const place = link && placeOf(link, from);
      entities = mergeEntities(from, place ? placedModel(got.doc, { ...place, at: [place.at[0], place.at[1], place.at[2] - link.base[2]] }) : got.doc, fileName.replace(/\.ifc$/i, ''), this.registry);
    } catch (e) {
      console.warn('IFC를 가져오지 못함', e);
      return this.toast(tf('underlay.msg.failed', { name: fileName }));
    }
    if (this.store.doc !== from) return this.toast(t('import.msg.changed'));
    if (!entities.some((e) => e.kind === 'element')) return this.toast(tf('underlay.msg.empty', { name: fileName }));
    const r = this.run<{ elementIds: GlobalId[] }>({ command: 'model.import', args: { entities, ...(link ? { removeUnderlayId: link.id } : {}) } });
    if (!r.ok) return;
    this.setSelection([]);
    if (!link) this.viewport.fit();
    this.toast([tf('import.msg.ifcDone', { name: fileName, w: got.walls, f: got.floors, o: got.openings, s: got.sketched, m: got.meshes }), ...(got.dropped ? [tf('import.msg.ifcDropped', { n: got.dropped })] : []), ...(got.moved ? [tf('import.msg.ifcMoved', { x: fmt(-got.moved[0] / 1000), y: fmt(-got.moved[1] / 1000) })] : [])].join(' '));
  }

  private async importModel(bytes: Uint8Array, fileName: string, link: Underlay | null): Promise<void> {
    this.toast(tf('underlay.msg.reading', { name: fileName }));
    const label = fileName.replace(/\.obm$/i, '');
    const from = this.store.doc;
    let host = from;
    const entities: Entity[] = [];
    let dropped = 0;
    try {
      ({ dropped } = await forLink(bytes));
      for (const d of await linkedModels(bytes)) {
        const more = mergeEntities(host, link ? placedModel(d, placeOf(link, from)) : d, label, this.registry);
        entities.push(...more);
        host = { ...host, entities: { ...host.entities, ...Object.fromEntries(more.map((e) => [e.id, e])) } };
      }
    } catch (e) {
      console.warn('가져오지 못함', e);
      return this.toast(tf(e instanceof ObmError && e.code === 'tooNew' ? 'underlay.msg.tooNew' : 'underlay.msg.failed', { name: fileName }));
    }
    if (this.store.doc !== from) return this.toast(t('import.msg.changed'));
    if (!entities.some((e) => e.kind === 'element')) return this.toast(tf('underlay.msg.empty', { name: fileName }));
    const r = this.run<{ elementIds: GlobalId[] }>({ command: 'model.import', args: { entities, ...(link ? { removeUnderlayId: link.id } : {}) } });
    if (!r.ok) return;
    this.setSelection(r.result.elementIds);
    this.toast(tf(dropped ? 'import.msg.doneDropped' : 'import.msg.done', { name: fileName, n: r.result.elementIds.length, k: dropped }));
  }

  /** 파일을 골라 링크로 건다. replace면 그 링크의 파일을 바꾼다(자리·설정은 그대로) */
  async linkFile(pick: () => Promise<PickedFile | null> = () => pickUnderlayFile(this.sources.startIn), replace: GlobalId | null = null): Promise<void> {
    if (this.sketch || this.inPlace) return this.toast(t('msg.fileInEdit'));
    this.endOp();
    const f = await pick();
    if (!f) return;
    const format = underlayFormat(f.name);
    if (!format) return this.toast(tf('underlay.msg.unsupported', { name: f.name }));
    this.toast(tf('underlay.msg.reading', { name: f.name }));
    let g: UnderlayGeometry;
    const fileId = await this.underFiles.add(f.bytes);
    let dropped = 0;
    try {
      if (format === 'obm') {
        const slim = await forLink(f.bytes);
        if (await linkLoop(slim.bytes, f.name, { projectId: this.store.doc.projectId, fileName: this.fileName })) return this.toast(tf('underlay.msg.loop', { name: f.name }));
        dropped = slim.dropped;
        this.underFiles.bytes.set(fileId, slim.bytes);
      }
      g = await this.underFiles.read(fileId, format, 1, f.name)!;
    } catch (e) {
      console.warn('링크 파일을 읽지 못함', e);
      const code = e instanceof UnderlayError || e instanceof ObmError ? e.code : 'damaged';
      return this.toast(tf(code === 'empty' ? 'underlay.msg.empty' : code === 'tooNew' ? 'underlay.msg.tooNew' : 'underlay.msg.failed', { name: f.name }));
    }
    // 원본에서 다시 읽은 것이면(손잡이를 따로 주지 않음) 자리는 그대로
    const path = f.handle === undefined ? undefined : await this.sources.pathOf(f.handle);
    const file = { format, fileName: f.name, fileId };
    if (replace) {
      const u = this.store.query().get(replace, 'underlay');
      if (!u) return;
      if (u.fileId === fileId && (path === undefined || path === (u.path ?? null))) {
        if (f.handle) await this.sources.setFile(replace, f.handle);
        return this.toast(t('underlay.msg.same'));
      }
      // 같은 파일이 바뀐 것이면 보던 쪽을 그대로 (쪽이 줄었으면 첫 쪽)
      const page = path === undefined && (u.page ?? 1) <= (g.pages ?? 1) ? {} : { page: 1 };
      if (!this.run({ command: 'underlay.edit', args: { underlayId: replace, ...file, ...page, ...(path === undefined ? {} : { path }) } }).ok) return;
      if (f.handle !== undefined) await this.sources.setFile(replace, f.handle);
      this.toast(tf('underlay.msg.reloaded', { name: f.name }));
      return;
    }
    const level = this.activeLevel();
    if (!level) return;
    // PDF는 종이 크기라 1:100으로, 이미지는 축척을 알 수 없어 가로 10 m로 놓는다
    const unit = format === 'pdf' ? (g.unitMm ?? 1) * 100 : g.image ? 10_000 / g.image.w : (g.unitMm ?? 1);
    const base = g.model ? ([0, 0, 0] as const) : defaultBase(g, unit); // 우리 모델은 늘 원점끼리
    const hiddenLayers = g.layers.filter((l) => l.off).map((l) => l.name);
    const r = this.run<{ underlayId: GlobalId }>({ command: 'underlay.create', args: { ...file, ...(path ? { path } : {}), levelId: level.id, unit, base: [...base], ...(g.solid ? { origin: [0, 0, -level.elevation] } : {}), ...(g.yUp ? { upright: true } : {}), ...(g.image || g.model ? { colored: true } : {}), ...(hiddenLayers.length ? { hiddenLayers } : {}) } });
    if (!r.ok) return;
    if (f.handle) void this.sources.setFile(r.result.underlayId, f.handle);
    this.selectUnderlay(r.result.underlayId);
    this.fitUnder = r.result.underlayId;
    if (this.under.status(this.fitUnder) === 'ready') this.fitUnderlay(this.fitUnder), (this.fitUnder = null);
    const far = base.some((v) => v);
    this.toast(tf(g.model ? (dropped ? 'underlay.msg.linkedModelDropped' : 'underlay.msg.linked') : format === 'pdf' ? 'underlay.msg.linkedPdf' : g.image ? 'underlay.msg.linkedImage' : far ? 'underlay.msg.linkedFar' : g.unitMm ? 'underlay.msg.linked' : 'underlay.msg.linkedNoUnit', { name: f.name, k: dropped }));
  }

  // ── 링크의 원본 (결정사항 2026-12-30 (3)) ──
  private renderBrowser(): void {
    this.browser.render(this.store.query(), this.underSel ?? this.activeView()?.id ?? null, (id) => this.under.status(id));
  }
  private sourcesChanged(): void {
    this.notice?.render();
    this.renderBrowser();
    if (this.underSel) this.renderProps();
  }

  /** 원본의 지금 내용으로 바꾼다. 자리와 설정은 그대로 */
  private async reloadLinks(list: readonly Underlay[]): Promise<void> {
    for (const u of list) {
      const f = await this.sources.read(u);
      if (!f) return this.toast(tf(['busy', 'changed'].includes(this.sources.info(u).state) ? 'underlay.msg.held' : 'underlay.msg.noSource', { name: u.name }));
      await this.linkFile(async () => f, u.id);
      if (this.sketch || this.inPlace) return;
    }
    if (list.length > 1) this.toast(tf('underlay.msg.reloadedMany', { n: list.length }));
  }

  /** 프로젝트 폴더를 정하고, 그 안에서 링크들의 원본을 찾는다 */
  private async chooseFolder(): Promise<void> {
    if (!LinkSources.supported) return this.toast(t('underlay.folder.unsupported'));
    if (!(await this.sources.chooseFolder())) return;
    const paths = await this.sources.findPaths();
    if (paths.length) this.run({ command: 'underlay.setPaths', args: { paths } });
    await this.sources.check();
    this.sourcesChanged();
    const links = this.store.query().underlays();
    const found = links.filter((u) => u.path && !['missing', 'noFolder'].includes(this.sources.info(u).state)).length;
    this.toast(links.length ? tf('underlay.folder.found', { folder: this.sources.folderName ?? '', n: found, all: links.length }) : tf('underlay.folder.set', { folder: this.sources.folderName ?? '' }));
  }

  underlayStatus(id: GlobalId): UnderlayStatus {
    return this.under.status(id);
  }

  private selectUnderlay(id: GlobalId): void {
    if (this.sketch || this.inPlace) return;
    this.endOp();
    if (this.selection.length) this.setSelection([]);
    this.sectionBox.select(false);
    this.sectionSel = this.refSel = this.dimSel = this.roomSel = null;
    this.underSel = id;
    this.dock.show('props');
    this.refresh();
  }

  /** 요소가 없는 자리를 클릭하면 그 자리의 링크를 고른다. 고정한 것이면 그렇다고 알리고 자물쇠를 보인다 (결정사항 2026-12-30 (7)) */
  private clickLink(ev: PointerEvent): void {
    if (this.sketch || this.inPlace || this.op || this.selection.length || ev.ctrlKey || ev.metaKey) return;
    const hit = this.under.pick(this.viewport.local(ev), 8);
    if (!hit) return;
    this.lockAt = hit;
    this.selectUnderlay(hit.id);
    const u = this.store.query().get(hit.id, 'underlay');
    if (u?.pinned) this.toast(tf('underlay.msg.lockedPick', { name: u.name }));
  }

  /** 고른 링크가 고정돼 있으면 그 위에 보이는 자물쇠. 누르면 푼다 */
  private lockAt: { id: GlobalId; at: Vec3 } | null = null;
  private lockEl: HTMLButtonElement | null = null;
  private syncLock(): void {
    const id = this.underSel;
    const u = id && !this.sketch && !this.inPlace && !this.op ? this.store.query().get(id, 'underlay') : undefined;
    if (!u?.pinned) {
      this.lockEl?.remove();
      return;
    }
    if (this.lockAt?.id !== u.id) {
      // 탐색기에서 골랐으면 링크의 가운데에
      const b = this.under.bounds(u.id);
      this.lockAt = b.isEmpty() ? null : { id: u.id, at: b.getCenter(new THREE.Vector3()).toArray() as Vec3 };
    }
    if (!this.lockEl) {
      this.lockEl = h('button', { class: 'link-lock', 'data-testid': 'link-lock' });
      this.lockEl.innerHTML = '<svg viewBox="0 0 16 16"><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor"/></svg>';
      this.lockEl.addEventListener('click', () => this.pinUnderlay(false));
      this.viewport.onRender(() => this.placeLock());
    }
    this.lockEl.title = t('underlay.lock.title');
    this.lockEl.setAttribute('aria-label', this.lockEl.title);
    if (!this.lockEl.isConnected) this.viewport.overlay.append(this.lockEl);
    this.placeLock();
  }
  private placeLock(): void {
    const el = this.lockEl;
    if (!el?.isConnected) return;
    const at = this.lockAt?.at;
    el.hidden = !at || this.viewport.isPerspective;
    if (!at) return;
    // 클릭한 점에서 조금 비켜서: 두 번 눌러도 풀리지 않게
    const s = this.viewport.toScreen(...at);
    el.style.transform = `translate(${Math.round(s.x + 12)}px, ${Math.round(s.y - 36)}px)`;
  }

  private deleteUnderlay(): void {
    const id = this.underSel;
    if (!id) return;
    const name = this.store.query().get(id, 'underlay')?.name ?? '';
    if (this.run({ command: 'underlay.delete', args: { underlayId: id } }).ok) this.toast(tf('msg.viewDeleted', { name }));
  }

  private underlayActions(id: GlobalId): UnderlayActions {
    return {
      edit: (c) => void (this.run({ command: 'underlay.edit', args: { underlayId: id, ...c } }).ok || this.renderPropsForce()),
      op: (op) => this.startOp(op),
      calibrate: () => this.startCalibrate(id),
      pin: (on) => this.pinUnderlay(on, id),
      reload: () => {
        const u = this.store.query().get(id, 'underlay')!;
        if (['same', 'changed'].includes(this.sources.info(u).state)) return void this.reloadLinks([u]);
        void this.linkFile(undefined, id);
      },
      replace: () => void this.linkFile(undefined, id),
      unlock: () => void this.sources.unlock(),
      chooseFolder: () => void this.chooseFolder(),
      fit: () => this.fitUnderlay(id),
      bind: () => void this.bindLink(id),
      remove: () => this.deleteUnderlay(),
      toast: (m) => this.toast(m),
    };
  }

  /** 고정(PN)·고정 해제(UP): 고정한 링크는 옮기거나 지울 수 없다 */
  private pinUnderlay(on: boolean, id = this.underSel): void {
    if (this.sketch || this.inPlace) return;
    const u = id && this.store.query().get(id, 'underlay');
    if (!u) return this.toast(t('underlay.msg.pinSelect'));
    if (!!u.pinned === on) return;
    this.endOp();
    if (this.run({ command: 'underlay.edit', args: { underlayId: u.id, pinned: on } }).ok) this.toast(tf(on ? 'underlay.msg.pinned' : 'underlay.msg.unpinned', { name: u.name }));
  }

  /** 축척 맞추기: 도면에서 두 점을 찍고 실제 거리를 넣는다. 첫 점은 제자리에 남는다 */
  private startCalibrate(id: GlobalId): void {
    const u = this.store.query().get(id, 'underlay');
    if (!u || u.pinned || this.sketch || this.inPlace) return;
    this.endOp();
    // 세운 도면은 정면에서 볼 때 화면과 나란한 면에, 나머지는 도면이 놓인 높이에
    const frame = this.viewFrame();
    this.opSpace = frame ? new PlaneSpace(this.viewport, this.overlays, frame) : null;
    const z = (this.store.query().get(u.levelId, 'level')?.elevation ?? 0) + u.origin[2];
    let line: readonly [Point2, Point2] | null = null;
    this.op = new TransformTool(
      {
        ...this.viewOpHost(),
        ...(frame ? {} : { planeZ: () => z }),
        ortho: () => false,
        snapIncrement: () => 0,
        levelLines: () => [], // 도면의 두 점을 정확히 찍는 것
        snapPoints: () => inFrame(frame, this.underlayPoints()),
        axisEdges: () => [],
        preview: () => {},
        commit: (T) => {
          if (T.kind === 'mirror') line = [T.a, T.b];
          return true;
        },
        done: () => {
          this.endOp();
          const l = line;
          if (!l) return;
          const [a, b] = l.map((p): Vec3 => (frame ? toWorld(frame, p) : [p[0], p[1], z])) as [Vec3, Vec3];
          const now = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
          const at = this.viewport.toScreen((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
          // 클릭의 기본 동작이 지나간 뒤에 입력창을 연다
          setTimeout(() =>
            this.numInput.edit(at, { width: this.viewport.width, height: this.viewport.height }, fmtS(now), t('underlay.calibrate.input'), (str) => {
              const v = calc(str);
              if (!(v > 0)) return this.toast(t('msg.needNumber'));
              const k = v / now;
              const lz = z - u.origin[2];
              const origin = [a[0] + (u.origin[0] - a[0]) * k, a[1] + (u.origin[1] - a[1]) * k, a[2] - lz + (u.origin[2] + lz - a[2]) * k];
              if (this.run({ command: 'underlay.edit', args: { underlayId: id, unit: u.unit * k, origin } }).ok) this.toast(tf('underlay.msg.calibrated', { d: fmtS(v) }));
            }),
          );
        },
      },
      'calibrate',
      this.opOptions,
    );
    this.refresh();
  }

  /** 링크 하나의 이동·복사·회전·스케일: 미리보기는 그림만, 적용은 명령 1회 */
  private underlayOpHost(id: GlobalId, frame: Frame | null): TransformHost {
    const u = this.store.query().get(id, 'underlay')!;
    const level = this.store.query().get(u.levelId, 'level')?.elevation ?? 0;
    /** 링크를 놓은 높이 */
    const floor = level + u.origin[2];
    return {
      ...this.viewOpHost(),
      snapPoints: () => inFrame(frame, [[0, 0, 0], ...this.keyPoints(null, null), ...this.underlayPoints(this.op instanceof TransformTool && this.op.anchorPoint ? id : null)]),
      axisEdges: () => [],
      preview: (local, copies) => {
        const m = local && toModel(frame, local);
        const M = m && new THREE.Matrix4();
        if (m?.T.kind === 'move') M!.makeTranslation(m.T.d[0], m.T.d[1], m.dz);
        else if (m?.T.kind === 'rotate') M!.makeTranslation(m.T.c[0], m.T.c[1], 0).multiply(new THREE.Matrix4().makeRotationZ((m.T.angle * Math.PI) / 180)).multiply(new THREE.Matrix4().makeTranslation(-m.T.c[0], -m.T.c[1], 0));
        else if (m?.T.kind === 'scale') {
          const { c, k, z = floor } = m.T;
          M!.makeTranslation(c[0], c[1], z).multiply(new THREE.Matrix4().makeScale(k, k, k)).multiply(new THREE.Matrix4().makeTranslation(-c[0], -c[1], -z));
        }
        this.under.preview(id, M, copies > 0);
      },
      commit: (local, copies, op) => {
        const { T, dz } = toModel(frame, local);
        this.under.preview(id, null);
        if (copies) {
          const at = T.kind === 'rotate' ? { center: T.c, angle: T.angle } : { delta: T.kind === 'move' ? ([T.d[0], T.d[1], dz] as const) : ([0, 0] as const) };
          const c = this.run<{ underlayId: GlobalId }>({ command: 'underlay.copy', args: { underlayId: id, ...at } });
          if (!c.ok) return false;
          void this.sources.copyFile(id, c.result.underlayId);
          this.toast(tf('op.msg.done', { op: t(OP_DONE[op]), n: 1 }));
          // 복사본을 선택 (다중 복사 중에는 원본 선택 유지)
          if (!(op === 'copy' && this.opOptions.multiple)) this.underSel = c.result.underlayId;
          return true;
        }
        const up = T.kind === 'scale' ? (T.z ?? floor) + (floor - (T.z ?? floor)) * T.k - level : u.origin[2] + dz;
        const [x, y] = transformPoint([u.origin[0], u.origin[1]], T);
        const r = this.run({ command: 'underlay.edit', args: { underlayId: id, origin: [x, y, up], ...(T.kind === 'rotate' ? { angle: u.angle + T.angle } : T.kind === 'scale' ? { unit: u.unit * T.k } : {}) } });
        if (r.ok) this.toast(tf('op.msg.done', { op: t(OP_DONE[op]), n: 1 }));
        return r.ok;
      },
    };
  }

  // ───────── 참조 평면 ─────────
  /** 참조 평면을 dir 방향으로 보여 줄 범위: 모델과 레벨을 덮고 1 m 여유 */
  private refExtent(r: RefPlane): readonly [number, number] {
    const b = this.refRange;
    if (!b) return [0, 3000];
    const o = dot3(r.line[0], r.dir);
    const ts = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => (i & 1 ? b.max.x : b.min.x) * r.dir[0] + (i & 2 ? b.max.y : b.min.y) * r.dir[1] + (i & 4 ? b.max.z : b.min.z) * r.dir[2] - o);
    return [Math.min(...ts, 0) - 1000, Math.max(...ts, 0) + 1000];
  }

  /** 스냅할 참조 평면들: 작업면(없으면 평면)에서 옆으로 보이는 선 */
  private refLines(frame: Frame | null = null): SnapLine[] {
    if (!this.refSnap) return [];
    const f = frame ?? planeFrame({ z: 0 });
    return this.store.query().refPlanes().flatMap((r) => traceOf(this.refCorners(r), f, r.name) ?? []);
  }

  private refCorners(r: RefPlane): Vec3[] {
    const [t0, t1] = this.refExtent(r);
    return r.line.flatMap((p) => [t0, t1].map((k): Vec3 => [p[0] + r.dir[0] * k, p[1] + r.dir[1] * k, p[2] + r.dir[2] * k]));
  }

  /** 나란한 면들의 자리. 끄는 동안 자꾸 부르므로 1초 동안 다시 쓴다 */
  private faceCache: { t: number; id: GlobalId; list: readonly number[] } | null = null;
  private parallelFaces(r: RefPlane): readonly number[] {
    const now = performance.now();
    if (this.faceCache?.id === r.id && now - this.faceCache.t < 1000) return this.faceCache.list;
    const n = refPlaneNormal(r);
    const seen = this.modelEdges().filter((e) => e.owner === 'inPlace' || this.modelView.isShown(e.owner as GlobalId));
    const others = this.store.query().refPlanes().filter((x) => x.id !== r.id && Math.hypot(...cross3(refPlaneNormal(x), n)) < 1e-6).map((x) => dot3(x.line[0], n));
    const list = [...faceOffsets(seen, n), ...others];
    this.faceCache = { t: now, id: r.id, list };
    return list;
  }

  /** 참조 평면을 면에 수직으로 d만큼 옮긴 자리에서 화면 10픽셀 안에 나란한 면이 있으면 거기까지의 거리 */
  private alignRef(r: RefPlane, d: number): number | null {
    const at = dot3(r.line[0], refPlaneNormal(r));
    const near = 10 * (2 * this.viewport.view.halfHeight) / Math.max(1, this.viewport.height);
    let best: number | null = null;
    for (const f of this.parallelFaces(r)) if (Math.abs(f - at - d) < near && (best === null || Math.abs(f - at - d) < Math.abs(best - d))) best = f - at;
    return best;
  }

  /** 커서 가까이의 끝점·중간점·중심점 (절대 좌표) */
  private pointNear(e: PointerEvent): Vec3 | null {
    const m = this.viewport.local(e);
    let best = 10;
    let at: Vec3 | null = null;
    for (const p of [...this.keyPoints(null, null), ...this.underlayPoints(), ...this.osnapPoints(null).map((o) => o.p)]) {
      const s = this.viewport.toScreen(p[0], p[1], p[2]);
      const d = Math.hypot(s.x - m.x, s.y - m.y);
      if (d < best) [best, at] = [d, [p[0], p[1], p[2]]];
    }
    return at;
  }
  /** 참조 평면이 커서 가까이의 점을 지나게 하는 거리 */
  private throughPoint(r: RefPlane, e: PointerEvent): number | null {
    const [p, n] = [this.pointNear(e), refPlaneNormal(r)];
    return p && dot3(p, n) - dot3(r.line[0], n);
  }

  /** 참조 평면 하나의 이동·복사·회전·대칭: 평면도에서는 바닥 면, 옆에서 볼 때는 화면과 나란한 면 안에서 */
  private refOpHost(id: GlobalId, frame: Frame | null): TransformHost {
    const r = this.store.query().get(id, 'refPlane')!;
    const f = frame ?? planeFrame({ z: 0 });
    const go = (p: Vec3, T: PlaneTransform): Vec3 => toWorld(f, transformPoint(toLocal(f, p), T), dot3(p, f.w) - dot3(f.o, f.w));
    const moved = (T: PlaneTransform): RefPlane => {
      const [a, b] = [go(r.line[0], T), go(r.line[1], T)];
      const c = go([r.line[0][0] + r.dir[0], r.line[0][1] + r.dir[1], r.line[0][2] + r.dir[2]], T);
      return { ...r, line: [a, b], dir: T.kind === 'move' ? r.dir : [c[0] - a[0], c[1] - a[1], c[2] - a[2]] };
    };
    const n = refPlaneNormal(r);
    const n2: Point2 = [dot3(n, f.u), dot3(n, f.v)];
    return {
      ...this.viewOpHost(),
      snapPoints: () => inFrame(frame, [[0, 0, 0], ...this.keyPoints(null, null), ...this.underlayPoints(), ...r.line]),
      axisEdges: () => (frame ? this.projectedEdges(frame, null).filter((e) => e.seg.length === 2) : this.elementEdges(null).filter((e) => !(e.seg[0]![2] ?? 0))),
      // 면을 옆에서 볼 때만 나란한 면에 붙일 수 있다
      align: (a, p) => {
        if (Math.hypot(...n2) < 0.999) return null;
        const d = (p[0] - a[0]) * n2[0] + (p[1] - a[1]) * n2[1];
        const to = Math.abs(d) < 0.01 ? null : this.alignRef(r, d);
        return to === null ? null : [roundInput(p[0] + (to - d) * n2[0]), roundInput(p[1] + (to - d) * n2[1])];
      },
      preview: (T, copies) => this.notes.previewRef(T && moved(T), !copies),
      commit: (T, copies, op) => {
        this.notes.previewRef(null);
        const { line, dir } = moved(T);
        const res = this.run<{ refPlaneId: GlobalId } | null>(copies ? { command: 'refPlane.create', args: { line, dir } } : { command: 'refPlane.edit', args: { refPlaneId: id, line, dir } });
        if (!res.ok) return false;
        this.toast(tf('op.msg.done', { op: t(OP_DONE[op]), n: 1 }));
        if (copies && res.result && !(op === 'copy' && this.opOptions.multiple)) this.refSel = res.result.refPlaneId;
        return true;
      },
    };
  }

  private selectRef(id: GlobalId): void {
    if (this.selection.length) this.setSelection([]);
    this.sectionBox.select(false);
    this.sectionSel = this.underSel = this.dimSel = this.roomSel = null;
    this.refSel = id;
    this.dock.show('props');
    this.refresh();
  }

  private deleteRef(): void {
    const id = this.refSel;
    if (!id) return;
    const name = this.store.query().get(id, 'refPlane')?.name ?? '';
    if (this.run({ command: 'refPlane.delete', args: { refPlaneId: id } }).ok) this.toast(tf('msg.viewDeleted', { name }));
  }

  /** 참조 평면 그리기: 평면도·3D에서는 레벨 면에 그어 수직면, 단면도·입면도에서는 바라보는 방향으로 민 면 */
  startRefPlane(): void {
    if (this.sketch || (this.op && !(this.op instanceof TransformTool) && !(this.op instanceof FacePicker))) return;
    this.endOp();
    if (this.formJob) this.endFormJob();
    if (!this.inPlace) this.setSelection([]);
    const v = this.activeView();
    const side = this.sideFrame();
    let frame: Frame | null = null;
    if (side && v) {
      // 단면도는 단면선 자리, 입면도는 모델 가운데 깊이의 화면과 나란한 면에 긋는다
      const c = v.viewType === 'section' ? v.line[0] : this.modelBounds().getCenter(new THREE.Vector3()).toArray();
      const d = roundTo(c[0]! * side.look[0] + c[1]! * side.look[1], 0);
      frame = { o: [side.look[0] * d, side.look[1] * d, 0], u: [side.u[0], side.u[1], 0], v: [0, 0, 1], w: [-side.look[0] || 0, -side.look[1] || 0, 0] };
    }
    this.opSpace = frame ? new PlaneSpace(this.viewport, this.overlays, frame) : null;
    const z = this.inPlace?.setup.baseZ ?? this.activeLevel()?.elevation ?? 0;
    let made: GlobalId | null = null;
    this.op = new TransformTool(
      {
        ...this.viewOpHost(),
        ...(frame ? {} : { planeZ: () => z }),
        snapPoints: () => (frame ? inFrame(frame, [[0, 0, 0], ...this.keyPoints(null, null), ...this.underlayPoints()]) : [...this.elementSnapPoints(null), ...this.formSnapPoints(null), ...this.underlayPoints()].map((p) => [p[0]!, p[1]!, z] as const)),
        axisEdges: () => [],
        preview: () => {},
        commit: (T) => {
          if (T.kind !== 'mirror') return false;
          const at = (p: Point2): Point3 => (frame ? toWorld(frame, p) : [p[0], p[1], z]);
          const r = this.run<{ refPlaneId: GlobalId }>({ command: 'refPlane.create', args: { line: [at(T.a), at(T.b)], ...(side ? { dir: [side.look[0], side.look[1], 0] } : {}) } });
          if (r.ok) made = r.result.refPlaneId;
          return r.ok;
        },
        done: () => {
          this.endOp();
          const id = made;
          // 클릭의 기본 동작(캔버스로 포커스 이동)이 지나간 뒤에 입력창을 연다
          if (id) setTimeout(() => this.nameRef(id));
        },
      },
      'refPlane',
      this.opOptions,
    );
    this.refresh();
  }

  /** 그리자마자 그 자리에서 이름을 묻는다. 그냥 Enter·Esc면 자리로 지은 이름 그대로 */
  private nameRef(id: GlobalId): void {
    const r = this.store.query().get(id, 'refPlane');
    if (!r || this.op) return;
    if (!this.inPlace) this.selectRef(id);
    const at = this.viewport.toScreen(...r.line[1]);
    const inside = { x: Math.min(Math.max(at.x, 100), this.viewport.width - 100), y: Math.min(Math.max(at.y - 18, 20), this.viewport.height - 20) };
    this.numInput.edit(inside, { width: this.viewport.width, height: this.viewport.height }, shown(r.name), t('op.refPlane.name'), (str) => {
      const name = str.trim();
      if (!name || name === r.name || name === shown(r.name)) return;
      const res = this.run({ command: 'refPlane.edit', args: { refPlaneId: id, name } });
      if (res.ok) this.toast(tf('msg.refPlaneNamed', { name }));
    });
  }

  /** 아직 아무것도 안 그린 새 스케치면 작업면을 바꿀 수 있다 */
  private canChangePlane(sk: SketchController): boolean {
    const k = this.formJob?.kind;
    return !!k && k !== 'profile' && !this.formJob!.edit && !sk.boundsPoints().length && !sk.pendingCount();
  }

  private changePlane(): void {
    const sk = this.sketch;
    const job = this.formJob;
    if (!sk || !job || !this.canChangePlane(sk)) return;
    sk.session.cancel();
    this.exitSketch();
    this.restoreView();
    this.pickPlane(job);
  }

  /** 스윕 경로를 기존 모델의 모서리로: 고른 모서리가 놓인 면이 작업면이 된다 */
  private pickPathEdges(): void {
    const sk = this.sketch;
    const job = this.formJob;
    const ip = this.inPlace;
    if (!sk || !job || !ip || job.kind !== 'path' || !this.canChangePlane(sk)) return;
    const baseZ = ip.setup.baseZ;
    const tool = new EdgePicker({
      vp: this.viewport,
      toast: (m) => this.toast(m),
      edges: () => this.modelEdges(),
      nearEdges: () => this.under.near(this.mouse, 10).map((n) => n.edge),
      occluders: () => [...this.modelView.visibleMeshes(), ...[ip.resultMesh()].filter((m): m is THREE.Mesh => !!m), ...this.under.solidMeshes()],
      changed: () => this.refresh(),
      cancel: () => {
        this.endOp();
        this.openFormSketch(job);
      },
      done: (edges) => {
        const plane = commonPlane(edges, baseZ);
        if (!plane) {
          // 한 면에 놓이지 않으면 3D 경로로
          const path = edgesToPath3d(edges, baseZ);
          if (!path) return this.toast(t('msg.edgesNotChain'));
          this.endOp();
          this.drawPath3d(job, path);
          return this.toast(t('msg.pathFromEdges3d'));
        }
        this.endOp();
        this.openFormSketch({ ...job, plane, draft: edgesToCurves(edges, plane, baseZ) });
        this.toast(t('msg.pathFromEdges'));
      },
    });
    if (tool.empty) {
      tool.dispose();
      return this.toast(t('msg.noEdges'));
    }
    sk.session.cancel();
    this.exitSketch();
    this.restoreView();
    this.formJob = job;
    this.op = tool;
    this.refresh();
  }

  /** 경로 스케치에서 3D 경로로: 그려 둔 선이 하나면 그것을 가져간다 */
  private sketchToPath3d(): void {
    const sk = this.sketch;
    const job = this.formJob;
    const ip = this.inPlace;
    if (!sk || !ip || job?.kind !== 'path') return;
    let start: Path3D | null = null;
    if (!this.canChangePlane(sk)) {
      const path = sk.collectPath();
      if (!path) return;
      const f = planeFrame(job.plane);
      const up = (p: Point2): Point3 => toWorld(f, p);
      start = { points: path.points.map((p) => up(p).map((v) => roundTo(v, 0)) as unknown as Point3), ...(path.arcs ? { arcs: path.arcs.map((a) => ({ edge: a.edge, mid: up(a.mid) })) } : {}), ...(path.closed ? { closed: true as const } : {}) };
    }
    sk.session.cancel();
    this.exitSketch();
    this.restoreView();
    this.drawPath3d(job, start);
  }

  /** 3D 경로 그리기·고치기. 완료하면 단면으로 (기존 스윕의 경로 편집이면 그 형상에 반영) */
  private drawPath3d(job: FormJob, path: Path3D | null): void {
    const ip = this.inPlace;
    if (!ip) return;
    const edit = job.edit;
    this.formJob = { ...job, kind: 'path' };
    this.grips.show(null);
    if (edit) ip.hidden = edit.id;
    ip.select(null);
    const leave = () => {
      this.endOp();
      ip.hidden = null;
      ip.redraw();
    };
    this.op = new Path3DTool(
      {
        ...this.commonOpHost(),
        baseZ: ip.setup.baseZ,
        edges: () => this.modelEdges(),
        nearEdges: () => this.under.near(this.mouse, 14).map((n) => n.edge),
        levels: () => this.store.query().levels(),
        done: (p) => {
          const endProfile = edit && 'endProfile' in edit ? edit.endProfile : undefined;
          if (endProfile && p.closed) return this.toast(t('msg.sweepEndClosed'));
          leave();
          if (edit) {
            const { id, profile } = edit;
            ip.replaceForm({ id, profile, ...(edit.void ? { void: true as const } : {}), kind: 'sweep3d', path: p, ...(endProfile ? { endProfile } : {}) });
            ip.select(id);
            this.toast(t('msg.formSketched'));
            return this.endFormJob();
          }
          this.openFormSketch({ kind: 'profile', void: job.void, edit: null, plane: { z: 0 }, path3d: p });
        },
        cancel: () => {
          leave();
          this.endFormJob();
        },
      },
      path,
    );
    this.refresh();
  }

  /** 고를 수 있는 실제 모서리: 다른 요소 + 편집 중인 인플레이스의 결과 */
  private modelEdges(): ModelEdge[] {
    const ip = this.inPlace;
    return [...this.modelView.ids().filter((id) => id !== ip?.editingId).flatMap((id) => this.modelView.edgesOf(id)), ...(ip?.edges() ?? [])];
  }

  private openFormSketch(job: FormJob): void {
    const ip = this.inPlace;
    if (!ip || this.sketch) return;
    this.cutMode = null;
    const level = this.store.query().get(ip.setup.levelId, 'level');
    if (!level) return;
    this.formJob = job;
    const { edit, plane, kind } = job;
    if (edit) ip.hidden = edit.id;
    ip.select(edit?.id ?? null);

    // 작업면: 수평이면 지금 화면 그대로, 아니면 면 좌표 어댑터를 끼우고 정면으로 본다
    const local = kind === 'profile' ? (job.endOf ? sweepEndFrame(job.path3d ? { kind: 'sweep3d', path: job.path3d } : { kind: 'sweep', plane, path: job.path! }) : job.path3d ? path3dStartFrame(job.path3d) : sweepProfileFrame(plane, job.path!)) : 'z' in plane ? null : planeFrame(plane);
    const initial =
      kind === 'path' && job.draft
        ? job.draft
        : kind === 'path' && job.path
        ? { [job.path.closed ? 'loops' : 'opens']: [pathLoop(job.path)] }
        : kind === 'revolve' && edit?.kind === 'revolve'
          ? { axis: edit.axis }
          : !edit && kind === 'profile' && (job.endOf ?? job.start)
            ? { loops: sketchLoops((job.endOf ?? job.start)!) } // 끝 단면은 시작 단면을 고치는 데서 시작한다
          : undefined;
    const old = edit && kind !== 'path' ? sketchLoops(job.endOf ? ('endProfile' in edit && edit.endProfile) || job.endOf : edit.profile) : [];
    let host: SketchHost = {
      vp: this.viewport,
      overlays: this.overlays,
      numInput: this.numInput,
      toast: (m) => this.toast(m),
      ortho: () => this.ortho,
      snapIncrement: () => this.snapInc,
      elementSnapPoints: () => [...this.elementSnapPoints(ip.editingId), ...this.formSnapPoints(edit?.id ?? null), ...refCrossings(this.refLines())],
      levelLines: () => this.refLines(),
      elementEdges: () => [...this.elementEdges(ip.editingId), ...this.formEdges()],
      nearEdges: (px) => this.underlayEdges(px, null),
      opActive: () => !!this.op,
      visibleZ: () => (this.viewport.clipBox ? [this.viewport.clipBox.min.z, this.viewport.clipBox.max.z] : null),
      planeMoved: (z) => {
        if (this.formJob && this.formJob.kind !== 'extrude' && 'z' in this.formJob.plane) this.formJob.plane = { z: z - ip.setup.baseZ };
      },
      changed: () => this.refresh(),
    };
    if (local) {
      const frame: Frame = { ...local, o: [local.o[0], local.o[1], local.o[2] + ip.setup.baseZ] };
      const axis = kind === 'revolve' && edit?.kind === 'revolve' ? edit.axis : [];
      const pts: (readonly number[])[] = [...(kind === 'profile' && initial?.loops ? initial.loops : old).flatMap((l) => tessellateLoop(l)), ...axis, ...(kind !== 'path' ? [] : job.draft ? [...job.draft.loops, ...job.draft.opens].flatMap((l) => l.map((v): Point2 => [v[0], v[1]])) : (job.path?.points ?? []))];
      const focus = kind !== 'profile' && !pts.length && job.focus?.length ? job.focus.map((p) => toLocal(frame, p)) : null;
      this.faceFrame(frame, focus ?? pts, kind === 'profile' ? 600 : focus ? 800 : 3000, 'line' in plane && kind !== 'profile' ? plane : null);
      this.space = new PlaneSpace(this.viewport, this.overlays, frame);
      const far = 100_000;
      // 참고선: 단면이면 원점(경로) 십자, 수직면이면 요소 기준면 높이
      if (kind === 'profile') {
        this.space.guide([[-150, 0], [150, 0], [0, -150], [0, 150]], 0xc800c8, 15);
        // 끝 단면을 그릴 때는 시작 단면을 회색 점선으로 깔아 둔다
        for (const l of job.endOf ? sketchLoops(job.endOf) : []) {
          const p = tessellateLoop(l);
          this.space.guide(p.flatMap((a, i) => [a, p[(i + 1) % p.length]!]), 0x8d969e, 30);
        }
      }
      else if (Math.abs(frame.v[2]) > 0.02) {
        const y = (ip.setup.baseZ - frame.o[2]) / frame.v[2];
        this.space.guide([[-far, y], [far, y]], 0x8d969e, 150);
      }
      const snaps = [...(kind === 'profile' ? [[0, 0] as Point2] : []), ...this.keyPoints(ip.editingId, edit?.id ?? null).map((p) => toLocal(frame, p))];
      const edges = this.projectedEdges(frame, ip.editingId);
      host = { ...host, vp: this.space.vp, overlays: this.space.overlays, elementSnapPoints: () => [...snaps, ...(kind === 'profile' ? [] : refCrossings([...this.levelLines(frame), ...this.refLines(frame)]))], elementEdges: () => edges, nearEdges: (px) => this.underlayEdges(px, frame), levelLines: () => (kind === 'profile' ? [] : [...this.levelLines(frame), ...this.refLines(frame)]) };
    }
    // 수평 작업면이 높이를 가지면(윗면·다른 레벨) 익스트루전은 그 높이에서 시작한다
    const pz = !edit && 'z' in plane ? plane.z : 0;
    const k = this.extrudeSign(job);
    const span = edit && (isExtrusionForm(edit) || edit.kind === 'extrude') ? edit : { start: pz + k * this.formDefaults.start || 0, end: pz + k * this.formDefaults.end || 0 };
    this.sketch = new SketchController(
      host,
      this.executor,
      {
        levelId: level.id,
        levelName: level.name,
        elevation: local ? 0 : ip.setup.baseZ + ('z' in plane ? plane.z : 0),
        tool: kind === 'revolve' ? 'axis' : kind === 'path' ? 'line' : this.sketchDefaults.tool,
        height: span.end - span.start,
        baseOffset: span.start,
        editing: old.length ? { id: edit!.id, name: t('props.form'), loop: old[0]!, holes: old.slice(1) } : undefined,
        initial,
        form: { void: job.void, kind, end: !!job.endOf, vertical: !!local, ...(kind === 'profile' ? {} : job.planeName ? { planeName: job.planeName } : local && 'origin' in plane ? { planeName: planeText(plane) } : {}) },
      },
      this.sketchOptions,
    );
    if (edit?.kind === 'revolve') this.sketch.angles = { start: edit.startAngle, end: edit.endAngle };
    ip.redraw();
    this.refresh();
  }

  private finishFormSketch(sk: SketchController): void {
    const ip = this.inPlace;
    const job = this.formJob;
    if (!ip || !job) return;
    const edit = job.edit;
    const leave = () => {
      sk.session.cancel(); // 모델은 바꾸지 않음 — 형상은 인플레이스 편집 세션으로
      this.exitSketch();
    };
    if (job.kind === 'path') {
      const path = sk.collectPath();
      if (!path) return;
      if (edit?.kind === 'sweep' && edit.endProfile && path.closed) return this.toast(t('msg.sweepEndClosed'));
      leave();
      if (edit?.kind === 'sweep') {
        ip.replaceForm({ ...edit, plane: job.plane, path });
        this.toast(t('msg.formSketched'));
        return this.endFormJob();
      }
      return this.openFormSketch({ ...job, kind: 'profile', path, draft: undefined });
    }
    const got = sk.collectProfiles();
    if (!got) return;
    const profiles = got.map((c: CollectedProfile) => normalizeProfile(c.profile, c.arcs ?? [], c.holes ?? [], c.splines ?? []));
    if (job.kind === 'profile') {
      if ((job.endOf || job.wantEnd) && profiles.length !== 1) return this.toast(t('msg.sweepEndOne'));
      const own = edit?.kind === 'sweep' || edit?.kind === 'sweep3d' ? edit : null;
      const pair = job.endOf ? { profile: job.endOf, endProfile: profiles[0]! } : own?.endProfile ? { profile: profiles[0]!, endProfile: own.endProfile } : null;
      if (pair && checkEndProfile({ ...pair, path: {} })) return this.toast(t('msg.sweepEndHoles'));
      if (job.wantEnd && !job.endOf && !edit) {
        leave();
        return this.openFormSketch({ ...job, endOf: profiles[0]!, start: undefined });
      }
    }
    const axis = sk.session.state.axis;
    if (job.kind === 'revolve') {
      if (!axis) return this.toast(t('sketch.error.noAxis'));
      const bad = profiles.map((p) => checkRevolve(p, axis, sk.angles.start, sk.angles.end)).find(Boolean);
      if (bad) return this.toast(t(bad[0] === 'revolve.cross' ? 'sketch.error.axisCross' : 'sketch.error.invalid'));
    }
    const v = job.void ? { void: true as const } : {};
    const { angles } = sk;
    // 끝 단면을 그렸는데 시작과 같으면 따로 두지 않는다
    const same = (a: Profile, b: Profile) => JSON.stringify(a) === JSON.stringify(b);
    if (edit && job.endOf) {
      leave();
      ip.setEndProfile(edit.id, same(profiles[0]!, job.endOf) ? null : profiles[0]!);
      this.toast(t('msg.formSketched'));
      return this.endFormJob();
    }
    const kept = edit && 'endProfile' in edit ? edit.endProfile : undefined;
    const made = profiles.map((drawn): NewForm => {
      const profile = job.endOf ?? drawn;
      const last = job.endOf ? drawn : kept;
      const end = last && !same(last, profile) ? { endProfile: last } : {};
      if (job.kind === 'revolve') return { kind: 'revolve', plane: job.plane, axis: axis!, startAngle: angles.start, endAngle: angles.end, profile, ...v };
      if (job.kind === 'profile' && job.path3d) return { kind: 'sweep3d', path: job.path3d, profile, ...end, ...v };
      if (job.kind === 'profile') return { kind: 'sweep', plane: job.plane, path: job.path!, profile, ...end, ...v };
      if (!('z' in job.plane)) return { kind: 'extrude', plane: job.plane, profile, start: sk.baseOffset, end: sk.baseOffset + sk.height, ...v };
      return { profile, start: sk.baseOffset, end: sk.baseOffset + sk.height, ...v };
    });
    leave();
    if (edit) {
      ip.replaceForm({ ...made[0]!, id: edit.id } as DraftForm);
      this.toast(t('msg.formSketched'));
    } else {
      ip.addForms(made);
      this.toast(tf('msg.formsAdded', { kind: t(job.void ? 'props.formKind.void' : 'props.formKind.solid'), n: made.length }));
    }
    this.endFormJob();
  }

  /** 형상 그리기를 끝냄: 보던 뷰로 돌아간다 */
  private endFormJob(): void {
    this.formJob = null;
    this.restoreView();
    this.refresh();
  }

  /** 뷰를 열고 카메라를 그 자리로 */
  private goTo(viewId: GlobalId, cam: Cam): void {
    if (this.activeView()?.id !== viewId) {
      if (!this.store.query().get(viewId, 'view')) return;
      this.openView(viewId);
    }
    this.viewport.stopAnimation();
    const vw = this.viewport.view;
    vw.theta = cam.theta;
    vw.phi = cam.phi;
    vw.target.copy(cam.target);
    vw.halfHeight = cam.halfHeight;
    this.viewport.updateCamera();
  }

  private camNow(): Cam {
    const v = this.viewport.view;
    return { theta: v.theta, phi: v.phi, target: v.target.clone(), halfHeight: v.halfHeight };
  }

  /** 작업면을 정면으로 보기. 평면도에서는 3D 뷰로 옮겨서 본다 */
  private faceFrame(f: Frame, pts: readonly (readonly number[])[], minHalf: number, plane: { readonly line: readonly [Point2, Point2] } | null): void {
    const cur = this.activeView();
    if (!this.viewBefore && cur) {
      const viewId = cur.id;
      if (cur.viewType !== '3d') {
        const v3 = this.store.query().views().find((v) => v.viewType === '3d' && !v.camera);
        if (v3) this.openView(v3.id);
      }
      this.viewBefore = { viewId, cam: this.camNow() };
    }
    // 그려 둔 것이 있으면 그 범위, 없으면 수직면은 찍은 두 점 사이, 단면은 원점 둘레
    const span = plane ? Math.hypot(plane.line[1][0] - plane.line[0][0], plane.line[1][1] - plane.line[0][1]) : 0;
    const all = pts.length ? pts : plane ? [[0, 0], [span, 3000]] : [[0, 0]];
    const lo = [0, 1].map((i) => Math.min(...all.map((p) => p[i]!)));
    const hi = [0, 1].map((i) => Math.max(...all.map((p) => p[i]!)));
    const vw = this.viewport.view;
    vw.target.set(...toWorld(f, [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2]));
    vw.halfHeight = Math.max(minHalf, (hi[1]! - lo[1]!) * 0.8, ((hi[0]! - lo[0]!) * 0.7 * this.viewport.height) / Math.max(1, this.viewport.width));
    const { theta, phi } = facingAngles(f);
    this.viewport.animateTo(theta, phi);
  }

  private restoreView(): void {
    const b = this.viewBefore;
    this.viewBefore = null;
    if (!b || this.activeView()?.viewType !== '3d') return; // 그사이 다른 뷰를 열었으면 그대로
    const vw = this.viewport.view;
    this.viewport.stopAnimation();
    vw.target.copy(b.cam.target);
    vw.halfHeight = b.cam.halfHeight;
    if (this.activeView()?.id === b.viewId) return this.viewport.animateTo(b.cam.theta, b.cam.phi);
    vw.theta = b.cam.theta;
    vw.phi = b.cam.phi;
    this.openView(b.viewId);
  }

  /** 모든 형상의 꼭짓점 (절대 XYZ) — 수직 작업면의 스냅 */
  private keyPoints(exceptEl: GlobalId | null, exceptForm: GlobalId | null): Vec3[] {
    const out: Vec3[] = [];
    const add = (f: ReturnType<typeof solidForm>, z: number) => {
      if (isExtrusionSolid(f)) {
        for (const p of profileKeyPoints(f.profile)) out.push([p[0], p[1], z + f.z0], [p[0], p[1], z + f.z1]);
      } else out.push(...formKeyPoints(f).map((p): Vec3 => [p[0], p[1], p[2] + z]));
    };
    const q = this.store.query();
    for (const el of q.all('element')) if (el.id !== exceptEl) for (const f of this.modelView.formsOf(el)) add(f, q.baseZ(el, this.registry));
    for (const f of this.inPlace?.forms ?? []) if (f.id !== exceptForm) add(solidForm(f), this.inPlace!.setup.baseZ);
    return out;
  }

  /** 수직 작업면에서 가로선으로 보이는 레벨 면들 */
  private levelLines(frame: Frame): SnapLine[] {
    if (Math.abs(frame.v[2]) < 0.02 || Math.abs(frame.u[2]) > 1e-9) return [];
    return this.store.query().levels().map((l) => {
      const y = (l.elevation - frame.o[2]) / frame.v[2]; // 경사면이면 레벨 면과 만나는 선
      return { seg: [[0, y], [1000, y]], infinite: true, name: l.name };
    });
  }

  /** 모델 모서리를 작업면에 내린 선 (수직면에서 선 선택용) */
  private projectedEdges(frame: Frame, exceptEl: GlobalId | null): PickEdge[] {
    const seen = new Set<string>();
    const out: PickEdge[] = [];
    for (const e of this.modelEdges()) {
      if (e.owner === exceptEl) continue;
      const seg = edgeOnPlane(e, frame);
      if (!seg) continue;
      const [p, q] = [seg[0]!, seg[1]!];
      const key = `${[`${p[0]},${p[1]}`, `${q[0]},${q[1]}`].sort().join('|')}|${Math.abs(p[2] ?? 0).toFixed(6)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ seg, zs: [0] });
    }
    return out;
  }

  private setFormParam(change: FormChange): void {
    const ip = this.inPlace;
    if (!ip?.picked.length) return;
    const nums = Object.entries(change).filter((e): e is [string, number] => typeof e[1] === 'number');
    const finished = () => ip.picked.filter((id) => ip.form(id)?.finish).length;
    const hadFinish = finished();
    const c: FormChange = { ...change, ...Object.fromEntries(nums.map(([k, v]) => [k, roundTo(v, 0)])) };
    if (nums.some(([, v]) => !Number.isFinite(v))) this.toast(t('msg.needNumber'));
    else if (!ip.setForms(ip.picked, (f) => (f.void && (c.material !== undefined || c.finish !== undefined) ? {} : c))) this.toast(t(ip.form(ip.selected)?.kind === 'revolve' ? 'msg.revolveAngle' : 'msg.inPlaceRange'));
    else if (hadFinish && change.finish === undefined && finished() < hadFinish) this.toast(t('msg.finishCleared'));
    (document.activeElement as HTMLElement | null)?.blur();
    this.refresh();
    this.renderPropsForce();
  }

  /** 편집 중인 인플레이스 형상들의 꼭짓점·호 중심 (스케치 스냅) */
  private formSnapPoints(except: GlobalId | null): Point2[] {
    const out: Point2[] = [];
    for (const f of this.inPlace?.forms ?? []) {
      if (f.id === except) continue;
      if (!isExtrusionForm(f)) {
        out.push(...formKeyPoints(solidForm(f)).map((p): Point2 => [p[0], p[1]]));
        continue;
      }
      out.push(...profileKeyPoints(f.profile));
    }
    return out;
  }

  private formEdges(): PickEdge[] {
    const out: PickEdge[] = flatEdges(this.inPlace?.edges() ?? []);
    for (const shape of this.inPlace?.shapes() ?? []) {
      for (const loop of [shape.loop, ...shape.holes]) {
        loop.forEach((v, i) => {
          const w = loop[(i + 1) % loop.length]!;
          out.push({ seg: [v, [w[0], w[1]]], zs: [shape.baseZ, shape.baseZ + shape.height] });
        });
      }
    }
    return out;
  }

  // ───────── 이동 · 복사 · 대칭 ─────────
  private opPlaneZ(): number {
    if (this.sketch) return this.sketch.z;
    if (this.inPlace) return this.inPlace.setup.baseZ;
    const r = this.refSel ? this.store.query().get(this.refSel, 'refPlane') : undefined;
    if (r) return r.line[0][2];
    const first = this.selection[0];
    const shape = first ? this.modelView.shapesOf(first)[0] : null;
    if (!shape || !first) return 0;
    return this.store.query().levelOf(first)?.elevation ?? shape.baseZ;
  }

  startOp(op: TransformOp): void {
    const sk = this.sketch;
    const ip = sk ? null : this.inPlace;
    if (ip) {
      // 인플레이스 형상은 이동·복사·회전·스케일만. 경로 그리기·모서리 선택 중이면 그대로 둔다
      if ((op !== 'move' && op !== 'copy' && op !== 'rotate' && op !== 'scale') || (this.op && !(this.op instanceof TransformTool))) return;
    }
    const under = !sk && !ip && this.underSel;
    const ref = !sk && !ip && this.refSel;
    if (under && op !== 'copy' && this.store.query().get(under, 'underlay')?.pinned) return this.toast(t('underlay.msg.isPinned'));
    if (under && (op === 'mirrorPick' || op === 'mirrorDraw')) return this.toast(t('underlay.msg.moveOnly'));
    if (ref && op === 'scale') return this.toast(t('op.msg.scaleRef'));
    if (op === 'scale' && !sk && !ip && !under && this.selection.some((id) => !canScale(this.store.query().get(id, 'element')))) return this.toast(t('op.msg.scaleKind'));
    if (sk ? !sk.picked.length : ip ? !ip.picked.length : !under && !ref && !this.selection.length) {
      this.toast(t(sk ? 'op.msg.selectCurves' : ip ? 'msg.selectForm' : 'op.msg.selectElements'));
      return;
    }
    this.endOp();
    if (sk && sk.tool !== 'modify') {
      // 스케치에서는 수정 도구로 고른 곡선이 대상
      const picked = sk.picked;
      sk.setTool('modify');
      sk.picked = picked;
    }
    this.grips.show(null);
    if (sk) {
      const host = this.sketchOpHost(sk);
      const mid = () => middle(sk.transformTargets().flatMap((x) => tessellateChain(x.pts)));
      this.op = op === 'rotate' ? new RotateTool(host, this.opOptions, mid()) : op === 'scale' ? new ScaleTool(host, this.opOptions, mid()) : new TransformTool(host, op, this.opOptions);
      sk.redraw(); // 임시 치수 숨기기
    } else this.startElementOp(op);
    this.refresh();
  }

  /** 요소·인플레이스 형상의 이동·복사는 수평으로 볼 때(정면·측면) 화면과 나란한 수직면에서, 나머지는 레벨 면에서 (결정사항 2026-12-22 (6)) */
  private startElementOp(op: TransformOp, anchor: Vec3 | null = null): void {
    const ref = this.inPlace ? null : this.refSel; // 참조 평면은 옆에서 볼 때 회전·대칭도 화면과 나란한 면에서
    const frame = op === 'move' || op === 'copy' || ref ? this.viewFrame() : null;
    this.opSpace = frame ? new PlaneSpace(this.viewport, this.overlays, frame) : null;
    let start = anchor;
    if (anchor && frame) {
      const [x, y] = toLocal(frame, anchor);
      start = [x, y, dot3(anchor, frame.w) - dot3(frame.o, frame.w)];
    }
    const host = this.inPlace ? this.formOpHost(this.inPlace, frame) : this.underSel ? this.underlayOpHost(this.underSel, frame) : ref ? this.refOpHost(ref, frame) : this.elementOpHost(frame);
    this.op = op === 'scale' ? new ScaleTool(host, this.opOptions, middle(this.selectedPoints())) : op === 'rotate' ? new RotateTool(host, this.opOptions, middle(ref ? inFrame(frame, this.selectedPoints() as Vec3[]) : this.selectedPoints())) : new TransformTool(host, op, this.opOptions, start);
  }

  /** 이동·복사 중에 뷰를 돌리면 작업면도 따라 바꾼다. 찍어 둔 기준점은 그대로 */
  private followView(): void {
    const op = this.op;
    if (this.sketch || !(op instanceof TransformTool) || (op.op !== 'move' && op.op !== 'copy')) return;
    const old = this.opSpace?.frame ?? null;
    const now = this.viewFrame();
    if (!old && !now) return;
    if (old && now && dot3(old.u, now.u) > 1 - 1e-9) return;
    const p = op.anchorPoint;
    const world: Vec3 | null = p && (old ? toWorld(old, p, p[2]) : [p[0], p[1], p[2]]);
    op.dispose();
    this.opSpace?.dispose();
    this.startElementOp(op.op, world);
    this.refresh();
  }

  /** 카메라가 수평이면 화면과 나란한 수직면: x = 화면 오른쪽, y = 높이. 깊이는 선택한 요소 자리 */
  private viewFrame(): Frame | null {
    if (Math.abs(Math.sin(this.viewport.view.phi)) >= 0.02) return null; // 레벨 면에 점을 찍을 수 있다
    const { right } = this.viewport.axes();
    const l = Math.hypot(right.x, right.y);
    const tidy = (v: number) => (Math.abs(v) < 1e-6 ? 0 : Math.abs(v) > 1 - 1e-9 ? Math.sign(v) : v);
    const u: Vec3 = [tidy(right.x / l), tidy(right.y / l), 0];
    const w: Vec3 = [u[1], -u[0], 0];
    const pts = this.selectedPoints();
    const depth = pts.length ? pts.reduce((s, p) => s + p[0]! * w[0] + p[1]! * w[1], 0) / pts.length : 0;
    return { o: [w[0] * depth, w[1] * depth, 0], u, v: [0, 0, 1], w };
  }

  /** 고른 요소·형상의 평면 점들 (호는 잘게 나눠서) */
  private selectedPoints(): (readonly number[])[] {
    const ip = this.inPlace;
    const u = !ip && this.underSel ? this.store.query().get(this.underSel, 'underlay') : undefined;
    if (u) return [u.origin];
    const r = !ip && this.refSel ? this.store.query().get(this.refSel, 'refPlane') : undefined;
    if (r) return [...r.line];
    const forms = ip ? ip.picked.map((id) => ip.outline(id)) : [];
    const form = forms.length ? { shapes: forms.flatMap((f) => f.shapes), segments: forms.flatMap((f) => f.segments) } : null;
    const flat = this.selection.filter((id) => !this.modelView.isCurved(id));
    const shapes = form ? form.shapes : flat.flatMap((id) => this.modelView.shapesOf(id).filter((s) => !s.void));
    const pts: (readonly number[])[] = shapes.flatMap((s) => tessellateLoop(s.loop));
    const segments = form ? form.segments : this.selection.filter((id) => !flat.includes(id)).map((id) => this.modelView.segments(id));
    for (const s of segments) for (let i = 0; i < s.length; i += 3) pts.push([s[i]!, s[i + 1]!]);
    return pts;
  }

  endOp(): void {
    this.cutMode = null;
    if (!this.op) return;
    const op = this.op;
    this.op = null;
    op.dispose();
    this.opSpace?.dispose();
    this.opSpace = null;
    this.sketch?.redraw();
    this.refresh();
  }

  /** 보이는 모서리의 중간점·중심점·사분점. 마우스를 움직일 때마다 부르므로 1초 동안 다시 쓴다 */
  private osnapCache: { t: number; frame: Frame | null; list: { p: Vec3; kind: OsnapKind }[] } | null = null;
  private osnapPoints(frame: Frame | null): readonly { p: Vec3; kind: OsnapKind }[] {
    const now = performance.now();
    const c = this.osnapCache;
    if (c && c.frame === frame && now - c.t < 1000) return c.list;
    const seen = this.modelEdges().filter((e) => e.owner === 'inPlace' || this.modelView.isShown(e.owner as GlobalId));
    const pts = seen.flatMap((e) => modelOsnaps(e));
    const at = inFrame(frame, pts.map((o) => o.p));
    this.osnapCache = { t: now, frame, list: pts.map((o, i) => ({ p: at[i]!, kind: o.kind })) };
    return this.osnapCache.list;
  }

  private commonOpHost(): Omit<TransformHost, 'snapPoints' | 'axisEdges' | 'preview' | 'commit'> {
    return {
      vp: this.space?.vp ?? this.viewport,
      overlays: this.space?.overlays ?? this.overlays,
      numInput: this.numInput,
      toast: (m) => this.toast(m),
      ortho: () => this.ortho,
      snapIncrement: () => this.snapInc,
      planeZ: () => this.opPlaneZ(),
      osnaps: () => this.osnapPoints(this.opSpace?.frame ?? this.space?.frame ?? null),
      levelLines: () => this.refLines(),
      done: () => this.endOp(),
      changed: () => this.refresh(),
    };
  }

  /** 스케일에 제자리 높이를 채운다: 찍은 꼭짓점의 높이, 없으면 고른 것의 밑면 */
  private scaleBase(): (T: PlaneTransform) => PlaneTransform {
    const z = roundInput(this.pickedBox()?.min.z ?? this.opPlaneZ());
    return (T) => (T.kind === 'scale' ? { z, ...T } : T);
  }

  /** 3D 요소: 미리보기는 모서리, 적용은 명령 1회 */
  private elementOpHost(frame: Frame | null): TransformHost {
    const ids = [...this.selection];
    const curved = ids.filter((id) => this.modelView.isCurved(id));
    const shapes = ids.filter((id) => !curved.includes(id)).flatMap((id) => this.modelView.shapesOf(id).filter((s) => !s.void));
    const segs = curved.map((id) => this.modelView.segments(id));
    // 벽은 붙은 벽과 함께 따로 그린다 (끝이 달라지므로)
    const isWallId = (id: GlobalId) => isWall(this.store.query().get(id, 'element'));
    const rigid = ids.filter((id) => !curved.includes(id) && !isWallId(id)).flatMap((id) => this.modelView.shapesOf(id).filter((s) => !s.void));
    let trailing = new Set<GlobalId>();
    const scaled = this.scaleBase();
    return {
      ...this.viewOpHost(),
      snapPoints: () => {
        const out: [number, number, number][] = [[0, 0, 0]];
        const q = this.store.query();
        for (const el of q.all('element')) {
          for (const f of this.modelView.formsOf(el)) for (const p of formKeyPoints(f)) out.push([p[0], p[1], p[2] + q.baseZ(el, this.registry)]);
          for (const s of this.modelView.shapesOf(el.id)) {
            for (const v of [s.loop, ...s.holes].flat()) out.push([v[0], v[1], s.baseZ], [v[0], v[1], s.baseZ + s.height]);
          }
        }
        return inFrame(frame, [...out, ...this.underlayPoints()]);
      },
      axisEdges: () => this.elementEdges(null).filter((e) => !(e.seg[0]![2] ?? 0)),
      preview: (local, copies) => {
        const m = local && toModel(frame, scaled(local));
        const follow = m && !copies && this.op?.op === 'move' && !this.opOptions.detach && m.T.kind === 'move' ? this.followShapes(ids, m.T.d, m.dz) : null;
        this.modelView.ghost(m && [...(follow ? [...rigid.map((s) => movedShape(s, m)), ...follow.shapes] : shapes.map((s) => movedShape(s, m)))], m ? segs.map((p) => movedSegments(p, m)) : []);
        const next = new Set(follow?.ids);
        for (const id of trailing) if (!next.has(id)) this.modelView.setVisible(id, true);
        for (const id of next) this.modelView.setVisible(id, false);
        trailing = next;
        for (const id of ids) this.modelView.setVisible(id, !m || copies > 0);
      },
      commit: (local, copies, op) => {
        const { T, dz } = toModel(frame, scaled(local));
        this.modelView.ghost(null);
        for (const id of [...ids, ...trailing]) this.modelView.setVisible(id, true);
        trailing = new Set();
        const r = this.run<{ elementIds: GlobalId[] }>(elementCommand(ids, T, dz, copies, op, this.opOptions.detach));
        if (!r.ok) return false;
        this.toast(tf('op.msg.done', { op: t(OP_DONE[op]), n: r.result.elementIds.length }));
        // 복사본을 선택 (다중 복사 중에는 원본 선택 유지)
        if (op !== 'move' && copies > 0 && !(op === 'copy' && this.opOptions.multiple)) this.setSelection(r.result.elementIds);
        return true;
      },
    };
  }

  /** 벽을 옮길 때: 옮긴 벽과 따라오는 벽의 새 형상, 따라오는 벽들 */
  private followShapes(ids: readonly GlobalId[], d: Point2, dz: number): { shapes: ExtrusionShape[]; ids: GlobalId[] } {
    const q = this.store.query();
    const { lines } = movedWalls(q, this.registry, ids, d);
    const all = new Set([...ids, ...lines.keys()]);
    const shapes = [...all].flatMap((id) => {
      const el = q.get(id, 'element');
      if (!isWall(el)) return [];
      return bandShapes({ ...wallPlan(el, q, this.registry), line: lines.get(id) ?? el.recipe.line }, q.baseZ(el, this.registry) + (ids.includes(id) ? dz : 0), wallHeight(el, q, this.registry));
    });
    return { shapes, ids: [...lines.keys()].filter((id) => !ids.includes(id)) };
  }

  /** 화면 기준(정면·측면)이면 그 작업면으로 */
  private viewOpHost(): Omit<TransformHost, 'snapPoints' | 'axisEdges' | 'preview' | 'commit'> {
    const sp = this.opSpace;
    return { ...this.commonOpHost(), ...(sp ? { vp: sp.vp, overlays: sp.overlays, planeZ: () => 0, viewPlane: true, levelLines: () => [...this.levelLines(sp.frame), ...this.refLines(sp.frame)] } : {}) };
  }

  /** 고른 인플레이스 형상들: 미리보기는 모서리, 적용은 편집 세션 1단계 (모델은 [모델 완료] 때) */
  private formOpHost(ip: InPlaceEditor, frame: Frame | null): TransformHost {
    const ids = ip.picked;
    const scaled = this.scaleBase();
    return {
      ...this.viewOpHost(),
      snapPoints: () => inFrame(frame, [[0, 0, 0], ...this.keyPoints(ip.editingId, null), ...this.underlayPoints()]),
      axisEdges: () => [],
      preview: (local) => {
        const m = local && toModel(frame, scaled(local));
        const all = ids.map((id) => ip.outline(id));
        const [shapes, segments] = [all.flatMap((o) => o.shapes), all.flatMap((o) => o.segments)];
        this.modelView.ghost(m && shapes.map((s) => movedShape(s, m)), m ? segments.map((p) => movedSegments(p, m)) : []);
      },
      commit: (local, copies, op) => {
        const { T, dz } = toModel(frame, scaled(local));
        this.modelView.ghost(null);
        const made = ip.transform(ids, T.kind === 'scale' ? { ...T, z: (T.z ?? 0) - ip.setup.baseZ } : T, dz, copies > 0); // 높이는 요소 기준면에서
        if (!made) return false;
        this.toast(tf('op.msg.done', { op: t(OP_DONE[op]), n: made.length }));
        // 복사본을 선택 (다중 복사 중에는 원본 선택 유지)
        if (!(op === 'copy' && this.opOptions.multiple)) ip.select(made);
        return true;
      },
    };
  }

  /** 인플레이스 형상을 옮기던 중 다른 일을 하면 이동·복사를 끝낸다 */
  private endFormOp(): void {
    if (this.inPlace && !this.sketch && (this.op instanceof TransformTool || this.op instanceof FacePicker)) {
      const picking = this.op.op === 'pickFace' || this.op.op === 'workPlane';
      this.endOp();
      if (picking && this.formJob) this.endFormJob();
    }
  }

  /** 스케치 곡선: 미리보기는 점선, 적용은 스케치 세션 1단계 */
  private sketchOpHost(sk: SketchController): TransformHost {
    const targets = sk.transformTargets();
    return {
      ...this.commonOpHost(),
      snapPoints: () => {
        const z = sk.z;
        const out: [number, number, number][] = [];
        const s = sk.session.state;
        for (const l of [...s.loops, ...s.opens]) for (const v of l) out.push([v[0], v[1], z]);
        for (const p of sk.externalSnapPoints()) out.push([p[0], p[1], z]);
        return out;
      },
      axisEdges: () => sk.axisCandidates(),
      preview: (T) => sk.setGhost(T ? targets.map((tg) => ({ pts: transformLoop(tg.pts, T), closed: tg.closed })) : null),
      commit: (T, copies, op) => {
        sk.applyTransform(T, copies, op === 'move' ? 'sketch.step.move' : op === 'copy' ? 'sketch.step.copy' : op === 'rotate' ? 'sketch.step.rotate' : op === 'scale' ? 'sketch.step.scale' : 'sketch.step.mirror', op === 'copy' && this.opOptions.multiple);
        this.toast(tf('op.msg.done', { op: t(OP_DONE[op]), n: targets.length * Math.max(1, copies) }));
        return true;
      },
    };
  }

  // ───────── 입력 ─────────
  // ───────── 오른쪽 버튼 메뉴 ─────────
  private readonly menu = new ContextMenu();
  /** 마지막에 쓴 도구 (메뉴의 [반복]) */
  private lastTool: string | null = null;
  private noteTool(id: string): void {
    if (!this.sketch && !this.inPlace && REPEATABLE.includes(id)) this.lastTool = id;
  }

  /** 돌리는 중심: 고른 것이 있으면 그 중심, 없으면 보이는 요소들의 중심의 평균 */
  private turnCenter(): THREE.Vector3 | null {
    const ip = this.inPlace;
    const picked = ip ? ip.picked.flatMap((id) => ip.boxes(id)) : this.selection.length ? this.modelView.boxes(this.selection) : [];
    const boxes = picked.length ? picked : [...this.modelView.boxes(), ...(ip?.boxes() ?? [])];
    if (!boxes.length) return null;
    const sum = new THREE.Vector3();
    for (const b of boxes) sum.add(b.getCenter(new THREE.Vector3()));
    return sum.divideScalar(boxes.length);
  }

  /** 고른 것의 범위. 없으면 null */
  private pickedBox(): THREE.Box3 | null {
    const ip = this.inPlace;
    const list = ip ? ip.picked.flatMap((id) => ip.boxes(id)) : this.modelView.boxes(this.selection);
    return list.length ? list.reduce((a, b) => a.union(b), new THREE.Box3()) : null;
  }

  private fitPicked(): void {
    const box = this.pickedBox();
    if (box) this.viewport.fit(box);
  }

  /** 고른 것과 유형이 같은, 이 뷰에 보이는 요소들 */
  private sameType(): GlobalId[] {
    const q = this.store.query();
    const types = new Set(this.selection.map((id) => q.typeOf(id)?.id).filter(Boolean));
    return types.size ? q.all('element').filter((e) => types.has(q.typeOf(e.id)?.id) && this.modelView.boxes([e.id]).length).map((e) => e.id) : [];
  }

  private openMenu(e: PointerEvent): void {
    const q = this.store.query();
    const ip = this.inPlace;
    // 누른 자리에 고르지 않은 것이 있으면 그것을 고른다. 빈 곳이면 고른 것을 그대로 둔다
    if (!this.sketch) {
      const hit = ip ? ip.pick(e) : this.modelView.pick(e);
      if (hit && ip && !ip.picked.includes(hit)) ip.select(hit), this.refresh();
      else if (hit && !ip && !this.selection.includes(hit)) this.select(hit);
    }
    const key = (cmd: string) => Object.keys(KEY_COMMANDS).find((k) => KEY_COMMANDS[k] === cmd);
    const button = (id: string) => RIBBON.flatMap((g) => g.buttons).find((b) => b.id === id)!;
    /** 리본의 단추와 같은 것. 단추가 꺼져 있으면 메뉴에서도 끈다 */
    const rb = (id: string, cmd = id.replace(/^(ip|sk)-op-/, 'op-')): MenuItem => ({ id, text: t(button(id).label), key: key(cmd), disabled: !this.ribbon.enabled(id), run: () => this.onRibbon(id) });
    const item = (id: string, text: string, run: () => void, cmd?: string, disabled = false): MenuItem => ({ id, text, run, disabled, ...(cmd ? { key: key(cmd) } : {}) });
    const zoom = (picked: boolean): MenuItem[] => [
      ...(picked ? [item('fit-picked', t('menu.fitPicked'), () => this.fitPicked())] : []),
      item('fit', t('ribbon.fit'), () => this.viewport.fit(), 'fit'),
    ];
    if (this.sketch) return this.menu.open(e, [zoom(false), [rb('finish'), rb('cancel')]]);
    if (ip) {
      const form = ip.picked.length > 0;
      return this.menu.open(e, [
        form ? [rb('ip-editForm'), rb('ip-op-move'), rb('ip-op-copy'), rb('ip-op-rotate'), rb('ip-op-scale'), { ...rb('ip-delete'), key: 'Del' }] : [],
        ip.forms.some((f) => f.void) ? [rb('ip-cut'), rb('ip-uncut')] : [],
        zoom(form),
        [rb('ip-finish'), rb('ip-cancel')],
      ]);
    }
    const n = this.selection.length;
    const same = n ? this.sameType() : [];
    const last = this.lastTool;
    this.menu.open(e, [
      last && this.ribbon.enabled(last) ? [item('repeat', tf('menu.repeat', { name: t(button(last).label) }), () => this.onRibbon(last), last)] : [],
      n ? [rb('editModel'), rb('op-move'), rb('op-copy'), rb('op-rotate'), rb('op-scale'), { ...rb('delete'), key: 'Del' }].filter((m) => m.id !== 'editModel' || !m.disabled) : this.refSel ? [rb('op-move'), rb('op-copy'), rb('op-rotate'), rb('op-mirrorPick'), { ...rb('delete'), key: 'Del' }] : [],
      this.patterned(this.selection).length ? [item('joints', t('op.joints'), () => this.startJoints())] : [],
      same.length > n ? [item('same-type', tf('menu.sameType', { n: same.length }), () => this.setSelection(same))] : [],
      [...zoom(n > 0), ...(n && this.activeView()?.viewType === '3d' ? [item('box-picked', t('menu.boxPicked'), () => this.boxPicked())] : [])],
      [
        ...(n ? [item('hide', t('menu.hide'), () => this.hideSelected(false), 'hide'), item('isolate', t('menu.isolate'), () => this.hideSelected(true), 'isolate')] : []),
        ...(this.hiddenHere().size ? [item('endTemp', t('menu.endTemp'), () => this.endTemp(), 'endTemp')] : []),
      ],
      q.all('element').length && !n ? [item('select-all', t('menu.selectAll'), () => this.setSelection(q.all('element').filter((x) => this.modelView.boxes([x.id]).length).map((x) => x.id)))] : [],
    ]);
  }

  /** 고른 것에 딱 맞는 단면 상자 */
  private boxPicked(): void {
    const box = this.pickedBox();
    if (!box || !this.saveSectionBox(box.expandByScalar(200))) return;
    this.toast(t('msg.sectionBoxOn'));
    this.refresh();
  }

  private onRibbon(id: string): void {
    this.noteTool(id);
    const sk = this.sketch;
    if (this.cutMode && id === 'ip-select') return this.setCutMode(null);
    if (id === 'select' || id === 'ip-select') return this.selectMode();
    if (id.startsWith('tool-')) {
      this.endOp();
      sk?.setTool(id.slice(5) as SketchTool);
      return;
    }
    if (/^(sk-|ip-)?op-/.test(id)) return this.startOp(id.replace(/^(sk-|ip-)?op-/, '') as TransformOp);
    if (id.startsWith('ip-') && id !== 'ip-sectionBox') this.endFormOp();
    switch (id) {
      case 'file-new':
        return void this.newFile();
      case 'file-open':
        return void this.openFile();
      case 'file-save':
        return void this.saveFile();
      case 'file-saveAs':
        return void this.saveFile(true);
      case 'extrude':
        return this.startForm('extrude', false); // 메인에서는 모델 인플레이스로
      case 'wall':
        return this.startWall();
      case 'floor':
        return this.startFloor();
      case 'ceiling':
        return this.startCeiling();
      case 'window':
      case 'door':
      case 'opening':
        return this.startOpening(id);
      case 'component':
        return this.startComponent();
      case 'family':
        return this.openFamilies();
      case 'materials':
        return this.openMaterials();
      case 'inPlace':
        return this.enterInPlace();
      case 'sectionBox':
      case 'ip-sectionBox':
        return this.toggleSectionBox();
      case 'ip-solid':
        return this.startForm('extrude', false);
      case 'ip-void':
        return this.startForm('extrude', true);
      case 'ip-revolve':
        return this.startForm('revolve', false);
      case 'ip-revolveVoid':
        return this.startForm('revolve', true);
      case 'ip-sweep':
        return this.startForm('path', false);
      case 'ip-sweepVoid':
        return this.startForm('path', true);
      case 'sk-plane':
        return this.changePlane();
      case 'sk-path3d':
        return this.sketchToPath3d();
      case 'sk-pickEdges':
        return this.pickPathEdges();
      case 'ip-editPath': {
        const f = this.inPlace?.form(this.inPlace.selected);
        return f?.kind === 'sweep' || f?.kind === 'sweep3d' ? this.editForm(f, true) : undefined;
      }
      case 'ip-editForm': {
        const f = this.inPlace?.form(this.inPlace.selected);
        return f ? this.editForm(f) : this.toast(t('msg.selectForm'));
      }
      case 'ip-cut':
      case 'ip-uncut': {
        const mode = id === 'ip-cut' ? 'cut' : 'uncut';
        return this.setCutMode(this.cutMode === mode ? null : mode);
      }
      case 'ip-delete':
        return this.deleteForm();
      case 'ip-undo':
        return void (this.inPlace?.undo() && this.refresh());
      case 'ip-redo':
        return void (this.inPlace?.redo() && this.refresh());
      case 'ip-finish':
        return this.finishInPlace();
      case 'ip-cancel':
        return this.cancelInPlace();
      case 'undo':
        return this.undo();
      case 'redo':
        return this.redo();
      case 'editModel':
        return this.selected ? this.enterSketch(this.selected) : undefined;
      case 'explode':
        return this.explodeSelected();
      case 'delete':
        return this.refSel ? this.deleteRef() : this.deleteSelected();
      case 'fit':
        return this.viewport.fit();
      case 'ip-plane':
        return this.pickPlane(null);
      case 'link':
        return void this.linkFile();
      case 'import':
        return void this.importFile();
      case 'dimension':
        return this.startDimension();
      case 'room':
        return this.startRoom();
      case 'site':
        return this.toggleSite();
      case 'refPlane':
      case 'ip-refPlane':
        return this.startRefPlane();
      case 'view-3d': {
        const v = this.store.query().views().find((x) => x.viewType === '3d' && !x.camera);
        return v && this.openView(v.id);
      }
      case 'view-section':
      case 'view-elevation':
      case 'view-camera':
        return this.startViewTool(id === 'view-section' ? 'section' : id === 'view-camera' ? 'camera' : 'elevation');
      case 'ifc':
        return this.ifcDialog.open();
      case 'export':
        return this.openExport();
      case 'sk-undo':
        return sk?.undo();
      case 'sk-redo':
        return sk?.redo();
      case 'sk-clear':
        return sk?.clearAll();
      case 'finish':
        return this.finishSketch();
      case 'cancel':
        return this.cancelSketch();
    }
  }

  undo(): void {
    if (this.store.undo()) this.toast(t('msg.undo'));
  }
  redo(): void {
    if (this.store.redo()) this.toast(t('msg.redo'));
  }

  // ───────── 단면 상자 ─────────
  /** 단면 상자 켜기·끄기 — 3D 뷰의 속성이라 명령(view.edit)으로, 실행 취소가 된다 */
  toggleSectionBox(): void {
    const v = this.activeView();
    if (!v || v.viewType !== '3d') return this.toast(t(v?.viewType === 'plan' ? 'msg.sectionBoxPlan' : 'msg.sectionBoxSide'));
    const sb = this.sectionBox;
    if (v.sectionBox) {
      this.lastBox.set(v.id, sb.box.clone());
      if (this.saveSectionBox(null)) this.toast(t('msg.sectionBoxOff'));
      return;
    }
    // 처음엔 보이는 요소(편집 중인 인플레이스 포함)를 감싸는 크기로, 한 번 켰던 상자는 그대로
    const fit = this.fitBox();
    const box = this.lastBox.get(v.id) ?? fit;
    if (!box) return this.toast(t('msg.sectionBoxEmpty'));
    if (!this.saveSectionBox(box)) return;
    // 켜자마자 크기를 맞추기 쉽게 상자를 골라 둔다
    if (this.selection.length) this.setSelection([]);
    this.inPlace?.select(null);
    sb.select(true);
    this.toast(t('msg.sectionBoxOn'));
    this.refresh();
  }

  /** 보이는 요소를 감싸는 상자 + 여유 (없으면 null) */
  private fitBox(): THREE.Box3 | null {
    const fit = this.modelView.bounds();
    const ipMesh = this.inPlace?.resultMesh();
    if (ipMesh) fit.expandByObject(ipMesh);
    if (fit.isEmpty()) return null;
    return fit.expandByScalar(Math.max(200, fit.getSize(new THREE.Vector3()).length() * 0.02));
  }

  /** 단면 상자를 보이는 요소에 맞춤 */
  private fitSectionBox(): void {
    const fit = this.fitBox();
    if (!fit) return this.toast(t('msg.sectionBoxEmpty'));
    this.saveSectionBox(fit);
  }

  /** 속성창 숫자 입력·그립: 최소·최대 좌표 */
  private setSectionBox(b: THREE.Box3): void {
    const s = b.getSize(new THREE.Vector3());
    if (!(s.x >= 1 && s.y >= 1 && s.z >= 1)) return this.toast(t('msg.sectionBoxTooSmall'));
    this.saveSectionBox(b);
  }

  /** 지금 3D 뷰의 단면 상자를 모델에 (view.edit 1회) */
  private saveSectionBox(b: THREE.Box3 | null): boolean {
    const v = this.activeView();
    if (!v || v.viewType !== '3d') return false;
    const r = this.run({ command: 'view.edit', args: { viewId: v.id, sectionBox: b ? { min: b.min.toArray(), max: b.max.toArray() } : null } });
    if (!r.ok) this.refresh(); // 모델대로 되돌림
    return r.ok;
  }

  // ───────── 뷰 ─────────
  activeView(): View | undefined {
    const q = this.store.query();
    return (this.activeViewId ? q.get(this.activeViewId, 'view') : undefined) ?? q.views()[0];
  }

  /** 뷰 열기: 카메라를 그 뷰의 마지막 상태로(처음이면 평면도는 위에서 맞춤), 자르기는 뷰 속성대로 */
  openView(id: GlobalId): void {
    const q = this.store.query();
    const v = q.get(id, 'view');
    if (!v) return;
    const cur = this.activeView();
    const vw = this.viewport.view;
    if (cur) this.cams.set(cur.id, this.camNow());
    if (this.op?.op === 'section' || this.op?.op === 'elevation' || this.op?.op === 'camera' || this.op?.op === 'refPlane' || this.op?.op === 'dimension' || this.op?.op === 'room' || this.op?.op === 'hideLines' || this.op?.op === 'joints') this.endOp();
    this.sectionSel = this.refSel = this.underSel = this.dimSel = this.roomSel = null;
    this.activeViewId = id;
    if (v.viewType === 'plan') {
      const level = q.get(v.levelId, 'level');
      if (level && !this.sketch?.editingId) this.activeLevelId = level.id;
      if (level && this.sketch && !this.sketch.editingId && !this.sketch.setup.form) this.sketch.setWorkLevel(level);
    }
    this.viewport.stopWalking();
    this.shownCam = null;
    const camera = v.viewType === '3d' ? v.camera : undefined;
    if (!camera) this.viewport.setLens(null);
    const saved = this.cams.get(id);
    if (camera) this.applyCamera(v); // 투시 뷰는 늘 저장한 시점에서 시작한다
    else if (saved) {
      vw.theta = saved.theta;
      vw.phi = saved.phi;
      vw.target.copy(saved.target);
      vw.halfHeight = saved.halfHeight;
      this.viewport.updateCamera();
    } else if (v.viewType === 'plan') {
      vw.theta = -Math.PI / 2;
      vw.phi = Math.PI / 2 - 1e-4;
      this.viewport.updateCamera();
      this.viewport.fit();
    } else if (this.sideFrame()) {
      this.applyView();
      this.viewport.fit();
    }
    this.sectionBox.select(false);
    this.dock.show('props');
    this.refresh();
    this.region.follow();
  }

  /** 열린 뷰의 자르기·회전 잠금을 모델에 맞춘다 (refresh마다, 같으면 아무것도 안 함) */
  private applyView(): void {
    const v = this.activeView();
    const q = this.store.query();
    this.applyPartFilter(v);
    let state: ClipState = { kind: 'off' };
    if (v?.viewType === 'plan') {
      const level = q.get(v.levelId, 'level');
      // 절단면과 윗면의 높이가 같은 것(1200짜리 허리벽)은 잘리지 않고 위에서 보인다: 두 면이 겹쳐 얼룩지지 않게 0.1 mm 위를 자른다
      if (level) state = { kind: 'plan', z0: Math.min(level.elevation + v.viewDepth, FloorJoins.of(q, this.registry).lowestTop(level.id, level.elevation - FLOOR_VIEW_DEPTH)), z1: level.elevation + v.cutHeight + 0.1 };
    } else if (v?.viewType === 'section') {
      state = { kind: 'section', line: v.line, depth: v.depth };
    } else if (v?.viewType === '3d' && v.sectionBox && !this.boxGrips?.dragging) {
      state = { kind: 'box', box: new THREE.Box3(new THREE.Vector3(...v.sectionBox.min), new THREE.Vector3(...v.sectionBox.max)) };
    } else if (this.boxGrips?.dragging) return;
    const side = this.sideFrame();
    const plan = v?.viewType === 'plan' || !!side;
    if (side) {
      // 단면선이나 방향을 바꾸면 카메라도 따라 돈다
      const vw = this.viewport.view;
      const theta = cameraTheta(side);
      if (Math.abs(vw.theta - theta) > 1e-9 || vw.phi !== 0) {
        vw.theta = theta;
        vw.phi = 0;
        this.viewport.updateCamera();
      }
    }
    this.applyCamera(v);
    this.sideRange = this.measureSide(side);
    // 참조 평면을 보여 줄 범위 (모델 + 레벨)
    this.refRange = null;
    if (q.refPlanes().length) {
      const b = this.modelBounds();
      for (const l of q.levels()) b.expandByPoint(new THREE.Vector3(b.min.x, b.min.y, l.elevation));
      this.refRange = b;
    }
    this.viewport.lockRotation = plan;
    this.placeGrid();
    this.viewport.setAxesVisible(!side);
    this.applySun();
    this.vpHost.classList.toggle('plan-view', plan);
    const hatchAt = this.hatchScale();
    if (this.sectionBox.apply(state) || hatchAt !== this.hatchAt) this.updateSectionCaps(); // 축척이 바뀌면 해치의 간격도
    this.hatchAt = hatchAt;
    this.symbols.sync(v, q, this.registry, (id) => this.modelView.isShown(id));
    this.under.selected = this.underSel;
    this.under.tinted = isColored(v);
    this.under.edgesOff = !!v?.hideEdges && !v.wireframe;
    this.under.wire = !!v?.wireframe;
    this.under.sync(v, this.sectionBox.enabled ? this.sectionBox.planes : null, ...this.hiddenNow(v));
    const cut = this.under.cutMeshes().map((m) => m.uuid).join();
    if (cut !== this.cutLinks) {
      this.cutLinks = cut;
      this.updateSectionCaps();
    }
    this.syncLock();
  }

  /** 태양의 시각을 끄는 동안의 값 (아직 저장 전) */
  private sunDrag: SunTime | null = null;
  private sunPath!: SunPath;

  /** 태양빛·그림자와 태양 길 */
  private applySun(): void {
    const v = this.activeView();
    const q = this.store.query();
    const site = q.all('site')[0];
    if (!this.sunDrag) this.viewBar.setSun(v, site);
    const at = solarSite(site);
    const sun = v ? (this.sunDrag ?? sunOf(v)) : DEFAULT_SUN;
    const ground = site?.ground;
    if (!v?.shade || v.wireframe) this.viewport.setSun(null);
    else {
      const side = this.sideFrame();
      let dir: Vec3;
      if (typeof sun === 'object') dir = sunVector(sunPosition(at, sun), at.trueNorth);
      else if (side) {
        const back = viewDirection(cameraTheta(side), 0).toArray() as Vec3;
        dir = drawingLight(sun, { right: [-back[1], back[0], 0], up: [0, 0, 1], back });
      } else dir = drawingLight(sun, { right: [1, 0, 0], up: [0, 1, 0], back: [0, 0, 1] });
      // 평면도는 땅이 뷰 깊이 안에 있을 때만, 입면도와 단면도에서는 땅이 선이라 그리지 않는다
      const low = v.viewType === 'plan' ? (q.get(v.levelId, 'level')?.elevation ?? 0) + Math.min(v.viewDepth, 0) : -Infinity;
      // 정하지 않았으면 가장 낮은 자리. 평면도에서 그 자리가 뷰 깊이보다 낮으면 뷰 깊이로 올린다
      const auto = low === -Infinity || this.shadowBox().min.z >= low ? 'auto' : low;
      this.viewport.setSun({ dir, shadow: v.shade === 'shadow', ground: side || (ground ?? 0) < low - 1 ? null : ground ?? auto });
    }
    const shown = !!this.viewBar.sunPanel?.isOpen && v?.viewType === '3d' && !!v.shade && typeof sun === 'object';
    if (shown) this.sunPath.show(at, sun, this.modelBounds(), ground ?? this.modelBounds().min.z, [t('sun.n'), t('sun.e'), t('sun.s'), t('sun.w')]);
    if (shown || this.sunPath.visible) this.viewport.requestRender();
    if (!shown) this.sunPath.hide();
  }

  /** 잘린 면을 채워 둔 .obm 링크들 */
  private cutLinks = '';

  // ───────── 임시 숨기기와 분리 (레빗 HH · HI · HR) ─────────
  /** 뷰마다 숨긴 요소와 링크. 파일에는 저장하지 않고 실행 취소와도 따로다 */
  private readonly hiddenIn = new Map<GlobalId, Set<GlobalId>>();
  private hiddenHere(): Set<GlobalId> {
    const id = this.activeView()?.id;
    if (!id) return new Set();
    let s = this.hiddenIn.get(id);
    if (!s) this.hiddenIn.set(id, (s = new Set()));
    return s;
  }

  /** 고른 것만 숨긴다. isolate면 고른 것만 남기고 나머지를 숨긴다 (그 뒤에 만드는 것은 보인다) */
  private hideSelected(isolate: boolean): void {
    if (this.sketch || this.inPlace) return;
    const picked: GlobalId[] = this.underSel ? [this.underSel] : [...this.selection];
    if (!picked.length) return this.toast(t('msg.hide.select'));
    this.endOp();
    const off = this.hiddenHere();
    const q = this.store.query();
    if (isolate) for (const e of [...q.all('element'), ...q.underlays()]) { if (!picked.includes(e.id)) off.add(e.id); }
    else {
      for (const id of picked) off.add(id);
      this.underSel = null;
      this.setSelection([]);
    }
    this.refresh();
    this.toast(tf(isolate ? 'msg.isolated' : 'msg.hidden', { n: picked.length }));
  }

  private endTemp(): void {
    const off = this.hiddenHere();
    if (!off.size) return;
    off.clear();
    this.refresh();
  }

  // ───────── 뷰에 저장되는 숨기기 (레빗 EH · EU · RH). 명령으로 바꾸고 실행 취소가 된다 ─────────
  /** 숨긴 것을 표시하고 있는 뷰들 (파일에는 저장하지 않음) */
  private readonly revealing = new Set<GlobalId>();
  private get picked(): GlobalId[] {
    return this.sketch || this.inPlace ? [] : this.underSel ? [this.underSel] : [...this.selection];
  }

  /** [숨길 것, 숨긴 것을 표시하는 중이라 다른 색으로 그릴 것] */
  private hiddenNow(v: View | undefined): [Set<GlobalId>, Set<GlobalId>] {
    const kept = v?.hidden ?? [];
    return v && this.revealing.has(v.id) ? [new Set(this.hiddenHere()), new Set(kept)] : [new Set([...this.hiddenHere(), ...kept]), new Set()];
  }

  private hideInView(): void {
    const v = this.activeView();
    if (!v || this.sketch || this.inPlace) return;
    const ids = this.picked;
    if (!ids.length) return this.toast(t('msg.hide.select'));
    this.endOp();
    this.underSel = null;
    this.setSelection([]);
    if (this.run({ command: 'view.edit', args: { viewId: v.id, hide: ids } }).ok) this.toast(tf('msg.hiddenInView', { n: ids.length, view: v.name }));
  }

  /** 임시로 숨긴 상태 그대로를 뷰에 저장한다 */
  private keepTemp(): void {
    const v = this.activeView();
    const off = this.hiddenHere();
    if (!v || !off.size || this.sketch || this.inPlace) return;
    const ids = [...off];
    if (!this.run({ command: 'view.edit', args: { viewId: v.id, hide: ids } }).ok) return;
    off.clear();
    this.refresh();
    this.toast(tf('msg.hiddenInView', { n: ids.length, view: v.name }));
  }

  /** 가는 선: 모든 뷰에서 선 굵기를 똑같이 얇게. 레빗처럼 보는 설정이라 모델에 저장하지 않고 이 브라우저가 기억한다 (결정사항 2026-12-28 (6)) */
  private toggleMeasure(): void {
    this.sunHours.toggle(false);
    this.measure.toggle();
  }
  private toggleSunHours(): void {
    this.measure.toggle(false);
    this.sitePanel.toggle(false);
    this.sunHours.toggle();
  }

  /** 비치는 재료들 (바뀌면 일조를 다시 계산) */
  private clearMaterials(): string {
    return this.store.query().all('material').filter((m) => m.transparency).map((m) => m.id).join();
  }
  private seeThrough(material: GlobalId | null, finish?: GlobalId): boolean {
    const l = this.under.material(material);
    const p = l ?? this.modelView.paintOf(material, finish);
    return (p.transparency ?? 0) > 0 || ('hollow' in p && !!p.hollow);
  }
  private sunMeshes(): THREE.Mesh[] {
    return [...this.modelView.visibleMeshes().filter((m) => !m.userData.empty), ...this.under.solidMeshes()];
  }
  /** 해를 가리는 삼각형: 보이는 것에서 비치는 재료를 뺀 것 */
  private sunBlockers(): Float64Array {
    const parts: Float64Array[] = [];
    for (const m of this.sunMeshes()) {
      const pos = m.geometry.getAttribute('position');
      if (!pos) continue;
      m.updateWorldMatrix(true, false);
      const index = m.geometry.getIndex();
      const all = index?.count ?? pos.count;
      const cuts = m.geometry.userData.cuts as readonly CutRange[] | undefined;
      const v = new THREE.Vector3();
      for (const c of cuts?.length ? cuts : [{ material: null, start: 0, count: all }]) {
        if (c.material && this.seeThrough(c.material, c.finish)) continue;
        const count = Math.min(c.count, all - c.start);
        if (count <= 0) continue;
        const out = new Float64Array(count * 3);
        for (let i = 0; i < count; i++) v.fromBufferAttribute(pos, index ? index.getX(c.start + i) : c.start + i).applyMatrix4(m.matrixWorld).toArray(out, i * 3);
        parts.push(out);
      }
    }
    const all = new Float64Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) all.set(p, at), (at += p.length);
    return all;
  }
  private sunHit(e: PointerEvent): SunHit | null {
    const x = this.viewport.intersect(e, this.sunMeshes());
    if (!x?.face || x.faceIndex == null) return null;
    const mesh = x.object as THREE.Mesh;
    const n = x.face.normal.clone().transformDirection(mesh.matrixWorld);
    const flip = n.dot(this.viewport.ray(e).direction) > 0;
    if (flip) n.negate();
    const tri = x.faceIndex;
    const cut = (mesh.geometry.userData.cuts as readonly CutRange[] | undefined)?.find((c) => tri * 3 >= c.start && tri * 3 < c.start + c.count);
    const face = () => {
      const far = this.under.faceData(mesh, tri);
      if (far) return planarFace({ pos: far.pos, index: null, normals: null, offset: [0, 0, 0] }, far.tri, []);
      const o = mesh.position;
      const g = mesh.geometry;
      return planarFace({ pos: g.getAttribute('position').array, index: g.getIndex()?.array ?? null, normals: g.getAttribute('normal')?.array ?? null, offset: [o.x, o.y, o.z] }, tri, []);
    };
    return { p: x.point.toArray() as Vec3, n: n.toArray() as Vec3, clear: !!cut?.material && this.seeThrough(cut.material, cut.finish), face };
  }

  // ───────── 대지경계선과 정북 방향 높이 제한 (결정사항 2026-12-31 (5)) ─────────
  siteOver: readonly SiteOver[] = [];
  private siteSig = '';
  private siteTimer = 0;
  private toggleSite(): void {
    this.sunHours.toggle(false);
    this.sitePanel.toggle();
  }

  /** 경계선과 제한을 다시 그리고, 모델이나 보이는 것이 바뀌었으면 넘은 부분을 다시 찾는다 */
  private syncSite(): void {
    if (!this.siteView) return;
    const q = this.store.query();
    const site = q.all('site')[0];
    const v = this.activeView();
    const side = this.sideFrame();
    let look: SiteLook = v?.viewType === 'plan' ? 'plan' : 'full';
    if (v?.viewType === 'section' && side) {
      const n = viewDirection(cameraTheta(side), 0);
      look = { normal: [n.x, n.y, n.z], at: [v.line[0][0], v.line[0][1], 0] };
    }
    this.siteView.draw(site, look, this.sketch?.setup.form?.kind === 'lot');
    this.siteView.showOver(look === 'full' && !site?.setback?.hidden);
    const sig = !site?.setback || !site.boundary ? '' : `${JSON.stringify([site.boundary, site.boundarySides, site.setback, site.trueNorth, site.ground])}|${this.modelView.visibleMeshes().map((m) => `${m.geometry.uuid}@${m.position.z}`).join('|')}`;
    if (sig !== this.siteSig) {
      this.siteSig = sig;
      clearTimeout(this.siteTimer);
      if (sig) this.siteTimer = window.setTimeout(() => this.checkSite(), 120);
      else {
        this.siteOver = [];
        this.siteView.clearOver();
      }
    }
    this.sitePanel.setOver(this.siteOver);
  }
  private checkSite(): void {
    const q = this.store.query();
    const parts = this.modelView.visibleMeshes().flatMap((m): (readonly [GlobalId, Float64Array])[] => {
      const el = q.get(m.userData.id as GlobalId, 'element');
      if (!el || m.userData.empty || NOT_BUILDING.includes(elementPart(el, this.registry))) return [];
      return [[el.id, trianglesOf(m)]];
    });
    this.siteOver = this.siteView.check(q.all('site')[0], parts);
    this.sitePanel.setOver(this.siteOver);
  }

  /** 대지경계선을 그리거나 고친다. 링크한 DWG의 선은 [선 선택]으로 따온다 */
  private enterLot(): void {
    if (this.sketch || this.inPlace) return;
    if (this.sideFrame()) return this.toast(t('msg.lotPlanOnly'));
    this.endOp();
    const level = this.activeLevel();
    if (!level) return;
    const site = this.store.query().all('site')[0];
    this.sitePanel.toggle(false); // 그리는 자리를 가리지 않게. 끝나면 다시 연다
    this.grips.show(null);
    this.sketch = new SketchController(
      {
        vp: this.viewport,
        overlays: this.overlays,
        numInput: this.numInput,
        toast: (m) => this.toast(m),
        ortho: () => this.ortho,
        snapIncrement: () => this.snapInc,
        elementSnapPoints: () => [...this.elementSnapPoints(null), ...refCrossings(this.refLines())],
        levelLines: () => this.refLines(),
        elementEdges: () => this.elementEdges(null),
        nearEdges: (px) => this.underlayEdges(px, null),
        opActive: () => !!this.op,
        changed: () => this.refresh(),
      },
      this.executor,
      { levelId: level.id, levelName: level.name, elevation: level.elevation, form: { void: false, kind: 'lot' }, tool: 'line', height: 1, baseOffset: 0, ...(site?.boundary ? { initial: { loops: [profileToLoop(site.boundary)] } } : {}) },
      this.sketchOptions,
    );
    this.selection = [];
    this.modelView.setSelected([]);
    this.refresh();
  }
  private finishLot(sk: SketchController): void {
    const got = sk.collectProfiles();
    if (!got) return;
    if (got.length !== 1 || got[0]!.holes?.length) return this.toast(t('msg.lotOne'));
    const { profile, arcs } = got[0]!;
    if (!this.run({ command: 'site.setBoundary', args: { profile, ...(arcs?.length ? { arcs } : {}) } }).ok) return;
    sk.session.cancel();
    this.exitSketch();
    if (!this.store.query().all('site')[0]?.setback) this.toast(t('msg.lotDone'));
    this.sitePanel.toggle(true);
    this.refresh();
  }

  private toggleShade(): void {
    const v = this.activeView();
    if (v?.wireframe) return this.toast(t('msg.wire.on'));
    if (v) this.run({ command: 'view.edit', args: { viewId: v.id, shade: v.shade ? 'none' : 'shadow' } });
  }

  private thinLines = false;
  private setThinLines(on: boolean): void {
    this.thinLines = on;
    this.sectionBox.setThin(on);
    this.viewBar.setThin(on);
    try {
      localStorage.setItem(THIN_KEY, on ? '1' : '');
    } catch {
      // 이번에만
    }
  }

  // ───────── 고른 선만 숨기기 (레빗 "선 작업"의 보이지 않는 선) ─────────
  private linesAt: ModelDoc | null = null;
  /** 켜져 있는 동안 클릭한 모서리가 숨고, 숨긴 것(자주색)을 클릭하면 돌아온다 */
  private toggleHideLines(): void {
    if (this.op?.op === 'hideLines') return void (this.endOp(), this.refresh());
    const v = this.activeView();
    if (!v || this.sketch || this.inPlace) return;
    if (v.hideEdges) return this.toast(t('msg.hideLines.edgesOff'));
    this.endOp();
    this.setSelection([]);
    const mv = this.modelView;
    /** 화면의 숨긴 선 → 저장한 선 */
    let saved = new Map<ModelEdge, HiddenLine>();
    this.linesAt = this.store.doc;
    this.op = new EdgePicker({
      vp: this.viewport,
      toast: (m) => this.toast(m),
      edges: () => [],
      owners: () => mv.visibleMeshes().map((m) => ({ box: new THREE.Box3().setFromObject(m), edges: () => mv.edgesOf(m.userData.id as GlobalId) })),
      hidden: () => {
        saved = new Map(mv.hiddenLineEdges().flatMap(({ line, edges }) => edges.map((e) => [e, line] as const)));
        return [...saved.keys()];
      },
      occluders: () => [...mv.visibleMeshes(), ...this.under.solidMeshes()],
      changed: () => this.refresh(),
      cancel: () => (this.endOp(), this.refresh()),
      done: () => {},
      toggle: (set) => {
        const q = this.store.query();
        const add = set.filter((e) => !saved.has(e));
        const args = add.length
          ? {
              hide: add.map((e): HiddenLine => {
                const z = q.baseZ(q.get(e.owner as GlobalId, 'element')!, this.registry);
                return { elementId: e.owner as GlobalId, pts: e.pts.map((p): Point3 => [p[0], p[1], p[2] - z]) };
              }),
            }
          : { unhide: [...new Set(set.map((e) => saved.get(e)!))] };
        this.run({ command: 'view.hideLines', args: { viewId: v.id, ...args } });
      },
    });
    this.refresh();
  }
  private unhideLines(): void {
    const v = this.activeView();
    if (v?.hiddenLines) this.run({ command: 'view.hideLines', args: { viewId: v.id, unhide: 'all' } });
  }

  // ───────── 표면 무늬(줄눈) 맞추기 (결정사항 2027-01-01 (2)) ─────────
  private patternOf(mesh: THREE.Mesh, tri: number): { material: string; surface: SurfacePattern } | null {
    const cut = (mesh.geometry.userData.cuts as readonly CutRange[] | undefined)?.find((c) => tri * 3 >= c.start && tri * 3 < c.start + c.count);
    const m = cut?.material ? this.store.query().get(cut.material, 'material') : undefined;
    if (!m?.surface || cut?.finish === AIR) return null;
    // 벽의 윗면과 밑면에는 무늬를 그리지 않는다
    const g = mesh.geometry;
    const i = g.getIndex()?.getX(tri * 3) ?? tri * 3;
    if ((mesh.userData.dress as SurfaceDress | undefined)?.wall && Math.abs(g.getAttribute('normal').getZ(i)) > 0.9) return null;
    return { material: m.id, surface: m.surface };
  }
  /** 커서 밑의 줄눈 (줄자가 붙는 자리). 한 장이 몇 픽셀 안 되게 멀면 붙지 않는다 */
  private nearJoints(e: PointerEvent): ReturnType<typeof jointsNear> | null {
    if (this.activeView()?.wireframe) return null; // 면이 없어 줄눈도 보이지 않는다
    const vp = this.viewport;
    const hit = vp.intersect(e, this.modelView.visibleMeshes());
    const mesh = hit?.object as THREE.Mesh | undefined;
    const p = mesh && this.patternOf(mesh, hit!.faceIndex ?? -1);
    if (!p) return null;
    const g = mesh!.geometry;
    const i = g.getIndex()?.getX(hit!.faceIndex! * 3) ?? hit!.faceIndex! * 3;
    const [pos, nor] = [g.getAttribute('position'), g.getAttribute('normal')];
    const on = surfaceOn(p.surface, [nor.getX(i), nor.getY(i), nor.getZ(i)], [pos.getX(i), pos.getY(i), pos.getZ(i) + mesh!.position.z], mesh!.userData.dress as SurfaceDress | undefined);
    // 그 자리에서 한 픽셀이 몇 mm인가
    const at: Vec3 = [hit!.point.x, hit!.point.y, hit!.point.z];
    const uv = on.chart.uv(at);
    const a = vp.toScreen(...at);
    const px = Math.max(...([[1, 0], [0, 1]] as const).map(([u, v]) => { const b = vp.toScreen(...on.chart.at([uv[0] + u, uv[1] + v])); return Math.hypot(a.x - b.x, a.y - b.y); }));
    if (!(px > 0) || pitch(on.size).some((x) => x && x * px < 16)) return null;
    return jointsNear(on, at, 14 / px, on.size.joint * px > 8);
  }
  /** 표면 무늬가 있는 재료를 쓰는 요소들 */
  private patterned(ids: readonly GlobalId[]): GlobalId[] {
    const q = this.store.query();
    return ids.filter((id) => {
      const el = q.get(id, 'element');
      return !!el && elementParts(el, this.registry, q).some((p) => p.material && q.get(p.material, 'material')?.surface);
    });
  }
  private startJoints(): void {
    if (this.sketch || this.inPlace) return;
    this.endOp();
    this.setSelection([]);
    const mv = this.modelView;
    this.jointsAt = this.store.doc;
    this.op = new JointTool({
      vp: this.viewport,
      toast: (m) => this.toast(m),
      meshes: () => mv.visibleMeshes(),
      blockers: () => this.under.solidMeshes(),
      pattern: (m, i) => this.patternOf(m, i),
      anchors: (id) => this.store.query().get(id, 'element')?.surfaceAnchors,
      exactPoints: (m) => mv.edgesOf(m.userData.id as GlobalId).flatMap((e) => [...e.pts]),
      arc: (m) => (m.userData.dress as SurfaceDress | undefined)?.arc,
      onArc: (m, p, n) => this.onArcSide(m.userData.id as GlobalId, p, n),
      preview: (ids, a) => mv.previewSurface(ids, a && ((id) => [a, ...(this.store.query().get(id, 'element')?.surfaceAnchors ?? [])])),
      apply: (ids, normal, at) => void this.run({ command: 'surface.align', args: { ids, ...(normal ? { normal } : {}), at } }),
      cancel: () => (this.endOp(), this.refresh()),
      changed: () => this.refresh(),
    });
    this.refresh();
    for (let e: HTMLElement | null = this.props; e; e = e.parentElement) e.scrollTop = 0; // 단추가 속성창 아래에 있어, 도구의 옵션이 보이게 위로
  }
  private jointsAt: ModelDoc | null = null;
  /** 속성창의 줄: 표면 무늬가 있는 요소를 골랐을 때 */
  private surfaceRows(): HTMLElement[] {
    if (this.op || this.sketch || this.inPlace || !this.selection.length) return [];
    const ids = this.patterned(this.selection);
    if (!ids.length) return [];
    const align = h('button', { class: 'pbtn', text: t('op.joints'), title: t('op.joints.title'), 'data-testid': 'prop-joints' });
    align.addEventListener('click', () => this.startJoints());
    const reset = h('button', { class: 'pbtn', text: t('op.joints.reset'), 'data-testid': 'prop-joints-reset' });
    reset.disabled = !ids.some((id) => this.store.query().get(id, 'element')?.surfaceAnchors);
    reset.addEventListener('click', () => this.run({ command: 'surface.align', args: { ids, at: null } }));
    return [h('h3', { text: t('props.surface') }), h('div', { class: 'joint-row' }, align, ' ', reset)];
  }

  /** 와이어프레임 켜고 끄기: 뷰마다 저장 */
  private toggleWire(): void {
    const v = this.activeView();
    if (v) this.run({ command: 'view.edit', args: { viewId: v.id, wireframe: !v.wireframe } });
  }

  /** 모서리 선 켜고 끄기: 뷰마다 저장 */
  private toggleEdges(): void {
    const v = this.activeView();
    if (v?.wireframe) return this.toast(t('msg.wire.on'));
    if (v) this.run({ command: 'view.edit', args: { viewId: v.id, hideEdges: !v.hideEdges } });
  }

  // ───────── 작업 기준면의 그리드 (결정사항 2026-12-29 (15)) ─────────
  private grid: GridSettings = GRID_DEFAULT;
  private gridLevel = 0;
  /** 평면도·단면도·입면도면 화면과 나란한 면 */
  private flatFrame(): Frame | null {
    if (this.activeView()?.viewType === 'plan') return planeFrame({ z: this.gridLevel });
    const s = this.sideFrame();
    return s && { o: [0, 0, 0], u: [s.u[0], s.u[1], 0], v: [0, 0, 1], w: [-s.look[0], -s.look[1], 0] };
  }
  /** 그리드를 지금 그리는 면에: 스케치의 작업면 > 레벨 */
  private placeGrid(): void {
    const flat = this.flatFrame();
    const on = flat ? this.grid.on2d : this.grid.on3d;
    const ip = this.inPlace;
    const set = ip && !this.sketch && this.ipPlane ? ((f): Frame => ({ ...f, o: [f.o[0], f.o[1], f.o[2] + ip.setup.baseZ] }))(planeFrame(this.ipPlane.plane)) : null; // 정해 둔 작업면
    this.viewport.setGrid({ frame: this.space?.frame ?? flat ?? set ?? planeFrame({ z: this.gridLevel }), layer: !flat && (this.sketch || set) ? 'front' : 'paper' }, on, this.grid);
    this.viewBar.setGrid(on, this.grid);
  }
  private setGrid(next: GridSettings): void {
    this.grid = next;
    this.placeGrid();
    try {
      localStorage.setItem(GRID_KEY, JSON.stringify(next));
    } catch {
      // 이번에만
    }
  }

  private toggleReveal(): void {
    const v = this.activeView();
    if (!v) return;
    if (this.revealing.has(v.id)) this.revealing.delete(v.id);
    else if (v.hidden?.length) this.revealing.add(v.id);
    else return this.toast(t('msg.reveal.none'));
    this.refresh();
  }

  private unhideInView(): void {
    const v = this.activeView();
    const ids = this.picked.filter((id) => v?.hidden?.includes(id));
    if (!v || !ids.length) return this.toast(t('msg.unhide.select'));
    if (this.run({ command: 'view.edit', args: { viewId: v.id, unhide: ids } }).ok) this.toast(tf('msg.unhiddenInView', { n: ids.length }));
  }

  /** 열린 뷰의 구성 필터: 가려진 요소는 고른 것에서 뺀다 */
  private applyPartFilter(v: View | undefined): void {
    const off = this.hiddenHere();
    for (const id of off) if (!this.store.doc.entities[id]) off.delete(id); // 그사이 지운 것
    const kept = (v?.hidden ?? []).filter((id) => this.store.doc.entities[id]);
    if (v && !kept.length) this.revealing.delete(v.id);
    const revealing = !!v && this.revealing.has(v.id);
    const { picked } = this;
    this.viewBar.setHideLines(this.op?.op === 'hideLines', v?.hiddenLines?.length ?? 0);
    this.viewBar.sync(v, { temp: off.size, kept: kept.length, revealing, targets: picked.length > 0, keptTargets: revealing && picked.some((id) => kept.includes(id)) }, allParts(this.store.query()).map((p) => [p, partName(this.store.query(), p)] as const));
    this.vpHost.classList.toggle('temp-hidden', off.size > 0);
    this.vpHost.classList.toggle('reveal-hidden', revealing);
    const [hide, marked] = this.hiddenNow(v);
    this.modelView.setHidden(hide);
    this.modelView.setMarked(marked);
    this.modelView.setColored(isColored(v));
    this.modelView.setEdges(!v?.hideEdges || !!v.wireframe);
    this.modelView.setWire(!!v?.wireframe);
    this.inPlace?.setWire(!!v?.wireframe);
    this.sectionBox?.setFilled(!v?.wireframe);
    this.modelView.setHiddenLines(v?.hiddenLines ?? NO_LINES);
    if (this.op instanceof EdgePicker && this.op.op === 'hideLines' && this.linesAt !== this.store.doc) {
      this.linesAt = this.store.doc;
      this.op.sync();
    }
    if (this.op instanceof JointTool && this.jointsAt !== this.store.doc) {
      this.jointsAt = this.store.doc;
      this.op.sync();
    }
    this.sectionBox?.setOutlineShown(!(v?.viewType === '3d' && v.hideEdges && !v.wireframe)); // 도면의 잘린 선은 모서리 선과 따로다
    if (this.modelView.setFilter(v?.showParts ?? null, !!v?.dimOthers)) this.inPlace?.redraw();
    const hidden = this.selection.filter((id) => !this.modelView.isShown(id));
    if (!hidden.length) return;
    this.selection = this.selection.filter((id) => !hidden.includes(id));
    this.modelView.setSelected(this.selection);
    this.toast(tf('msg.partHidden', { n: hidden.length }));
  }

  /** 지금 뷰에서 새로 만드는 요소의 구성: 필터가 있으면 보이는 것으로 (그리자마자 사라지지 않게) */
  private newPart(): PartRole | undefined {
    const show = this.activeView()?.showParts;
    return !show || show.includes('none') ? undefined : show[0];
  }

  /** 단면도·입면도가 열려 있으면 그 면 */
  private sideFrame(): SideFrame | null {
    const v = this.activeView();
    return v?.viewType === 'section' ? sectionFrame(v.line) : v?.viewType === 'elevation' ? elevationFrame(v.angle) : null;
  }

  /** 레벨선의 왼쪽·오른쪽 끝: 단면도는 단면선, 입면도는 모델 폭 */
  private measureSide(frame: SideFrame | null): typeof this.sideRange {
    const v = this.activeView();
    if (!frame || !v) return null;
    if (v.viewType === 'section') return { from: v.line[0], to: v.line[1], frame };
    const box = this.modelBounds();
    const { u } = frame;
    const xs = [box.min.x, box.max.x].flatMap((x) => [box.min.y, box.max.y].map((y) => x * u[0] + y * u[1]));
    const [lo, hi] = [Math.min(...xs), Math.max(...xs)];
    return { from: [u[0] * lo, u[1] * lo], to: [u[0] * hi, u[1] * hi], frame };
  }

  /** 모델(편집 중인 인플레이스 포함) 범위. 비었으면 10 m × 10 m */
  private modelBounds(): THREE.Box3 {
    const box = this.modelView.bounds();
    const ip = this.inPlace?.resultMesh();
    if (ip) box.expandByObject(ip);
    for (const m of this.under.cutMeshes()) box.expandByObject(m); // 링크한 .obm도 건물이다
    return box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-5000, -5000, 0), new THREE.Vector3(5000, 5000, 3000)) : box;
  }

  /** 그림자를 만드는 것들의 범위 */
  private shadowBox(): THREE.Box3 {
    const box = this.modelView.bounds();
    const ip = this.inPlace?.resultMesh();
    if (ip) box.expandByObject(ip);
    for (const m of this.under.solidMeshes()) box.expandByObject(m);
    return box;
  }

  /** 단면도·입면도의 전체 보기 범위: 보이는 폭 × (모델 + 레벨) 높이 */
  private sideBounds(): THREE.Box3 | null {
    const v = this.activeView();
    const frame = this.sideFrame();
    const r = frame && this.measureSide(frame);
    if (!v || !r) return null;
    const m = this.modelBounds();
    const zs = [m.min.z, m.max.z, ...this.store.query().levels().map((l) => l.elevation)];
    return new THREE.Box3().setFromPoints([new THREE.Vector3(...r.from, Math.min(...zs)), new THREE.Vector3(...r.to, Math.max(...zs))]);
  }

  /** 속성창에 보일 뷰: 고른 단면선이 있으면 그 단면도, 아니면 열린 뷰 */
  private shownView(): View | undefined {
    return (this.sectionSel ? this.store.query().get(this.sectionSel, 'view') : undefined) ?? this.activeView();
  }

  private selectSection(id: GlobalId): void {
    if (this.selection.length) this.setSelection([]);
    this.sectionBox.select(false);
    this.refSel = this.underSel = this.dimSel = this.roomSel = null;
    this.sectionSel = id;
    this.dock.show('props');
    this.refresh();
  }

  private deleteView(id: GlobalId | null): void {
    if (!id) return;
    const name = this.store.query().get(id, 'view')?.name ?? '';
    if (this.run({ command: 'view.delete', args: { viewId: id } }).ok) this.toast(tf('msg.viewDeleted', { name }));
  }

  // ───────── 투시 뷰 ─────────
  /** 열린 뷰의 렌즈를 맞추고, 저장된 눈이나 볼 곳이 바뀌었으면 그리로 옮긴다. 둘러보던 중에 렌즈만 바꾸면 눈은 그대로 */
  private applyCamera(v: View | undefined): void {
    const c = v?.viewType === '3d' ? v.camera : undefined;
    this.viewport.setLens(c ? { lens: c.lens, upright: !!c.upright } : null);
    if (!v || !c) this.shownCam = null;
    else {
      const key = JSON.stringify([c.eye, c.target]);
      if (this.shownCam?.id !== v.id || this.shownCam.key !== key) {
        this.shownCam = { id: v.id, key };
        this.viewport.setEye(c.eye, c.target);
      }
    }
    this.syncCameraBar();
  }

  private syncCameraBar(): void {
    const v = this.activeView();
    const c = v?.viewType === '3d' && this.shownCam?.id === v.id ? v.camera : undefined;
    let moved = false;
    if (c) {
      const now = this.viewport.eyeTarget();
      moved = [...now.eye, ...now.target].some((x, i) => Math.abs(x - [...c.eye, ...c.target][i]!) > 1);
    }
    this.cameraBar.classList.toggle('show', moved);
  }

  /** 지금 시점을 열린 투시 뷰에 저장 */
  private saveCamera(): void {
    const v = this.activeView();
    if (v?.viewType !== '3d' || !v.camera) return;
    const at = this.viewport.eyeTarget();
    if (this.run({ command: 'view.edit', args: { viewId: v.id, camera: at } }).ok) this.toast(t('msg.cameraSaved'));
  }

  /** 보고 있는 3D 화면을 투시 뷰로 */
  private makeCamera(): void {
    const v = this.activeView();
    if (v?.viewType !== '3d' || v.camera) return;
    const r = this.run<{ viewId: GlobalId }>({ command: 'view.create', args: { viewType: '3d', camera: { ...this.viewport.eyeTarget(DEFAULT_LENS), lens: DEFAULT_LENS } } });
    if (!r.ok) return;
    this.openView(r.result.viewId);
    this.toast(tf('msg.viewMade', { name: this.store.query().get(r.result.viewId, 'view')!.name }));
  }

  /** 단면도·입면도·투시 뷰 만들기: 평면도나 3D 뷰에서 두 점 */
  startViewTool(kind: 'section' | 'elevation' | 'camera'): void {
    if (this.sketch || this.inPlace) return;
    if (this.sideFrame()) return this.toast(t('msg.viewToolPlan'));
    this.endOp();
    this.setSelection([]);
    const z = this.activeLevel()?.elevation ?? 0;
    let made: GlobalId | null = null;
    this.op = new TransformTool(
      {
        ...this.commonOpHost(),
        planeZ: () => z,
        snapPoints: () => [...this.elementSnapPoints(null), ...this.underlayPoints()].map((p) => [p[0]!, p[1]!, z] as const),
        axisEdges: () => [],
        preview: () => {},
        commit: (T) => {
          if (T.kind !== 'mirror') return false;
          const line: [Point2, Point2] = [T.a, T.b];
          const args = kind === 'section' ? { viewType: kind, line, depth: this.depthFor(line) } : kind === 'camera' ? { viewType: '3d', camera: { eye: [...T.a, z + EYE_HEIGHT], target: [...T.b, z + EYE_HEIGHT] } } : { viewType: kind, angle: lookAngle(line) };
          const r = this.run<{ viewId: GlobalId }>({ command: 'view.create', args });
          if (r.ok) made = r.result.viewId;
          return r.ok;
        },
        done: () => {
          this.endOp();
          if (!made) return;
          const name = this.store.query().get(made, 'view')!.name;
          // 평면도에서 만든 단면도는 기호를 고른 채로 두고, 그 밖에는 바로 연다
          if (kind === 'section' && this.activeView()?.viewType === 'plan') {
            this.selectSection(made);
            this.toast(tf('msg.sectionMade', { name }));
          } else {
            this.openView(made);
            this.toast(tf('msg.viewMade', { name }));
          }
        },
      },
      kind,
      this.opOptions,
    );
    this.refresh();
  }

  /** 새 단면도의 뷰 깊이: 바라보는 쪽의 모델 끝까지 + 500, 100 단위로 */
  private depthFor(line: readonly [Point2, Point2]): number {
    const { look } = sectionFrame(line);
    const b = this.modelView.bounds();
    if (b.isEmpty()) return 10_000;
    const far = Math.max(...[b.min.x, b.max.x].flatMap((x) => [b.min.y, b.max.y].map((y) => (x - line[0][0]) * look[0] + (y - line[0][1]) * look[1])));
    return Math.max(1000, Math.ceil(far / 100) * 100 + 500);
  }

  /** 단면 상자 클리핑을 요소·인플레이스에 걸고 잘린 면 채움을 다시 만든다 */
  // ───────── DWG·SKP 내보내기 (결정사항 2026-12-30 (2)) ─────────
  private openExport(): void {
    if (this.sketch || this.inPlace) return this.toast(t('export.finishFirst'));
    if (this.modelView.busy) return this.toast(t('export.waiting'));
    if (!this.modelView.shownItems().length && !this.under.cutMeshes().length && !(this.activeView()?.viewType === 'plan' && this.store.query().all('site')[0]?.boundary)) return this.toast(t('export.nothing'));
    const v = this.activeView();
    const project = shown(this.store.query().project().name);
    this.exportDialog.open(isDrawing(v) ? 'dwg2010' : 'skp', { dwg: v ? `${project} ${shown(v.name)}` : project, skp: project });
  }

  /** 열린 뷰에 보이는 것만 파일로 */
  private async exportFile(format: ExportFormat): Promise<{ bytes: Uint8Array; count: number }> {
    const q = this.store.query();
    const items = [...this.modelView.shownItems(), ...this.under.shownItems()];
    const v = this.activeView();
    if (format !== 'skp') {
      if (!isDrawing(v)) throw new Error('도면 뷰가 아님');
      const plane = (p: THREE.Plane) => ({ n: [p.normal.x, p.normal.y, p.normal.z] as const, c: p.constant });
      const sb = this.sectionBox;
      const d = viewDrawing({ view: v, q, registry: this.registry, items, cutLines: sb.enabled ? sb.cutLines : [], cutAreas: sb.enabled ? sb.cutAreas : [], planes: sb.enabled ? sb.planes.map(plane) : [], cut: sb.cutPlane && plane(sb.cutPlane), paintOf: (m, f) => { const l = this.under.material(m); return l ? { transparency: l.transparency, hatch: l.hatch } : this.modelView.paintOf(m, f); }, linked: { material: (k) => this.under.material(k), name: (id) => (q.get(id, 'underlay') ? `${t('drawing.layer.link')}-${q.get(id, 'underlay')!.name.replace(/\.obm$/i, '')}` : null) } });
      return { bytes: await writeDwg(d, format), count: d.entities.length };
    }
    const materialOf = (id: GlobalId | null, finish?: GlobalId): SkpMaterial | null => {
      const l = this.under.material(id);
      if (l) return { key: id!, name: l.name || t('drawing.layer.link'), color: `#${l.color.toString(16).padStart(6, '0')}`, opacity: 1 - l.transparency / 100 };
      const m = id ? q.get(id, 'material') : undefined;
      const color = surfaceColor(q, id, finish);
      if (!m || !color) return null;
      const f = finish ? q.get(finish, 'finish') : undefined;
      return { key: `${id}|${f ? finish : ''}`, name: [m.name, f?.name].filter((x) => !!x).map((x) => shown(x!)).join(' - '), color, opacity: 1 - (m.transparency ?? 0) / 100 };
    };
    const r = await writeSkp(
      items.map((it) => {
        const u = q.get(it.id, 'underlay');
        if (u) return { name: u.name, tag: t('drawing.layer.link'), z: 0, parts: it.cuts.map((c) => ({ pos: it.pos, index: null, start: c.start, count: c.count, material: materialOf(c.material), tag: u.name })) };
        const el = q.get(it.id, 'element')!;
        // 공기로 채운 자리는 자재가 아니다
        const roles = elementParts(el, this.registry, q);
        const role = (c: { material: GlobalId | null; finish?: GlobalId }) => shown(partName(q, (roles.find((p) => p.material === c.material && p.finish === c.finish) ?? roles[0])?.part ?? 'none'));
        return { name: shown(el.name), tag: kindName(el), z: it.z, parts: it.cuts.filter((c) => c.finish !== AIR && c.count).map((c) => ({ pos: it.pos, index: it.index, start: c.start, count: c.count, material: materialOf(c.material, c.finish), tag: role(c) })) };
      }),
    );
    return { bytes: r.bytes, count: r.faces };
  }

  private updateSectionCaps(): void {
    const sb = this.sectionBox;
    const planes = sb.enabled ? sb.planes : null;
    this.modelView.setClipping(planes);
    this.inPlace?.setClipping(planes);
    const ipMesh = this.inPlace?.resultMesh();
    const extra = ipMesh ? [ipMesh] : [];
    const q = this.store.query();
    const scale = this.hatchScale();
    sb.rebuildCaps([...this.modelView.visibleMeshes(), ...this.under.cutBodies(), ...extra], () => [...this.modelView.drawnMeshes(), ...this.under.cutMeshes(), ...(this.inPlace?.capMeshes() ?? [])], (id) => (id && (q.get(id, 'material') ? q.get(id, 'material')!.cutWeight : this.under.material(id)?.weight)) || NO_MATERIAL_WEIGHT, scale === null ? null : { scale, of: (id) => (this.under.material(id) ?? this.modelView.paintOf(id)).hatch });
  }
  /** 열린 도면 뷰에서 해치를 그릴 축척. 그리지 않으면 null */
  private hatchAt: number | null = null;
  private hatchScale(): number | null {
    const v = this.activeView();
    return isDrawing(v) && !v.hideHatch ? viewScale(v) : null;
  }

  private deleteForm(): void {
    if (this.inPlace?.deleteSelected()) {
      this.toast(t('msg.formDeleted'));
      this.refresh();
    }
  }

  /** 익스플로드(XP): 고른 벽·바닥을 구조·마감 덩어리로 나누고 조각들을 고른다 */
  private explodeSelected(): void {
    if (this.sketch || this.inPlace) return;
    const ids = this.selection.filter((id) => canExplode(this.store.query().get(id, 'element')));
    const families = ids.filter((id) => ((el) => isFamily(el) && !isFloorFamily(el))(this.store.query().get(id, 'element'))).length; // 계단·가구는 나중에 고치려고 나누는 것이라 알리지 않는다
    if (!ids.length) return this.toast(t('op.explode.select'));
    this.endOp();
    const r = this.run<{ elementIds: GlobalId[] }>({ command: 'elements.explode', args: { ids } });
    if (!r.ok) return;
    this.setSelection(r.result.elementIds);
    const done = tf('op.explode.done', { n: r.result.elementIds.length });
    if (families) this.toast(`${done}. ${t('op.explode.familyWarning')}`, 8000);
    else this.toast(done);
  }

  deleteSelected(): void {
    if (!this.sketch && !this.inPlace && this.floorGrips.removePicked()) return;
    if (!this.selection.length) return;
    const r = this.run({ command: 'elements.delete', args: { ids: this.selection } });
    if (r.ok) {
      this.select(null);
      this.toast(t('msg.deleted'));
    }
  }

  /** [선택]: 쓰던 도구를 끝낸다. 쓰던 것이 없으면 고른 것을 모두 놓는다 */
  selectMode(): void {
    if (this.op) return this.inPlace ? this.endFormOp() : this.endOp();
    this.sectionBox.select(false);
    this.floorEditing = null;
    this.inPlace?.select(null);
    if (this.inPlace) return this.refresh();
    this.select(null);
  }

  toggleRefSnap(): void {
    this.refSnap = !this.refSnap;
    this.op?.redraw();
    this.refresh();
    this.toast(t(this.refSnap ? 'msg.refSnapOn' : 'msg.refSnapOff'));
  }

  toggleOrtho(): void {
    this.ortho = !this.ortho;
    this.refresh();
    this.toast(t(this.ortho ? 'msg.orthoOn' : 'msg.orthoOff'));
  }

  private bindCanvas(): void {
    const c = this.viewport.canvas;
    // 도구들이 받기 전에 먼저 마우스 자리를 적어 둔다
    for (const ev of ['pointermove', 'pointerdown'] as const) this.vpHost.addEventListener(ev, (e) => (this.mouse = this.viewport.local(e)), { capture: true });
    c.addEventListener('pointerdown', (e) => {
      if (this.measure.on && e.button !== 1) return e.button === 2 ? this.measure.back() : this.measure.pointerDown(e);
      if (this.sunHours.on && e.button !== 1) return e.button === 0 ? this.sunHours.pointerDown(e) : undefined;
      if (e.button === 2) {
        // 우클릭: 이동·복사·대칭 중이면 그 단계 취소, 스케치면 그리던 선 끝내기 (레빗처럼 그린 선은 남음)
        if (this.op) return this.op.cancelStep();
        if (this.sketch?.rightClick()) return;
        if (this.cutMode) return this.setCutMode(null);
        return this.openMenu(e);
      }
      if (e.button !== 0) return;
      this.numInput.close();
      if (this.op) return this.op.pointerDown(e);
      if (this.sketch) return this.sketch.pointerDown(e);
      // 단면 상자 테두리 위면 상자를 고른다 (요소보다 먼저 — 테두리는 가늘어서)
      if (this.sectionBox.hitTest(e)) {
        this.boxGrips.noteCanvasDown(e);
        this.inPlace?.select(null);
        if (this.selection.length) this.setSelection([]);
        this.sectionBox.select(true);
        this.refresh();
        return;
      }
      this.sectionBox.select(false);
      this.sectionSel = this.refSel = this.underSel = this.dimSel = this.roomSel = null;
      if (this.inPlace) {
        // 인플레이스 편집: 형상 고르기 (고른 형상에 그립)
        if (this.cutMode) return this.pickCut(e);
        this.grips.noteCanvasDown(e);
        const ip = this.inPlace;
        const hit = ip.pick(e);
        this.boxFrom = ip.picked;
        if (!(e.ctrlKey || e.metaKey)) ip.select(hit);
        else if (hit) ip.select(ip.picked.includes(hit) ? ip.picked.filter((id) => id !== hit) : [...ip.picked, hit]); // Ctrl+클릭 = 더하기/빼기
        this.refresh();
        this.box.begin(e);
        c.setPointerCapture(e.pointerId);
        return;
      }
      this.grips.noteCanvasDown(e);
      const hit = this.modelView.pick(e);
      const additive = e.ctrlKey || e.metaKey;
      if (hit) {
        // Ctrl+클릭 = 더하기/빼기
        this.boxFrom = this.selection;
        if (additive) this.setSelection(this.selection.includes(hit) ? this.selection.filter((id) => id !== hit) : [...this.selection, hit]);
        else this.select(hit);
        // 요소 위에서 끌어도 박스 선택 (바닥이 깔린 평면도에서도)
        this.box.begin(e);
        c.setPointerCapture(e.pointerId);
        return;
      }
      if (!additive) this.select(null);
      this.boxFrom = this.selection;
      this.box.begin(e); // 빈 곳에서 끌면 박스 선택
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      if (this.viewport.navigating) {
        this.sketch?.redraw();
        return;
      }
      if (this.measure.on) return this.measure.pointerMove(e);
      if (this.sunHours.on) return this.sunHours.pointerMove(e);
      if (this.op) {
        this.op.pointerMove(e);
        const hp = (this.space?.vp ?? this.viewport).planePoint(e, this.opPlaneZ());
        this.xyEl.textContent = hp ? `X ${fmt(hp.x)}   Y ${fmt(hp.y)}` : 'X —   Y —';
        return;
      }
      if (this.box.active) return this.box.move(e);
      if (this.sketch) {
        this.sketch.pointerMove(e);
        const p = this.sketch.cursorXY(e);
        this.xyEl.textContent = p ? `X ${fmt(p[0])}   Y ${fmt(p[1])}` : 'X —   Y —';
        return;
      }
      const hp = this.viewport.planePoint(e, 0);
      // 단면도·입면도에서는 높이
      if (this.sideFrame()) this.xyEl.textContent = `Z ${fmt(this.viewport.ray(e).origin.z)}`;
      else this.xyEl.textContent = hp ? `X ${fmt(hp.x)}   Y ${fmt(hp.y)}` : 'X —   Y —';
      // 단면 상자 테두리 사전 강조
      if (!this.boxGrips.dragging && !this.grips.dragging) {
        this.sectionBox.hover(e);
        c.style.cursor = this.sectionBox.hovered ? 'pointer' : '';
      }
    });
    c.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      if (this.box.active) return this.boxSelectElements(e);
      if (!this.op) this.sketch?.pointerUp(e);
    });
    c.addEventListener('pointerleave', () => this.sketch?.pointerLeave());
    c.addEventListener('dblclick', (e) => {
      if (this.measure.on || this.sunHours.on || this.sketch || this.op || this.cutMode || e.button !== 0) return;
      if (this.inPlace) {
        const f = this.inPlace.form(this.inPlace.pick(e));
        if (f) this.editForm(f);
        return;
      }
      const id = this.modelView.pick(e);
      if (id) this.enterSketch(id);
    });
    c.addEventListener('wheel', () => (this.sketch?.redraw(), this.op?.redraw()), { passive: true });
    this.viewport.onCamera(() => {
      this.followView();
      this.sketch?.redraw();
      this.op?.redraw();
    });
  }

  private onKey(e: KeyboardEvent): void {
    if (this.region.armed && e.key === 'Escape') return this.region.disarm();
    if (this.measure.on && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName ?? '') && this.measure.keyDown(e)) return;
    if (this.sunHours.on && e.key === 'Escape') return this.sunHours.toggle(false);
    if (this.grips.dragging && e.key === 'Escape') {
      this.grips.cancel();
      this.toast(t('grip.cancelled'));
      return;
    }
    if (this.wallGrips.dragging && e.key === 'Escape') return void this.wallGrips.cancel();
    if (this.floorGrips.dragging && e.key === 'Escape') return void this.floorGrips.cancel();
    // 저장·열기는 입력창 안에서도 (브라우저의 페이지 저장·열기를 막음)
    if ((e.ctrlKey || e.metaKey) && !e.altKey && ['s', 'o'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      if (this.ifcDialog.isOpen || this.exportDialog.isOpen || e.repeat) return;
      if (e.key.toLowerCase() === 'o') return void this.openFile();
      return void this.saveFile(e.shiftKey);
    }
    const tag = (document.activeElement as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || this.ifcDialog.isOpen || this.exportDialog.isOpen || this.linkDialog.isOpen || this.splitDialog.isOpen || this.areaDialog.isOpen) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'F8') {
      e.preventDefault();
      return this.toggleOrtho();
    }
    if ((this.op?.op === 'workPlane' || this.op?.op === 'pickFace') && e.key === 'Enter') {
      e.preventDefault();
      return this.useLevelPlane();
    }
    if (this.op && this.op.keyDown(e)) {
      e.preventDefault();
      return;
    }
    // 투시 뷰에서 걷기
    if (!mod && !e.altKey && this.viewport.walkKey(e.key, true, e.shiftKey)) {
      e.preventDefault();
      return;
    }
    if (this.sketch) {
      if (this.sketch.keyDown(e)) {
        e.preventDefault();
        return;
      }
    } else if (this.inPlace) {
      const ip = this.inPlace;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        this.endFormOp();
        return void (ip.undo() && this.refresh());
      }
      if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        this.endFormOp();
        return void (ip.redo() && this.refresh());
      }
      if (e.key === 'Delete' || e.key === 'Backspace') return this.endFormOp(), this.deleteForm();
      if (e.key === 'Escape') {
        if (this.cutMode) return this.setCutMode(null);
        ip.select(null);
        this.sectionBox.select(false);
        return this.refresh();
      }
    } else {
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        return this.undo();
      }
      if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        return this.redo();
      }
      if (e.key === ' ' && this.selectedWalls().length && this.selection.length) {
        e.preventDefault();
        return this.wallActions.flip([...this.selection]);
      }
      const opening = this.selected ? this.store.query().get(this.selected, 'element') : undefined;
      if (e.key === ' ' && isFamily(opening)) {
        e.preventDefault();
        if (isFloorFamily(opening)) return this.openingActions.editComponent(opening.id, { angle: (opening.recipe.angle ?? 0) + 90 });
        const { handFlipped: hand, faceFlipped: face } = opening.recipe;
        return this.openingActions.edit(opening.id, { handFlipped: !hand, ...(hand ? { faceFlipped: !face } : {}) });
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.underSel) return this.deleteUnderlay();
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.dimSel) return this.dimActions.remove(this.dimSel);
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.roomSel && this.roomSel !== PROPOSALS) return this.roomActions.remove(this.roomSel);
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.refSel) return this.deleteRef();
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.sectionSel) return this.deleteView(this.sectionSel);
      if (e.key === 'Delete' || e.key === 'Backspace') return this.deleteSelected();
      if (e.key === 'Escape') {
        if (this.notes.dragging) return this.notes.cancel();
        if (this.dims.dragging) return this.dims.cancel();
        if (this.roomLayer.dragging) return this.roomLayer.cancel();
        if (this.floorGrips.clearPick()) return; // 고른 높이 점부터 놓는다
        this.sectionBox.select(false);
        return this.select(null);
      }
    }
    if (!mod && /^[a-zA-Z]$/.test(e.key)) {
      const now = performance.now();
      if (now - this.keyTime > 900) this.keyBuf = '';
      this.keyTime = now;
      this.keyBuf = (this.keyBuf + e.key.toUpperCase()).slice(-2);
      const cmd = KEY_COMMANDS[this.keyBuf];
      if (!cmd) return;
      this.noteTool(cmd);
      if (cmd === 'fit') this.viewport.fit();
      else if (cmd === 'tool-modify' && !this.sketch) this.selectMode();
      else if (cmd === 'extrude' && !this.sketch && this.inPlace) this.endFormOp(), this.startForm('extrude', false);
      else if (cmd === 'wall') this.startWall();
      else if (cmd === 'floor') this.startFloor();
      else if (cmd === 'ceiling') this.startCeiling();
      else if (cmd === 'window' || cmd === 'door' || cmd === 'opening') this.startOpening(cmd);
      else if (cmd === 'component') this.startComponent();
      else if (cmd === 'inPlace' && !this.sketch && !this.inPlace) this.enterInPlace();
      else if (cmd === 'sectionBox') this.toggleSectionBox();
      else if (cmd === 'refPlane') this.startRefPlane();
      else if (cmd === 'dimension') this.startDimension();
      else if (cmd === 'room') this.startRoom();
      else if (cmd === 'link' && !this.sketch && !this.inPlace) void this.linkFile();
      else if (cmd === 'explode') this.explodeSelected();
      else if (cmd === 'hide' || cmd === 'isolate') this.hideSelected(cmd === 'isolate');
      else if (cmd === 'endTemp') this.endTemp();
      else if (cmd === 'hideInView') this.hideInView();
      else if (cmd === 'unhideInView') this.unhideInView();
      else if (cmd === 'reveal') this.toggleReveal();
      else if (cmd === 'askRegion') this.region.toggle();
      else if (cmd === 'measure') this.toggleMeasure();
      else if (cmd === 'sunHours') this.toggleSunHours();
      else if (cmd === 'site') this.toggleSite();
      else if (cmd === 'thinLines') this.setThinLines(!this.thinLines);
      else if (cmd === 'shadows') this.toggleShade();
      else if (cmd === 'edges') this.toggleEdges();
      else if (cmd === 'wireframe') this.toggleWire();
      else if (cmd === 'hideLines') this.toggleHideLines();
      else if (cmd === 'pin' || cmd === 'unpin') this.pinUnderlay(cmd === 'pin');
      else if (this.drawingWall && !DRAW_TOOLS.includes(cmd.slice(5) as SketchTool)) {
        if (cmd === 'tool-modify') this.finishSketch();
        else return;
      } else if (this.sketch && this.formJob?.kind === 'path' && (PATH_HIDDEN.includes(cmd) || PATH_HIDDEN.includes(`sk-${cmd}`))) {
        this.toast(t('msg.notInPath'));
      } else if (cmd.startsWith('tool-') && this.sketch) {
        this.endOp();
        this.sketch.setTool(cmd.slice(5) as SketchTool);
      } else if (cmd.startsWith('op-')) this.startOp(cmd.slice(3) as TransformOp);
      else return;
      this.keyBuf = '';
    }
  }
}

const NO_LINES: readonly HiddenLine[] = [];

const sketchLoops = (p: Profile) => [profileToSketch(p), ...(p.holes ?? []).map(profileToSketch)];

/** 벽 검증 오류의 알림 문구 */
/** 평면도에서 그 층의 바닥은 뷰 깊이보다 이만큼 낮아도 보인다 (레빗과 같은 4피트) */
const FLOOR_VIEW_DEPTH = 1220;
const WALL_ERRORS: Record<string, TermKey> = { 'wall.radius': 'msg.wallRadius', 'wall.height': 'msg.wallHeight', 'wall.line': 'msg.wallShort', 'floor.thin': 'msg.floorThin', 'floor.fold': 'msg.floorFold', 'wall.profile': 'msg.wallProfileBad', 'wall.profileArc': 'msg.wallProfileArc' };

/** 스윕 경로에서 안 쓰는 스케치 버튼: 경로는 이어진 선 하나라 닫힌 도형과 변형 도구가 필요 없다 (단축키도 막는다) */
const PATH_HIDDEN = ['tool-rect', 'tool-arcCenter', 'tool-arcTangent', 'tool-circle', 'tool-polygon', 'tool-offset', 'tool-split', 'sk-op-move', 'sk-op-copy', 'sk-op-rotate', 'sk-op-scale', 'sk-op-mirrorPick', 'sk-op-mirrorDraw'];
/** 벽 그리기에서 안 쓰는 스케치 버튼 */
/** 높이 제한에서 빼는 구분: 건물이 아닌 것 */
const NOT_BUILDING: readonly PartRole[] = ['site', 'entourage', 'furniture'];
function trianglesOf(m: THREE.Mesh): Float64Array {
  const pos = m.geometry.getAttribute('position');
  const index = m.geometry.getIndex();
  const n = index?.count ?? pos.count;
  const out = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const k = index ? index.getX(i) : i;
    out[i * 3] = pos.getX(k) + m.position.x;
    out[i * 3 + 1] = pos.getY(k) + m.position.y;
    out[i * 3 + 2] = pos.getZ(k) + m.position.z;
  }
  return out;
}
const WALL_HIDDEN = ['tool-modify', 'tool-axis', 'sk-plane', 'sk-pickEdges', 'sk-path3d', 'tool-offset', 'tool-fillet', 'tool-trim', 'tool-split', 'sk-op-move', 'sk-op-copy', 'sk-op-rotate', 'sk-op-scale', 'sk-op-mirrorPick', 'sk-op-mirrorDraw', 'sk-clear', 'cancel'];

/** 벽의 레이어마다 화면 형상 */
const bandShapes = (w: WallPlan, z: number, height: number): ExtrusionShape[] => (wallBands(w) ?? []).map((b) => ({ loop: profileToLoop(b.profile), holes: [], baseZ: z, height }));

const OP_DONE: Record<TransformOp, 'op.move' | 'op.copy' | 'op.mirror' | 'op.rotate' | 'op.scale' | 'op.workPlane' | 'op.section' | 'op.elevation' | 'op.camera' | 'op.refPlane' | 'op.calibrate' | 'op.floorSlope' | 'op.floorFold' | 'op.floorPoint' | 'op.ceiling'> = { ceiling: 'op.ceiling', floorSlope: 'op.floorSlope', floorFold: 'op.floorFold', floorPoint: 'op.floorPoint', calibrate: 'op.calibrate', refPlane: 'op.refPlane', section: 'op.section', elevation: 'op.elevation', camera: 'op.camera', rotate: 'op.rotate', scale: 'op.scale', workPlane: 'op.workPlane', move: 'op.move', copy: 'op.copy', mirrorPick: 'op.mirror', mirrorDraw: 'op.mirror' };

/** 망가진 초안이면 빈 목록 */
const linkedFilesSafe = (doc: ModelDoc): string[] => (doc?.entities ? linkedFiles(doc) : []);

const LEVEL_FRAME: Frame = { o: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], w: [0, 0, 1] };
/** 수평 모서리 → 평면의 선 선택 후보 */
const flatEdges = (edges: readonly ModelEdge[]): PickEdge[] =>
  edges.flatMap((e) => {
    const z = e.pts[0]![2];
    const seg = e.pts.every((p) => Math.abs(p[2] - z) < 0.02) ? edgeOnPlane(e, LEVEL_FRAME) : null;
    return seg ? [{ seg, zs: [z] }] : [];
  });

const kernelInfo = (rs: readonly PartResult[]): KernelInfo => ({
  volume: rs.reduce((n, r) => n + r.result.volume, 0),
  solids: rs.reduce((n, r) => n + r.result.solids, 0),
  parts: rs.map((r) => ({ part: r.part, material: r.material, ...(r.finish ? { finish: r.finish } : {}), volume: r.result.volume })),
});

/** 커널을 거치지 않는 요소(익스트루전 하나)의 체적. 커널 요소면 null */
function simpleSolid(el: Element, registry: ParameterRegistry, q: ModelQuery): KernelInfo | null {
  if (needsKernel(el)) return null;
  const parts = elementParts(el, registry, q).filter((p) => p.finish !== AIR).map((p) => ({
    part: p.part,
    material: p.material,
    ...(p.finish ? { finish: p.finish } : {}),
    volume: p.forms.reduce((n, f) => n + simpleVolume(f), 0),
  }));
  return { volume: parts.reduce((n, p) => n + p.volume, 0), solids: 1, parts };
}

/** 복구 목록의 설명: "요소 12개 · 모델 인플레이스 편집 중(형상 5개)" */
const THIN_KEY = 'openbim-kr.thinLines';
const GRID_KEY = 'openbim-kr.grid';
function rememberedGrid(): GridSettings {
  try {
    return gridSettings(JSON.parse(localStorage.getItem(GRID_KEY) ?? 'null'));
  } catch {
    return GRID_DEFAULT;
  }
}
/** 브라우저에 켜 둔 보기 설정 */
function remembered(key: string): boolean {
  try {
    return !!localStorage.getItem(key);
  } catch {
    return false;
  }
}

function draftDetail(d: Draft<EditDraft>): string {
  // 확인하기 전의 데이터다. 깨진 초안 하나 때문에 목록이 안 뜨면 안 된다
  const n = Object.values(d.doc?.entities ?? {}).filter((x) => x?.kind === 'element').length;
  const out = [tf('recover.elements', { n })];
  if (d.edit?.inPlace) out.push(tf('recover.inPlace', { n: d.edit.inPlace.forms?.length ?? 0 }));
  if (d.edit?.path3d) out.push(t('recover.path3d'));
  else if (d.edit?.sketch) out.push(t('recover.sketch'));
  return out.join(' · ');
}

/** 모델에서의 이동: 수평 변환 + 높이 */
interface ModelMove {
  readonly T: PlaneTransform;
  readonly dz: number;
}
/** 화면 기준 이동 → 모델의 수평 이동 + 높이 */
function toModel(frame: Frame | null, T: PlaneTransform): ModelMove {
  if (!frame || T.kind !== 'move') return { T, dz: 0 };
  const [x, y, z] = dirToWorld(frame, T.d);
  return { T: { kind: 'move', d: [roundInput(x), roundInput(y)] }, dz: roundInput(z) };
}
/** 절대 좌표 → 작업면 좌표 + 면에서 떨어진 높이 */
const inFrame = (frame: Frame | null, pts: readonly Vec3[]): readonly Vec3[] =>
  frame ? pts.map((p): Vec3 => [...toLocal(frame, p), dot3(p, frame.w) - dot3(frame.o, frame.w)]) : pts;
/** 높이의 변환 */
const movedZ = (z: number, { T, dz }: ModelMove): number => (T.kind === 'scale' ? (T.z ?? 0) + (z - (T.z ?? 0)) * T.k : z + dz);
const movedShape = (s: ExtrusionShape, m: ModelMove): ExtrusionShape => ({ ...s, baseZ: movedZ(s.baseZ, m), ...(m.T.kind === 'scale' ? { height: s.height * m.T.k } : {}), loop: transformLoop(s.loop, m.T), holes: s.holes.map((h) => transformLoop(h, m.T)) });
function movedSegments(p: Float32Array, m: ModelMove): Float32Array {
  const out = p.slice();
  for (let i = 0; i < p.length; i += 3) {
    [out[i], out[i + 1]] = transformPoint([p[i]!, p[i + 1]!], m.T) as [number, number];
    out[i + 2] = movedZ(p[i + 2]!, m);
  }
  return out;
}

/** 3D 요소 변환 명령 */
function elementCommand(ids: GlobalId[], T: PlaneTransform, dz: number, copies: number, op: TransformOp, detach: boolean): CommandCall {
  if (T.kind === 'mirror') return { command: 'elements.mirror', args: { ids, axis: [T.a, T.b], copy: copies > 0 } };
  if (T.kind === 'scale') return { command: 'elements.scale', args: { ids, center: T.c, factor: T.k, ...(T.z === undefined ? {} : { z: T.z }) } };
  if (T.kind === 'rotate') return { command: 'elements.rotate', args: { ids, center: T.c, angle: T.angle, copy: copies > 0 } };
  return { command: op === 'copy' ? 'elements.copy' : 'elements.move', args: { ids, delta: dz ? [T.d[0], T.d[1], dz] : T.d, ...(op === 'move' && detach ? { detach } : {}) } };
}
