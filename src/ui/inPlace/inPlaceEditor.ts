// 모델 인플레이스 편집 모드 (레빗 "모델 인플레이스" / "내부 편집").
//
// - 모드 안에서 솔리드·보이드 익스트루전·회전·스윕을 더하고, 고르고, 시작·끝을 바꾸고, 지우고, 스케치를 고친다.
//   이 조작은 모델을 바꾸지 않고 편집 세션(자체 실행 취소)만 바꾼다.
// - [모델 완료] 때 명령을 1회 실행한다(새로 만들면 inPlace.create, 고치면 inPlace.edit).
// - 화면: 솔리드 합치기 − 보이드 빼기 결과(형상 커널, 비동기) + 보이드는 주황 반투명으로 따로 보인다(레빗처럼).
import * as THREE from 'three';
import type { CommandExecutor } from '../../commands/executor';
import { CommandError, type CommandResult } from '../../commands/types';
import { cleanUncut, checkEndProfile, checkPlane, checkRevolve, formSpan, isExtrusionForm, partJobs, raiseForm, solidForm, transformForm, type PartBase } from '../../model/forms';
import type { ModelEdge } from '../../geometry/modelEdges';
import { path3dPolyline } from '../../geometry/path3d';
import { pathLoop, planeFrame, toWorld, type Vec3 } from '../../geometry/workPlane';
import { checkProfile, expandLoop, loopToProfile, profileToLoop, profileToSketch, splineOf, tessellateChain, tessellateLoop, xy, type Loop, type LoopVertex, type PlaneTransform, type ProfileRing } from '../../model/profile';
import { roundTo } from '../format';
import { jobKey, type GeometryKernel, type SolidResult } from '../../geometry/kernel';
import type { InPlaceFormInput } from '../../model/factory';
import type { GlobalId } from '../../model/globalId';
import { newGlobalId } from '../../model/globalId';
import type { ExtrusionForm, InPlaceForm, PartRole, PlaneExtrusionForm, Point2, Profile, RevolveForm, MeshForm, Sweep3DForm, SweepForm } from '../../model/types';
import { SketchSession } from '../tools/sketchSession';
import { capParts, EDGE_COLOR, outlineOf, type PaintOf } from '../batchDraw';
import type { GripTarget } from '../grips';
import { formShape, kernelGeometry, paintMesh, resultMesh, type CutRange, type ExtrusionShape } from '../modelView';
import type { Viewport } from '../viewport';
import { t } from '../../i18n';

/** 편집 중인 형상 (저장 형식과 같음) */
export type DraftForm = InPlaceForm;

export interface InPlaceSetup {
  readonly levelId: GlobalId;
  readonly levelName: string;
  /** 요소 기준면 절대 Z (레벨 + 기준 간격띄우기) */
  readonly baseZ: number;
  readonly baseOffset: number;
  /** 고치는 요소의 구성 (새 요소면 완료할 때 host.newPart) */
  readonly part?: PartRole;
  /** 고치는 요소에 직접 정한 재료 */
  readonly material?: GlobalId | null;
  readonly finish?: GlobalId | null;
  /** 기존 요소를 고치면 그 요소 */
  readonly editing?: { readonly id: GlobalId; readonly name: string; readonly forms: readonly InPlaceForm[] };
}

export interface InPlaceHost {
  readonly vp: Viewport;
  readonly kernel: GeometryKernel;
  /** 구성 필터에 보이는가 */
  shows(part: PartRole): boolean;
  defaultMaterial(part: PartRole): GlobalId | null;
  /** 재료와 마감색 → 열린 뷰에서의 색과 투명도 */
  readonly paintOf: PaintOf;
  /** 지금 뷰에서 새로 만드는 것의 구성 (필터가 없으면 undefined = 구분없음) */
  newPart(): PartRole | undefined;
  changed(): void;
}

const VOID_COLOR = 0xe8731a;
const SEL_COLOR = 0x1f6fd1;

const profileInput = (p: Profile) => {
  const ring = (r: ProfileRing) => ({ profile: [...r.outer], ...(r.arcs ? { arcs: [...r.arcs] } : {}), ...(r.splines ? { splines: [...r.splines] } : {}) });
  return { ...ring(p), ...(p.holes ? { holes: p.holes.map(ring) } : {}) };
};
const endInput = (f: SweepForm | Sweep3DForm) => (f.endProfile ? { endProfile: profileInput(f.endProfile) } : {});

const meshInput = (f: MeshForm): InPlaceFormInput => ({ id: f.id, kind: 'mesh', points: f.points, triangles: f.triangles, ...(f.part ? { part: f.part } : {}), ...(f.material ? { material: f.material } : {}), ...(f.finish ? { finish: f.finish } : {}) });
export const formToInput = (f: DraftForm): InPlaceFormInput => f.kind === 'mesh' ? meshInput(f) : ({
  id: f.id,
  ...(f.void ? { void: true } : {}),
  ...(f.uncut ? { uncut: [...f.uncut] } : {}),
  ...(f.part ? { part: f.part } : {}),
  ...(f.material ? { material: f.material } : {}),
  ...(f.finish ? { finish: f.finish } : {}),
  ...profileInput(f.profile),
  ...(f.kind === 'extrude'
    ? { kind: 'extrude', plane: f.plane, start: f.start, end: f.end }
    : f.kind === 'revolve'
    ? { kind: 'revolve', plane: f.plane, axis: f.axis, startAngle: f.startAngle, endAngle: f.endAngle }
    : f.kind === 'sweep'
      ? { kind: 'sweep', plane: f.plane, path: f.path, ...endInput(f) }
      : f.kind === 'sweep3d'
        ? { kind: 'sweep3d', path: f.path, ...endInput(f) }
        : { start: f.start, end: f.end }),
});

/** 새 형상 (id 없이) */
export type NewForm = Omit<ExtrusionForm, 'id'> | Omit<PlaneExtrusionForm, 'id'> | Omit<RevolveForm, 'id'> | Omit<SweepForm, 'id'> | Omit<Sweep3DForm, 'id'>;
/** 속성창에서 바꾸는 값 */
export interface FormChange {
  start?: number;
  end?: number;
  startAngle?: number;
  endAngle?: number;
  /** 수평 작업면 높이 */
  planeZ?: number;
  void?: boolean;
  /** null = 따로 정하지 않음 (솔리드는 요소를 따르고, 보이드는 모두 자름) */
  part?: PartRole | null;
  /** null = 자동 (구분의 기본 재료나 요소의 재료) */
  material?: GlobalId | null;
  /** null = 재료의 기본색 */
  finish?: GlobalId | null;
}

export interface PartVolume {
  readonly material: GlobalId | null;
  readonly finish?: GlobalId;
  readonly part: PartRole;
  readonly volume: number;
}

export class InPlaceEditor {
  readonly session: SketchSession<readonly DraftForm[]>;
  readonly group = new THREE.Group();
  /** 고른 형상들 */
  picked: readonly GlobalId[] = [];
  /** 하나만 골랐으면 그 형상 (그립, 스케치 편집, 값 바꾸기는 하나일 때만) */
  get selected(): GlobalId | null {
    return this.picked.length === 1 ? this.picked[0]! : null;
  }
  /** 지금 스케치로 고치는 형상 (그동안 화면에서 숨김) */
  hidden: GlobalId | null = null;
  /** 그립 드래그 미리보기: 이 형상을 이 모양으로 (세션은 그대로) */
  private gripPreview: { id: GlobalId; shape: ExtrusionShape } | null = null;
  private readonly pickMeshes: THREE.Mesh[] = [];
  private resultKey = '';
  private result: THREE.Mesh | null = null;
  /** 결과에 들어 있는 솔리드 */
  private resultForms: ReadonlySet<GlobalId> = new Set();
  /** 결과를 기다리는 솔리드의 임시 모양 */
  private readonly drafts: THREE.Mesh[] = [];
  /** 결과를 칠한 색과 투명도 */
  private paintKey = '';
  private resultCurves: SolidResult['curves'] = [];
  /** 커널 결과의 체적 (mm³) */
  volume: number | null = null;
  /** 구성마다의 체적 */
  partVolumes: readonly PartVolume[] = [];
  /** 결과 솔리드 개수 (0이면 보이드가 다 덮음) */
  solids: number | null = null;
  /** 회전·스윕 형상 하나씩의 커널 결과 (고르기·보이드 표시·검사용). 아직이면 'pending', 만들 수 없으면 'failed' */
  private readonly formSolids = new Map<string, SolidResult | 'pending' | 'failed'>();
  private readyHook: (() => void) | null = null;
  /** 단면 상자 클리핑 평면 */
  private clip: THREE.Plane[] | null = null;

  constructor(
    private readonly host: InPlaceHost,
    private readonly executor: CommandExecutor,
    readonly setup: InPlaceSetup,
  ) {
    this.session = new SketchSession<readonly DraftForm[]>(setup.editing?.forms ?? [], {
      toCommand: (forms) => {
        if (!forms.some((f) => !f.void)) throw new CommandError('inPlace.noSolid', '솔리드 형상이 하나도 없음');
        const args = forms.map(formToInput);
        return setup.editing
          ? { command: 'inPlace.edit', args: { elementId: setup.editing.id, forms: args } }
          : { command: 'inPlace.create', args: { levelId: setup.levelId, forms: args, ...(setup.baseOffset ? { baseOffset: setup.baseOffset } : {}), ...(host.newPart() ? { part: host.newPart() } : {}) } };
      },
    });
    host.vp.scene.add(this.group);
    this.redraw();
  }

  /** 요소의 구성: 따로 정하지 않은 솔리드가 따른다 */
  /** 솔리드가 따를 요소의 구분과 재료 */
  get base(): PartBase {
    const defaults = (p: PartRole) => this.host.defaultMaterial(p);
    return { part: this.part, material: this.setup.material ?? defaults(this.part), ...(this.setup.finish ? { finish: this.setup.finish } : {}), defaults };
  }
  get part(): PartRole {
    return this.setup.part ?? this.host.newPart() ?? 'none';
  }
  /** 구성 필터에 보이는 형상인가 (모두 자르는 보이드는 늘 보임) */
  private shown(f: DraftForm): boolean {
    return (!!f.void && !f.part) || this.host.shows(f.part ?? this.part);
  }

  get forms(): readonly DraftForm[] {
    return this.session.state;
  }
  get editingId(): GlobalId | null {
    return this.setup.editing?.id ?? null;
  }
  form(id: GlobalId | null): DraftForm | undefined {
    return id ? this.forms.find((f) => f.id === id) : undefined;
  }

  /** 자동 저장에서 되살린 형상들. 실행 취소하면 편집을 시작했을 때로 */
  restore(forms: readonly DraftForm[]): void {
    this.session.apply(t('recover.step'), forms);
    this.redraw();
  }

  // ── 편집 (세션 1단계씩) ──
  addForms(forms: readonly NewForm[]): GlobalId[] {
    // 필터에 가려질 솔리드를 만들지 않게: 보이는 구성으로
    const part = this.host.shows(this.part) ? undefined : this.host.newPart();
    const made = forms.map((f) => ({ ...f, ...(part && !f.void ? { part } : {}), id: newGlobalId() }) as DraftForm);
    this.session.apply(t('inPlace.step.add'), [...this.forms, ...made]);
    this.picked = made.slice(-1).map((f) => f.id);
    this.redraw();
    return made.map((f) => f.id);
  }

  /**
   * 그립 결과 반영: 형상의 프로파일·시작·끝을 한 단계로. 형상이 깨지면(자기 교차, 구멍이 밖으로, 끝 ≤ 시작) false
   */
  applyShape(id: GlobalId, shape: ExtrusionShape): boolean {
    const next = this.reshaped(id, shape);
    if (!next) return false;
    this.gripPreview = null;
    this.session.apply(t('inPlace.step.grip'), this.forms.map((x) => (x.id === id ? next : x)));
    this.redraw();
    return true;
  }

  /** 그립 결과를 쓸 수 있는가 (구멍이 밖으로 나가는 것까지) */
  canApply(id: GlobalId, shape: ExtrusionShape): boolean {
    return !!this.reshaped(id, shape);
  }

  private reshaped(id: GlobalId, shape: ExtrusionShape): DraftForm | null {
    const f = this.form(id);
    if (!f || !(isExtrusionForm(f) || f.kind === 'extrude')) return null;
    // 그립은 아래·위로 다룬다. 움직이지 않은 쪽(시작 또는 끝)은 그대로 두고 다른 쪽만 바꾼다
    // — 끝을 시작 아래로 끌면 아래로 압출이 된다
    const lo = roundTo(shape.baseZ - (isExtrusionForm(f) ? this.setup.baseZ : 0), 0);
    const hi = roundTo(lo + shape.height, 0);
    const other = (v: number) => (v === lo ? hi : lo);
    const has = (v: number) => v === lo || v === hi;
    const start = has(f.start) ? f.start : other(f.end);
    const end = has(f.start) ? other(f.start) : f.end;
    // 옆면·반지름 그립이면 바깥 경계만 바뀌고 구멍은 그대로
    const same = JSON.stringify(shape.loop) === JSON.stringify(profileToLoop(f.profile));
    const outer = same ? null : withSplines(f.profile, shape.loop);
    if (!same && !outer) return null;
    const profile: Profile = same ? f.profile : { ...outer!, ...(f.profile.holes ? { holes: f.profile.holes } : {}) };
    if (!(hi > lo) || checkProfile(profile).length) return null;
    return { ...f, profile, start, end };
  }

  /** 그립 드래그 중 미리보기 (null = 끝) */
  previewShape(id: GlobalId, shape: ExtrusionShape | null): void {
    this.gripPreview = shape ? { id, shape } : null;
    this.redraw();
  }

  /** 밀고 당길 수 있는 형상과 그 면 (그립용). 회전·스윕은 없음 */
  gripTarget(id: GlobalId): GripTarget | null {
    const f = this.form(id);
    if (f?.kind !== 'extrude') {
      const shape = this.shapeOf(id);
      return shape && { id, shape };
    }
    const { o, ...axes } = planeFrame(f.plane);
    return { id, shape: planeShape(f), frame: { ...axes, o: [o[0], o[1], o[2] + this.setup.baseZ] } };
  }

  /** 형상 하나의 절대 위치 (레벨에 그린 익스트루전) */
  shapeOf(id: GlobalId): ExtrusionShape | null {
    const f = this.form(id);
    return f && isExtrusionForm(f) ? this.extrusionShape(f) : null;
  }

  private extrusionShape(f: ExtrusionForm): ExtrusionShape {
    const { z0, z1 } = formSpan(f);
    return formShape(f.profile, this.setup.baseZ + z0, z1 - z0, !!f.void);
  }

  /** 스케치를 고친 형상으로 바꾸기 (id 유지) */
  replaceForm(form: DraftForm): void {
    // 스케치는 모양만 바꾼다: 구분, 재료, 마감색, 절단 관계는 그대로
    const keep = (f: DraftForm): DraftForm => ({ ...form, ...(f.part ? { part: f.part } : {}), ...(f.material ? { material: f.material } : {}), ...(f.finish ? { finish: f.finish } : {}), ...(f.uncut ? { uncut: f.uncut } : {}) } as DraftForm);
    this.session.apply(t('inPlace.step.sketch'), this.forms.map((f) => (f.id === form.id ? keep(f) : f)));
    this.redraw();
  }

  /** 만들 수 없는(자기 교차 등) 형상. 없으면 undefined */
  badForm(): DraftForm | undefined {
    return this.forms.find((f) => {
      const r = isExtrusionForm(f) ? undefined : this.formSolids.get(this.formKey(f));
      return r === 'failed' || (typeof r === 'object' && !r.valid);
    });
  }
  /** 회전·스윕 형상을 아직 계산하는 중인가 */
  get computing(): boolean {
    return this.forms.some((f) => !isExtrusionForm(f) && this.formSolids.get(this.formKey(f)) === 'pending');
  }
  /** 계산이 끝나면 한 번 부른다 */
  whenReady(f: () => void): void {
    this.readyHook = f;
  }

  private formKey(f: DraftForm): string {
    return jobKey({ forms: [{ ...solidForm(f), void: false }] });
  }

  /** 회전·스윕 형상의 커널 결과. 없으면 맡기고, 오면 다시 그린다 */
  private formSolid(f: DraftForm): SolidResult | null {
    const key = this.formKey(f);
    const r = this.formSolids.get(key);
    if (r) return typeof r === 'object' ? r : null;
    this.formSolids.set(key, 'pending');
    const done = (v: SolidResult | 'failed') => {
      this.formSolids.set(key, v);
      if (!this.group.parent) return;
      this.redraw();
      this.host.changed();
      if (!this.computing && this.readyHook) {
        const hook = this.readyHook;
        this.readyHook = null;
        hook();
      }
    };
    this.host.kernel.build({ forms: [{ ...solidForm(f), void: false }] }).then(done, (e: unknown) => {
      console.warn('형상 커널 실패', e);
      done('failed');
    });
    return null;
  }

  /** 시작·끝(높이 또는 각도)·작업면 높이·솔리드/보이드 바꾸기. 만들 수 없는 값이면 거부(false) */
  setForm(id: GlobalId, change: FormChange): boolean {
    return this.setForms([id], () => change);
  }

  /** 여러 형상을 한 단계로 바꾼다. 하나라도 만들 수 없는 값이면 모두 그대로(false) */
  setForms(ids: readonly GlobalId[], change: (f: DraftForm) => FormChange): boolean {
    const next = new Map<GlobalId, DraftForm>();
    for (const id of ids) {
      const f = this.form(id);
      const made = f && this.changed(f, change(f));
      if (!made) return false;
      next.set(id, made);
    }
    this.session.apply(t('inPlace.step.params'), cleanUncut(this.forms.map((x) => next.get(x.id) ?? x)));
    this.redraw();
    return true;
  }

  private changed(f: DraftForm, change: FormChange): DraftForm | null {
    const { void: wasVoid, part: wasPart, material: wasMaterial, finish: wasFinish, ...rest } = f;
    const part = change.part === undefined ? wasPart : change.part;
    const material = change.material === undefined ? wasMaterial : change.material;
    // 재료가 바뀌면 그 재료에 준 마감색도 지운다
    const finish = change.finish !== undefined ? change.finish : material === wasMaterial ? wasFinish : null;
    const kind = { ...((change.void ?? !!wasVoid) ? { void: true as const } : {}), ...(part ? { part } : {}), ...(material ? { material } : {}), ...(finish ? { finish } : {}) };
    let next: DraftForm;
    if (f.kind === 'mesh') next = { ...rest, ...kind, void: undefined } as MeshForm;
    else if (isExtrusionForm(f)) {
      const start = change.start ?? f.start;
      const end = change.end ?? f.end;
      if (end === start) return null; // 끝이 시작보다 아래면 아래로 압출
      next = { ...rest, start, end, ...kind } as ExtrusionForm;
    } else if (f.kind === 'extrude') {
      const start = change.start ?? f.start;
      const end = change.end ?? f.end;
      if (end === start) return null;
      next = { ...rest, start, end, ...kind } as PlaneExtrusionForm;
    } else if (f.kind === 'sweep3d') next = { ...rest, ...kind } as Sweep3DForm;
    else {
      const plane = change.planeZ !== undefined && 'z' in f.plane ? { z: change.planeZ } : f.plane;
      if (f.kind === 'revolve') {
        const startAngle = change.startAngle ?? f.startAngle;
        const endAngle = change.endAngle ?? f.endAngle;
        if (checkRevolve(f.profile, f.axis, startAngle, endAngle)) return null;
        next = { ...rest, plane, startAngle, endAngle, ...kind } as RevolveForm;
      } else next = { ...rest, plane, ...kind } as SweepForm;
      if (checkPlane(plane)) return null;
    }
    return next;
  }

  /** 스윕의 끝 단면을 정하거나(null이면) 없앤다. 이을 수 없는 단면이면 그대로 두고 까닭의 부호를 돌려준다 */
  setEndProfile(id: GlobalId, endProfile: Profile | null): string | null {
    const f = this.form(id);
    if (f?.kind !== 'sweep' && f?.kind !== 'sweep3d') return null;
    const { endProfile: _, ...rest } = f;
    const next = { ...rest, ...(endProfile ? { endProfile } : {}) } as SweepForm | Sweep3DForm;
    const bad = checkEndProfile(next);
    if (bad) return bad[0];
    this.session.apply(t('inPlace.step.sketch'), this.forms.map((x) => (x.id === id ? next : x)));
    this.redraw();
    return null;
  }

  /** 형상들을 한 단계로 옮기거나(copy = false) 옮긴 자리에 복사한다. 돌려주는 값은 옮긴·새 형상의 id */
  transform(ids: readonly GlobalId[], T: PlaneTransform, dz: number, copy: boolean): GlobalId[] | null {
    const own = this.forms.filter((f) => ids.includes(f.id));
    if (!own.length) return null;
    const idOf = new Map(own.map((f) => [f.id, copy ? newGlobalId() : f.id] as const));
    // 복사한 솔리드도 원본을 자르지 않던 보이드가 자르지 않는다
    const widen = (f: DraftForm): DraftForm => (copy && f.uncut?.some((x) => idOf.has(x)) ? { ...f, uncut: [...f.uncut, ...f.uncut.flatMap((x) => idOf.get(x) ?? [])] } : f);
    const moved = new Map(own.map((f) => [f.id, { ...widen(raiseForm(transformForm(f, T), dz)), id: idOf.get(f.id)! } as DraftForm] as const));
    this.session.apply(t(copy ? 'inPlace.step.copy' : T.kind === 'rotate' ? 'inPlace.step.rotate' : T.kind === 'scale' ? 'inPlace.step.scale' : 'inPlace.step.move'), copy ? [...this.forms.map(widen), ...moved.values()] : this.forms.map((x) => moved.get(x.id) ?? x));
    this.redraw();
    return [...idOf.values()];
  }

  /** 이동·복사 미리보기용: 형상 하나의 모양 (익스트루전) 또는 모서리 선분 (회전·스윕), 절대 좌표 */
  outline(id: GlobalId): { shapes: ExtrusionShape[]; segments: Float32Array[] } {
    const f = this.form(id);
    if (!f) return { shapes: [], segments: [] };
    if (isExtrusionForm(f)) return { shapes: [this.extrusionShape(f)], segments: [] };
    const r = this.formSolid(f);
    return { shapes: [], segments: r ? [r.edges.map((v, i) => (i % 3 === 2 ? v + this.setup.baseZ : v))] : [] };
  }

  deleteSelected(): boolean {
    if (!this.picked.length) return false;
    this.session.apply(t('inPlace.step.delete'), cleanUncut(this.forms.filter((f) => !this.picked.includes(f.id))));
    this.picked = [];
    this.redraw();
    return true;
  }

  /** 보이드가 자를 수 있는 솔리드들: 구분을 정한 보이드는 그 구분만 */
  cuttable(v: DraftForm): DraftForm[] {
    return this.forms.filter((s) => !s.void && (!v.part || (s.part ?? this.part) === v.part));
  }

  /** 형상과 걸친(범위가 겹치는) 반대쪽 형상들: 보이드면 자를 수 있는 솔리드들, 솔리드면 그것을 자를 수 있는 보이드들 */
  touching(id: GlobalId): DraftForm[] {
    const f = this.form(id);
    if (!f) return [];
    const others = f.void ? this.cuttable(f) : this.forms.filter((v) => v.void && this.cuttable(v).some((s) => s.id === id));
    const [own] = this.boxes(id);
    return others.filter((x) => {
      const [b] = this.boxes(x.id);
      return !own || !b || own.intersectsBox(b);
    });
  }

  /** 고른 형상들과 걸친 절단 관계를 모두 푼다 (한 단계). 돌려주는 값은 푼 관계의 수 */
  releaseCuts(ids: readonly GlobalId[]): number {
    const add = new Map<GlobalId, Set<GlobalId>>();
    for (const id of ids) {
      const f = this.form(id);
      for (const x of this.touching(id)) {
        const [v, s] = f!.void ? [f!, x] : [x, f!];
        if (v.uncut?.includes(s.id)) continue;
        add.set(v.id, (add.get(v.id) ?? new Set()).add(s.id));
      }
    }
    if (!add.size) return 0;
    this.session.apply(t('inPlace.step.uncut'), this.forms.map((x) => (add.has(x.id) ? { ...x, uncut: [...(x.uncut ?? []), ...add.get(x.id)!] } : x)));
    this.redraw();
    return [...add.values()].reduce((n, set) => n + set.size, 0);
  }

  /** 보이드들이 솔리드들을 자르게 한다 (한 단계). 새로 자르게 된 관계의 수 */
  addCuts(voids: readonly GlobalId[], solids: readonly GlobalId[]): number {
    let n = 0;
    const next = this.forms.map((v) => {
      if (!voids.includes(v.id) || !v.uncut) return v;
      const uncut = v.uncut.filter((x) => !solids.includes(x));
      n += v.uncut.length - uncut.length;
      return { ...v, uncut };
    });
    if (n) {
      this.session.apply(t('inPlace.step.cut'), cleanUncut(next));
      this.redraw();
    }
    return n;
  }

  /** 보이드가 다시 모두 자르게 */
  cutAll(voidId: GlobalId): void {
    this.session.apply(t('inPlace.step.cut'), cleanUncut(this.forms.map((x) => (x.id === voidId ? { ...x, uncut: [] } : x))));
    this.redraw();
  }

  undo(): boolean {
    const ok = this.session.undo();
    if (ok) this.afterHistory();
    return ok;
  }
  redo(): boolean {
    const ok = this.session.redo();
    if (ok) this.afterHistory();
    return ok;
  }
  private afterHistory(): void {
    this.picked = this.picked.filter((id) => this.form(id));
    this.redraw();
  }

  /** [모델 완료]: 명령 1회 */
  finish(): CommandResult<{ elementId: GlobalId }> {
    return this.session.finish<{ elementId: GlobalId }>(this.executor);
  }
  cancel(): void {
    this.session.cancel();
  }

  // ── 화면 ──
  /** 형상의 절대 위치 (스냅·선 선택·스케치 편집용) */
  shapes(): ExtrusionShape[] {
    return this.forms.filter((f): f is ExtrusionForm => f.id !== this.hidden && this.shown(f) && isExtrusionForm(f)).map((f) => this.extrusionShape(f));
  }

  /** 편집 중인 결과(불리언 뒤)의 실제 모서리 */
  edges(): ModelEdge[] {
    return this.resultCurves.map((pts) => ({ owner: 'inPlace', pts: pts.map((p): Vec3 => [p[0], p[1], p[2] + this.setup.baseZ]) }));
  }

  /** 보이는 솔리드마다의 범위 (id가 있으면 그 형상만, 보이드도) */
  boxes(id?: GlobalId | null): THREE.Box3[] {
    return this.pickMeshes.filter((m) => (id ? m.userData.formId === id : !m.userData.void)).map((m) => new THREE.Box3().setFromObject(m));
  }

  /** 보이는 형상마다 삼각형의 변들 (절대 좌표, 두 점씩). 드래그 선택용 */
  meshLines(): { readonly id: GlobalId; readonly lines: readonly (readonly [Vec3, Vec3])[] }[] {
    return this.pickMeshes.map((m) => {
      const pos = m.geometry.getAttribute('position');
      const index = m.geometry.index;
      const at = (i: number): Vec3 => {
        const k = index ? index.getX(i) : i;
        return [pos.getX(k), pos.getY(k), pos.getZ(k) + m.position.z];
      };
      const lines: [Vec3, Vec3][] = [];
      for (let i = 0; i + 2 < (index ?? pos).count; i += 3) {
        const [a, b, c] = [at(i), at(i + 1), at(i + 2)];
        lines.push([a, b], [b, c], [c, a]);
      }
      return { id: m.userData.formId as GlobalId, lines };
    });
  }

  /** 클릭한 형상. 보이드가 솔리드 안에 묻혀 있어도 고를 수 있게 보이드를 먼저 본다 */
  pick(ev: { clientX: number; clientY: number }, only?: 'solid' | 'void'): GlobalId | null {
    const voids = only === 'solid' ? [] : this.pickMeshes.filter((m) => m.userData.void);
    const hit = this.host.vp.intersect(ev, voids) ?? (only === 'void' ? null : this.host.vp.intersect(ev, this.pickMeshes.filter((m) => !m.userData.void)));
    return hit ? (hit.object.userData.formId as GlobalId) : null;
  }

  select(id: GlobalId | null | readonly GlobalId[]): void {
    this.picked = id === null ? [] : typeof id === 'string' ? [id] : id;
    this.redraw();
  }

  redraw(): void {
    for (const c of this.group.children.slice()) {
      if (c === this.result) continue;
      this.group.remove(c);
      disposeObj(c);
    }
    this.pickMeshes.length = 0;
    this.drafts.length = 0;
    const present = this.forms.filter((f) => f.id !== this.hidden);
    const visible = present.filter((f) => this.shown(f));
    const gp = this.gripPreview;
    for (const f of visible) {
      const sel = this.picked.includes(f.id);
      let geo: THREE.BufferGeometry;
      let edges: THREE.BufferGeometry;
      let z: number;
      if (isExtrusionForm(f)) {
        // 그립 드래그 중인 형상은 미리보기 모양으로
        const s = gp?.id === f.id ? gp.shape : this.extrusionShape(f);
        geo = extrudeGeo(s);
        edges = new THREE.EdgesGeometry(geo, 15);
        z = s.baseZ;
      } else {
        if (sel && f.kind !== 'extrude' && f.kind !== 'mesh') this.drawGuide(f);
        const r = this.formSolid(f);
        const drag = gp?.id === f.id ? gp.shape : null;
        if (f.kind === 'extrude' && (drag || !r)) {
          // 끄는 동안과 커널을 기다리는 동안은 바로 만든 모양으로
          geo = planeExtrudeGeo(f, drag ?? planeShape(f));
          edges = new THREE.EdgesGeometry(geo, 15);
        } else if (r) {
          geo = kernelGeometry(r);
          edges = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(r.edges, 3));
        } else continue;
        z = this.setup.baseZ;
      }
      // 고르기용 메시 (보이지 않음)
      const pickMat = new THREE.MeshBasicMaterial({ visible: false });
      const pm = new THREE.Mesh(geo, pickMat);
      pm.position.z = z;
      pm.userData = { formId: f.id, void: !!f.void };
      this.pickMeshes.push(pm);
      this.group.add(pm);
      if (f.void || (sel && !isExtrusionForm(f) && f.kind !== 'extrude')) {
        // 보이드: 주황 반투명 + 모서리. 고른 회전·스윕은 모서리가 적어 면도 파랗게
        const vm = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: f.void ? VOID_COLOR : SEL_COLOR, transparent: true, opacity: sel ? 0.28 : 0.16, depthWrite: false }));
        vm.position.z = z;
        vm.renderOrder = 5;
        this.group.add(vm);
      }
      if (f.void || sel) {
        const e = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: sel ? SEL_COLOR : VOID_COLOR, depthTest: !sel, transparent: true, opacity: sel ? 1 : 0.9 }));
        e.position.z = z;
        e.renderOrder = 6;
        this.group.add(e);
      } else edges.dispose();
    }
    // 드래그 중엔 결과(커널)를 다시 계산하지 않는다 — 놓을 때 한 번
    if (!gp) this.updateResult(present);
    this.drawDrafts(visible);
    this.applyClip();
    this.host.vp.requestRender();
  }

  /**
   * 새 익스트루전은 커널을 기다리지 않고 바로 보인다: 재료 색을 입힌 임시 모양을 두었다가 결과가 오면 지운다.
   * 합치거나 보이드로 뚫기 전의 모양이다. 회전과 스윕은 커널만 만들 수 있어 기다린다
   */
  private drawDrafts(visible: readonly DraftForm[]): void {
    for (const f of visible) {
      if (f.void || this.resultForms.has(f.id)) continue;
      const geo = isExtrusionForm(f) ? extrudeGeo(this.extrusionShape(f)) : f.kind === 'extrude' ? planeExtrudeGeo(f, planeShape(f)) : null;
      if (!geo) continue;
      const { material, finish } = partJobs([f], this.base)[0]!;
      geo.userData.cuts = [{ material, ...(finish ? { finish } : {}), start: 0, count: geo.getAttribute('position').count }] satisfies CutRange[];
      const m = new THREE.Mesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]>(geo, []);
      m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 15), new THREE.LineBasicMaterial({ color: EDGE_COLOR })));
      m.position.z = isExtrusionForm(f) ? this.extrusionShape(f).baseZ : this.setup.baseZ;
      paintMesh(m, this.host.paintOf);
      this.wireMesh(m);
      const o = outlineOf(geo);
      if (o) m.add(o);
      this.drafts.push(m);
      this.group.add(m);
    }
  }

  private dropDrafts(): void {
    for (const m of this.drafts.splice(0)) {
      this.group.remove(m);
      disposeObj(m);
    }
  }

  /** 고른 회전의 축, 스윕의 경로 */
  private drawGuide(f: RevolveForm | SweepForm | Sweep3DForm): void {
    let world: Vec3[];
    if (f.kind === 'sweep3d') world = path3dPolyline(f.path);
    else world = this.planeGuide(f).map((p) => toWorld(planeFrame(f.plane), p));
    const g = new THREE.BufferGeometry().setFromPoints(world.map((p) => new THREE.Vector3(...p)));
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: f.kind === 'revolve' ? 0x2f9e44 : 0xc800c8, depthTest: false, transparent: true }));
    l.position.z = this.setup.baseZ;
    l.renderOrder = 7;
    this.group.add(l);
  }

  private planeGuide(f: RevolveForm | SweepForm): Point2[] {
    let pts: Point2[];
    if (f.kind === 'revolve') pts = [...f.axis];
    else {
      const l = pathLoop(f.path);
      pts = f.path.closed ? [...tessellateLoop(l), xy(l[0]!)] : tessellateChain(l);
    }
    return pts;
  }

  /** 단면 상자로 자르기 (보이는 메시·선 모두) */
  setClipping(planes: THREE.Plane[] | null): void {
    this.clip = planes;
    this.applyClip();
    this.host.vp.requestRender();
  }

  /** 잘린 면을 채울 조각들 (비치는 재료는 따로) */
  capMeshes(): THREE.Mesh[] {
    const m = this.result;
    if (!m) return [];
    const key = JSON.stringify(((m.geometry.userData.cuts ?? []) as readonly CutRange[]).map((c) => this.host.paintOf(c.material, c.finish)));
    if (this.capsOf?.mesh !== m || this.capsOf.key !== key) this.capsOf = { mesh: m, key, parts: capParts(m.geometry, this.host.paintOf) };
    for (const p of this.capsOf.parts) p.position.copy(m.position);
    return this.capsOf.parts;
  }
  private capsOf: { readonly mesh: THREE.Mesh; readonly key: string; readonly parts: THREE.Mesh[] } | null = null;

  /** 잘린 선을 계산할 결과 메시 */
  resultMesh(): THREE.Mesh | null {
    return this.result;
  }

  private applyClip(): void {
    this.group.traverse((o) => {
      const own = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const mat of Array.isArray(own) ? own : own ? [own] : []) {
        if (mat.clippingPlanes === this.clip) continue;
        mat.clippingPlanes = this.clip;
        mat.needsUpdate = true;
      }
    });
  }

  /** 솔리드 합치기 − 보이드 빼기 결과를 커널에 맡긴다 (구성마다 따로, 같은 내용이면 다시 안 함) */
  private updateResult(forms: readonly DraftForm[]): void {
    const jobs = partJobs(forms, this.base).map((j) => ({ ...j, shown: this.host.shows(j.part) }));
    const key = JSON.stringify(jobs.map((j) => [j.part, j.material, j.finish, j.forms, j.shown]));
    if (key === this.resultKey) return;
    this.resultKey = key;
    const solids = new Set(forms.filter((f) => !f.void).map((f) => f.id));
    if (!jobs.length) {
      this.resultForms = solids;
      this.setResult(null);
      this.resultCurves = [];
      this.volume = null;
      this.solids = null;
      this.partVolumes = [];
      return;
    }
    Promise.all(jobs.map((j) => this.host.kernel.build({ forms: j.forms }))).then(
      (rs) => {
        if (this.resultKey !== key || !this.group.parent) return;
        const seen = rs.filter((_, i) => jobs[i]!.shown);
        const m = seen.length ? resultMesh(jobs.flatMap((j, i) => (j.shown ? [{ material: j.material, ...(j.finish ? { finish: j.finish } : {}), result: rs[i]! }] : []))) : null;
        if (m) m.position.z = this.setup.baseZ;
        this.resultForms = solids;
        this.dropDrafts();
        this.setResult(m);
        this.applyClip();
        this.resultCurves = seen.flatMap((r) => r.curves);
        this.volume = rs.reduce((n, r) => n + r.volume, 0);
        this.solids = rs.reduce((n, r) => n + r.solids, 0);
        this.partVolumes = rs.map((r, i) => ({ part: jobs[i]!.part, material: jobs[i]!.material, ...(jobs[i]!.finish ? { finish: jobs[i]!.finish! } : {}), volume: r.volume }));
        this.host.vp.requestRender();
        this.host.changed();
      },
      (e: unknown) => console.warn('형상 커널 실패', e),
    );
  }

  private setResult(m: THREE.Mesh | null): void {
    if (this.result) {
      this.group.remove(this.result);
      disposeObj(this.result);
    }
    this.result = m;
    this.paintKey = '';
    if (m) {
      const o = outlineOf(m.geometry); // 원기둥 옆처럼 곡면이 돌아가는 자리의 선
      if (o) m.add(o);
      this.group.add(m);
    }
    this.repaint();
  }

  /** 결과를 재료의 색으로 칠한다. 뷰의 [재료 색]이나 재료의 색이 바뀌었을 때도 (형상은 다시 계산하지 않음) */
  repaint(): void {
    const m = this.result;
    if (!m) return;
    const key = JSON.stringify(((m.geometry.userData.cuts ?? []) as readonly CutRange[]).map((c) => this.host.paintOf(c.material, c.finish)));
    if (key === this.paintKey) return;
    this.paintKey = key;
    paintMesh(m, this.host.paintOf);
    this.wireMesh(m);
    this.applyClip();
    this.host.vp.requestRender();
  }

  private wire = false;
  /** 와이어프레임: 결과의 면을 그리지 않는다 */
  setWire(on: boolean): void {
    if (this.wire === on) return;
    this.wire = on;
    this.redraw();
    if (this.result) this.wireMesh(this.result);
  }
  private wireMesh(m: THREE.Mesh): void {
    for (const x of Array.isArray(m.material) ? m.material : [m.material]) x.visible = !this.wire;
  }

  dispose(): void {
    this.host.vp.scene.remove(this.group);
    this.setResult(null);
    disposeObj(this.group);
    this.host.vp.requestRender();
  }
}

/** 그립으로 민 경계(호로 푼 것)에 원래의 스플라인을 되돌린다. 스플라인의 자리가 달라졌으면 null */
function withSplines(before: Profile, loop: Loop): ProfileRing | null {
  if (!before.splines) return loopToProfile(loop);
  const was = profileToLoop(before);
  if (was.length !== loop.length) return null;
  const same = (i: number) => JSON.stringify(was[i % was.length]) === JSON.stringify(loop[i % loop.length]);
  const out: LoopVertex[] = [];
  const sketch = profileToSketch(before);
  let at = 0;
  for (const [i, v] of sketch.entries()) {
    if (!splineOf(v)) {
      out.push(loop[at++]!);
      continue;
    }
    const n = expandLoop([v, xy(sketch[(i + 1) % sketch.length]!)], false).length - 1;
    for (let k = 0; k < n; k++) if (!same(at + k)) return null;
    const [a, b] = [was[(at + n) % was.length]!, loop[(at + n) % loop.length]!];
    if (a[0] !== b[0] || a[1] !== b[1]) return null;
    out.push(v);
    at += n;
  }
  return loopToProfile(out);
}

function extrudeGeo(s: ExtrusionShape): THREE.BufferGeometry {
  const v2 = (l: readonly (readonly number[])[]) => l.map(([x, y]) => new THREE.Vector2(x, y));
  const outline = new THREE.Shape(v2(tess(s.loop)));
  for (const h of s.holes) outline.holes.push(new THREE.Path(v2(tess(h))));
  return new THREE.ExtrudeGeometry(outline, { depth: s.height, bevelEnabled: false, steps: 1 });
}

/** 작업면에 그린 익스트루전의 모양 (면의 좌표) */
function planeShape(f: PlaneExtrusionForm): ExtrusionShape {
  const { z0, z1 } = formSpan(f);
  return formShape(f.profile, z0, z1 - z0, !!f.void);
}

/** 작업면에 그린 익스트루전 (요소 기준면 좌표) */
function planeExtrudeGeo(f: PlaneExtrusionForm, s: ExtrusionShape): THREE.BufferGeometry {
  const { u, v, w } = planeFrame(f.plane);
  const at = toWorld(planeFrame(f.plane), [0, 0], s.baseZ);
  const axis = (a: Vec3) => new THREE.Vector3(...a);
  return extrudeGeo(s).applyMatrix4(new THREE.Matrix4().makeBasis(axis(u), axis(v), axis(w)).setPosition(...at));
}

const tess = (l: Loop) => tessellateLoop(l);

function disposeObj(o: THREE.Object3D): void {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
}
