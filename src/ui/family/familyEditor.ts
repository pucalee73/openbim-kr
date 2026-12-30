// 패밀리 편집기: 프로그램 안의 별도 작업 공간. 임시 문서(familyDoc)를 프로젝트와 같은 저장소·명령·형상 엔진으로 고치고,
// [완료]에서 프로젝트에 family.save 명령 1회로 넣는다 (결정사항 2026-12-26 (6)).
import { failText } from '../failText';
import { Line3, Vector3 } from 'three';
import type * as THREE from 'three';
import { path3dPolyline } from '../../geometry/path3d';
import { createDefaultCommands } from '../../commands/builtin';
import { CommandExecutor } from '../../commands/executor';
import type { FamilySaveArgs } from '../../commands/families';
import type { CommandResult } from '../../commands/types';
import { planeFrame, toLocal } from '../../geometry/workPlane';
import type { GeometryKernel } from '../../geometry/kernel';
import { t, tf, type TermKey, errorText, shown as nm, storedf } from '../../i18n';
import { familySaveArgs, OBF_EXT, ObfError, packFamily, unpackFamily } from '../../io/familyFile';
import { NAME, RESERVED } from '../../model/expr';
import { DEFAULT_LEVEL_H, floorFrame, onFloor, SOFT_KEYS, MAX_NEST, nestCopy, nestDepth, nestsFamily, nestValues, VOID_PARTS, defaultPart, withVoids, withReveal, canWrap, buildFamily, Families, FamilyError, HOST_KEYS, isFamily, sampleFrame, SIZE_KEYS, type FamilyShape } from '../../model/family';
import { newGlobalId, type GlobalId } from '../../model/globalId';
import { MATERIAL_PRESETS, PRESET_COLORS, type MaterialPreset } from '../../model/wall';
import { profileToLoop, tessellateLoop } from '../../model/profile';
import type { ParameterRegistry } from '../../model/parameters';
import type { ModelQuery } from '../../model/query';
import { ModelStore } from '../../model/store';
import { FAMILY_DATA_TYPES, PART_ROLES, type ElementType, type Expr, type Family, type FamilyDataType, type FamilyForm, type FamilyLine, type FamilyNested, type FamilyParam, type FamilyPoint, type FamilyRepeat, type FamilyRing, type FloorCategory, type ModelDoc, type ParamValue, type PartRole } from '../../model/types';
import { h, icon, rich, nameValue } from '../dom';
import { FileAccess } from '../fileAccess';
import { fmtS } from '../format';
import { safeName } from '../ifcDialog';
import { allParts, partName } from '../../model/parts';
import type { RegionFamily } from '../region/regionAsk';
import { openMaterialDialog } from '../materialDialog';
import { ICONS } from '../icons';
import { ModelView } from '../modelView';
import { NumberInput, Overlays } from '../overlays';
import { finishSelect, materialSelect } from '../propsPanel';
import { ViewCube } from '../viewCube';
import { Viewport, type ScreenRect } from '../viewport';
import { FamilyEditorTools } from './editorTools';
import { draftArgs, familyDoc, fileDoc, newFamilyDoc, previewDoc } from './familyDoc';
import { solidSegments, symbolSegments } from './shapeLines';

export interface FamilyEditorHost {
  readonly root: HTMLElement;
  readonly kernel: GeometryKernel;
  readonly registry: ParameterRegistry;
  /** 프로젝트 */
  query(): ModelQuery;
  /** [완료]. 되면 true */
  finish(args: FamilySaveArgs): boolean;
  closed(): void;
  /** 클로드가 연결되어 있는가 */
  linked(): boolean;
  /** 편집기가 닫혀 있을 때의 알림 */
  toast(msg: string): void;
}

type Draft = { family: Family; types: ElementType[] };
/** 화면의 고침 하나. 명령이 거부하면 까닭을 보여 주고 모델은 그대로 */
type Change = (args: { family: { -readonly [K in keyof FamilySaveArgs['family']]: FamilySaveArgs['family'][K] }; types: { id?: GlobalId; name: string; values?: Record<string, ParamValue> }[]; materials?: FamilySaveArgs['materials'] }) => void;

const PLANES = ['front', 'plan', 'side'] as const;
/** 면마다 단면의 두 축과 밀어내는 축의 이름 */
const AXES: Record<FamilyForm['plane'], readonly ['x' | 'y', 'y' | 'z', 'x' | 'y' | 'z']> = {
  front: ['x', 'z', 'y'],
  plan: ['x', 'y', 'z'],
  side: ['y', 'z', 'x'],
};

export class FamilyEditor {
  private readonly el: HTMLElement;
  private readonly vpHost = h('div', { class: 'viewport fe-view', 'data-testid': 'fe-viewport' });
  private readonly left = h('div', { class: 'fe-side fe-left' });
  private readonly right = h('div', { class: 'fe-side fe-right' });
  private readonly note = h('span', { class: 'fe-note', 'data-testid': 'fe-note' });
  private readonly title = h('b', { 'data-testid': 'fe-title' });
  private readonly undoBtn: HTMLButtonElement;
  private readonly redoBtn: HTMLButtonElement;
  private readonly cancelBtn: HTMLButtonElement;
  private readonly openBtn: HTMLButtonElement;
  private readonly main: HTMLElement;
  /** 보기 도구 (처음 열 때 만든다) */
  tools!: FamilyEditorTools;
  private readonly viewport: Viewport;
  private readonly overlays: Overlays;
  private readonly numInput: NumberInput;
  private preview: ModelStore | null = null;
  private view: ModelView | null = null;

  private store!: ModelStore;
  private executor!: CommandExecutor;
  private familyId!: GlobalId;
  private typeId!: GlobalId;
  private formId: GlobalId | null = null;
  private wallTypeId: GlobalId | null = null;
  /** 견본 층 높이 (바닥 위에 놓는 패밀리) */
  private levelH = DEFAULT_LEVEL_H;
  private shape: FamilyShape | null = null;
  /** 재료 창이 위에 열려 있다 */
  private covered = false;
  private armed = false;
  /** 고친 것을 버리고 다른 파일을 열지 한 번 물었다 */
  private armedOpen = false;
  private readonly files = new FileAccess({ ext: OBF_EXT, mime: 'application/json', testId: 'fe-file' });
  /** 파일로 저장한 상태 */
  private savedDoc: ModelDoc | null = null;
  /** 이 패밀리의 파일이 있다 */
  private filed = false;
  private fileName: string | null = null;
  private fileBusy = false;
  private elementId: GlobalId | null = null;
  private wallId: GlobalId | null = null;
  private isNew = false;
  isOpen = false;

  constructor(private readonly host: FamilyEditorHost) {
    const btn = (text: string, id: string, run: () => void, cls = 'pbtn') => {
      const b = h('button', { class: cls, text, 'data-testid': id });
      b.addEventListener('click', run);
      return b;
    };
    this.undoBtn = h('button', { class: 'pane-btn', title: t('ribbon.undo.title'), 'data-testid': 'fe-undo' }, icon(ICONS.undo));
    this.undoBtn.addEventListener('click', () => this.undo());
    this.redoBtn = h('button', { class: 'pane-btn', title: t('ribbon.redo.title'), 'data-testid': 'fe-redo' }, icon(ICONS.redo));
    this.redoBtn.addEventListener('click', () => this.undo(true));
    this.cancelBtn = btn(t('ribbon.cancel'), 'fe-cancel', () => this.cancel());
    this.openBtn = btn(t('family.file.open'), 'fe-file-open', () => void this.openFile());
    this.openBtn.title = t('family.file.open.title');
    const save = btn(t('family.file.save'), 'fe-file-save', () => void this.saveFile());
    save.title = t('family.file.save.title');
    const saveAs = btn(t('file.saveAs'), 'fe-file-save-as', () => void this.saveFile(true));
    saveAs.title = t('file.saveAs.title');
    this.main = h('div', { class: 'fe-main' }, this.vpHost);
    this.el = h('div', { class: 'fe', 'data-testid': 'family-editor', hidden: true },
      h('header', { class: 'fe-head' }, this.title, this.undoBtn, this.redoBtn, h('span', { class: 'fe-files' }, this.openBtn, save, saveAs), this.note, btn(t('ribbon.finish'), 'fe-finish', () => this.finish(), 'pbtn primary'), this.cancelBtn),
      h('div', { class: 'fe-body' }, this.left, this.main, this.right));
    host.root.append(this.el);
    this.el.hidden = false; // 크기를 재려면 보여야 한다
    this.viewport = new Viewport(this.vpHost);
    this.overlays = new Overlays(this.viewport);
    this.numInput = new NumberInput(this.vpHost);
    this.numInput.el.dataset.testid = 'fe-num';
    new ViewCube(this.viewport, this.vpHost);
    this.viewport.boundsProvider = () => this.view!.bounds();
    let down: { x: number; y: number } | null = null;
    this.viewport.canvas.addEventListener('pointerdown', (e) => (down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null));
    this.viewport.canvas.addEventListener('pointerup', (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) this.pick(e);
      down = null;
    });
    window.addEventListener('keydown', (e) => this.onKey(e), true);
    this.el.hidden = true;
  }

  /** 처음과 달라졌는가 */
  get changed(): boolean {
    return this.isOpen && (this.isNew || this.store.canUndo);
  }

  /** 지금 상태 (테스트용) */
  get model(): ModelStore {
    return this.store;
  }

  /** 바닥 위에 놓는 패밀리를 처음부터 새로 */
  openNew(category: FloorCategory, name: string): void {
    this.start(newFamilyDoc(this.host.query(), category, name), null, true);
  }

  open(familyId: GlobalId, typeId: GlobalId | null, copyName?: string): void {
    this.start(familyDoc(this.host.query(), familyId, copyName), typeId, !!copyName);
  }

  // ───────── 파일 (.obf) ─────────
  /** 저장하거나 [완료]하지 않으면 잃는 것이 있는가 */
  private get unsaved(): boolean {
    return this.store.canUndo && this.store.doc !== this.savedDoc;
  }

  /** 지금 고치고 있는 것을 파일로. 프로젝트에는 넣지 않는다 */
  async saveFile(as = false): Promise<void> {
    this.blur();
    if (this.fileBusy) return;
    if (this.el.querySelector('.fe-side .bad')) return this.say(t('family.err.fix'), true);
    this.fileBusy = true;
    const { doc } = this.store;
    const q = this.store.query();
    const id = this.familyId;
    try {
      const name = await this.files.save(this.fileName ?? `${safeName(nm(this.draft.family.name))}${OBF_EXT}`, as, async () => new TextEncoder().encode(packFamily(q, id)));
      if (name === null || id !== this.familyId) return;
      this.savedDoc = doc;
      this.filed = true;
      this.fileName = name;
      this.disarm();
      this.say(tf('msg.fileSaved', { name }));
    } catch (e) {
      console.warn('패밀리 저장 실패', e);
      this.say(t('msg.fileSaveFailed'), true);
    } finally {
      this.fileBusy = false;
    }
  }

  /** 패밀리 파일을 편집기에서 연다. [완료]를 누르기 전에는 프로젝트가 바뀌지 않는다 */
  async openFile(): Promise<void> {
    this.blur();
    if (this.fileBusy) return;
    if (this.isOpen && this.unsaved && !this.armedOpen) {
      this.armedOpen = true;
      this.openBtn.textContent = t('family.discard');
      return this.say(t('family.file.discard'), true);
    }
    const tell = (msg: string) => (this.isOpen ? this.say(msg, true) : this.host.toast(msg));
    this.fileBusy = true;
    try {
      const f = await this.files.open();
      if (!f) return;
      const q = this.host.query();
      const { args, replaced } = unpackFamily(new TextDecoder().decode(f.bytes), q, (name) => storedf('wallType.copyName', { name }));
      const made = fileDoc(q, args, this.host.registry);
      if (!('doc' in made)) return tell(failText(made));
      this.start(made, null, true);
      this.files.adopt(f.handle);
      this.savedDoc = this.store.doc;
      this.filed = true;
      this.fileName = f.name;
      this.say(tf(replaced ? 'family.file.openedOld' : 'family.file.opened', { name: f.name }));
    } catch (e) {
      if (!(e instanceof ObfError)) console.warn('패밀리 열기 실패', e);
      tell(t(`msg.family.${e instanceof ObfError ? e.code : 'notObf'}`));
    } finally {
      this.fileBusy = false;
    }
  }

  private disarm(): void {
    this.armed = this.armedOpen = false;
    this.cancelBtn.textContent = t('ribbon.cancel');
    this.openBtn.textContent = t('family.file.open');
  }

  private start(d: { doc: ModelDoc; familyId: GlobalId }, typeId: GlobalId | null, isNew: boolean): void {
    this.store = new ModelStore(d.doc, this.host.registry);
    this.executor = new CommandExecutor(this.store, createDefaultCommands());
    this.familyId = d.familyId;
    this.isNew = isNew;
    const types = this.store.query().familyTypes(this.familyId);
    this.typeId = types.find((x) => x.id === typeId)?.id ?? types[0]!.id;
    this.formId = null;
    this.span = 0;
    this.held = [];
    this.disarm();
    this.savedDoc = this.fileName = null;
    this.filed = false;
    this.files.adopt(null);
    this.tools?.reset();
    const walls = this.wallTypes();
    this.wallTypeId = walls.find((x) => x.id === this.wallTypeId)?.id ?? walls[0]!.id;
    this.isOpen = true;
    this.el.hidden = false;
    this.say('');
    this.refresh();
    this.viewport.fit();
  }

  private close(): void {
    this.isOpen = false;
    this.el.hidden = true;
    this.numInput.close();
    this.tools.reset();
    this.host.closed();
  }

  private finish(): void {
    this.blur();
    if (this.el.querySelector('.fe-side .bad')) return this.say(t('family.err.fix'), true);
    if (!this.changed || this.host.finish(familySaveArgs(this.store.query(), this.familyId, this.host.query(), this.filed))) this.close();
  }

  private cancel(): void {
    // 고친 것이 있으면 한 번 더 눌러야 버린다
    if (this.unsaved && !this.armed) {
      this.armed = true;
      this.cancelBtn.textContent = t('family.discard');
      return this.say(t('family.discard.note'), true);
    }
    this.close();
  }

  /** 프로젝트가 거부한 까닭 등 */
  say(msg: string, bad = false): void {
    if (!msg && this.tools?.measure.on) msg = this.tools.measure.hint(); // 줄자를 쓰는 동안의 안내는 남긴다
    this.note.textContent = msg;
    this.note.classList.toggle('bad', bad);
  }

  private blur(): void {
    const a = document.activeElement as HTMLElement | null;
    if (a && this.el.contains(a)) a.blur();
  }

  private undo(redo = false): void {
    this.blur();
    this.held = [];
    if (redo ? this.store.redo() : this.store.undo()) this.say('');
    this.refresh();
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.isOpen || this.covered) return;
    e.stopPropagation(); // 뒤의 편집기 단축키가 먹지 않게
    const a = document.activeElement;
    const typing = a instanceof HTMLInputElement && a.type !== 'checkbox';
    if (e.key === 'Enter' && typing && a !== this.numInput.el) return a.blur();
    if (a === this.numInput.el) {
      if (e.key === 'Escape') this.numInput.close();
      else if (e.key === 'Enter') this.commitNumber?.(this.numInput.el.value);
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && ['s', 'o'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      return void (e.key.toLowerCase() === 's' ? this.saveFile(e.shiftKey) : this.openFile());
    }
    if (typing || (a instanceof HTMLElement && this.tools.region.panel.contains(a))) return;
    if (mod && ['z', 'y'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      return this.undo(e.shiftKey || e.key.toLowerCase() === 'y');
    }
    if (this.tools.key(e)) return e.preventDefault();
    if (e.key === 'Escape' && this.formId) {
      this.formId = null;
      this.refresh();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.formId) this.removeForm(this.formId); // 단추도 있다 (fe-delete, fe-n-delete)
  }

  // ───────── 모델 ─────────
  private get draft(): Draft {
    const q = this.store.query();
    return { family: q.get(this.familyId, 'family')!, types: q.familyTypes(this.familyId) };
  }
  private get type(): ElementType {
    return this.store.query().get(this.typeId, 'type')!;
  }
  private wallTypes(): ElementType[] {
    return this.store.query().all('type').filter((x) => x.ifcClass === 'IfcWallType');
  }

  /** 고치기: 명령 1회 = 실행 취소 1단계. input = 값이 온 칸 (틀리면 그 칸을 붉게 두고 그대로 고치게 한다) */
  private edit(change: Change, input?: HTMLElement): boolean {
    const id = input?.dataset.testid;
    const held = this.held.filter((x) => x.id !== id);
    const make = (list: readonly Change[]) => {
      const args = structuredClone(draftArgs(this.store.query(), this.familyId)) as Parameters<Change>[0];
      for (const c of list) c(args);
      return { command: 'family.save', args };
    };
    // 앞서 거부된 칸과 함께라면 맞는 값일 수 있다 (사각형의 왼쪽을 오른쪽보다 먼저 옮길 때)
    if (held.length && this.executor.execute(make([...held.map((x) => x.change), change])).ok) {
      this.held = [];
      this.disarm();
      this.say('');
      this.refresh();
      return true;
    }
    this.held = held;
    const ok = this.run(make([change]), input).ok;
    if (!ok && id) this.held = [...held, { id, value: (input as HTMLInputElement).value, why: this.note.textContent ?? '', change }];
    return ok;
  }

  /** 거부된 채 남아 있는 칸: 말없이 사라지지 않게 화면을 다시 그린 뒤에도 붉게 둔다 */
  private held: { id: string; value: string; why: string; change: Change }[] = [];
  private heldKey = '';
  private showHeld(): void {
    this.held = this.held.filter((x) => {
      const el = this.el.querySelector<HTMLInputElement>(`[data-testid="${CSS.escape(x.id)}"]`);
      if (!el) return false;
      el.value = x.value;
      el.classList.add('bad');
      this.say(x.why, true);
      return true;
    });
  }

  private run<R>(call: { command: string; args: object }, input?: HTMLElement): CommandResult<R> {
    const r = this.executor.execute<R>(call);
    if (!r.ok) {
      const why = failText(r);
      input?.classList.add('bad');
      this.say(why, true);
      return r;
    }
    this.disarm();
    this.say('');
    this.refresh();
    return r;
  }

  private editForm(id: GlobalId, change: (f: any) => void, input?: HTMLElement): boolean {
    return this.edit((a) => change(a.family.forms.find((f) => f.id === id)), input);
  }

  private removeForm(id: GlobalId): void {
    if (this.edit((a) => ((a.family.forms = a.family.forms.filter((f) => f.id !== id)), (a.family.nested = a.family.nested?.filter((n) => n.id !== id))))) {
      this.formId = null;
      this.refresh();
    }
  }

  private setValue(p: FamilyParam, v: ParamValue, input?: HTMLElement): boolean {
    if (typeof v === 'number' && !Number.isFinite(v)) {
      input?.classList.add('bad');
      this.say(t('msg.needNumber'), true);
      return false;
    }
    return this.edit((a) => {
      if (p.scope === 'instance') a.family.params = a.family.params.map((x) => (x.key === p.key ? { ...x, value: v } : x));
      else a.types.find((x) => x.id === this.typeId)!.values = { ...this.type.values, [p.key]: v };
    }, input);
  }

  // ───────── 화면 ─────────
  /** 화면의 언어가 바뀜 */
  relabel(): void {
    if (!this.isOpen) return;
    this.refresh();
    this.tools.region.relabel();
    this.tools.measure.relabel();
  }

  private refresh(): void {
    // 다른 형상이나 유형을 고르면 남아 있던 칸은 버린다
    const key = `${this.formId}|${this.typeId}`;
    if (key !== this.heldKey) this.held = [];
    this.heldKey = key;
    this.drawPreview();
    const { family } = this.draft;
    this.title.textContent = tf('family.editor.title', { category: t(`element.${family.category}`), name: family.name });
    this.undoBtn.disabled = !this.store.canUndo;
    this.redoBtn.disabled = !this.store.canRedo;
    if (!this.unsaved) this.disarm();
    const keep = [this.left.scrollTop, this.right.scrollTop];
    this.left.replaceChildren(...this.leftPanel());
    this.right.replaceChildren(...this.rightPanel());
    [this.left.scrollTop, this.right.scrollTop] = keep as [number, number];
    this.showHeld();
  }

  private drawPreview(): void {
    const q = this.store.query();
    const { family } = this.draft;
    const size = buildFamily(family, this.type.values ?? {}, {}, onFloor(family.category) ? floorFrame([0, 0], 0, this.levelH) : sampleFrame());
    const made = previewDoc(q, this.typeId, this.wallTypeId!, size, this.levelH);
    const { elementId } = made;
    this.elementId = elementId;
    this.wallId = Object.values(made.doc.entities).find((e) => e.kind === 'element' && e.id !== elementId)?.id ?? null;
    // 숨긴 형상은 미리보기에서만 뺀다
    const off = this.tools?.hidden;
    const kept = <T extends { readonly id: GlobalId }>(l: readonly T[]) => l.filter((x) => !off!.has(x.id));
    const doc: ModelDoc = off?.size ? { ...made.doc, entities: { ...made.doc.entities, [family.id]: { ...family, forms: kept(family.forms), ...(family.nested ? { nested: kept(family.nested) } : {}) } } } : made.doc;
    if (this.preview) this.preview.reset(doc);
    else {
      this.preview = new ModelStore(doc, this.host.registry);
      this.view = new ModelView(this.viewport, this.preview, this.host.kernel);
      this.tools = this.makeTools(this.view);
      this.main.append(this.tools.bar.el);
    }
    this.tools.sync();
    const pq = this.preview.query();
    const el = pq.get(elementId, 'element');
    this.shape = null;
    try {
      if (isFamily(el)) this.shape = Families.of(pq, this.preview.registry).build(el);
    } catch (e) {
      if (!(e instanceof FamilyError)) throw e;
      this.say(errorText(e.message), true); // 이 벽 두께에서는 만들 수 없는 식
    }
    const s = this.shape;
    const z = isFamily(el) ? pq.baseZ(el, this.preview.registry) : 0;
    this.baseZ = z;
    // 바닥 위에 놓는 것은 크기가 많이 달라지면(층 높이, 되풀이) 다시 맞춰 보여 준다
    if (this.shape && onFloor(family.category) && !off?.size) {
      const v = this.shape.solids.flatMap((x) => solidSegments(x.solid));
      const span = Math.hypot(...[0, 1, 2].map((k) => { let [lo, hi] = [Infinity, -Infinity]; for (let j = k; j < v.length; j += 3) (lo = Math.min(lo, v[j]!)), (hi = Math.max(hi, v[j]!)); return hi > lo ? hi - lo : 0; }));
      if (this.span && Math.abs(Math.log(span / this.span)) > 0.25) this.viewport.fit();
      if (!this.span || Math.abs(Math.log(span / this.span)) > 0.25) this.span = span;
    }
    // 안에 든 패밀리를 골랐으면 그 형상 전부
    const picked = s?.solids.filter((x) => (x.nest ?? x.id) === this.formId) ?? [];
    this.view!.ghost([], [new Float32Array([...picked.flatMap((x) => solidSegments(x.solid, z)), ...symbolSegments(s?.symbol ?? [], z)])]);
    // 폭·높이 치수: 눌러서 고친다
    const label = (key: 'W' | 'H', v: number, x: number, zz: number) => {
      const p = family.params.find((y) => y.key === key)!;
      return { text: `${nm(p.name)} ${fmtS(v)}`, x, y: -400, z: zz, ...(p.formula ? {} : { edit: { id: `fe-dim-${key}`, title: t('family.dim.title'), run: (at: { x: number; y: number }) => this.askNumber(at, v, (n, i) => this.setValue(p, n, i)) } }) };
    };
    this.overlays.set(s ? [label('W', s.width, 0, z - 180), label('H', s.height, s.width / 2 + 260, z + s.height / 2)] : [], null);
  }
  private baseZ = 0;
  private span = 0;

  private commitNumber: ((v: string) => void) | null = null;
  /** 값 하나를 글자 그대로 */
  private askText(at: { x: number; y: number }, first: string, run: (s: string) => void): void {
    this.commitNumber = (s) => {
      this.numInput.close();
      if (s.trim()) run(s);
    };
    this.numInput.edit(at, { width: this.viewport.width, height: this.viewport.height }, first, 'mm', () => {});
  }
  private askNumber(at: { x: number; y: number }, v: number, run: (n: number, input?: HTMLElement) => void): void {
    this.askText(at, fmtS(v), (s) => run(Number(s)));
  }

  private makeTools(view: ModelView): FamilyEditorTools {
    return new FamilyEditorTools({
      vp: this.viewport,
      vpHost: this.vpHost,
      view,
      query: () => this.preview!.query(),
      // 이 패밀리와 견본 벽에 있는 구분만
      parts: () => {
        const q = this.host.query();
        const { family } = this.draft;
        const used = new Set<PartRole>([...(onFloor(family.category) ? [] : (['structure', 'interior', 'exterior'] as const)), defaultPart(family.category), ...family.forms.map((f) => f.part ?? defaultPart(family.category))]);
        return allParts(q).filter((p) => used.has(p)).map((p) => [p, partName(q, p)] as const);
      },
      title: () => this.title.textContent ?? '',
      linked: () => this.host.linked(),
      say: (m, bad) => this.say(m, bad),
      picked: () => this.formId,
      formIds: () => { const { family } = this.draft; return [...family.forms, ...(family.nested ?? [])].map((x) => x.id); },
      wallId: () => this.wallId,
      describe: (rect) => this.describe(rect),
      ask: (at, run) => this.askText(at, '', run),
      redraw: () => this.refresh(),
    });
  }

  /** 영역 묻기에 넘기는 패밀리. 보이는 형상은 사각형 안을 바둑판처럼 찍어 센다 */
  private describe(rect: ScreenRect): RegionFamily {
    const { family } = this.draft;
    const N = 28;
    const r = this.viewport.canvas.getBoundingClientRect();
    const hits = new Map<GlobalId, number>();
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const id = this.formAt({ clientX: r.left + rect.x0 + ((i + 0.5) / N) * (rect.x1 - rect.x0), clientY: r.top + rect.y0 + ((j + 0.5) / N) * (rect.y1 - rect.y0) }, true);
      if (id) hits.set(id, (hits.get(id) ?? 0) + 1);
    }
    const all = [...family.forms, ...(family.nested ?? [])];
    return {
      name: family.name,
      category: family.category,
      type: { name: this.type.name, values: this.type.values ?? {} },
      visibleForms: [...hits].sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ id, name: all.find((x) => x.id === id)?.name ?? '', sharePct: Math.max(0.1, Math.round((n / (N * N)) * 1000) / 10) })),
      params: family.params,
      forms: family.forms,
      ...(family.voids ? { voids: family.voids } : {}),
      ...(family.nested ? { nested: family.nested.map(({ family: f, ...x }) => ({ ...x, family: f.name })) } : {}),
    };
  }

  /** 3D에서 형상 고르기: 누른 점이 든 것 가운데 가장 작은 솔리드 */
  private pick(ev: PointerEvent): void {
    const id = this.formAt(ev);
    this.blur();
    this.formId = id;
    this.refresh();
  }

  /** own: 견본 벽에 가려진 자리는 뺀다 */
  private formAt(ev: { clientX: number; clientY: number }, own = false): GlobalId | null {
    const hit = this.viewport.intersect(ev, this.view!.visibleMeshes() as THREE.Object3D[]);
    let best: { id: GlobalId; size: number } | null = null;
    if (own && hit?.object.userData.id !== this.elementId) return null;
    if (hit && this.shape) {
      for (const s of this.shape.solids) {
        const f = s.solid;
        if (f.kind === 'sweep3d') {
          // 경로에서 단면만큼 안에 있으면 그것
          const at = hit.point.clone();
          at.z -= this.baseZ;
          const R = Math.max(...profileToLoop(f.profile).map((v) => Math.hypot(v[0], v[1])));
          const pts = path3dPolyline(f.path).map((v) => new Vector3(...v));
          if (pts.slice(1).some((b, i) => new Line3(pts[i]!, b).closestPointToPoint(at, true, new Vector3()).distanceTo(at) <= R + 0.5) && (!best || R ** 3 < best.size)) best = { id: s.nest ?? s.id, size: R ** 3 };
          continue;
        }
        if (f.kind !== undefined && f.kind !== 'extrude') continue;
        const p = [hit.point.x, hit.point.y, hit.point.z - this.baseZ] as const;
        const frame = f.kind === 'extrude' ? planeFrame(f.plane) : null;
        const [u, v] = frame ? toLocal(frame, p) : [p[0], p[1]];
        const d = frame ? (p[0] - frame.o[0]) * frame.w[0] + (p[1] - frame.o[1]) * frame.w[1] + (p[2] - frame.o[2]) * frame.w[2] : p[2];
        const pts = tessellateLoop(profileToLoop(f.profile));
        const [xs, ys] = [pts.map((q) => q[0]), pts.map((q) => q[1])];
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        const T = 0.5;
        if (u < x0 - T || u > x1 + T || v < y0 - T || v > y1 + T || d < f.z0 - T || d > f.z1 + T) continue;
        const inHole = (f.profile.holes ?? []).some((o) => {
          const [hx, hy] = [o.outer.map((q) => q[0]), o.outer.map((q) => q[1])];
          return u > Math.min(...hx) + T && u < Math.max(...hx) - T && v > Math.min(...hy) + T && v < Math.max(...hy) - T;
        });
        const size = (x1 - x0) * (y1 - y0) * (f.z1 - f.z0);
        if (!inHole && (!best || size < best.size)) best = { id: s.nest ?? s.id, size };
      }
    }
    return best?.id ?? null;
  }

  // ───────── 입력칸 ─────────
  /** 축 이름. 바닥 위에 놓는 패밀리의 y는 실내 → 실외가 아니라 앞 → 뒤 */
  private axis(a: 'x' | 'y' | 'z'): string {
    return t(a === 'y' && onFloor(this.draft.family.category) ? 'family.axis.depth' : `family.axis.${a}`);
  }
  /** 되풀이: 개수와 간격. 개수를 비우면 되풀이하지 않는다 */
  private repeatFields(r: FamilyRepeat | undefined, id: string, set: (f: (now: FamilyRepeat | undefined) => FamilyRepeat | undefined, el?: HTMLElement) => void): HTMLElement[] {
    const line = (label: string, ...v: Node[]) => h('div', { class: 'fe-line' }, h('label', { text: label }), h('div', {}, ...v));
    const step = [...(r?.step ?? [0, 0, 0])] as Expr[];
    const count = this.expr(r?.count, `${id}-count`, (v, el) => set((now) => (v === '' ? undefined : { ...now, count: v }), el));
    count.placeholder = t('family.repeat.none');
    return [
      h('div', { class: 'fe-sub', text: t('family.repeat') }),
      line(t('family.repeat.count'), count),
      ...(r ? (['x', 'y', 'z'] as const).map((a, k) => line(tf('family.repeat.step', { axis: this.axis(a) }), this.expr(step[k], `${id}-step-${a}`, (v, el) => set((now) => ({ ...(now ?? r), step: (now?.step ?? [0, 0, 0]).map((x, j) => (j === k ? v : x)) as unknown as [Expr, Expr, Expr] }), el)))) : []),
    ];
  }
  /** 경로의 점들 [가로, 앞뒤, 높이] */
  private pathFields(path: NonNullable<FamilyForm['path']>, set: (f: (now: Expr[][]) => Expr[][], el?: HTMLElement) => void): HTMLElement[] {
    const now = path.map((p) => [...p] as Expr[]);
    return [
      h('div', { class: 'fe-sub', text: t('family.path') }),
      h('div', { class: 'fe-pt3 head' }, h('span'), ...(['x', 'y', 'z'] as const).map((a) => h('span', { text: this.axis(a) })), h('span')),
      ...now.map((p, i) => h('div', { class: 'fe-pt3' }, h('span', { text: String(i + 1) }),
        ...p.map((e, k) => this.expr(e, `fe-path-${i}-${k}`, (v, el) => set((all) => all.map((x, j) => (j === i ? x.map((y, m) => (m === k ? v : y)) : x)), el))),
        this.button('×', `fe-path-${i}-x`, () => set((all) => all.filter((_, j) => j !== i)), 'ibtn', { disabled: now.length < 3, title: t('family.ring.deletePoint') }))),
      h('div', { class: 'fe-btns' }, this.button(t('family.ring.addPoint'), 'fe-path-add', () => set((all) => [...all, [...now.at(-1)!.slice(0, 2), ((z) => (typeof z === 'number' ? z + 300 : `${z} + 300`))(now.at(-1)![2]!)]]))),
      h('div', { class: 'help' }, rich(t('family.help.path'))),
    ];
  }
  private text(value: string, id: string, run: (v: string, el: HTMLElement) => void, attrs: Record<string, string | boolean> = {}): HTMLInputElement {
    const el = h('input', { value, 'data-testid': id, spellcheck: 'false', autocomplete: 'off', ...attrs });
    el.addEventListener('change', () => (el.classList.remove('bad'), run(nameValue(el), el)));
    return el;
  }
  /** 숫자나 수식 */
  private expr(value: Expr | undefined, id: string, run: (v: Expr, el: HTMLElement) => void): HTMLInputElement {
    const el = this.text(value === undefined ? '' : String(value), id, (s, x) => run(s.trim() !== '' && Number.isFinite(Number(s)) ? Number(s) : s.trim(), x), { class: 'fx' });
    el.title = String(value ?? '');
    return el;
  }
  private select<T extends string>(options: readonly (readonly [T, string])[], value: T, id: string, run: (v: T) => void): HTMLSelectElement {
    const el = h('select', { 'data-testid': id });
    for (const [v, text] of options) el.append(h('option', { value: v, text, selected: v === value }));
    el.addEventListener('change', () => (el.blur(), run(el.value as T)));
    return el;
  }
  private button(text: string, id: string, run: () => void, cls = 'lv-add', attrs: Record<string, string | boolean> = {}): HTMLButtonElement {
    const b = h('button', { class: cls, text, 'data-testid': id, ...attrs });
    b.addEventListener('click', run);
    return b;
  }

  // ───────── 왼쪽: 패밀리, 유형, 파라미터 ─────────
  private leftPanel(): HTMLElement[] {
    const { family, types } = this.draft;
    const q = this.store.query();
    const line = (label: string, ...v: (Node | string)[]) => h('div', { class: 'fe-line' }, h('label', { text: label }), h('div', {}, ...v));
    const free = (base: string) => {
      let n = storedf('wallType.copyName', { name: base });
      while (types.some((x) => x.name === n)) n = storedf('wallType.copyName', { name: n });
      return n;
    };
    const own = (p: FamilyParam): ParamValue => (p.scope === 'type' && this.type.values && Object.hasOwn(this.type.values, p.key) ? this.type.values[p.key]! : p.value);
    return [
      line(t('family.name'), this.text(family.name, 'fe-name', (v, el) => this.edit((a) => (a.family.name = v), el))),
      line(t('props.type'),
        this.select(types.map((x) => [x.id, x.name] as const), this.typeId, 'fe-type', (id) => {
          this.typeId = id;
          this.refresh();
          this.viewport.fit();
        }),
        this.button(t('family.type.new'), 'fe-type-new', () => {
          const r = this.run<{ typeId: GlobalId }>({ command: 'familyType.create', args: { familyId: this.familyId, name: free(this.type.name), values: this.type.values ?? {} } });
          if (!r.ok) return;
          this.typeId = r.result.typeId;
          this.refresh();
          this.left.querySelector<HTMLInputElement>('[data-testid="fe-type-name"]')?.select();
        }),
        this.button(t('family.type.delete'), 'fe-type-delete', () => {
          const next = types.find((x) => x.id !== this.typeId)!.id;
          const gone = this.typeId;
          this.typeId = next;
          if (!this.run({ command: 'familyType.delete', args: { typeId: gone } }).ok) this.typeId = gone;
        }, 'lv-add', { disabled: types.length < 2 })),
      line(t('family.type.name'), this.text(this.type.name, 'fe-type-name', (v, el) => this.run({ command: 'familyType.edit', args: { typeId: this.typeId, name: v } }, el))),
      ...(onFloor(family.category) ? [line(t('family.sampleLevel'), this.text(fmtS(this.levelH), 'fe-level-h', (v, el) => {
        const n = Number(v);
        if (!(n >= 100)) return el.classList.add('bad');
        this.levelH = n;
        this.refresh();
      }, { class: 'num' }))] : [line(t('family.sampleWall'), this.select(this.wallTypes().map((x) => [x.id, x.name] as const), this.wallTypeId!, 'fe-wall', (id) => {
        this.wallTypeId = id;
        this.refresh();
      }))]),
      ...(family.category === 'opening' ? [] : [line(t('family.shared'), (() => {
        const box = h('input', { type: 'checkbox', 'data-testid': 'fe-shared', title: t('family.shared.title') });
        box.checked = !!family.shared;
        box.addEventListener('change', () => (box.blur(), this.edit((a) => (a.family.shared = box.checked))));
        return box;
      })(), h('span', { class: 'fe-hint', text: t('family.shared.title') }))]),
      h('div', { class: 'sec', text: t('family.params') }),
      h('div', { class: 'fe-params' },
        h('div', { class: 'fe-param head' }, ...(['name', 'key', 'scope', 'value', 'formula'] as const).map((k) => h('span', { text: t(`family.col.${k}`) })), h('span')),
        ...family.params.map((p) => this.paramRow(p, own(p), q))),
      this.addParam(),
      h('div', { class: 'help' }, ...['family.help.expr', onFloor(family.category) ? 'family.help.floor' : 'family.help.host'].flatMap((k) => [rich(t(k as TermKey)), h('br')])),
    ];
  }

  private paramRow(p: FamilyParam, v: ParamValue, q: ModelQuery): HTMLElement {
    const id = `fe-v-${p.key}`;
    let cell: HTMLElement;
    if (p.formula) {
      let got: unknown = '';
      try {
        got = this.shape?.get(p.key);
      } catch {
        got = '';
      }
      cell = h('span', { class: 'ro', text: typeof got === 'number' ? fmtS(got) : typeof got === 'boolean' ? t(got ? 'family.yes' : 'family.no') : String(got ?? ''), 'data-testid': id });
    } else if (p.dataType === 'boolean') {
      const box = h('input', { type: 'checkbox', 'data-testid': id });
      box.checked = v === true;
      box.addEventListener('change', () => (box.blur(), this.setValue(p, box.checked)));
      cell = box;
    } else if (p.dataType === 'material') cell = h('div', { class: 'fe-mat' }, materialSelect(q, v as GlobalId | null, null, (m) => this.setValue(p, m), id), this.button('…', `fe-mats-${p.key}`, () => this.materials(), 'ibtn', { title: t('wallType.materials') }));
    else if (p.dataType === 'finish') cell = h('div', { class: 'fe-mat' }, finishSelect(q, v as GlobalId | null, (m) => this.setValue(p, m), id), this.button('…', `fe-mats-${p.key}`, () => this.materials(), 'ibtn', { title: t('wallType.materials') }));
    else if (p.dataType === 'text') cell = this.text(String(v ?? ''), id, (s, el) => this.setValue(p, s, el));
    else cell = this.text(fmtS(Number(v)), id, (s, el) => this.setValue(p, s.trim() ? Number(s) : NaN, el), { class: 'num' });
    const fixed = (SIZE_KEYS as readonly string[]).includes(p.key);
    const set = (change: Partial<FamilyParam>, el?: HTMLElement) => this.edit((a) => {
      a.family.params = a.family.params.map((x) => (x.key === p.key ? { ...x, ...change } : x));
      // 범위를 바꾸거나 수식을 주면 유형마다의 값은 없앤다. 지금 값은 기본값으로
      if ('scope' in change || change.formula) for (const ty of a.types) if (ty.values) delete ty.values[p.key];
    }, el);
    return h('div', { class: 'fe-param', 'data-testid': `fe-p-${p.key}` },
      this.text(p.name, `fe-n-${p.key}`, (s, el) => set({ name: s }, el), { title: p.name }),
      h('code', { text: p.key, title: t(`family.dataType.${p.dataType}`) }),
      this.select([['type', t('family.scope.type')], ['instance', t('family.scope.instance')]] as const, p.scope, `fe-s-${p.key}`, (s) => set({ scope: s, value: v })),
      cell,
      p.dataType === 'material' || p.dataType === 'finish' ? h('span') : this.text(p.formula ?? '', `fe-f-${p.key}`, (s, el) => set({ formula: s.trim(), value: v }, el), { class: 'fx', placeholder: '=', title: p.formula ?? '' }),
      this.button('×', `fe-x-${p.key}`, () => this.edit((a) => {
        a.family.params = a.family.params.filter((x) => x.key !== p.key);
        for (const ty of a.types) if (ty.values) delete ty.values[p.key];
      }), 'ibtn', { disabled: fixed, title: fixed ? t('family.param.fixed') : t('family.param.delete') }));
  }

  private newParam: { name: string; dataType: FamilyDataType; scope: FamilyParam['scope'] } = { name: '', dataType: 'length', scope: 'type' };
  private addParam(): HTMLElement {
    const n = this.newParam;
    const name = h('input', { value: n.name, placeholder: t('family.param.newName'), 'data-testid': 'fe-new-name' });
    name.addEventListener('input', () => ((n.name = name.value), name.classList.remove('bad')));
    const add = () => {
      const label = name.value.trim();
      const { family } = this.draft;
      // 수식 이름은 화면 이름에서: 글자가 아닌 것은 뺀다. 한글도 쓸 수 있다
      const key = label.replace(/[^\p{L}\p{N}_]/gu, '').replace(/^\p{N}+/u, '');
      if (!label || !NAME.test(key) || RESERVED.includes(key) || (HOST_KEYS as readonly string[]).includes(key) || (SOFT_KEYS as readonly string[]).includes(key)) {
        name.classList.add('bad');
        return this.say(t('family.err.name'), true);
      }
      const value: ParamValue = { length: 100, number: 1, boolean: true, text: '', material: this.store.query().materials()[0]?.id ?? null, finish: null }[n.dataType];
      if (this.edit((a) => (a.family.params = [...a.family.params, { key, name: label, dataType: n.dataType, scope: n.scope, value }]), name)) {
        n.name = '';
        this.refresh();
        this.left.querySelector<HTMLInputElement>(`[data-testid="fe-v-${CSS.escape(key)}"]`)?.focus();
      } else if (family.params.some((p) => p.key === key)) name.select();
    };
    return h('div', { class: 'fe-add' }, name,
      this.select(FAMILY_DATA_TYPES.map((d) => [d, t(`family.dataType.${d}`)] as const), n.dataType, 'fe-new-type', (d) => (n.dataType = d)),
      this.select([['type', t('family.scope.type')], ['instance', t('family.scope.instance')]] as const, n.scope, 'fe-new-scope', (s) => (n.scope = s)),
      this.button(t('family.param.add'), 'fe-new-add', add));
  }

  private materials(): void {
    this.covered = true;
    openMaterialDialog(this.host.root, {
      query: () => this.store.query(),
      run: (command, args) => this.executor.execute<{ materialId?: GlobalId }>({ command, args }),
      closed: () => {
        this.covered = false;
        this.refresh();
      },
    });
  }

  // ───────── 오른쪽: 형상, 평면 기호 ─────────
  private rightPanel(): HTMLElement[] {
    const { family } = this.draft;
    const add = (form: Omit<FamilyForm, 'id' | 'name'>, base: string) => {
      let name = base;
      while (family.forms.some((f) => f.name === name)) name = storedf('wallType.copyName', { name });
      const before = new Set(family.forms.map((f) => f.id));
      if (!this.edit((a) => (a.family.forms = [...a.family.forms, { name, ...form }]))) return;
      this.formId = this.draft.family.forms.find((f) => !before.has(f.id))!.id;
      this.refresh();
    };
    const mat = family.params.find((p) => p.dataType === 'material')?.key;
    const sel = family.forms.find((f) => f.id === this.formId);
    const lines = family.symbol ?? [];
    const setLine = (i: number, change: (l: any) => void, el?: HTMLElement) => this.edit((a) => change(a.family.symbol![i]), el);
    return [
      // 개구부는 구멍뿐이라 형상을 두지 않는다
      ...(family.category === 'opening' ? [h('div', { class: 'help' }, rich(t('family.help.opening')))] : [
      h('div', { class: 'sec', text: t('family.forms') }),
      h('div', { class: 'fe-forms' }, ...family.forms.map((f, i) => {
        const on = !!this.shape?.own.some((s) => s.id === f.id);
        const b = h('button', { class: `tree-item${f.id === this.formId ? ' on' : ''}${on ? '' : ' dim'}`, text: f.name, 'data-testid': `fe-form-${i}`, title: on ? '' : t(this.tools.hidden.has(f.id) ? 'family.form.hidden' : 'family.form.off') });
        b.addEventListener('click', () => ((this.formId = f.id), this.refresh()));
        return b;
      })),
      h('div', { class: 'fe-btns' },
        this.button(t('family.form.addBox'), 'fe-add-box', () => add({ plane: 'front', outer: { rect: ['-W/2', 0, 'W/2', 'H'] }, from: -25, to: 25, ...(mat ? { material: mat } : {}) }, t('family.form.box'))),
        this.button(t('family.form.addFrame'), 'fe-add-frame', () => add({ plane: 'front', outer: { rect: ['-W/2', 0, 'W/2', 'H'] }, holes: [{ rect: ['-W/2 + 50', 50, 'W/2 - 50', 'H - 50'] }], from: -50, to: 50, ...(mat ? { material: mat } : {}) }, t('family.form.frame'))),
        this.button(t('family.form.addPath'), 'fe-add-path', () => add({ plane: 'side', outer: { rect: [-20, -20, 20, 20] }, from: 0, to: 0, path: [['-W/2', 0, 'H'], ['W/2', 0, 'H']], ...(mat ? { material: mat } : {}) }, t('family.form.path'))),
        ...(sel ? [
          this.button(t('family.form.copy'), 'fe-copy', () => { const { id: _i, name, ...rest } = sel; add(rest, storedf('wallType.copyName', { name })); }),
          this.button(t('family.form.delete'), 'fe-delete', () => this.removeForm(sel.id)),
        ] : [])),
      ...(sel ? this.formFields(sel, family) : [h('div', { class: 'help' }, rich(t('family.help.forms')))]),
      ...this.nestedFields(family),
      ]),
      ...this.voidFields(family),
      h('div', { class: 'sec', text: t('family.symbol') }),
      ...lines.map((l: FamilyLine, i) => h('div', { class: 'fe-sym' },
        h('div', { class: 'fe-pt' }, h('span', { text: t('family.symbol.a') }), this.expr(l.a[0], `fe-l${i}-ax`, (v, el) => setLine(i, (x) => (x.a[0] = v), el)), this.expr(l.a[1], `fe-l${i}-ay`, (v, el) => setLine(i, (x) => (x.a[1] = v), el)),
          this.button('×', `fe-l${i}-x`, () => this.edit((a) => (a.family.symbol = a.family.symbol!.filter((_, k) => k !== i))), 'ibtn', { title: t('family.symbol.delete') })),
        h('div', { class: 'fe-pt' }, h('span', { text: t('family.symbol.b') }), this.expr(l.b[0], `fe-l${i}-bx`, (v, el) => setLine(i, (x) => (x.b[0] = v), el)), this.expr(l.b[1], `fe-l${i}-by`, (v, el) => setLine(i, (x) => (x.b[1] = v), el)), h('span')),
        l.mid ? h('div', { class: 'fe-pt' }, h('span', { text: t('family.symbol.mid') }), this.expr(l.mid[0], `fe-l${i}-mx`, (v, el) => setLine(i, (x) => (x.mid[0] = v), el)), this.expr(l.mid[1], `fe-l${i}-my`, (v, el) => setLine(i, (x) => (x.mid[1] = v), el)),
          this.button('×', `fe-l${i}-mdel`, () => setLine(i, (x) => delete x.mid), 'ibtn', { title: t('family.symbol.straight') })) : h('div', { class: 'fe-pt' }, h('span'), this.button(t('family.symbol.arc'), `fe-l${i}-arc`, () => setLine(i, (x) => (x.mid = [0, -100])))),
        h('div', { class: 'fe-pt when' }, h('span', { text: t('family.when') }), this.text(l.when ?? '', `fe-l${i}-when`, (v, el) => setLine(i, (x) => (x.when = v), el), { class: 'fx' })))),
      h('div', { class: 'fe-btns' }, this.button(t('family.symbol.add'), 'fe-add-line', () => this.edit((a) => (a.family.symbol = [...(a.family.symbol ?? []), { a: ['-W/2', 'wallIn'], b: ['W/2', 'wallIn'] }])))),
      h('div', { class: 'help' }, rich(t(onFloor(family.category) ? 'family.help.floorAxes' : 'family.help.axes'))),
    ];
  }

  /** 넣을 수 있는 패밀리의 유형들: 프로젝트에 있는 문·창 가운데 자기 자신이 들어 있지 않고 겹 수를 넘지 않는 것 */
  private candidates(family: Family): { family: Family; type: ElementType }[] {
    const q = this.host.query();
    const me = [family.id, ...(family.sourceId ? [family.sourceId] : [])];
    return q.families().filter((f) => f.category !== 'opening' && (onFloor(f.category) || !onFloor(family.category)) && !me.includes(f.id) && !(f.sourceId && me.includes(f.sourceId)) && !nestsFamily(f, me) && nestDepth(f) < MAX_NEST)
      .flatMap((f) => q.familyTypes(f.id).map((type) => ({ family: f, type })));
  }

  private nestPick = '';
  /** 안에 든 패밀리: 목록, 넣기, 고른 것의 자리와 넘겨줄 값 */
  private nestedFields(family: Family): HTMLElement[] {
    const list = family.nested ?? [];
    const all = this.candidates(family);
    const label = (x: (typeof all)[number]) => `${nm(x.family.name)} : ${nm(x.type.name)}`;
    const sel = list.find((n) => n.id === this.formId);
    const free = (base: string) => {
      let name = base;
      while (list.some((n) => n.name === name)) name = storedf('wallType.copyName', { name });
      return name;
    };
    const add = (n: Omit<FamilyNested, 'id' | 'name'>, name: string) => {
      const id = newGlobalId();
      if (!this.edit((a) => (a.family.nested = [...(a.family.nested ?? []), { ...n, id, name: free(name) }]))) return;
      this.formId = id;
      this.refresh();
    };
    // 고르기만 해서는 화면을 다시 만들지 않으므로, 누를 때의 값을 읽는다
    const picked = () => all.find((x) => x.type.id === this.nestPick) ?? all[0];
    const pick = picked();
    return [
      h('div', { class: 'sec', text: t('family.nested') }),
      h('div', { class: 'fe-forms' }, ...list.map((n, i) => {
        const on = !!this.shape?.nested.some((s) => s.item.id === n.id);
        const b = h('button', { class: `tree-item${n.id === this.formId ? ' on' : ''}${on ? '' : ' dim'}`, text: n.family.shared ? tf('family.nested.counted', { name: n.name }) : n.name, 'data-testid': `fe-nested-${i}`, title: on ? '' : t(this.tools.hidden.has(n.id) ? 'family.form.hidden' : 'family.form.off') });
        b.addEventListener('click', () => ((this.formId = n.id), this.refresh()));
        return b;
      })),
      ...(pick ? [h('div', { class: 'fe-btns fe-nest-add' },
        this.select(all.map((x) => [x.type.id, label(x)] as const), pick.type.id, 'fe-nest-pick', (id) => (this.nestPick = id)),
        this.button(t('family.nested.add'), 'fe-nest-add', () => { const x = picked()!; add({ family: nestCopy(x.family, x.type), typeName: x.type.name, at: [0, 0, 0], values: nestValues(x.family) }, x.family.name); }))] : []),
      ...(sel ? [
        h('div', { class: 'fe-btns' },
          this.button(t('family.form.copy'), 'fe-n-copy', () => { const { id: _i, name, ...rest } = sel; add(rest, storedf('wallType.copyName', { name })); }),
          this.button(t('family.form.delete'), 'fe-n-delete', () => this.removeForm(sel.id))),
        ...this.nestedItem(sel, family, all),
      ] : [h('div', { class: 'help' }, rich(t('family.help.nested')))]),
    ];
  }

  private nestedItem(n: FamilyNested, family: Family, all: { family: Family; type: ElementType }[]): HTMLElement[] {
    const set = (change: (x: any) => void, el?: HTMLElement) => this.edit((a) => change(a.family.nested!.find((x) => x.id === n.id)), el);
    const line = (label: string, ...v: Node[]) => h('div', { class: 'fe-line' }, h('label', { text: label, title: label }), h('div', {}, ...v));
    /** 원본에서 다시 복사. 새 내용에 없는 파라미터로 넘기던 값은 버린다 */
    const swap = (x: (typeof all)[number]) => set((y) => {
      y.family = nestCopy(x.family, x.type);
      y.typeName = x.type.name;
      for (const k of Object.keys(y.values ?? {})) {
        const [was, now] = [n.family, x.family].map((f) => f.params.find((p) => p.key === k));
        if (!now || now.formula || now.dataType !== was?.dataType) delete y.values[k];
      }
    });
    const source = all.filter((x) => x.family.id === n.family.sourceId || x.family.sourceId === n.family.sourceId);
    const now = source.find((x) => x.type.name === n.typeName);
    const put = (key: string, v: Expr | null, el?: HTMLElement) => set((x) => {
      x.values = { ...x.values };
      if (v === null || v === '') delete x.values[key];
      else x.values[key] = v;
    }, el);
    const flip = h('input', { type: 'checkbox', 'data-testid': 'fe-n-flip' });
    flip.checked = !!n.handFlipped;
    flip.addEventListener('change', () => (flip.blur(), set((x) => (x.handFlipped = flip.checked))));
    const q = this.store.query();
    const shown = (v: ParamValue, p: FamilyParam) => (typeof v === 'number' ? fmtS(v) : typeof v === 'boolean' ? String(v) : p.dataType === 'material' ? (v ? (q.get(String(v), 'material')?.name ?? '') : t('material.none')) : p.dataType === 'finish' ? (v ? (q.get(String(v), 'finish')?.name ?? '') : t('finish.none')) : String(v ?? ''));
    return [
      line(t('props.name'), this.text(n.name, 'fe-n-name', (v, el) => set((x) => (x.name = v), el))),
      line(t('family.title'), h('span', { class: 'fe-hint', text: n.family.name, 'data-testid': 'fe-n-family' })),
      line(t('props.type'),
        ...(source.length ? [this.select([...(now ? [] : [['', n.typeName] as const]), ...source.map((x) => [x.type.id, x.type.name] as const)], now?.type.id ?? '', 'fe-n-type', (id) => { const x = source.find((y) => y.type.id === id); if (x) swap(x); })] : [h('span', { class: 'fe-hint', text: n.typeName })]),
        this.button(t('family.nested.reload'), 'fe-n-reload', () => { const x = now ?? source[0]; if (x && swap(x)) this.say(tf('family.nested.reloaded', { name: x.family.name })); }, 'lv-add', { disabled: !source.length, title: t(source.length ? 'family.nested.reload.title' : 'family.nested.reload.none') })),
      ...(['x', 'y', 'z'] as const).map((a, i) => line(this.axis(a), this.expr(n.at[i], `fe-n-${a}`, (v, el) => set((x) => (x.at[i] = v), el)))),
      ...(onFloor(n.family.category) ? [line(t('component.angle'), this.expr(n.angle ?? 0, 'fe-n-angle', (v, el) => set((x) => (x.angle = v), el)))] : []),
      line(t('family.nested.flip'), flip),
      line(t('family.when'), this.text(n.when ?? '', 'fe-n-when', (v, el) => set((x) => (x.when = v), el), { class: 'fx', placeholder: t('family.when.always') })),
      ...this.repeatFields(n.repeat, 'fe-n-repeat', (f1, el) => set((x) => ((v) => (v ? (x.repeat = v) : delete x.repeat))(f1(x.repeat)), el)),
      h('div', { class: 'fe-sub', text: t('family.nested.values') }),
      ...n.family.params.filter((p) => !p.formula).map((p) => {
        const v = n.values?.[p.key];
        const id = `fe-n-v-${p.key}`;
        const same = tf('family.nested.keep', { v: shown(p.value, p) });
        if (p.dataType === 'material' || p.dataType === 'finish')
          return line(p.name, this.select([['', same] as const, ...family.params.filter((x) => x.dataType === p.dataType).map((x) => [x.key, `= ${nm(x.name)}`] as const)], String(v ?? ''), id, (k) => put(p.key, k || null)));
        if (p.dataType === 'text') return line(p.name, this.text(String(v ?? ''), id, (s, el) => put(p.key, s, el), { placeholder: same }));
        const box = this.expr(v === undefined ? undefined : typeof v === 'boolean' ? String(v) : v, id, (e, el) => put(p.key, e, el));
        box.placeholder = same;
        return line(p.name, box);
      }),
      h('div', { class: 'help' }, rich(t('family.help.nestedValues'))),
    ];
  }

  /** 벽의 구조·내부·외부 요소를 따로 뚫는 보이드 */
  private voidFields(family: Family): HTMLElement[] {
    if (onFloor(family.category)) return []; // 벽을 뚫지 않는다
    const head = h('div', { class: 'sec', text: t('family.voids') });
    if (!family.voids?.length && family.category !== 'opening')
      return [head, h('div', { class: 'help' }, rich(t('family.help.noVoids'))), h('div', { class: 'fe-btns' }, this.button(t('family.voids.split'), 'fe-voids-split', () => {
        const mats = this.store.query().materials();
        this.edit((a) => {
          const { id, sourceId, name, ...rest } = a.family;
          // 프로젝트에 없는 재료는 함께 만든다
          const made: { id: GlobalId; name: string; cutWeight: number; color?: string }[] = [];
          const materialOf = (n: string): GlobalId => {
            const own = mats.find((m) => m.name === n) ?? made.find((m) => m.name === n);
            if (own) return own.id;
            const m = { id: newGlobalId(), name: n, cutWeight: MATERIAL_PRESETS[n as MaterialPreset], color: PRESET_COLORS[n as MaterialPreset] };
            made.push(m);
            return m.id;
          };
          a.family = { ...withVoids(rest, materialOf), name, ...(id ? { id } : {}), ...(sourceId ? { sourceId } : {}) };
          a.materials = made;
        });
      }))];
    const [ax, ay] = AXES.front.map((a) => this.axis(a)) as [string, string, string];
    return [
      head,
      ...VOID_PARTS.flatMap((part) => {
        const v = family.voids?.find((x) => x.part === part);
        const rect = [...(v?.rect ?? ['-W/2', 0, 'W/2', 'H'])] as Expr[];
        const at = (i: number) => this.expr(rect[i], `fe-void-${part}-${i}`, (e, el) => this.edit((a) => {
          const was = a.family.voids?.find((x) => x.part === part);
          const cur = was?.rect ?? rect;
          const next = { ...was, part, rect: cur.map((x, k) => (k === i ? e : x)) as unknown as [Expr, Expr, Expr, Expr] };
          a.family.voids = VOID_PARTS.flatMap((p) => (p === part ? next : (a.family.voids?.find((x) => x.part === p) ?? [])));
        }, el));
        return [
          h('div', { class: 'fe-sub', text: t(`family.void.${part}`) }),
          h('div', { class: 'fe-pt' }, h('span', { text: ax }), at(0), at(2), h('span')),
          h('div', { class: 'fe-pt' }, h('span', { text: ay }), at(1), at(3), h('span')),
          ...(v?.deep ?? []).flatMap((d, k) => {
            const put = (change: (d: any) => void, el: HTMLElement) => this.edit((a) => {
              a.family.voids = (a.family.voids ?? []).map((x) => {
                if (x.part !== part) return x;
                const deep = structuredClone(x.deep ?? []) as any[];
                change(deep[k]);
                return { ...x, deep };
              });
            }, el);
            const side = (i: number) => this.expr(d.rect[i], `fe-deep-${part}-${k}-${i}`, (e, el) => put((x) => (x.rect[i] = e), el));
            const end = (key: 'from' | 'to') => this.expr(d[key], `fe-deep-${part}-${k}-${key}`, (e, el) => put((x) => (x[key] = e), el));
            const [, , ad] = AXES.front.map((a) => this.axis(a)) as [string, string, string];
            return [
              h('div', { class: 'fe-sub', text: tf('family.void.deep', { name: t(`family.void.${part}`), n: k + 1 }) }),
              h('div', { class: 'fe-pt' }, h('span', { text: ax }), side(0), side(2), h('span')),
              h('div', { class: 'fe-pt' }, h('span', { text: ay }), side(1), side(3), h('span')),
              h('div', { class: 'fe-pt' }, h('span', { text: ad }), end('from'), end('to'), h('span')),
              h('div', { class: 'fe-line' }, h('label', { text: t('family.when') }), h('div', {}, this.text(d.when ?? '', `fe-deep-${part}-${k}-when`, (s, el) => put((x) => (s.trim() ? (x.when = s) : delete x.when), el), { class: 'fx', placeholder: t('family.when.always') }))),
            ];
          }),
        ];
      }),
      ...(canWrap(family) ? [h('div', { class: 'help' }, rich(t('family.help.canWrap'))), h('div', { class: 'fe-btns' }, this.button(t('family.voids.wrap'), 'fe-voids-wrap', () => {
        this.edit((a) => (a.family = withReveal(a.family)));
      }))] : []),
      h('div', { class: 'help' }, rich(t('family.help.voids'))),
    ];
  }

  private formFields(f: FamilyForm, family: Family): HTMLElement[] {
    const set = (change: (x: any) => void, el?: HTMLElement) => this.editForm(f.id, change, el);
    const line = (label: string, ...v: Node[]) => h('div', { class: 'fe-line' }, h('label', { text: label }), h('div', {}, ...v));
    const [ax, ay, ad] = (f.path ? [t('family.path.right'), t('family.path.up'), ''] : AXES[f.plane].map((a) => this.axis(a))) as [string, string, string];
    const mats = family.params.filter((p) => p.dataType === 'material');
    const fins = family.params.filter((p) => p.dataType === 'finish');
    return [
      line(t('props.name'), this.text(f.name, 'fe-f-name', (v, el) => set((x) => (x.name = v), el))),
      ...(f.path ? [] : [line(t('family.form.plane'), this.select(PLANES.map((p) => [p, t(`family.plane.${p}`)] as const), f.plane, 'fe-f-plane', (p) => set((x) => (x.plane = p))))]),
      line(t('param.material'), this.select([['', t('material.none')] as const, ['@skin', t('family.form.skin')] as const, ...mats.map((m) => [m.key, m.name] as const)], f.skin ? '@skin' : (f.material ?? ''), 'fe-f-material', (v) => set((x) => (v === '@skin' ? ((x.skin = true), (x.material = x.finish = '')) : (delete x.skin, (x.material = v)))))),
      ...(fins.length ? [line(t('param.finish'), this.select([['', t('finish.none')] as const, ...fins.map((m) => [m.key, m.name] as const)], f.finish ?? '', 'fe-f-finish', (v) => set((x) => (x.finish = v))))] : []),
      line(t('param.part'), this.select(PART_ROLES.filter((p) => p !== 'none').map((p) => [p, t(`part.${p}`)] as const), (f.part ?? defaultPart(family.category)) as PartRole, 'fe-f-part', (v) => set((x) => (x.part = v)))),
      ...this.ringFields(f.outer, t('family.form.outer'), ax, ay, 'fe-o', (f, el) => set((x) => (x.outer = f(x.outer)), el)),
      ...(f.holes ?? []).flatMap((r, i) => this.ringFields(r, tf('family.form.hole', { n: i + 1 }), ax, ay, `fe-h${i}`, (f, el) => set((x) => (x.holes[i] = f(x.holes[i])), el), () => set((x) => x.holes.splice(i, 1)))),
      h('div', { class: 'fe-btns' }, this.button(t('family.form.addHole'), 'fe-add-hole', () => {
        const r = 'rect' in f.outer ? f.outer.rect : null;
        const by = (e: Expr, d: number): Expr => (typeof e === 'number' ? e + d : `${e} ${d < 0 ? '-' : '+'} ${Math.abs(d)}`);
        set((x) => (x.holes = [...(x.holes ?? []), { rect: r ? [by(r[0], 50), by(r[1], 50), by(r[2], -50), by(r[3], -50)] : ['-W/2 + 50', 50, 'W/2 - 50', 'H - 50'] }]));
      })),
      ...(f.path ? this.pathFields(f.path, (f1, el) => set((x) => (x.path = f1(x.path)), el)) : [
        h('div', { class: 'fe-sub', text: tf('family.form.depth', { axis: ad }) }),
        line(t('family.form.from'), this.expr(f.from, 'fe-f-from', (v, el) => set((x) => (x.from = v), el))),
        line(t('family.form.to'), this.expr(f.to, 'fe-f-to', (v, el) => set((x) => (x.to = v), el))),
      ]),
      ...this.repeatFields(f.repeat, 'fe-f-repeat', (f1, el) => set((x) => ((v) => (v ? (x.repeat = v) : delete x.repeat))(f1(x.repeat)), el)),
      line(t('family.when'), this.text(f.when ?? '', 'fe-f-when', (v, el) => set((x) => (x.when = v), el), { class: 'fx', placeholder: t('family.when.always') })),
    ];
  }

  /** 닫힌 선: 사각형 네 값 또는 점 목록 */
  private ringFields(r: FamilyRing, title: string, ax: string, ay: string, id: string, set: (f: (now: FamilyRing) => FamilyRing, el?: HTMLElement) => boolean, remove?: () => boolean): HTMLElement[] {
    const rect = 'rect' in r;
    const head = h('div', { class: 'fe-sub' }, h('span', { text: title }),
      this.button(t(rect ? 'family.ring.toPoints' : 'family.ring.toRect'), `${id}-kind`, () => {
        if (rect) {
          const [x0, y0, x1, y1] = r.rect;
          set(() => ({ points: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] }));
        } else set(() => ({ rect: ['-W/2', 0, 'W/2', 'H'] }));
      }, 'link-btn'),
      ...(remove ? [this.button('×', `${id}-x`, remove, 'ibtn', { title: t('family.form.deleteHole') })] : []));
    if (rect) {
      const v = [...r.rect] as Expr[];
      const at = (i: number) => this.expr(v[i], `${id}-${i}`, (e, el) => set((now) => ('rect' in now ? { rect: now.rect.map((x, k) => (k === i ? e : x)) as unknown as [Expr, Expr, Expr, Expr] } : now), el)); // 고친 칸만: 거부돼 남아 있던 옆 칸의 값을 덮지 않게
      return [head,
        h('div', { class: 'fe-pt' }, h('span', { text: ax }), at(0), at(2), h('span')),
        h('div', { class: 'fe-pt' }, h('span', { text: ay }), at(1), at(3), h('span'))];
    }
    type Draft = [Expr, Expr] | { repeat: Expr; points: [Expr, Expr][] };
    const copy = (list: readonly FamilyPoint[]): Draft[] => list.map((p) => ('repeat' in p ? { repeat: p.repeat, points: p.points.map((x) => [...x] as [Expr, Expr]) } : ([...p] as [Expr, Expr])));
    const pts = copy(r.points);
    const put = (change: (p: Draft[]) => void, el?: HTMLElement) => set((now) => {
      const next = 'points' in now ? copy(now.points) : copy(pts);
      change(next);
      return { points: next };
    }, el);
    /** 점 하나의 줄. of = 그 점이 든 목록 */
    const row = (label: string, pid: string, p: [Expr, Expr], of: (n: Draft[]) => Draft[], i: number, only: boolean) => h('div', { class: 'fe-pt' }, h('span', { text: label }),
      this.expr(p[0], `${pid}x`, (v, el) => put((n) => ((of(n)[i] as [Expr, Expr])[0] = v), el)), this.expr(p[1], `${pid}y`, (v, el) => put((n) => ((of(n)[i] as [Expr, Expr])[1] = v), el)),
      this.button('×', `${pid}-x`, () => put((n) => of(n).splice(i, 1)), 'ibtn', { disabled: only, title: t('family.ring.deletePoint') }));
    return [head,
      h('div', { class: 'fe-pt' }, h('span'), h('span', { text: ax }), h('span', { text: ay }), h('span')),
      ...pts.flatMap((p, i) => ('repeat' in p ? [
        h('div', { class: 'fe-pt rep' }, h('span', { text: '↻' }), h('span', { text: t('family.ring.repeat') }),
          this.expr(p.repeat, `${id}-p${i}n`, (v, el) => put((n) => ((n[i] as { repeat: Expr }).repeat = v), el)),
          this.button('×', `${id}-p${i}-x`, () => put((n) => n.splice(i, 1)), 'ibtn', { disabled: pts.length < 4, title: t('family.ring.deletePoint') })),
        ...p.points.map((x, k) => row(`${i + 1}·${k + 1}`, `${id}-p${i}r${k}`, x, (n) => (n[i] as { points: Draft[] }).points, k, p.points.length < 2)),
      ] : [row(String(i + 1), `${id}-p${i}`, p, (n) => n, i, pts.length < 4)])),
      h('div', { class: 'fe-btns' }, this.button(t('family.ring.addPoint'), `${id}-add`, () => put((n) => {
        const point = (d: Draft, last: boolean): [Expr, Expr] => ('repeat' in d ? d.points[last ? d.points.length - 1 : 0]! : d);
        const [a, b] = [point(n.at(-1)!, true), point(n[0]!, false)];
        const half = (x: Expr, y: Expr): Expr => (typeof x === 'number' && typeof y === 'number' ? (x + y) / 2 : `(${x} + ${y})/2`);
        n.push([half(a[0], b[0]), half(a[1], b[1])]);
      })))];
  }
}
