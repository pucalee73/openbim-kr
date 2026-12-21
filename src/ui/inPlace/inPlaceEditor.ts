// 모델 인플레이스 편집 모드 (레빗 "모델 인플레이스" / "내부 편집").
//
// - 모드 안에서 솔리드·보이드 익스트루전을 더하고, 고르고, 시작·끝을 바꾸고, 지우고, 스케치를 고친다.
//   이 조작은 모델을 바꾸지 않고 편집 세션(자체 실행 취소)만 바꾼다.
// - [모델 완료] 때 명령을 1회 실행한다(새로 만들면 inPlace.create, 고치면 inPlace.edit).
// - 화면: 솔리드 합치기 − 보이드 빼기 결과(형상 커널, 비동기) + 보이드는 주황 반투명으로 따로 보인다(레빗처럼).
import * as THREE from 'three';
import type { CommandExecutor } from '../../commands/executor';
import { CommandError, type CommandResult } from '../../commands/types';
import { formSpan } from '../../model/forms';
import { checkProfile, loopToProfile, profileToLoop, tessellateLoop, type Loop } from '../../model/profile';
import { roundTo } from '../format';
import { jobKey, type GeometryKernel } from '../../geometry/kernel';
import type { InPlaceFormInput } from '../../model/factory';
import type { GlobalId } from '../../model/globalId';
import { newGlobalId } from '../../model/globalId';
import type { InPlaceForm, Profile } from '../../model/types';
import { SketchSession } from '../tools/sketchSession';
import { formShape, kernelMesh, type ExtrusionShape } from '../modelView';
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
  /** 기존 요소를 고치면 그 요소 */
  readonly editing?: { readonly id: GlobalId; readonly name: string; readonly forms: readonly InPlaceForm[] };
}

export interface InPlaceHost {
  readonly vp: Viewport;
  readonly kernel: GeometryKernel;
  changed(): void;
}

const VOID_COLOR = 0xe8731a;
const SEL_COLOR = 0x1f6fd1;

export const formToInput = (f: DraftForm): InPlaceFormInput => ({
  id: f.id,
  ...(f.void ? { void: true } : {}),
  profile: [...f.profile.outer],
  ...(f.profile.arcs ? { arcs: [...f.profile.arcs] } : {}),
  ...(f.profile.holes ? { holes: f.profile.holes.map((h) => ({ profile: [...h.outer], ...(h.arcs ? { arcs: [...h.arcs] } : {}) })) } : {}),
  start: f.start,
  end: f.end,
});

export class InPlaceEditor {
  readonly session: SketchSession<readonly DraftForm[]>;
  readonly group = new THREE.Group();
  /** 고른 형상 */
  selected: GlobalId | null = null;
  /** 지금 스케치로 고치는 형상 (그동안 화면에서 숨김) */
  hidden: GlobalId | null = null;
  /** 그립 드래그 미리보기: 이 형상을 이 모양으로 (세션은 그대로) */
  private gripPreview: { id: GlobalId; shape: ExtrusionShape } | null = null;
  private readonly pickMeshes: THREE.Mesh[] = [];
  private resultKey = '';
  private result: THREE.Mesh | null = null;
  /** 커널 결과의 체적 (mm³) */
  volume: number | null = null;
  /** 결과 솔리드 개수 (0이면 보이드가 다 덮음) */
  solids: number | null = null;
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
          : { command: 'inPlace.create', args: { levelId: setup.levelId, forms: args, ...(setup.baseOffset ? { baseOffset: setup.baseOffset } : {}) } };
      },
    });
    host.vp.scene.add(this.group);
    this.redraw();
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

  // ── 편집 (세션 1단계씩) ──
  addForms(forms: readonly Omit<DraftForm, 'id'>[]): GlobalId[] {
    const made = forms.map((f) => ({ ...f, id: newGlobalId() }) as DraftForm);
    this.session.apply(t('inPlace.step.add'), [...this.forms, ...made]);
    this.selected = made.at(-1)?.id ?? null;
    this.redraw();
    return made.map((f) => f.id);
  }

  /**
   * 그립 결과 반영: 형상의 프로파일·시작·끝을 한 단계로. 형상이 깨지면(자기 교차, 구멍이 밖으로, 끝 ≤ 시작) false
   */
  applyShape(id: GlobalId, shape: ExtrusionShape): boolean {
    const f = this.form(id);
    if (!f) return false;
    // 그립은 아래·위로 다루고, 형상의 방향(끝이 시작보다 아래인지)은 그대로 둔다
    const lo = roundTo(shape.baseZ - this.setup.baseZ, 0);
    const hi = roundTo(lo + shape.height, 0);
    const down = f.end < f.start;
    const start = down ? hi : lo;
    const end = down ? lo : hi;
    // 옆면·반지름 그립이면 바깥 경계만 바뀌고 구멍은 그대로
    const same = JSON.stringify(shape.loop) === JSON.stringify(profileToLoop(f.profile));
    const profile: Profile = same ? f.profile : { ...loopToProfile(shape.loop), ...(f.profile.holes ? { holes: f.profile.holes } : {}) };
    if (!(hi > lo) || checkProfile(profile).length) return false;
    this.gripPreview = null;
    this.session.apply(t('inPlace.step.grip'), this.forms.map((x) => (x.id === id ? { ...x, profile, start, end } : x)));
    this.redraw();
    return true;
  }

  /** 그립 드래그 중 미리보기 (null = 끝) */
  previewShape(id: GlobalId, shape: ExtrusionShape | null): void {
    this.gripPreview = shape ? { id, shape } : null;
    this.redraw();
  }

  /** 형상 하나의 절대 위치 (그립용) */
  shapeOf(id: GlobalId): ExtrusionShape | null {
    const f = this.form(id);
    return f ? formShape(f.profile, this.setup.baseZ + formSpan(f).z0, formSpan(f).z1 - formSpan(f).z0, !!f.void) : null;
  }

  replaceProfile(id: GlobalId, profile: Profile): void {
    this.session.apply(t('inPlace.step.sketch'), this.forms.map((f) => (f.id === id ? { ...f, profile } : f)));
    this.redraw();
  }

  /** 시작·끝·솔리드/보이드 바꾸기. 끝 ≤ 시작이면 거부(false) */
  setForm(id: GlobalId, change: { start?: number; end?: number; void?: boolean }): boolean {
    const f = this.form(id);
    if (!f) return false;
    const start = change.start ?? f.start;
    const end = change.end ?? f.end;
    if (end === start) return false; // 끝이 시작보다 아래면 아래로 압출
    const isVoid = change.void ?? !!f.void;
    const next: DraftForm = { id: f.id, profile: f.profile, start, end, ...(isVoid ? { void: true as const } : {}) };
    this.session.apply(t('inPlace.step.params'), this.forms.map((x) => (x.id === id ? next : x)));
    this.redraw();
    return true;
  }

  deleteSelected(): boolean {
    if (!this.selected) return false;
    this.session.apply(t('inPlace.step.delete'), this.forms.filter((f) => f.id !== this.selected));
    this.selected = null;
    this.redraw();
    return true;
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
    if (this.selected && !this.form(this.selected)) this.selected = null;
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
    return this.forms.filter((f) => f.id !== this.hidden).map((f) => formShape(f.profile, this.setup.baseZ + formSpan(f).z0, formSpan(f).z1 - formSpan(f).z0, !!f.void));
  }

  /** 클릭한 형상. 보이드가 솔리드 안에 묻혀 있어도 고를 수 있게 보이드를 먼저 본다 */
  pick(ev: { clientX: number; clientY: number }): GlobalId | null {
    const voids = this.pickMeshes.filter((m) => m.userData.void);
    const hit = this.host.vp.intersect(ev, voids) ?? this.host.vp.intersect(ev, this.pickMeshes.filter((m) => !m.userData.void));
    return hit ? (hit.object.userData.formId as GlobalId) : null;
  }

  select(id: GlobalId | null): void {
    this.selected = id;
    this.redraw();
  }

  redraw(): void {
    for (const c of this.group.children.slice()) {
      if (c === this.result) continue;
      this.group.remove(c);
      disposeObj(c);
    }
    this.pickMeshes.length = 0;
    const visible = this.forms.filter((f) => f.id !== this.hidden);
    const gp = this.gripPreview;
    for (const f of visible) {
      // 그립 드래그 중인 형상은 미리보기 모양으로
      const s = gp?.id === f.id ? { ...gp.shape, void: !!f.void } : formShape(f.profile, this.setup.baseZ + formSpan(f).z0, formSpan(f).z1 - formSpan(f).z0);
      const geo = extrudeGeo(s);
      const sel = f.id === this.selected;
      // 고르기용 메시 (보이지 않음)
      const pickMat = new THREE.MeshBasicMaterial({ visible: false });
      const pm = new THREE.Mesh(geo, pickMat);
      pm.position.z = s.baseZ;
      pm.userData = { formId: f.id, void: !!f.void };
      this.pickMeshes.push(pm);
      this.group.add(pm);
      if (f.void) {
        // 보이드: 주황 반투명 + 모서리
        const vm = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: VOID_COLOR, transparent: true, opacity: sel ? 0.28 : 0.16, depthWrite: false }));
        vm.position.z = s.baseZ;
        vm.renderOrder = 5;
        this.group.add(vm);
      }
      if (f.void || sel) {
        const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 15), new THREE.LineBasicMaterial({ color: sel ? SEL_COLOR : VOID_COLOR, depthTest: !sel, transparent: true, opacity: sel ? 1 : 0.9 }));
        e.position.z = s.baseZ;
        e.renderOrder = 6;
        this.group.add(e);
      }
    }
    // 드래그 중엔 결과(커널)를 다시 계산하지 않는다 — 놓을 때 한 번
    if (!gp) this.updateResult(visible);
    this.applyClip();
    this.host.vp.requestRender();
  }

  /** 단면 상자로 자르기 (보이는 메시·선 모두) */
  setClipping(planes: THREE.Plane[] | null): void {
    this.clip = planes;
    this.applyClip();
    this.host.vp.requestRender();
  }

  /** 단면 상자 캡에 쓸 결과 메시 */
  resultMesh(): THREE.Mesh | null {
    return this.result;
  }

  private applyClip(): void {
    this.group.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (mat && mat.clippingPlanes !== this.clip) {
        mat.clippingPlanes = this.clip;
        mat.needsUpdate = true;
      }
    });
  }

  /** 솔리드 합치기 − 보이드 빼기 결과를 커널에 맡긴다 (같은 내용이면 다시 안 함) */
  private updateResult(visible: readonly DraftForm[]): void {
    const job = { forms: visible.map((f) => ({ void: !!f.void, profile: f.profile, ...formSpan(f) })) };
    const key = jobKey(job);
    if (key === this.resultKey) return;
    this.resultKey = key;
    if (!job.forms.some((f) => !f.void)) {
      this.setResult(null);
      this.volume = null;
      this.solids = null;
      return;
    }
    this.host.kernel.build(job).then(
      (r) => {
        if (this.resultKey !== key || !this.group.parent) return;
        const m = kernelMesh(r);
        m.position.z = this.setup.baseZ;
        this.setResult(m);
        this.applyClip();
        this.volume = r.volume;
        this.solids = r.solids;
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
    if (m) this.group.add(m);
  }

  dispose(): void {
    this.host.vp.scene.remove(this.group);
    this.setResult(null);
    disposeObj(this.group);
    this.host.vp.requestRender();
  }
}

function extrudeGeo(s: ExtrusionShape): THREE.BufferGeometry {
  const v2 = (l: readonly (readonly number[])[]) => l.map(([x, y]) => new THREE.Vector2(x, y));
  const outline = new THREE.Shape(v2(tess(s.loop)));
  for (const h of s.holes) outline.holes.push(new THREE.Path(v2(tess(h))));
  return new THREE.ExtrudeGeometry(outline, { depth: s.height, bevelEnabled: false, steps: 1 });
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
