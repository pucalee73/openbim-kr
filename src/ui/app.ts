// 편집기: 모델 저장소·명령 실행기 위에 뷰포트, 리본, 속성창, 스케치, 그립을 묶는다.
// 모델은 명령으로만 바꾼다 (결정사항 2026-12-17). UI 상태(선택, 모드, 도구)는 모델 밖에 둔다.
import * as THREE from 'three';
import { createDefaultCommands } from '../commands/builtin';
import { CommandExecutor } from '../commands/executor';
import type { CommandCall, CommandResult } from '../commands/types';
import { t, tf } from '../i18n';
import { arcCenters } from '../geometry/sketch2d';
import { createEmptyModel } from '../model/factory';
import type { GlobalId } from '../model/globalId';
import { createDefaultRegistry } from '../model/parameters';
import { loopToProfile, profileHoleLoops, profileToLoop, tessellateLoop, transformLoop, type PlaneTransform } from '../model/profile';
import { ModelStore } from '../model/store';
import type { Level, ParamValue, Point2 } from '../model/types';
import { h } from './dom';
import { fmt, fmtS, roundTo } from './format';
import { boxMatches, BoxSelect } from './boxSelect';
import { applyGrip, Grips, type FaceKey, type GripEdit } from './grips';
import { IfcDialog } from './ifcDialog';
import { ModelView } from './modelView';
import { NumberInput, Overlays, Toast } from './overlays';
import { elementProps, multiProps, opProps, projectProps, sketchProps, type PropsActions } from './propsPanel';
import { Ribbon } from './ribbon';
import { DRAW_TOOLS, SketchController, type PickEdge, type SketchOptions, type SketchTool } from './sketch/sketchTool';
import { TransformTool, type TransformHost, type TransformOp, type TransformOptions } from './transformTool';
import { ViewCube } from './viewCube';
import { Viewport } from './viewport';

const SNAP_STEPS = [0, 1, 5, 10, 50, 100] as const;
const KEY_COMMANDS: Record<string, string> = {
  ZF: 'fit', ZE: 'fit', EX: 'extrude',
  MD: 'tool-modify', LI: 'tool-line', RC: 'tool-rect', AR: 'tool-arc', AC: 'tool-arcCenter', AT: 'tool-arcTangent',
  CI: 'tool-circle', PG: 'tool-polygon', PL: 'tool-pick', OF: 'tool-offset', FL: 'tool-fillet', TR: 'tool-trim',
  MV: 'op-move', CO: 'op-copy', MM: 'op-mirrorPick', DM: 'op-mirrorDraw',
};

export class App {
  readonly registry = createDefaultRegistry();
  readonly store: ModelStore;
  readonly executor: CommandExecutor;
  readonly viewport: Viewport;
  readonly modelView: ModelView;
  readonly overlays: Overlays;
  readonly numInput: NumberInput;
  private readonly grips: Grips;
  private readonly ribbon: Ribbon;
  private readonly props: HTMLElement;
  private readonly hintEl: HTMLElement;
  private readonly xyEl: HTMLElement;
  private readonly orthoBtn: HTMLButtonElement;
  private readonly toaster: Toast;
  private readonly ifcDialog: IfcDialog;

  /** 선택한 요소들 (클릭, Ctrl+클릭, 박스) */
  selection: GlobalId[] = [];
  sketch: SketchController | null = null;
  /** 진행 중인 이동·복사·대칭 */
  op: TransformTool | null = null;
  readonly opOptions: TransformOptions = { mirrorCopy: true, multiple: false };
  private box!: BoxSelect;
  ortho = true;
  snapInc = 10;
  /** 현재 작업 레벨 (레빗의 현재 평면도 레벨). 없거나 지워졌으면 가장 낮은 레벨 */
  private activeLevelId: GlobalId | null = null;
  private levelSel!: HTMLSelectElement;
  /** 스케치 새로 만들기 기본값 (편집 때는 요소 값을 불러오고, 이 값은 바꾸지 않음) */
  private sketchDefaults = { height: 3000, baseOffset: 0, tool: 'rect' as SketchTool };
  private readonly sketchOptions: SketchOptions = { sides: 6, offset: 100, fillet: 300 };
  private keyBuf = '';
  private keyTime = 0;

  /** 하나만 선택했을 때 그 요소 (속성창·그립·스케치 편집) */
  get selected(): GlobalId | null {
    return this.selection.length === 1 ? this.selection[0]! : null;
  }

  constructor(root: HTMLElement) {
    this.store = new ModelStore(createEmptyModel(), this.registry);
    this.executor = new CommandExecutor(this.store, createDefaultCommands());

    this.ribbon = new Ribbon(t('app.title'), (id) => this.onRibbon(id));
    this.props = h('aside', { class: 'props', 'data-testid': 'props' });
    const vpHost = h('main', { class: 'viewport', 'data-testid': 'viewport' });
    const toastEl = h('div', { class: 'toast', 'data-testid': 'toast' });
    this.hintEl = h('span', { class: 'hint', 'data-testid': 'status-hint' });
    this.xyEl = h('span', { class: 'xy', 'data-testid': 'status-xy', text: 'X —   Y —' });
    this.orthoBtn = h('button', { class: 'sbtn on', title: t('status.ortho.title'), 'data-testid': 'status-ortho' });
    this.orthoBtn.addEventListener('click', () => this.toggleOrtho());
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
      h('span', { class: 'muted', 'data-testid': 'status-units', text: t('status.units') }),
    );
    this.ifcDialog = new IfcDialog(this.store, (m) => this.toast(m));
    root.replaceChildren(this.ribbon.el, this.props, vpHost, status, this.ifcDialog.el);

    this.viewport = new Viewport(vpHost);
    vpHost.append(toastEl);
    this.toaster = new Toast(toastEl);
    this.overlays = new Overlays(this.viewport);
    this.numInput = new NumberInput(vpHost);
    new ViewCube(this.viewport, vpHost);
    this.modelView = new ModelView(this.viewport, this.store);
    this.viewport.boundsProvider = () => {
      const box = this.modelView.bounds();
      for (const p of this.sketch?.boundsPoints() ?? []) box.expandByPoint(p);
      return box;
    };
    this.grips = new Grips({
      vp: this.viewport,
      preview: (id, edit) => this.modelView.preview(id, edit?.shape ?? null),
      commit: (id, edit) => this.commitGrip(id, edit),
      askDistance: (id, key, at) => this.askGripDistance(id, key, at),
      doubleClick: (id) => this.enterSketch(id),
      labels: (specs) => this.overlays.set(specs, null),
      alignCandidates: (except) => this.alignCandidates(except),
      snapIncrement: () => this.snapInc,
    });
    this.box = new BoxSelect(this.viewport);
    this.store.subscribe(() => {
      const q = this.store.query();
      const alive = this.selection.filter((id) => q.get(id, 'element'));
      if (alive.length !== this.selection.length) this.setSelection(alive);
      this.refresh();
    });
    this.bindCanvas();
    window.addEventListener('keydown', (e) => this.onKey(e));
    this.refresh();
  }

  // ───────── 명령 ─────────
  /** 명령 실행. 실패하면 알림 */
  run<R = unknown>(call: CommandCall): CommandResult<R> {
    const r = this.executor.execute<R>(call);
    if (!r.ok) this.toast(r.reason === 'invalidModel' ? t('msg.invalidModel') : r.reason === 'invalidArgs' ? t('msg.invalidArgs') : r.message);
    return r;
  }

  toast(msg: string): void {
    this.toaster.show(msg);
  }

  // ───────── 상태 표시 ─────────
  refresh(): void {
    const sk = this.sketch;
    const mode = sk ? 'sketch' : 'idle';
    const on: string[] = sk ? [`tool-${sk.tool}`] : [];
    if (this.op) on.push(`${sk ? 'sk-' : ''}op-${this.op.op}`);
    const disabled: string[] = [];
    const noTargets = sk ? !sk.picked.length : !this.selection.length;
    if (noTargets && !this.op) for (const o of ['move', 'copy', 'mirrorPick', 'mirrorDraw']) disabled.push(`op-${o}`, `sk-op-${o}`);
    if (!this.store.canUndo) disabled.push('undo');
    if (!this.store.canRedo) disabled.push('redo');
    if (!this.selected) disabled.push('editSketch');
    if (!this.selection.length) disabled.push('delete');
    if (sk && !sk.session.canUndo) disabled.push('sk-undo');
    if (sk && !sk.session.canRedo) disabled.push('sk-redo');
    this.ribbon.update(mode, sk?.editingId ? t('ribbon.tab.editExtrusion') : t('ribbon.tab.createExtrusion'), { on, disabled });
    const undoBtn = document.querySelector<HTMLButtonElement>('[data-testid="rb-undo"]');
    if (undoBtn) undoBtn.title = this.store.undoLabel ? tf('ribbon.undo.titleWith', { name: this.store.undoLabel }) : t('ribbon.undo.title');
    this.orthoBtn.textContent = t(this.ortho ? 'status.on' : 'status.off');
    this.orthoBtn.classList.toggle('on', this.ortho);
    this.hintEl.textContent = this.op
      ? this.op.hint()
      : sk
        ? sk.hint()
        : this.selection.length > 1
          ? tf('hint.selectedMany', { n: this.selection.length })
          : this.selected
            ? t('hint.selected')
            : t('hint.idle');
    this.viewport.canvas.parentElement!.classList.toggle('sketch', !!sk);
    this.refreshLevels();
    this.renderProps();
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
    if (sk && !sk.editingId && active && (sk.setup.levelId !== active.id || sk.setup.elevation !== active.elevation || sk.setup.levelName !== active.name)) sk.setWorkLevel(active);
    sel.disabled = !!sk?.editingId;
    this.viewport.setGridZ(sk ? sk.z : (active?.elevation ?? 0));
  }

  setActiveLevel(id: GlobalId): void {
    const level = this.store.query().get(id, 'level');
    if (!level) return;
    if (this.sketch?.editingId) return this.toast(t('msg.editKeepsLevel'));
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
      activeLevelId: this.activeLevel()?.id ?? null,
      setActiveLevel: (id) => this.setActiveLevel(id),
      addLevel: () => this.addLevel(),
      editLevel: (id, change) => this.run({ command: 'level.edit', args: { levelId: id, ...change } }),
      deleteLevel: (id) => this.run({ command: 'level.delete', args: { levelId: id } }),
      setElementLevel: (ids, levelId) => this.setElementLevel(ids, levelId),
    };
    const el = this.selected ? q.get(this.selected, 'element') : undefined;
    const nodes = this.sketch
      ? sketchProps(this.sketch, q, act)
      : el
        ? elementProps(el, q, this.registry, act)
        : this.selection.length > 1
          ? multiProps(this.selection.map((id) => q.get(id, 'element')!).filter(Boolean))
          : projectProps(q, act);
    if (this.op) nodes.unshift(...opProps(this.op, this.opOptions, () => this.refresh()));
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

  private setSketchParam(key: 'height' | 'baseOffset' | 'sides' | 'offset' | 'fillet', v: number): void {
    const sk = this.sketch;
    if (!sk) return;
    if (!Number.isFinite(v)) this.toast(t('msg.needNumber'));
    else if (key === 'height') {
      if (v <= 0) this.toast(t('sketch.error.height'));
      else sk.height = roundTo(v, 0);
    } else if (key === 'baseOffset') sk.baseOffset = roundTo(v, 0);
    else if (key === 'sides') {
      const n = Math.round(v);
      if (n < 3 || n > 64) this.toast(t('msg.sidesRange'));
      else sk.options.sides = n;
    } else if (v <= 0) this.toast(t('sketch.msg.positive'));
    else sk.options[key] = roundTo(v, 0);
    if (!sk.editingId && (key === 'height' || key === 'baseOffset')) this.sketchDefaults[key] = key === 'height' ? sk.height : sk.baseOffset;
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
    this.modelView.setSelected(this.selection);
    this.refresh();
  }

  /** 박스 선택: 요소의 위·아래 외곽을 화면에 투영해 윈도우/크로싱 판정 */
  private boxSelectElements(ev: PointerEvent): void {
    const b = this.box.end(ev);
    if (!b) return;
    const found: GlobalId[] = [];
    for (const id of this.modelView.ids()) {
      const s = this.modelView.shapeOf(id);
      if (!s) continue;
      const ring = [...tessellateLoop(s.loop), s.loop[0]!];
      const pl = [s.baseZ, s.baseZ + s.height].map((z) => ring.map((p) => this.viewport.toScreen(p[0], p[1], z)));
      if (boxMatches(b, pl)) found.push(id);
    }
    this.setSelection(b.additive ? [...this.selection.filter((id) => !found.includes(id)), ...found] : found);
  }

  private updateGrips(): void {
    // 스케치 중·이동/복사/대칭 중에는 그립을 숨긴다 (그립이 클릭을 가로채지 않게)
    const shape = !this.sketch && !this.op && this.selected ? this.modelView.shapeOf(this.selected) : null;
    this.grips.show(shape && this.selected ? { id: this.selected, shape } : null);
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
      const v = parseFloat(str);
      if (!Number.isFinite(v)) return this.toast(t('msg.needNumber'));
      const shape = this.modelView.shapeOf(id);
      if (!shape) return;
      const edit = applyGrip(shape, key, roundTo(v, 0));
      if (!edit) return this.toast(t('grip.broken'));
      this.commitGrip(id, edit);
      this.toast(tf('grip.moved', { d: `${v > 0 ? '+' : ''}${fmtS(v)}` }));
    });
  }

  private alignCandidates(except: GlobalId): THREE.Vector3[] {
    const out = [new THREE.Vector3()];
    const q = this.store.query();
    for (const el of q.all('element')) {
      if (el.id === except) continue;
      const s = this.modelView.shapeOf(el.id);
      if (!s) continue;
      for (const [x, y] of s.loop) out.push(new THREE.Vector3(x, y, s.baseZ), new THREE.Vector3(x, y, s.baseZ + s.height));
    }
    return out;
  }

  // ───────── 스케치 ─────────
  enterSketch(editId: GlobalId | null = null): void {
    if (this.sketch) return;
    this.endOp();
    const q = this.store.query();
    const el = editId ? q.get(editId, 'element') : undefined;
    const level = el ? q.levelOf(el.id) : this.activeLevel();
    if (!level) return;
    const type = q.all('type').find((ty) => ty.ifcClass === 'IfcBuildingElementProxyType');
    this.grips.show(null);
    this.sketch = new SketchController(
      {
        vp: this.viewport,
        overlays: this.overlays,
        numInput: this.numInput,
        toast: (m) => this.toast(m),
        ortho: () => this.ortho,
        snapIncrement: () => this.snapInc,
        elementSnapPoints: () => this.elementSnapPoints(editId),
        elementEdges: () => this.elementEdges(editId),
        changed: () => this.refresh(),
      },
      this.executor,
      {
        levelId: level.id,
        levelName: level.name,
        elevation: level.elevation,
        typeId: type?.id,
        tool: this.sketchDefaults.tool,
        height: el ? Number(this.registry.valueOf(el.params, 'height')) : this.sketchDefaults.height,
        baseOffset: el ? Number(this.registry.valueOf(el.params, 'baseOffset')) : this.sketchDefaults.baseOffset,
        editing: el ? { id: el.id, name: el.name, loop: profileToLoop(el.recipe.profile), holes: profileHoleLoops(el.recipe.profile) } : undefined,
      },
      this.sketchOptions,
    );
    if (el) this.modelView.setVisible(el.id, false);
    this.selection = [];
    this.modelView.setSelected([]);
    this.refresh();
  }

  private elementSnapPoints(except: GlobalId | null): Point2[] {
    const out: Point2[] = [];
    for (const el of this.store.query().all('element')) {
      if (el.id === except) continue;
      for (const loop of [profileToLoop(el.recipe.profile), ...profileHoleLoops(el.recipe.profile)]) {
        out.push(...loop.map((v): Point2 => [v[0], v[1]]), ...arcCenters(loop));
      }
    }
    return out;
  }

  /** 선 선택용: 다른 요소의 평면 변(호 포함)과 그 변이 놓인 아래·위 높이 */
  private elementEdges(except: GlobalId | null): PickEdge[] {
    const out: PickEdge[] = [];
    for (const el of this.store.query().all('element')) {
      if (el.id === except) continue;
      const shape = this.modelView.shapeOf(el.id);
      if (!shape) continue;
      for (const loop of [shape.loop, ...shape.holes]) {
        loop.forEach((v, i) => {
          const w = loop[(i + 1) % loop.length]!;
          out.push({ seg: [v, [w[0], w[1]]], zs: [shape.baseZ, shape.baseZ + shape.height] });
        });
      }
    }
    return out;
  }

  private exitSketch(): void {
    const sk = this.sketch;
    if (!sk) return;
    this.endOp();
    if (!sk.editingId && DRAW_TOOLS.includes(sk.tool)) this.sketchDefaults.tool = sk.tool;
    if (sk.editingId) this.modelView.setVisible(sk.editingId, true);
    sk.dispose();
    this.sketch = null;
  }

  finishSketch(): void {
    const sk = this.sketch;
    if (!sk) return;
    const r = sk.finish();
    if (!r.ok) return;
    const editing = sk.editingId;
    this.exitSketch();
    const res = r.result as { elementId?: GlobalId; elementIds?: GlobalId[] };
    const last = editing ?? res.elementId ?? res.elementIds?.at(-1) ?? null;
    this.toast(editing ? t('msg.sketchEdited') : tf('msg.created', { n: res.elementIds?.length ?? 1 }));
    this.select(last);
  }

  cancelSketch(): void {
    if (!this.sketch) return;
    this.sketch.session.cancel();
    this.exitSketch();
    this.refresh();
  }

  // ───────── 이동 · 복사 · 대칭 ─────────
  private opPlaneZ(): number {
    if (this.sketch) return this.sketch.z;
    const first = this.selection[0];
    const shape = first ? this.modelView.shapeOf(first) : null;
    if (!shape || !first) return 0;
    return this.store.query().levelOf(first)?.elevation ?? shape.baseZ;
  }

  startOp(op: TransformOp): void {
    const sk = this.sketch;
    if (sk ? !sk.picked.length : !this.selection.length) {
      this.toast(t(sk ? 'op.msg.selectCurves' : 'op.msg.selectElements'));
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
    const host: TransformHost = sk ? this.sketchOpHost(sk) : this.elementOpHost();
    this.op = new TransformTool(host, op, this.opOptions);
    this.refresh();
  }

  endOp(): void {
    if (!this.op) return;
    const op = this.op;
    this.op = null;
    op.dispose();
    this.sketch?.redraw();
    this.refresh();
  }

  private commonOpHost(): Omit<TransformHost, 'snapPoints' | 'axisEdges' | 'preview' | 'commit'> {
    return {
      vp: this.viewport,
      overlays: this.overlays,
      numInput: this.numInput,
      toast: (m) => this.toast(m),
      ortho: () => this.ortho,
      snapIncrement: () => this.snapInc,
      planeZ: () => this.opPlaneZ(),
      done: () => this.endOp(),
      changed: () => this.refresh(),
    };
  }

  /** 3D 요소: 미리보기는 모서리, 적용은 명령 1회 */
  private elementOpHost(): TransformHost {
    const ids = [...this.selection];
    const shapes = ids.map((id) => this.modelView.shapeOf(id)!).filter(Boolean);
    return {
      ...this.commonOpHost(),
      snapPoints: () => {
        const out: [number, number, number][] = [[0, 0, 0]];
        for (const el of this.store.query().all('element')) {
          const s = this.modelView.shapeOf(el.id);
          if (!s) continue;
          for (const v of [s.loop, ...s.holes].flat()) out.push([v[0], v[1], s.baseZ], [v[0], v[1], s.baseZ + s.height]);
        }
        return out;
      },
      axisEdges: () => this.elementEdges(null).filter((e) => !(e.seg[0]![2] ?? 0)),
      preview: (T, copies) => {
        this.modelView.ghost(T ? shapes.map((s) => ({ ...s, loop: transformLoop(s.loop, T), holes: s.holes.map((h) => transformLoop(h, T)) })) : null);
        for (const id of ids) this.modelView.setVisible(id, !T || copies > 0);
      },
      commit: (T, copies, op) => {
        this.modelView.ghost(null);
        for (const id of ids) this.modelView.setVisible(id, true);
        const r = this.run<{ elementIds: GlobalId[] }>(elementCommand(ids, T, copies, op));
        if (!r.ok) return false;
        this.toast(tf('op.msg.done', { op: t(OP_DONE[op]), n: r.result.elementIds.length }));
        // 복사본을 선택 (다중 복사 중에는 원본 선택 유지)
        if (op !== 'move' && copies > 0 && !(op === 'copy' && this.opOptions.multiple)) this.setSelection(r.result.elementIds);
        return true;
      },
    };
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
        for (const p of this.elementSnapPoints(sk.editingId)) out.push([p[0], p[1], z]);
        return out;
      },
      axisEdges: () => sk.axisCandidates(),
      preview: (T) => sk.setGhost(T ? targets.map((tg) => ({ pts: transformLoop(tg.pts, T), closed: tg.closed })) : null),
      commit: (T, copies, op) => {
        sk.applyTransform(T, copies, op === 'move' ? 'sketch.step.move' : op === 'copy' ? 'sketch.step.copy' : 'sketch.step.mirror');
        this.toast(tf('op.msg.done', { op: t(OP_DONE[op]), n: targets.length * Math.max(1, copies) }));
        return true;
      },
    };
  }

  // ───────── 입력 ─────────
  private onRibbon(id: string): void {
    const sk = this.sketch;
    if (id.startsWith('tool-')) {
      this.endOp();
      sk?.setTool(id.slice(5) as SketchTool);
      return;
    }
    if (id.startsWith('op-') || id.startsWith('sk-op-')) return this.startOp(id.replace(/^(sk-)?op-/, '') as TransformOp);
    switch (id) {
      case 'extrude':
        return this.enterSketch();
      case 'undo':
        return this.undo();
      case 'redo':
        return this.redo();
      case 'editSketch':
        return this.selected ? this.enterSketch(this.selected) : undefined;
      case 'delete':
        return this.deleteSelected();
      case 'fit':
        return this.viewport.fit();
      case 'ifc':
        return this.ifcDialog.open();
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

  deleteSelected(): void {
    if (!this.selection.length) return;
    const r = this.run({ command: 'elements.delete', args: { ids: this.selection } });
    if (r.ok) {
      this.select(null);
      this.toast(t('msg.deleted'));
    }
  }

  toggleOrtho(): void {
    this.ortho = !this.ortho;
    this.refresh();
    this.toast(t(this.ortho ? 'msg.orthoOn' : 'msg.orthoOff'));
  }

  private bindCanvas(): void {
    const c = this.viewport.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (e.button === 2) {
        // 우클릭: 이동·복사·대칭 중이면 그 단계 취소, 스케치면 그리던 선 끝내기 (레빗처럼 그린 선은 남음)
        if (this.op) return this.op.cancelStep();
        this.sketch?.rightClick();
        return;
      }
      if (e.button !== 0) return;
      this.numInput.close();
      if (this.op) return this.op.pointerDown(e);
      if (this.sketch) return this.sketch.pointerDown(e);
      this.grips.noteCanvasDown(e);
      const hit = this.modelView.pick(e);
      const additive = e.ctrlKey || e.metaKey;
      if (hit) {
        // Ctrl+클릭 = 더하기/빼기
        if (additive) this.setSelection(this.selection.includes(hit) ? this.selection.filter((id) => id !== hit) : [...this.selection, hit]);
        else this.select(hit);
        return;
      }
      if (!additive) this.select(null);
      this.box.begin(e); // 빈 곳에서 끌면 박스 선택
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      if (this.viewport.navigating) {
        this.sketch?.redraw();
        return;
      }
      if (this.op) {
        this.op.pointerMove(e);
        const hp = this.viewport.planePoint(e, this.opPlaneZ());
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
      this.xyEl.textContent = hp ? `X ${fmt(hp.x)}   Y ${fmt(hp.y)}` : 'X —   Y —';
    });
    c.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      if (this.box.active) return this.boxSelectElements(e);
      if (!this.op) this.sketch?.pointerUp(e);
    });
    c.addEventListener('pointerleave', () => this.sketch?.pointerLeave());
    c.addEventListener('dblclick', (e) => {
      if (this.sketch || this.op || e.button !== 0) return;
      const id = this.modelView.pick(e);
      if (id) this.enterSketch(id);
    });
    c.addEventListener('wheel', () => (this.sketch?.redraw(), this.op?.redraw()), { passive: true });
    this.viewport.onCamera(() => {
      this.sketch?.redraw();
      this.op?.redraw();
    });
  }

  private onKey(e: KeyboardEvent): void {
    if (this.grips.dragging && e.key === 'Escape') {
      this.grips.cancel();
      this.toast(t('grip.cancelled'));
      return;
    }
    const tag = (document.activeElement as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || this.ifcDialog.isOpen) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'F8') {
      e.preventDefault();
      return this.toggleOrtho();
    }
    if (this.op && this.op.keyDown(e)) {
      e.preventDefault();
      return;
    }
    if (this.sketch) {
      if (this.sketch.keyDown(e)) {
        e.preventDefault();
        return;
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
      if (e.key === 'Delete' || e.key === 'Backspace') return this.deleteSelected();
      if (e.key === 'Escape') return this.select(null);
    }
    if (!mod && /^[a-zA-Z]$/.test(e.key)) {
      const now = performance.now();
      if (now - this.keyTime > 900) this.keyBuf = '';
      this.keyTime = now;
      this.keyBuf = (this.keyBuf + e.key.toUpperCase()).slice(-2);
      const cmd = KEY_COMMANDS[this.keyBuf];
      if (!cmd) return;
      if (cmd === 'fit') this.viewport.fit();
      else if (cmd === 'extrude' && !this.sketch) this.enterSketch();
      else if (cmd.startsWith('tool-') && this.sketch) {
        this.endOp();
        this.sketch.setTool(cmd.slice(5) as SketchTool);
      } else if (cmd.startsWith('op-')) this.startOp(cmd.slice(3) as TransformOp);
      else return;
      this.keyBuf = '';
    }
  }
}

const OP_DONE: Record<TransformOp, 'op.move' | 'op.copy' | 'op.mirror'> = { move: 'op.move', copy: 'op.copy', mirrorPick: 'op.mirror', mirrorDraw: 'op.mirror' };

/** 3D 요소 변환 명령 */
function elementCommand(ids: GlobalId[], T: PlaneTransform, copies: number, op: TransformOp): CommandCall {
  if (T.kind === 'mirror') return { command: 'elements.mirror', args: { ids, axis: [T.a, T.b], copy: copies > 0 } };
  return op === 'copy' ? { command: 'elements.copy', args: { ids, delta: T.d } } : { command: 'elements.move', args: { ids, delta: T.d } };
}
