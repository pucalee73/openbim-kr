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
import { loopToProfile, profileToLoop } from '../model/profile';
import { ModelStore } from '../model/store';
import type { ParamValue, Point2 } from '../model/types';
import { h } from './dom';
import { fmt, fmtS, roundTo } from './format';
import { applyGrip, Grips, type FaceKey, type GripEdit } from './grips';
import { IfcDialog } from './ifcDialog';
import { ModelView } from './modelView';
import { NumberInput, Overlays, Toast } from './overlays';
import { elementProps, projectProps, sketchProps, type PropsActions } from './propsPanel';
import { Ribbon } from './ribbon';
import { DRAW_TOOLS, SketchController, type PickEdge, type SketchOptions, type SketchTool } from './sketch/sketchTool';
import { ViewCube } from './viewCube';
import { Viewport } from './viewport';

const SNAP_STEPS = [0, 1, 5, 10, 50, 100] as const;
const KEY_COMMANDS: Record<string, string> = {
  ZF: 'fit', ZE: 'fit', EX: 'extrude',
  MD: 'tool-modify', LI: 'tool-line', RC: 'tool-rect', AR: 'tool-arc', AC: 'tool-arcCenter', AT: 'tool-arcTangent',
  CI: 'tool-circle', PG: 'tool-polygon', PL: 'tool-pick', OF: 'tool-offset', FL: 'tool-fillet',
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

  selected: GlobalId | null = null;
  sketch: SketchController | null = null;
  ortho = true;
  snapInc = 10;
  /** 스케치 새로 만들기 기본값 (편집 때는 요소 값을 불러오고, 이 값은 바꾸지 않음) */
  private sketchDefaults = { height: 3000, baseOffset: 0, tool: 'rect' as SketchTool };
  private readonly sketchOptions: SketchOptions = { sides: 6, offset: 100, fillet: 300 };
  private keyBuf = '';
  private keyTime = 0;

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
    const status = h(
      'footer',
      { class: 'status' },
      this.hintEl,
      this.xyEl,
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
    this.store.subscribe(() => {
      if (this.selected && !this.store.query().get(this.selected, 'element')) this.selected = null;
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
    const disabled: string[] = [];
    if (!this.store.canUndo) disabled.push('undo');
    if (!this.store.canRedo) disabled.push('redo');
    if (!this.selected) disabled.push('editSketch', 'delete');
    if (sk && !sk.session.canUndo) disabled.push('sk-undo');
    if (sk && !sk.session.canRedo) disabled.push('sk-redo');
    this.ribbon.update(mode, sk?.editingId ? t('ribbon.tab.editExtrusion') : t('ribbon.tab.createExtrusion'), { on, disabled });
    const undoBtn = document.querySelector<HTMLButtonElement>('[data-testid="rb-undo"]');
    if (undoBtn) undoBtn.title = this.store.undoLabel ? tf('ribbon.undo.titleWith', { name: this.store.undoLabel }) : t('ribbon.undo.title');
    this.orthoBtn.textContent = t(this.ortho ? 'status.on' : 'status.off');
    this.orthoBtn.classList.toggle('on', this.ortho);
    this.hintEl.textContent = sk ? sk.hint() : this.selected ? t('hint.selected') : t('hint.idle');
    this.viewport.canvas.parentElement!.classList.toggle('sketch', !!sk);
    this.renderProps();
    this.updateGrips();
  }

  private renderProps(): void {
    if (this.props.contains(document.activeElement) && document.activeElement !== this.props) return; // 입력 중엔 다시 그리지 않음
    const q = this.store.query();
    const act: PropsActions = {
      setParam: (id, key, value) => this.setParam(id, key, value),
      rename: (id, name) => {
        if (!name.trim()) return this.renderPropsForce();
        this.run({ command: 'entity.rename', args: { id, name } });
      },
      sketchParam: (key, v) => this.setSketchParam(key, v),
      toast: (m) => this.toast(m),
    };
    const el = this.selected ? q.get(this.selected, 'element') : undefined;
    const nodes = this.sketch ? sketchProps(this.sketch, act) : el ? elementProps(el, q, this.registry, act) : projectProps(q, act);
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
    this.selected = id;
    this.modelView.setSelected(id);
    this.refresh();
  }

  private updateGrips(): void {
    const shape = !this.sketch && this.selected ? this.modelView.shapeOf(this.selected) : null;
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
    const q = this.store.query();
    const el = editId ? q.get(editId, 'element') : undefined;
    const level = el ? q.levelOf(el.id) : q.levels()[0];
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
        editing: el ? { id: el.id, name: el.name, loop: profileToLoop(el.recipe.profile) } : undefined,
      },
      this.sketchOptions,
    );
    if (el) this.modelView.setVisible(el.id, false);
    this.selected = null;
    this.modelView.setSelected(null);
    this.refresh();
  }

  private elementSnapPoints(except: GlobalId | null): Point2[] {
    const out: Point2[] = [];
    for (const el of this.store.query().all('element')) {
      if (el.id === except) continue;
      const loop = profileToLoop(el.recipe.profile);
      out.push(...loop.map((v): Point2 => [v[0], v[1]]), ...arcCenters(loop));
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
      const loop = shape.loop;
      loop.forEach((v, i) => {
        const w = loop[(i + 1) % loop.length]!;
        out.push({ seg: [v, [w[0], w[1]]], zs: [shape.baseZ, shape.baseZ + shape.height] });
      });
    }
    return out;
  }

  private exitSketch(): void {
    const sk = this.sketch;
    if (!sk) return;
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

  // ───────── 입력 ─────────
  private onRibbon(id: string): void {
    const sk = this.sketch;
    if (id.startsWith('tool-')) {
      sk?.setTool(id.slice(5) as SketchTool);
      return;
    }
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
    if (!this.selected) return;
    const r = this.run({ command: 'elements.delete', args: { ids: [this.selected] } });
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
        // 우클릭: 그리던 선 끝내기 (레빗처럼 그린 선은 남음)
        this.sketch?.rightClick();
        return;
      }
      if (e.button !== 0) return;
      this.numInput.close();
      if (this.sketch) return this.sketch.pointerDown(e);
      this.grips.noteCanvasDown(e);
      this.select(this.modelView.pick(e));
    });
    c.addEventListener('pointermove', (e) => {
      if (this.viewport.navigating) {
        this.sketch?.redraw();
        return;
      }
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
      if (e.button === 0) this.sketch?.pointerUp(e);
    });
    c.addEventListener('pointerleave', () => this.sketch?.pointerLeave());
    c.addEventListener('dblclick', (e) => {
      if (this.sketch || e.button !== 0) return;
      const id = this.modelView.pick(e);
      if (id) this.enterSketch(id);
    });
    c.addEventListener('wheel', () => this.sketch?.redraw(), { passive: true });
    this.viewport.onCamera(() => this.sketch?.redraw());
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
      else if (cmd.startsWith('tool-') && this.sketch) this.sketch.setTool(cmd.slice(5) as SketchTool);
      else return;
      this.keyBuf = '';
    }
  }
}
