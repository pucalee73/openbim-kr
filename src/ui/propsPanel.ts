// 속성창. 모든 값 변경은 명령으로 (요소 파라미터 = params.set, 이름 = entity.rename).
// 요소 파라미터 행은 파라미터 레지스트리(그룹·자료형·파생값)를 따라 만든다.
import { t, tf, tWithIfc, type TermKey, shown } from '../i18n';
import { circleInfo } from '../geometry/sketch2d';
import { isLayered } from '../model/floor';
import type { GlobalId } from '../model/globalId';
import type { ParamGroup, ParameterRegistry } from '../model/parameters';
import { arcInfo, bulgeOf, profileToLoop } from '../model/profile';
import type { ModelQuery } from '../model/query';
import { elementPart, formMaterial } from '../model/forms';
import { fieldOfView, LENS_RANGE, LENSES } from '../geometry/camera';
import { allParts, partName } from '../model/parts';
import type { PartRole } from '../model/types';
import type { Element, ParamValue, RefPlane, View, Point3, Point2, WorkPlane } from '../model/types';
import { pathLength } from '../geometry/path3d';
import { calc } from './calc';
import { h, rich, type Child, nameValue } from './dom';
import { fmt, fmtS } from './format';
import type * as THREE from 'three';
import type { DraftForm, FormChange, InPlaceEditor, PartVolume } from './inPlace/inPlaceEditor';
import type { JointTool } from './jointTool';
import type { EdgePicker } from './edgePicker';
import type { OpeningTool } from './family/openingTool';
import type { FacePicker } from './facePicker';
import type { DimensionTool } from './dim/dimTool';
import { viewScale } from '../model/dimension';
import { refPlaneToWork } from '../geometry/workPlane';
import type { Path3DTool } from './path3dTool';
import type { SectionBox } from './sectionBox';
import type { FormSketchInfo, SketchController, SketchTool } from './sketch/sketchTool';
import type { TransformOptions, TransformTool } from './transformTool';

export interface PropsActions {
  setParam(id: GlobalId, key: string, value: ParamValue): void;
  rename(id: GlobalId, name: string): void;
  sketchParam(key: SketchParamKey, value: number): void;
  /** 모델 인플레이스 편집: 고른 형상의 시작·끝·솔리드/보이드 */
  formParam(change: FormChange): void;
  /** 고른 스윕의 끝 단면 그리기·고치기, 없애기(시작과 같게) */
  editEnd(): void;
  dropEnd(): void;
  /** 고른 보이드가 다시 모든 솔리드를 자르게 */
  cutAll(): void;
  toast(msg: string): void;
  refresh(): void;
  /** 레벨 (작업 4) */
  readonly activeLevelId: GlobalId | null;
  setActiveLevel(id: GlobalId): void;
  addLevel(): void;
  editLevel(id: GlobalId, change: { name?: string; elevation?: number }): void;
  deleteLevel(id: GlobalId): void;
  setElementLevel(ids: GlobalId[], levelId: GlobalId): void;
  setPart(ids: GlobalId[], part: PartRole): void;
  setMaterial(ids: GlobalId[], materialId: GlobalId | null): void;
  setFinish(ids: GlobalId[], finishId: GlobalId | null): void;
  /** 뷰 */
  readonly activeView: View | undefined;
  editView(change: { scale?: number; name?: string; cutHeight?: number; viewDepth?: number; line?: [Point2, Point2]; depth?: number; angle?: number; camera?: { eye?: Point3; target?: Point3; lens?: number; upright?: boolean } }): void;
  /** 지금 3D 화면을 투시 뷰로 */
  makeCamera(): void;
  /** 평면도에서 고른 단면선이면 여는 함수 (이미 열린 뷰면 null) */
  openView: (() => void) | null;
  deleteView(): void;
  toggleSectionBox(): void;
  /** 인플레이스에 정해 둔 작업면 이름. 레벨 면이면 null */
  readonly planeLabel: string | null;
  resetPlane(): void;
  /** 지금 그리는 형상의 수평 작업면 높이 (수직면이면 null) */
  readonly planeZ: number | null;
}

export type SketchParamKey = 'height' | 'baseOffset' | 'sides' | 'offset' | 'fillet' | 'formStart' | 'formEnd' | 'angleStart' | 'angleEnd' | 'planeZ';

/** 형상 커널 결과 요약 (불리언 요소) */
export interface KernelInfo {
  readonly volume: number | null;
  readonly solids: number | null;
  /** 구성마다의 체적 */
  readonly parts?: readonly PartVolume[];
}

const kernelVolumeText = (k: KernelInfo | null | undefined): string =>
  !k || k.volume === null ? t('props.kernelPending') : k.solids === 0 ? t('props.kernelGone') : k.solids && k.solids > 1 ? tf('props.kernelParts', { v: (k.volume / 1e9).toFixed(4), n: k.solids }) : `${(k.volume / 1e9).toFixed(4)} m³`;

/** 구분이나 재료가 섞였을 때 그마다의 체적 */
export const partVolumeRows = (parts: readonly PartVolume[] | undefined, id: string, q: ModelQuery): HTMLElement[] =>
  (parts?.length ?? 0) > 1
    ? parts!.map((p, i) => {
        const m = [p.material && q.get(p.material, 'material')?.name, p.finish && q.get(p.finish, 'finish')?.name].filter(Boolean).join(' ') || null;
        const again = parts!.findIndex((x) => x.part === p.part) < i; // 같은 구분의 둘째 재료부터
        return row(`　${tf('part.volumeOf', { name: m ? `${partName(q, p.part)} · ${m}` : partName(q, p.part) })}`, ro(`${(p.volume / 1e9).toFixed(4)} m³`), `${id}-${p.part}${again ? `-${m ?? 'none'}` : ''}`);
      })
    : [];

/** 재료 고르기. value가 null이면 자동(auto = 자동일 때 쓰는 재료) */
export function materialSelect(q: ModelQuery, value: GlobalId | null, auto: GlobalId | null, onChange: (id: GlobalId | null) => void, testid: string, mixed = false): HTMLSelectElement {
  const el = h('select', { class: 'lsel', 'data-testid': testid });
  if (mixed) el.append(h('option', { value: 'mixed', text: t('part.mixed'), selected: true, disabled: true }));
  const name = auto && q.get(auto, 'material')?.name;
  el.append(h('option', { value: '', text: name ? tf('material.auto', { name }) : t('material.none'), selected: !mixed && !value }));
  for (const m of q.materials()) el.append(h('option', { value: m.id, text: m.name, selected: !mixed && m.id === value }));
  el.addEventListener('change', () => (el.blur(), onChange((el.value || null) as GlobalId | null)));
  return el;
}

/** 마감색 고르기. null = 재료의 기본색 */
export function finishSelect(q: ModelQuery, value: GlobalId | null, onChange: (id: GlobalId | null) => void, testid: string, mixed = false): HTMLSelectElement {
  const el = h('select', { class: 'lsel', 'data-testid': testid });
  if (mixed) el.append(h('option', { value: 'mixed', text: t('part.mixed'), selected: true, disabled: true }));
  el.append(h('option', { value: '', text: t('finish.none'), selected: !mixed && !value }));
  for (const f of q.finishes()) el.append(h('option', { value: f.id, text: f.name, selected: !mixed && f.id === value }));
  el.addEventListener('change', () => (el.blur(), onChange((el.value || null) as GlobalId | null)));
  return el;
}

/** 구성 고르기. value가 null이면 first(따름·여러 값)가 골라져 있다 */
function partSelect(q: ModelQuery, value: PartRole | null, onChange: (p: PartRole | null) => void, testid: string, first?: { readonly text: string; readonly disabled?: boolean }, label = (p: PartRole) => partName(q, p)): HTMLSelectElement {
  const el = h('select', { 'data-testid': testid, class: 'lsel' });
  if (first) el.append(h('option', { value: '', text: first.text, selected: value === null, disabled: first.disabled }));
  for (const p of allParts(q)) el.append(h('option', { value: p, text: label(p), selected: p === value }));
  el.addEventListener('change', () => {
    onChange((el.value || null) as PartRole | null);
    el.blur();
  });
  return el;
}

/** 모델 인플레이스 편집 모드 */
export function inPlaceEditorProps(ip: InPlaceEditor, q: ModelQuery, act: PropsActions): HTMLElement[] {
  const out: HTMLElement[] = [h('h3', { text: ip.editingId ? `${t('props.inPlaceEditing')} — ${shown(ip.setup.editing!.name)}` : t('props.inPlace') })];
  const s = ip.forms.filter((f) => !f.void).length;
  out.push(row(t('props.forms'), ro(tf('props.formsCount', { s, v: ip.forms.length - s })), 'prop-ip-forms'));
  out.push(row(t('props.kernelVolume'), ro(s ? kernelVolumeText(ip) : '—'), 'prop-ip-volume'), ...partVolumeRows(ip.partVolumes, 'prop-ip-volume', q));
  out.push(row(t('part.elementDefault'), ro(partName(q, ip.part)), 'prop-ip-part'));
  const planeRow: HTMLElement[] = [ro(act.planeLabel ?? tf('props.workPlane.value', { name: ip.setup.levelName, z: fmtS(ip.setup.baseZ) }))];
  if (act.planeLabel) {
    const b = h('button', { class: 'ibtn', text: '×', title: t('props.workPlane.reset'), 'data-testid': 'ip-plane-reset' });
    b.addEventListener('click', () => act.resetPlane());
    planeRow.push(b);
  }
  out.push(row(t('props.workPlane'), h('div', { class: 'planerow' }, ...planeRow), 'prop-ip-plane'));
  if (ip.picked.length > 1) return [...out, ...manyFormProps(ip, q, act), help(t('help.inPlaceMany'))];
  const f = ip.form(ip.selected);
  if (f) {
    out.push(sec(t('props.form')));
    const kind = h('select', { 'data-testid': 'prop-form-kind', class: 'lsel' });
    kind.append(h('option', { value: 'solid', text: t('props.formKind.solid'), selected: !f.void }), h('option', { value: 'void', text: t('props.formKind.void'), selected: !!f.void }));
    kind.addEventListener('change', () => {
      act.formParam({ void: kind.value === 'void' });
      kind.blur();
    });
    if (f.kind !== 'mesh') out.push(row(t('props.formKind'), kind)); // 면 덩어리는 보이드가 될 수 없다
    const all = f.void ? t('part.voidAll') : tf('part.follow', { name: partName(q, ip.part) });
    out.push(row(t('param.part'), partSelect(q, f.part ?? null, (part) => act.formParam({ part }), 'prop-form-part', { text: all }, f.void ? (p) => tf('part.voidOnly', { name: partName(q, p) }) : undefined)));
    if (f.void) {
      const all = ip.cuttable(f);
      const left = all.filter((s) => f.uncut?.includes(s.id)).length;
      const line: HTMLElement[] = [ro(left ? tf('props.cuts.some', { n: all.length - left, all: all.length }) : t('props.cuts.all'))];
      if (left) {
        const b = h('button', { class: 'ibtn', text: '×', title: t('props.cuts.reset'), 'data-testid': 'form-cut-all' });
        b.addEventListener('click', () => act.cutAll());
        line.push(b);
      }
      out.push(row(t('props.cuts'), h('div', { class: 'planerow' }, ...line), 'prop-form-cuts'));
    }
    if (!f.void) out.push(row(t('param.material'), materialSelect(q, f.material ?? null, formMaterial({ ...f, material: undefined } as typeof f, ip.base), (material) => act.formParam({ material }), 'prop-form-material')), row(t('param.finish'), finishSelect(q, f.finish ?? null, (finish) => act.formParam({ finish }), 'prop-form-finish')));
    out.push(row(t('props.formMethod'), ro(t(f.kind === 'revolve' ? 'form.revolve' : f.kind === 'sweep' ? 'form.sweep' : f.kind === 'sweep3d' ? 'form.sweep3d' : f.kind === 'mesh' ? 'form.mesh' : 'form.extrusion')), 'prop-form-method'));
    if (f.kind === undefined || f.kind === 'extrude') {
      out.push(row(`${t('props.formStart')} (mm)`, numberInput(f.start, (v) => act.formParam({ start: v }), 'prop-form-start')));
      out.push(row(`${t('props.formEnd')} (mm)`, numberInput(f.end, (v) => act.formParam({ end: v }), 'prop-form-end')));
    }
    if ((f.kind === 'sweep' || f.kind === 'sweep3d') && !f.path.closed) {
      const b = h('button', { class: 'pbtn', text: t(f.endProfile ? 'props.endProfile.edit' : 'props.endProfile.add'), 'data-testid': 'form-end-edit' });
      b.addEventListener('click', () => act.editEnd());
      const line: HTMLElement[] = [ro(t(f.endProfile ? 'props.endProfile.own' : 'props.endProfile.same')), b];
      if (f.endProfile) {
        const x = h('button', { class: 'ibtn', text: '×', title: t('props.endProfile.reset'), 'data-testid': 'form-end-reset' });
        x.addEventListener('click', () => act.dropEnd());
        line.push(x);
      }
      out.push(row(t('props.endProfile'), h('div', { class: 'planerow' }, ...line), 'prop-form-end-profile'));
    }
    if (f.kind !== undefined) {
      if (f.kind === 'revolve') {
        out.push(row(`${t('props.angleStart')} (°)`, numberInput(f.startAngle, (v) => act.formParam({ startAngle: v }), 'prop-form-angle0')));
        out.push(row(`${t('props.angleEnd')} (°)`, numberInput(f.endAngle, (v) => act.formParam({ endAngle: v }), 'prop-form-angle1')));
      }
      if (f.kind === 'sweep3d') out.push(row(t('path3d.length'), ro(`${fmtS(pathLength(f.path))} mm`), 'prop-form-pathlen'));
      else if (f.kind === 'mesh') out.push(help(t('help.mesh')));
      else if ('z' in f.plane) out.push(row(`${t('props.planeZ')} (mm)`, numberInput(f.plane.z, (v) => act.formParam({ planeZ: v }), 'prop-form-planeZ')));
      else out.push(row(t('props.workPlane'), ro(planeText(f.plane)), 'prop-form-plane'));
      if (ip.badForm()?.id === f.id) out.push(h('div', { class: 'help warn', 'data-testid': 'prop-form-bad', text: t('msg.formInvalid') }));
    }
  }
  if (f) out.push(help(t('help.part.form')));
  out.push(help(t('help.inPlace')));
  return out;
}

/** 형상을 여러 개 골랐을 때: 구분, 재료, 마감색을 한꺼번에 */
function manyFormProps(ip: InPlaceEditor, q: ModelQuery, act: PropsActions): HTMLElement[] {
  const forms = ip.picked.map((id) => ip.form(id)!);
  const solids = forms.filter((f) => !f.void);
  const out = [sec(t('props.form')), row(t('props.picked'), ro(tf('props.formsCount', { s: solids.length, v: forms.length - solids.length })), 'prop-form-picked')];
  /** 값이 모두 같으면 그 값, 아니면 섞임 */
  const common = <T>(of: readonly DraftForm[], get: (f: DraftForm) => T | undefined): { value: T | null; mixed: boolean } => {
    const all = new Set(of.map((f) => get(f) ?? null));
    return { value: all.size === 1 ? [...all][0]! : null, mixed: all.size > 1 };
  };
  if (!solids.length || solids.length === forms.length) {
    const p = common(forms, (f) => f.part);
    const none = solids.length ? tf('part.follow', { name: partName(q, ip.part) }) : t('part.voidAll');
    out.push(row(t('param.part'), partSelect(q, p.value, (part) => act.formParam({ part }), 'prop-form-part', { text: p.mixed ? t('part.mixed') : none, disabled: p.mixed })));
  }
  if (solids.length) {
    const [m, c] = [common(solids, (f) => f.material), common(solids, (f) => f.finish)];
    out.push(row(t('param.material'), materialSelect(q, m.value, null, (material) => act.formParam({ material }), 'prop-form-material', m.mixed)));
    out.push(row(t('param.finish'), finishSelect(q, c.value, (finish) => act.formParam({ finish }), 'prop-form-finish', c.mixed)));
  }
  return out;
}

/** 작업면의 종류: 수평면 높이, 수직면, 경사면 각도 */
export function planeText(p: WorkPlane): string {
  if ('z' in p) return tf('props.workPlane.flat', { z: fmtS(p.z) });
  if ('line' in p) return t('props.workPlane.vertical');
  const tilt = (Math.acos(Math.min(1, Math.abs(p.normal[2]))) * 180) / Math.PI;
  return tilt > 89.95 ? t('props.workPlane.upright') : tf('props.workPlane.tilted', { a: Math.round(tilt * 10) / 10 });
}

/** 참조 평면을 골랐을 때 */
export function refPlaneProps(r: RefPlane, act: { edit(change: { name: string }): void; remove(): void }): HTMLElement[] {
  const del = h('button', { class: 'lv-add', 'data-testid': 'prop-ref-delete', text: t('props.refPlane.delete') });
  del.addEventListener('click', () => act.remove());
  return [
    h('h3', { text: `${t('props.title')} — ${t('op.refPlane')}` }),
    row(t('props.name'), textInput(r.name, (v) => v.trim() && act.edit({ name: v }), 'prop-ref-name')),
    row(t('props.refPlane.kind'), ro(planeText(refPlaneToWork(r))), 'prop-ref-kind'),
    row('', del),
    help(t('help.refPlane')),
  ];
}

/** 레벨 고르기: "이름 (높이)" */
export function levelSelect(q: ModelQuery, value: GlobalId | null, onChange: (id: GlobalId) => void, testid: string, disabled = false): HTMLSelectElement {
  const el = h('select', { 'data-testid': testid, class: 'lsel' });
  for (const l of q.levels()) el.append(h('option', { value: l.id, text: tf('props.levelOption', { name: l.name, z: fmtS(l.elevation) }), selected: l.id === value }));
  el.disabled = disabled;
  el.addEventListener('change', () => {
    onChange(el.value as GlobalId);
    el.blur();
  });
  return el;
}

export const row = (label: string, value: Child, testid?: string) =>
  h('div', { class: 'prow', 'data-testid': testid }, h('label', { text: label }), h('div', { class: 'v' }, value));
export const ro = (text: string) => h('div', { class: 'ro', text });
export const sec = (label: string) => h('div', { class: 'sec', text: label });
export const help = (...lines: string[]) => h('div', { class: 'help' }, ...lines.flatMap((l, i) => (i ? [h('br'), rich(l)] : [rich(l)])));

/** 입력칸의 Enter는 값만 넣는다. 창까지 올라가면 그리던 도구가 같이 끝난다. */
function commitOnEnter(e: KeyboardEvent, el: HTMLInputElement): void {
  if (e.key !== 'Enter') return;
  e.stopPropagation();
  el.blur();
}

export function numberInput(value: number, onCommit: (v: number) => void, testid: string, attrs: Record<string, string> = {}): HTMLInputElement {
  const el = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'n', value: fmt(value), 'data-testid': testid, ...attrs });
  el.addEventListener('change', () => {
    const v = calc(el.value); // "3600/2" 같은 셈도 된다
    if (Number.isFinite(v)) el.value = fmt(v);
    onCommit(v);
  });
  el.addEventListener('keydown', (e) => commitOnEnter(e, el));
  return el;
}

export function textInput(value: string, onCommit: (v: string) => void, testid: string): HTMLInputElement {
  const el = h('input', { class: 'l', value, 'data-testid': testid });
  el.addEventListener('change', () => onCommit(nameValue(el)));
  el.addEventListener('keydown', (e) => commitOnEnter(e, el));
  return el;
}

const TOOL_NAME: Record<SketchTool, TermKey> = {
  modify: 'tool.modify',
  line: 'tool.line',
  rect: 'tool.rect',
  arc: 'tool.arc',
  arcCenter: 'tool.arcCenter',
  arcTangent: 'tool.arcTangent',
  pick: 'tool.pick',
  circle: 'tool.circle',
  polygon: 'tool.polygon',
  spline: 'tool.spline',
  offset: 'tool.offset',
  fillet: 'tool.fillet',
  trim: 'tool.trim',
  split: 'tool.split',
  axis: 'tool.axis',
};

/** 인플레이스 형상 스케치의 제목 */
export function formSketchTitle(form: FormSketchInfo, editing: boolean): TermKey {
  if (form.kind === 'wall') return 'ribbon.tab.wallProfile';
  if (form.kind === 'lot') return 'ribbon.tab.lot';
  if (form.kind === 'area') return 'ribbon.tab.area';
  if (form.kind === 'path') return form.void ? 'ribbon.tab.pathVoid' : 'ribbon.tab.pathSolid';
  if (form.kind === 'profile' && form.end) return form.void ? 'ribbon.tab.endVoid' : 'ribbon.tab.endSolid';
  if (form.kind === 'profile') return form.void ? 'ribbon.tab.profileVoid' : 'ribbon.tab.profileSolid';
  if (form.kind === 'revolve') return form.void ? 'ribbon.tab.revolveVoid' : 'ribbon.tab.revolveSolid';
  return editing ? 'ribbon.tab.formEdit' : form.void ? 'ribbon.tab.formVoid' : 'ribbon.tab.formSolid';
}

export function sketchProps(sk: SketchController, q: ModelQuery, act: PropsActions, own?: { readonly title: string; readonly rows: readonly HTMLElement[] }): HTMLElement[] {
  const s = sk.session.state;
  const form = sk.setup.form;
  const title = own ? own.title : form ? t(formSketchTitle(form, !!sk.editingId)) : t(sk.editingId ? 'props.sketchEdit' : 'props.sketch');
  const out: HTMLElement[] = [h('h3', { text: title })];
  if (sk.setup.editing && (!form || form.kind === 'wall')) out.push(row(t('props.editTarget'), ro(sk.setup.editing.name)));
  out.push(sec(t('group.constraints')));
  if (form) {
    // 인플레이스 형상: 익스트루전 시작·끝 (새 형상만 — 고칠 때는 형상의 값을 그대로 둔다)
    if (form.kind === 'revolve') {
      out.push(row(`${t('props.angleStart')} (°)`, numberInput(sk.angles.start, (v) => act.sketchParam('angleStart', v), 'prop-sk-angle0')));
      out.push(row(`${t('props.angleEnd')} (°)`, numberInput(sk.angles.end, (v) => act.sketchParam('angleEnd', v), 'prop-sk-angle1')));
      out.push(row(t('tool.axis'), ro(t(s.axis ? 'props.axisSet' : 'props.axisNone')), 'prop-sk-axis'));
    }
    if ((form.kind === 'revolve' || form.kind === 'path') && act.planeZ !== null)
      out.push(row(`${t('props.planeZ')} (mm)`, numberInput(act.planeZ, (v) => act.sketchParam('planeZ', v), 'prop-sk-planeZ')));
    if (form.kind === 'extrude' && !sk.editingId) {
      out.push(row(`${t('props.formStart')} (mm)`, numberInput(sk.baseOffset, (v) => act.sketchParam('formStart', v), 'prop-sk-start')));
      out.push(row(`${t('props.formEnd')} (mm)`, numberInput(sk.baseOffset + sk.height, (v) => act.sketchParam('formEnd', v), 'prop-sk-end')));
    }
  } else if (own) out.push(...own.rows);
  else {
    out.push(row(`${t('param.height')} (mm)`, numberInput(sk.height, (v) => act.sketchParam('height', v), 'prop-sk-height')));
    out.push(row(`${t('param.baseOffset')} (mm)`, numberInput(sk.baseOffset, (v) => act.sketchParam('baseOffset', v), 'prop-sk-base')));
  }
  // 작업 기준면: 새 스케치는 레벨을 고를 수 있고, 편집 중·인플레이스 형상은 고정
  out.push(
    row(
      t('props.workPlane'),
      form?.vertical ? ro(form.planeName ?? t(form.end ? 'props.workPlane.end' : form.kind === 'profile' ? 'props.workPlane.profile' : 'props.workPlane.vertical')) : form?.planeName ? ro(form.planeName) : sk.editingId || form ? ro(tf('props.workPlane.value', { name: sk.setup.levelName, z: fmtS(sk.setup.elevation) })) : levelSelect(q, sk.setup.levelId, (id) => act.setActiveLevel(id), 'prop-sk-level'),
      'prop-workplane',
    ),
  );
  out.push(sec(t('props.sketchSection')));
  out.push(row(t('props.tool'), ro(t(TOOL_NAME[sk.tool])), 'prop-tool'));
  if (sk.tool === 'pick' && sk.canPickHeight) {
    out.push(checkbox(t('props.pickHeight'), sk.options.pickHeight, (v) => ((sk.options.pickHeight = v), sk.redraw(), act.refresh()), 'opt-pick-height'));
    out.push(help(t('help.pickHeight')));
  }
  if (sk.tool === 'split') out.push(checkbox(t('props.splitInner'), sk.options.splitInner, (v) => ((sk.options.splitInner = v), sk.cancelSplit(), act.refresh()), 'opt-split-inner'), help(t('help.split')));
  if (sk.tool === 'polygon') out.push(row(t('props.sides'), numberInput(sk.options.sides, (v) => act.sketchParam('sides', v), 'prop-sides', { step: '1', min: '3', max: '64' })));
  if (sk.tool === 'offset') out.push(row(`${t('props.offsetDistance')} (mm)`, numberInput(sk.options.offset, (v) => act.sketchParam('offset', v), 'prop-offset')), checkbox(t('props.offsetCopy'), sk.options.offsetCopy, (v) => ((sk.options.offsetCopy = v), sk.redraw(), act.refresh()), 'opt-offset-copy'));
  if (sk.tool === 'fillet') out.push(row(`${t('props.filletRadius')} (mm)`, numberInput(sk.options.fillet, (v) => act.sketchParam('fillet', v), 'prop-fillet')));
  out.push(row(t('props.loops'), ro(tf('props.count', { n: s.loops.length })), 'prop-loops'));
  out.push(row(t('props.opens'), ro(tf('props.count', { n: s.opens.length })), 'prop-opens'));
  out.push(row(t('props.pending'), ro(tf('props.count', { n: sk.pendingCount() }))));
  out.push(
    help(
      t('help.sketch.number'),
      t('help.sketch.ortho'), t('help.sketch.lineSnap'),
      t('help.sketch.dirSnap'),
      t('help.sketch.close'),
      t('help.sketch.arc'),
      t('help.sketch.arcMore'),
      t('help.sketch.endChain'),
      t('help.sketch.pick'),
      t('help.sketch.circle'),
      ...(sk.canSpline ? [t('help.sketch.spline')] : []),
      t('help.sketch.offsetFillet'),
      t('help.sketch.modify'),
      t('help.sketch.dims'),
      t(sk.editingId ? 'help.sketch.editOneLoop' : 'help.sketch.manyLoops'),
    ),
  );
  return out;
}

export function elementProps(el: Element, q: ModelQuery, registry: ParameterRegistry, act: PropsActions, kernel?: KernelInfo | null): HTMLElement[] {
  const r = el.recipe;
  const out: HTMLElement[] = [h('h3', { text: `${t('props.title')} — ${tWithIfc(r.kind === 'inPlace' ? 'element.inPlace' : 'element.genericExtrusion')}` })];
  out.push(row(t('props.name'), textInput(el.name, (v) => act.rename(el.id, v), 'prop-name')));
  const type = q.typeOf(el.id);
  out.push(row(t('props.type'), ro(type?.name ?? t('props.none'))));
  out.push(row(t('props.baseLevel'), levelSelect(q, q.levelOf(el.id)?.id ?? null, (id) => act.setElementLevel([el.id], id), 'prop-level')));
  out.push(row(t('param.part'), partSelect(q, elementPart(el, registry), (p) => p && act.setPart([el.id], p), 'prop-part')));
  out.push(row(t('param.material'), materialSelect(q, registry.valueOf(el.params, 'material') as GlobalId | null, q.defaultMaterial(elementPart(el, registry)), (m) => act.setMaterial([el.id], m), 'prop-material')));
  out.push(row(t('param.finish'), finishSelect(q, registry.valueOf(el.params, 'finish') as GlobalId | null, (f) => act.setFinish([el.id], f), 'prop-finish')));
  if (r.kind === 'inPlace' && r.forms.some((f) => f.part)) out.push(help(t('help.part.mixed')));
  const derived = q.derived(el, registry);
  const groups: ParamGroup[] = ['constraints', 'dimensions', 'identity'];
  for (const g of groups) {
    const defs = registry.forClass(el.ifcClass, 'instance', r.kind).filter((d) => d.group === g && d.key !== 'part' && d.key !== 'material' && d.key !== 'finish'); // 구분과 재료는 위에
    if (!defs.length) continue;
    out.push(sec(t(`group.${g}` as TermKey)));
    for (const d of defs) {
      const label = t(d.termKey);
      if (d.derived) {
        // 인플레이스 체적은 형상 커널(불리언) 결과
        const v = !derived
          ? d.key === 'volume'
            ? kernelVolumeText(kernel)
            : ''
          : d.key === 'footprintArea'
            ? `${(derived.footprintArea / 1e6).toFixed(4)} m²`
            : d.key === 'volume'
              ? `${(derived.volume / 1e9).toFixed(4)} m³`
              : '';
        out.push(row(label, ro(v), `prop-${d.key}`));
        if (d.key === 'volume') out.push(...partVolumeRows(kernel?.parts, 'prop-volume', q));
        continue;
      }
      const value = registry.valueOf(el.params, d.key);
      if (d.dataType === 'length') out.push(row(`${label} (mm)`, numberInput(Number(value), (v) => act.setParam(el.id, d.key, v), `prop-${d.key}`)));
      else if (d.dataType === 'text') out.push(row(label, textInput(String(value ?? ''), (v) => act.setParam(el.id, d.key, v), `prop-${d.key}`)));
      else out.push(row(label, ro(String(value ?? ''))));
    }
  }
  if (r.kind === 'inPlace') {
    const s = r.forms.filter((f) => !f.void).length;
    out.push(sec(t('props.forms')));
    out.push(row(t('props.forms'), ro(tf('props.formsCount', { s, v: r.forms.length - s })), 'prop-forms'));
    out.push(help(t('help.inPlaceElement')));
    return out;
  }
  if (r.kind !== 'extrusion') return out;
  const loop = profileToLoop(r.profile);
  const circle = circleInfo(loop);
  out.push(sec(tf('props.vertices', { n: loop.length })));
  if (circle) out.push(row(t('props.circle'), ro(tf('props.circle.value', { x: fmt(circle.center[0]), y: fmt(circle.center[1]), r: fmtS(circle.radius) }))));
  loop.forEach((p, i) => {
    out.push(row(`P${i + 1}`, ro(`${fmt(p[0])}, ${fmt(p[1])}`)));
    const b = bulgeOf(p);
    if (b) {
      const ai = arcInfo(p, loop[(i + 1) % loop.length]!, b);
      out.push(row(`　↳ ${t('props.arc')}`, ro(tf('props.arc.value', { r: fmtS(ai.radius), deg: fmtS((Math.abs(ai.sweep) * 180) / Math.PI) }))));
    }
  });
  const holes = r.profile.holes ?? [];
  if (holes.length) out.push(row(t('props.holes'), ro(tf('props.count', { n: holes.length })), 'prop-holes'));
  return out;
}

/** 열린 뷰의 속성 (아무것도 고르지 않았을 때, 레빗처럼) */
function viewProps(q: ModelQuery, act: PropsActions): HTMLElement[] {
  const v = act.activeView;
  if (!v) return [];
  const out: HTMLElement[] = [h('h3', { text: `${t('props.title')} — ${t(v.viewType === '3d' && v.camera ? 'props.view.camera' : `props.view.${v.viewType}`)}` })];
  out.push(row(t('props.view.name'), textInput(v.name, (s) => act.editView({ name: s }), 'prop-view-name')));
  if (v.viewType !== '3d') out.push(row(t('props.view.scale'), textInput(fmtS(viewScale(v)), (s) => (Number(s) >= 1 && Number(s) <= 10000 ? act.editView({ scale: Number(s) }) : act.toast(t('msg.needNumber'))), 'prop-view-scale')));
  if (v.viewType === 'plan') {
    const level = q.get(v.levelId, 'level');
    out.push(row(t('spatial.level'), ro(level ? `${shown(level.name)} (${fmtS(level.elevation)})` : '—'), 'prop-view-level'));
    out.push(sec(t('props.view.range')));
    out.push(row(`${t('props.view.cutHeight')} (mm)`, numberInput(v.cutHeight, (n) => Number.isFinite(n) && act.editView({ cutHeight: n }), 'prop-view-cut')));
    out.push(row(`${t('props.view.viewDepth')} (mm)`, numberInput(v.viewDepth, (n) => Number.isFinite(n) && act.editView({ viewDepth: n }), 'prop-view-depth')));
    out.push(help(t('help.viewRange')));
  } else if (v.viewType === 'section' || v.viewType === 'elevation') {
    const button = (text: string, id: string, run: () => void) => {
      const b = h('button', { class: 'lv-add', 'data-testid': id, text });
      b.addEventListener('click', run);
      return b;
    };
    if (v.viewType === 'section') {
      const [a, b] = v.line;
      out.push(row(`${t('props.view.sectionLength')} (mm)`, ro(fmtS(Math.hypot(b[0] - a[0], b[1] - a[1]))), 'prop-view-length'));
      out.push(row(`${t('props.view.viewDepth')} (mm)`, numberInput(v.depth, (n) => (n >= 1 ? act.editView({ depth: n }) : act.toast(t('sketch.msg.positive'))), 'prop-view-section-depth')));
      out.push(row(t('props.view.direction'), button(t('props.view.flip'), 'prop-view-flip', () => act.editView({ line: [b, a] }))));
    } else out.push(row(`${t('props.view.angle')} (°)`, numberInput(v.angle, (n) => Number.isFinite(n) && act.editView({ angle: n }), 'prop-view-angle')));
    if (act.openView) out.push(row('', button(t('props.view.open'), 'prop-view-open', act.openView)));
    out.push(row('', button(t('props.view.delete'), 'prop-view-delete', () => act.deleteView())));
    out.push(help(t(v.viewType === 'section' ? 'help.section' : 'help.elevation')));
  } else {
    const button = (text: string, id: string, run: () => void, on = false) => {
      const b = h('button', { class: `lv-add${on ? ' on' : ''}`, 'data-testid': id, text });
      b.addEventListener('click', run);
      return b;
    };
    const c = v.camera;
    if (c) {
      // 높이는 그 점 아래의 레벨에서 잰다
      const height = (key: 'eye' | 'target') => {
        const levels = q.levels();
        const level = levels.filter((l) => l.elevation <= c.eye[2]).at(-1) ?? levels[0];
        const base = level?.elevation ?? 0;
        const r = row(t(`props.camera.${key}`), numberInput(c[key][2] - base, (n) => (Number.isFinite(n) ? act.editView({ camera: { [key]: [c[key][0], c[key][1], base + n] } }) : act.toast(t('msg.needNumber'))), `prop-camera-${key}`));
        r.title = tf('props.camera.from', { level: level?.name ?? '' });
        return r;
      };
      out.push(height('eye'), height('target'));
      const lens = (n: number) => (n >= LENS_RANGE[0] && n <= LENS_RANGE[1] ? act.editView({ camera: { lens: n } }) : act.toast(t('msg.cameraLens')));
      out.push(row(t('props.camera.lens'), numberInput(c.lens, lens, 'prop-camera-lens')));
      out.push(row('', h('div', { class: 'lens-row' }, ...LENSES.map((n) => button(String(n), `prop-lens-${n}`, () => lens(n), c.lens === n)))));
      out.push(row(t('props.camera.fov'), ro(`${Math.round(fieldOfView(c.lens))}°`), 'prop-camera-fov'));
      out.push(checkbox(t('props.camera.upright'), !!c.upright, (on) => act.editView({ camera: { upright: on } }), 'prop-camera-upright'));
      if (act.openView) out.push(row('', button(t('props.view.open'), 'prop-view-open', act.openView)));
    }
    const on = h('button', { class: 'lv-add', 'data-testid': 'prop-view-sbox', text: t(v.sectionBox ? 'props.view.sboxOff' : 'props.view.sboxOn') });
    on.addEventListener('click', () => act.toggleSectionBox());
    if (!c || !act.openView) out.push(row(t('props.sectionBox'), on));
    if (c) out.push(row('', button(t('props.view.delete'), 'prop-view-delete', () => act.deleteView())), help(t('help.cameraView')));
    else out.push(row('', button(t('props.camera.make'), 'prop-camera-make', () => act.makeCamera())));
  }
  return out;
}

export function projectProps(q: ModelQuery, act: PropsActions): HTMLElement[] {
  const project = q.project();
  const out: HTMLElement[] = [...viewProps(q, act), h('h3', { text: `${t('props.title')} — ${t('spatial.project')}` })];
  out.push(row(t('props.projectName'), textInput(project.name, (v) => act.rename(project.id, v), 'prop-project-name')));
  out.push(...levelList(q, act));
  out.push(sec(t('props.model')));
  out.push(row(t('props.elementCount'), ro(tf('props.count', { n: q.all('element').length })), 'prop-element-count'));
  out.push(row(t('props.units'), ro(t('status.units'))));
  out.push(help(t('help.start'), t('help.view'), t('help.select')));
  return out;
}

/** 레벨 목록: 이름·높이 편집, 현재 레벨 고르기, 추가·삭제 (모두 명령으로) */
function levelList(q: ModelQuery, act: PropsActions): HTMLElement[] {
  const levels = q.levels().slice().reverse(); // 레빗처럼 위층이 위에
  const out: HTMLElement[] = [sec(tf('props.levels', { n: levels.length }))];
  for (const l of levels) {
    const active = l.id === act.activeLevelId;
    const pick = h('button', { class: `lv-pick${active ? ' on' : ''}`, title: t('props.level.activeTitle'), 'data-testid': `level-active-${l.name}`, text: active ? '●' : '○' });
    pick.addEventListener('click', () => act.setActiveLevel(l.id));
    const name = h('input', { class: 'l lv-name', value: l.name, 'data-testid': `level-name-${l.name}`, title: t('props.level.name') });
    name.addEventListener('change', () => (name.value.trim() ? act.editLevel(l.id, { name: nameValue(name) }) : act.toast(t('msg.needName'))));
    name.addEventListener('keydown', (e) => commitOnEnter(e, name));
    const z = numberInput(l.elevation, (v) => (Number.isFinite(v) ? act.editLevel(l.id, { elevation: v }) : act.toast(t('msg.needNumber'))), `level-z-${l.name}`, { title: t('props.level.elevation') });
    z.classList.add('lv-z');
    const del = h('button', { class: 'lv-del', title: t('props.level.delete'), 'data-testid': `level-del-${l.name}`, text: '×' });
    del.addEventListener('click', () => act.deleteLevel(l.id));
    out.push(h('div', { class: `lvrow${active ? ' on' : ''}`, 'data-testid': `level-row-${l.name}` }, pick, name, z, h('span', { class: 'lv-unit', text: 'mm' }), del));
  }
  const add = h('button', { class: 'lv-add', 'data-testid': 'level-add', text: t('props.level.add') });
  add.addEventListener('click', () => act.addLevel());
  out.push(h('div', { class: 'lvadd' }, add));
  return out;
}

/** 여러 요소를 골랐을 때 */
export function multiProps(els: readonly Element[], q: ModelQuery, registry: ParameterRegistry, act: PropsActions, extra: readonly HTMLElement[] = []): HTMLElement[] {
  const out: HTMLElement[] = [h('h3', { text: tf('props.multi', { n: els.length }) })];
  out.push(row(t('props.elementCount'), ro(tf('props.count', { n: els.length })), 'prop-selection-count'));
  out.push(...extra);
  // 벽과 바닥의 구성은 유형의 레이어마다 정하므로 섞이면 보이지 않는다
  const walls = els.some((e) => isLayered(e) || e.recipe.kind === 'family');
  const parts = new Set(els.map((e) => elementPart(e, registry)));
  const one = parts.size === 1 ? [...parts][0]! : null;
  if (!walls) out.push(row(t('param.part'), partSelect(q, one, (p) => p && act.setPart(els.map((e) => e.id), p), 'prop-part', one ? undefined : { text: t('part.mixed'), disabled: true })));
  if (!walls) {
    const own = new Set(els.map((e) => registry.valueOf(e.params, 'material') as GlobalId | null));
    out.push(row(t('param.material'), materialSelect(q, own.size === 1 ? [...own][0]! : null, one ? q.defaultMaterial(one) : null, (m) => act.setMaterial(els.map((e) => e.id), m), 'prop-material', own.size > 1)));
    const fins = new Set(els.map((e) => registry.valueOf(e.params, 'finish') as GlobalId | null));
    out.push(row(t('param.finish'), finishSelect(q, fins.size === 1 ? [...fins][0]! : null, (f) => act.setFinish(els.map((e) => e.id), f), 'prop-finish', fins.size > 1)));
  }
  els.slice(0, 12).forEach((e, i) => out.push(row(String(i + 1), ro(e.name))));
  if (els.length > 12) out.push(row('…', ro(tf('props.count', { n: els.length - 12 }))));
  out.push(help(t('help.multi')));
  return out;
}

export function checkbox(label: string, value: boolean, onChange: (v: boolean) => void, testid: string): HTMLElement {
  const box = h('input', { type: 'checkbox', 'data-testid': testid, class: 'chk' });
  box.checked = value;
  box.addEventListener('change', () => {
    onChange(box.checked);
    box.blur();
  });
  const r = row(label, box);
  r.querySelector('label')?.addEventListener('click', () => box.click());
  return r;
}

/** 작업면을 고르는 중의 선택지 */
export interface PlaneChoices {
  setMode(mode: 'face' | 'points'): void;
  /** 이름으로: 레벨과 참조 평면 */
  readonly levels: readonly { readonly id: GlobalId; readonly text: string }[];
  readonly refs: readonly { readonly id: GlobalId; readonly text: string }[];
  choose(id: GlobalId): void;
}

function planeChooser(op: 'workPlane' | 'pickFace', ch: PlaneChoices, level: () => void): HTMLElement[] {
  const mode = (m: 'face' | 'points', on: boolean) => {
    const b = h('button', { class: `pbtn${on ? ' primary' : ''}`, text: t(m === 'face' ? 'op.plane.face' : 'op.plane.points'), 'data-testid': `op-plane-${m}` });
    b.addEventListener('click', () => !on && ch.setMode(m));
    return b;
  };
  const sel = h('select', { class: 'lsel', 'data-testid': 'op-plane-name' });
  sel.append(h('option', { value: '', text: t('op.plane.choose') }));
  const group = (label: string, items: PlaneChoices['levels']) => {
    if (items.length) sel.append(h('optgroup', { label }, ...items.map((x) => h('option', { value: x.id, text: x.text }))));
  };
  group(t('op.refPlane'), ch.refs);
  group(t('op.plane.levels'), ch.levels);
  sel.addEventListener('change', () => {
    const id = sel.value as GlobalId;
    sel.blur();
    if (id) ch.choose(id);
  });
  const lv = h('button', { class: 'pbtn', text: t('op.workPlane.level'), 'data-testid': 'op-level-plane' });
  lv.addEventListener('click', level);
  return [row(t('op.plane.how'), h('div', { class: 'planerow' }, mode('face', op === 'pickFace'), mode('points', op === 'workPlane'))), row(t('op.plane.name'), sel), row('', lv), help(t(op === 'pickFace' ? 'help.pickFace' : 'help.workPlane'))];
}

/** 줄눈 맞추는 중 */
export function jointProps(op: JointTool, changed: () => void, end: () => void): HTMLElement[] {
  const btn = (key: TermKey, id: string, cls: string, f: () => void, off = false) => {
    const b = h('button', { class: cls, text: t(key), 'data-testid': id });
    b.disabled = off;
    b.addEventListener('click', f);
    return b;
  };
  return [
    h('h3', { text: tf('props.op', { op: op.label }) }),
    checkbox(t('op.joints.together'), op.together, (v) => (op.setTogether(v), changed()), 'opt-joints-together'),
    row('', h('div', {}, btn('op.joints.done', 'op-joints-done', 'pbtn primary', end), ' ', btn('op.joints.reset', 'op-joints-reset', 'pbtn', () => op.reset(), !op.busy))),
    help(t('help.joints')),
  ];
}

/** 이동·복사·대칭 중: 도구 이름과 옵션 (레빗 옵션 막대 자리) */
export function opProps(op: TransformTool | EdgePicker | Path3DTool | FacePicker | OpeningTool | DimensionTool, opt: TransformOptions, changed: () => void, confirm: () => void, planes: PlaneChoices, lines?: { readonly count: number; clear(): void }): HTMLElement[] {
  const out: HTMLElement[] = [h('h3', { text: tf('props.op', { op: op.label }) })];
  if (op.op === 'move') out.push(checkbox(t('op.opt.detach'), opt.detach, (v) => ((opt.detach = v), changed()), 'opt-detach'));
  if (op.op === 'copy') out.push(checkbox(t('op.opt.multiple'), opt.multiple, (v) => ((opt.multiple = v), changed()), 'opt-multiple'));
  if (op.op === 'mirrorPick' || op.op === 'mirrorDraw') out.push(checkbox(t('op.opt.copy'), opt.mirrorCopy, (v) => ((opt.mirrorCopy = v), changed()), 'opt-mirror-copy'));
  if (op.op === 'rotate') out.push(checkbox(t('op.opt.copy'), opt.rotateCopy, (v) => ((opt.rotateCopy = v), changed()), 'opt-rotate-copy'), help(t('help.rotate')));
  if (op.op === 'scale') return [...out, help(t('help.scale'))];
  if (op.op === 'workPlane' || op.op === 'pickFace') return [...out, ...planeChooser(op.op, planes, confirm)];
  if (op.op === 'calibrate') return [...out, help(t('help.calibrate'))];
  if (op.op === 'floorSlope') return [...out, help(t('help.floor.slope'))];
  if (op.op === 'floorPoint' || op.op === 'floorFold') return [...out, help(t('help.floor.points'))];
  if (op.op === 'ceiling' || op.op === 'dimension') return [];
  if (op.op === 'camera') return [...out, help(t('help.camera'))];
  if (op.op === 'refPlane') return [...out, help(t('help.refPlane'))];
  if (op.op === 'section' || op.op === 'elevation') {
    out.push(help(t(op.op === 'section' ? 'help.section' : 'help.elevation')));
    return out;
  }
  if (op.op === 'path3d') {
    out.push(sec(t('path3d.points')));
    const n = op.points.length;
    // Tab = 다음 칸 (값을 넣으면 표를 다시 그려서, 옮길 칸을 직접 찾는다)
    const tabbing = (el: HTMLInputElement, at: number) => {
      el.addEventListener('keydown', (e) => {
        const to = at + (e.shiftKey ? -1 : 1);
        if (e.key !== 'Tab' || to < 0 || to >= n * 3) return;
        e.preventDefault();
        el.blur();
        const next = document.querySelector<HTMLInputElement>(`[data-testid="prop-p3-${Math.floor(to / 3)}-${'xyz'[to % 3]}"]`);
        next?.focus();
        next?.select();
      });
      return el;
    };
    op.points.forEach((p, i) => {
      const cell = (k: 0 | 1 | 2) =>
        tabbing(numberInput(p[k], (v) => op.setPoint(i, p.map((x, j) => (j === k ? v : x)) as unknown as Point3), `prop-p3-${i}-${'xyz'[k]}`, { title: `P${i + 1} ${'XYZ'[k]}` }), i * 3 + k);
      const del = h('button', { class: 'ibtn', text: '×', title: t('path3d.remove'), 'data-testid': `prop-p3-${i}-del` });
      del.addEventListener('click', () => op.removePoint(i));
      out.push(h('div', { class: 'p3row' }, h('span', { text: `P${i + 1}` }), cell(0), cell(1), cell(2), del));
      if (i < n - 1 || op.closed) {
        const plus = h('button', { class: 'ibtn', text: '+', title: t('path3d.split'), 'data-testid': `prop-p3-${i}-split` });
        plus.addEventListener('click', () => op.splitEdge(i));
        out.push(h('div', { class: 'p3edge' }, h('span', { text: op.edgeInfo(i) }), plus));
      }
    });
    const btn = (key: TermKey, id: string, cls: string, f: () => void) => {
      const b = h('button', { class: cls, text: t(key), 'data-testid': id });
      b.addEventListener('click', f);
      return b;
    };
    out.push(row('', h('div', {}, btn('path3d.done', 'op-path3d-done', 'pbtn primary', confirm), ...(op.drawing || op.closed ? [] : [' ', btn('path3d.resume', 'op-path3d-resume', 'pbtn', () => op.resume())]))));
    out.push(help(t('help.path3d')));
    return out;
  }
  if (op.op === 'hideLines') {
    const all = h('button', { class: 'pbtn', text: t('op.hideLines.all'), 'data-testid': 'op-lines-all', ...(lines?.count ? {} : { disabled: true }) });
    all.addEventListener('click', () => lines?.clear());
    const end = h('button', { class: 'pbtn primary', text: t('op.hideLines.done'), 'data-testid': 'op-lines-done' });
    end.addEventListener('click', confirm);
    return [...out, row(t('props.hiddenLines'), ro(tf('props.count', { n: lines?.count ?? 0 })), 'prop-hidden-lines'), row('', h('div', {}, end, ' ', all)), help(t('help.hideLines'))];
  }
  if (op.op === 'pickEdges') {
    const b = h('button', { class: 'pbtn primary', text: t('op.pickEdges.done'), 'data-testid': 'op-edges-done' });
    b.addEventListener('click', confirm);
    out.push(row(t('props.pickedEdges'), ro(tf('props.count', { n: op.picked.length })), 'prop-picked-edges'), row('', b), help(t('help.pickEdges')));
    return out;
  }
  out.push(help(t('help.op')));
  return out;
}

/** 단면 상자를 골랐을 때: 범위(최소·최대 좌표) 입력, 모델에 맞춤, 끄기 */
export function sectionBoxProps(
  sb: SectionBox,
  act: { fit(): void; off(): void; set(b: THREE.Box3): void },
): HTMLElement[] {
  const out: HTMLElement[] = [h('h3', { text: `${t('props.title')} — ${t('props.sectionBox')}` })];
  out.push(sec(t('props.sectionBoxRange')));
  const { min, max } = sb.box;
  const axes = ['x', 'y', 'z'] as const;
  for (const a of axes) {
    for (const end of ['min', 'max'] as const) {
      const v = sb.box[end][a];
      out.push(
        row(
          `${t(end === 'min' ? 'props.sectionBoxMin' : 'props.sectionBoxMax')} ${a.toUpperCase()} (mm)`,
          numberInput(v, (n) => {
            if (!Number.isFinite(n)) return;
            const b = sb.box.clone();
            b[end][a] = n;
            if (b.min[a] > b.max[a]) return;
            act.set(b);
          }, `prop-sbox-${end}${a}`),
        ),
      );
    }
  }
  const size = `${fmtS(max.x - min.x)} × ${fmtS(max.y - min.y)} × ${fmtS(max.z - min.z)}`;
  out.push(row(t('props.sectionBoxSize'), ro(size), 'prop-sbox-size'));
  const fit = h('button', { class: 'lv-add', 'data-testid': 'sbox-fit', text: t('props.sectionBoxFit') });
  fit.addEventListener('click', () => act.fit());
  const off = h('button', { class: 'lv-add', 'data-testid': 'sbox-off', text: t('props.sectionBoxOff') });
  off.addEventListener('click', () => act.off());
  out.push(h('div', { class: 'lvadd' }, fit, ' ', off));
  out.push(help(t('help.sectionBox')));
  return out;
}
