// 리본: 탭 + 버튼 그룹. 모드(기본 / 스케치 / 모델 인플레이스)에 따라 다른 그룹을 보인다.
import type { LinkState } from './link/claudeLink';
import { t, tf, type TermKey, lang, type Lang } from '../i18n';
import { unseenByPerson } from '../manual/updates';
import { h, icon, setTitle } from './dom';
import { ICONS as I } from './icons';

export type RibbonMode = 'idle' | 'sketch' | 'inPlace';

export interface RibbonButton {
  readonly id: string;
  readonly label: TermKey;
  /** 툴팁 (단축키 포함) */
  readonly title: TermKey;
  readonly icon: string;
  readonly cls?: 'ok' | 'cancel';
}

export interface RibbonGroup {
  readonly mode: RibbonMode;
  readonly caption: TermKey;
  readonly buttons: readonly RibbonButton[];
}

export const RIBBON: readonly RibbonGroup[] = [
  { mode: 'idle', caption: 'ribbon.group.select', buttons: [{ id: 'select', label: 'ribbon.select', title: 'ribbon.select.title', icon: I.modify }] },
  {
    mode: 'idle',
    caption: 'ribbon.group.file',
    buttons: [
      { id: 'file-new', label: 'file.new', title: 'file.new.title', icon: I.fileNew },
      { id: 'file-open', label: 'file.open', title: 'file.open.title', icon: I.fileOpen },
      { id: 'file-save', label: 'file.save', title: 'file.save.title', icon: I.fileSave },
      { id: 'file-saveAs', label: 'file.saveAs', title: 'file.saveAs.title', icon: I.fileSaveAs },
    ],
  },
  { mode: 'idle', caption: 'ribbon.group.build', buttons: [{ id: 'wall', label: 'ribbon.wall', title: 'ribbon.wall.title', icon: I.wall }, { id: 'floor', label: 'ribbon.floor', title: 'ribbon.floor.title', icon: I.floor }, { id: 'ceiling', label: 'ribbon.ceiling', title: 'ribbon.ceiling.title', icon: I.ceiling }, { id: 'window', label: 'ribbon.window', title: 'ribbon.window.title', icon: I.window }, { id: 'door', label: 'ribbon.door', title: 'ribbon.door.title', icon: I.door }, { id: 'opening', label: 'ribbon.opening', title: 'ribbon.opening.title', icon: I.opening }, { id: 'component', label: 'ribbon.component', title: 'ribbon.component.title', icon: I.component }, { id: 'room', label: 'op.room', title: 'op.room.title', icon: I.room }, { id: 'family', label: 'ribbon.family', title: 'ribbon.family.title', icon: I.family }, { id: 'materials', label: 'ribbon.materials', title: 'ribbon.materials.title', icon: I.materials }] },
  {
    mode: 'idle',
    caption: 'ribbon.group.form',
    buttons: [
      // 새 형상은 모델 인플레이스 하나로 (그 안에서 솔리드·보이드 익스트루전) — 12-21 콜리 요청
      { id: 'inPlace', label: 'ribbon.inPlace', title: 'ribbon.inPlace.title', icon: I.inPlace },
    ],
  },
  {
    mode: 'idle',
    caption: 'ribbon.group.edit',
    buttons: [
      { id: 'undo', label: 'ribbon.undo', title: 'ribbon.undo.title', icon: I.undo },
      { id: 'redo', label: 'ribbon.redo', title: 'ribbon.redo.title', icon: I.redo },
      { id: 'editModel', label: 'ribbon.editModel', title: 'ribbon.editModel.title', icon: I.editModel },
      { id: 'explode', label: 'ribbon.explode', title: 'op.explode.title', icon: I.explode },
      { id: 'delete', label: 'ribbon.delete', title: 'ribbon.delete.title', icon: I.delete },
    ],
  },
  {
    mode: 'idle',
    caption: 'ribbon.group.modify',
    buttons: [
      { id: 'op-move', label: 'op.move', title: 'op.move.title', icon: I.move },
      { id: 'op-copy', label: 'op.copy', title: 'op.copy.title', icon: I.copy },
      { id: 'op-rotate', label: 'op.rotate', title: 'op.rotate.title', icon: I.rotate },
      { id: 'op-scale', label: 'op.scale', title: 'op.scale.title', icon: I.scale },
      { id: 'op-mirrorPick', label: 'op.mirrorPick', title: 'op.mirrorPick.title', icon: I.mirrorPick },
      { id: 'op-mirrorDraw', label: 'op.mirrorDraw', title: 'op.mirrorDraw.title', icon: I.mirrorDraw },
    ],
  },
  { mode: 'idle', caption: 'ribbon.group.insert', buttons: [{ id: 'link', label: 'ribbon.link', title: 'ribbon.link.title', icon: I.link }, { id: 'import', label: 'ribbon.import', title: 'ribbon.import.title', icon: I.importFile }] },
  { mode: 'idle', caption: 'ribbon.group.datum', buttons: [{ id: 'refPlane', label: 'op.refPlane', title: 'op.refPlane.title', icon: I.refPlane }, { id: 'site', label: 'ribbon.site', title: 'ribbon.site.title', icon: I.site }] },
  { mode: 'idle', caption: 'ribbon.group.annotate', buttons: [{ id: 'dimension', label: 'op.dimension', title: 'op.dimension.title', icon: I.dimension }] },
  {
    mode: 'idle',
    caption: 'ribbon.group.view',
    buttons: [
      { id: 'fit', label: 'ribbon.fit', title: 'ribbon.fit.title', icon: I.fit },
      { id: 'view-3d', label: 'ribbon.view3d', title: 'ribbon.view3d.title', icon: I.view3d },
      { id: 'view-section', label: 'op.section', title: 'op.section.title', icon: I.section },
      { id: 'view-elevation', label: 'op.elevation', title: 'op.elevation.title', icon: I.elevation },
      { id: 'view-camera', label: 'op.camera', title: 'op.camera.title', icon: I.camera },
      { id: 'sectionBox', label: 'ribbon.sectionBox', title: 'ribbon.sectionBox.title', icon: I.sectionBox },
    ],
  },
  { mode: 'idle', caption: 'ribbon.group.export', buttons: [{ id: 'ifc', label: 'ribbon.ifc', title: 'ribbon.ifc.title', icon: I.ifc }, { id: 'export', label: 'ribbon.export', title: 'ribbon.export.title', icon: I.exportFile }] },
  {
    mode: 'sketch',
    caption: 'ribbon.group.draw',
    buttons: [
      { id: 'tool-modify', label: 'tool.modify', title: 'tool.modify.title', icon: I.modify },
      { id: 'tool-line', label: 'tool.line', title: 'tool.line.title', icon: I.line },
      { id: 'tool-rect', label: 'tool.rect', title: 'tool.rect.title', icon: I.rect },
      { id: 'tool-arc', label: 'tool.arc', title: 'tool.arc.title', icon: I.arc },
      { id: 'tool-arcCenter', label: 'tool.arcCenter', title: 'tool.arcCenter.title', icon: I.arcCenter },
      { id: 'tool-arcTangent', label: 'tool.arcTangent', title: 'tool.arcTangent.title', icon: I.arcTangent },
      { id: 'tool-circle', label: 'tool.circle', title: 'tool.circle.title', icon: I.circle },
      { id: 'tool-polygon', label: 'tool.polygon', title: 'tool.polygon.title', icon: I.polygon },
      { id: 'tool-spline', label: 'tool.spline', title: 'tool.spline.title', icon: I.spline },
      { id: 'tool-pick', label: 'tool.pick', title: 'tool.pick.title', icon: I.pick },
      { id: 'tool-axis', label: 'tool.axis', title: 'tool.axis.title', icon: I.axis },
      { id: 'sk-plane', label: 'op.workPlane', title: 'op.workPlane.title', icon: I.plane },
      { id: 'sk-pickEdges', label: 'op.pickEdges', title: 'op.pickEdges.title', icon: I.pickEdges },
      { id: 'sk-path3d', label: 'op.path3d', title: 'op.path3d.title', icon: I.path3d },
    ],
  },
  {
    mode: 'sketch',
    caption: 'ribbon.group.sketchEdit',
    buttons: [
      { id: 'tool-offset', label: 'tool.offset', title: 'tool.offset.title', icon: I.offset },
      { id: 'tool-fillet', label: 'tool.fillet', title: 'tool.fillet.title', icon: I.fillet },
      { id: 'tool-trim', label: 'tool.trim', title: 'tool.trim.title', icon: I.trim },
      { id: 'tool-split', label: 'tool.split', title: 'tool.split.title', icon: I.split },
    ],
  },
  {
    mode: 'sketch',
    caption: 'ribbon.group.modify',
    buttons: [
      { id: 'sk-op-move', label: 'op.move', title: 'op.move.title', icon: I.move },
      { id: 'sk-op-copy', label: 'op.copy', title: 'op.copy.title', icon: I.copy },
      { id: 'sk-op-rotate', label: 'op.rotate', title: 'op.rotate.title', icon: I.rotate },
      { id: 'sk-op-scale', label: 'op.scale', title: 'op.scale.title', icon: I.scale },
      { id: 'sk-op-mirrorPick', label: 'op.mirrorPick', title: 'op.mirrorPick.title', icon: I.mirrorPick },
      { id: 'sk-op-mirrorDraw', label: 'op.mirrorDraw', title: 'op.mirrorDraw.title', icon: I.mirrorDraw },
    ],
  },
  {
    mode: 'sketch',
    caption: 'ribbon.group.sketch',
    buttons: [
      { id: 'sk-undo', label: 'ribbon.skUndo', title: 'ribbon.skUndo.title', icon: I.undo },
      { id: 'sk-redo', label: 'ribbon.redo', title: 'ribbon.skRedo.title', icon: I.redo },
      { id: 'sk-clear', label: 'ribbon.skClear', title: 'ribbon.skClear.title', icon: I.clear },
    ],
  },
  {
    mode: 'sketch',
    caption: 'ribbon.group.mode',
    buttons: [
      { id: 'finish', label: 'ribbon.finish', title: 'ribbon.finish.title', icon: I.finish, cls: 'ok' },
      { id: 'cancel', label: 'ribbon.cancel', title: 'ribbon.cancel.title', icon: I.cancel, cls: 'cancel' },
    ],
  },
  // 모델 인플레이스 편집 모드
  { mode: 'inPlace', caption: 'ribbon.group.select', buttons: [{ id: 'ip-select', label: 'ribbon.select', title: 'ribbon.select.title', icon: I.modify }] },
  {
    mode: 'inPlace',
    caption: 'ribbon.group.inPlaceForms',
    buttons: [
      { id: 'ip-solid', label: 'ribbon.ipSolid', title: 'ribbon.ipSolid.title', icon: I.solid },
      { id: 'ip-revolve', label: 'ribbon.ipRevolve', title: 'ribbon.ipRevolve.title', icon: I.revolve },
      { id: 'ip-sweep', label: 'ribbon.ipSweep', title: 'ribbon.ipSweep.title', icon: I.sweep },
    ],
  },
  {
    mode: 'inPlace',
    caption: 'ribbon.group.inPlaceVoids',
    buttons: [
      { id: 'ip-void', label: 'ribbon.ipVoid', title: 'ribbon.ipVoid.title', icon: I.voidForm },
      { id: 'ip-revolveVoid', label: 'ribbon.ipRevolveVoid', title: 'ribbon.ipRevolveVoid.title', icon: I.revolveVoid },
      { id: 'ip-sweepVoid', label: 'ribbon.ipSweepVoid', title: 'ribbon.ipSweepVoid.title', icon: I.sweepVoid },
    ],
  },
  {
    mode: 'inPlace',
    caption: 'ribbon.group.cut',
    buttons: [
      { id: 'ip-cut', label: 'ribbon.ipCut', title: 'ribbon.ipCut.title', icon: I.cutForm },
      { id: 'ip-uncut', label: 'ribbon.ipUncut', title: 'ribbon.ipUncut.title', icon: I.uncutForm },
    ],
  },
  {
    mode: 'inPlace',
    caption: 'ribbon.group.edit',
    buttons: [
      { id: 'ip-undo', label: 'ribbon.undo', title: 'ribbon.skUndo.title', icon: I.undo },
      { id: 'ip-redo', label: 'ribbon.redo', title: 'ribbon.skRedo.title', icon: I.redo },
      { id: 'ip-editForm', label: 'ribbon.ipEditForm', title: 'ribbon.ipEditForm.title', icon: I.editSketch },
      { id: 'ip-editPath', label: 'ribbon.ipEditPath', title: 'ribbon.ipEditPath.title', icon: I.path },
      { id: 'ip-delete', label: 'ribbon.ipDelete', title: 'ribbon.ipDelete.title', icon: I.delete },
    ],
  },
  {
    mode: 'inPlace',
    caption: 'ribbon.group.modify',
    buttons: [
      { id: 'ip-op-move', label: 'op.move', title: 'op.move.title', icon: I.move },
      { id: 'ip-op-copy', label: 'op.copy', title: 'op.copy.title', icon: I.copy },
      { id: 'ip-op-rotate', label: 'op.rotate', title: 'op.rotate.title', icon: I.rotate },
      { id: 'ip-op-scale', label: 'op.scale', title: 'op.scale.title', icon: I.scale },
    ],
  },
  {
    mode: 'inPlace',
    caption: 'ribbon.group.workPlane',
    buttons: [
      { id: 'ip-plane', label: 'op.setPlane', title: 'op.setPlane.title', icon: I.plane },
      { id: 'ip-refPlane', label: 'op.refPlane', title: 'op.refPlane.title', icon: I.refPlane },
    ],
  },
  {
    mode: 'inPlace',
    caption: 'ribbon.group.view',
    buttons: [{ id: 'ip-sectionBox', label: 'ribbon.sectionBox', title: 'ribbon.sectionBox.title', icon: I.sectionBox }],
  },
  {
    mode: 'inPlace',
    caption: 'ribbon.group.inPlace',
    buttons: [
      { id: 'ip-finish', label: 'ribbon.ipFinish', title: 'ribbon.ipFinish.title', icon: I.finish, cls: 'ok' },
      { id: 'ip-cancel', label: 'ribbon.ipCancel', title: 'ribbon.ipCancel.title', icon: I.cancel, cls: 'cancel' },
    ],
  },
];

export class Ribbon {
  readonly el: HTMLElement;
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private readonly groups: { mode: RibbonMode; el: HTMLElement; ids: string[] }[] = [];
  private readonly contextTab: HTMLElement;
  private readonly autosaveEl = h('span', { class: 'autosave', title: t('recover.status.title'), 'data-testid': 'autosave' });
  private readonly fileEl = h('span', { class: 'file-name', 'data-testid': 'file-name' });

  /** 클로드 연결 창 열기 + 상태 표시 */
  readonly linkButton = h('button', { class: 'link-btn', title: t('link.button.title'), 'data-testid': 'link-button' });

  /** 사용법 창 열기. 안 본 업데이트가 있으면 점 */
  readonly manualButton = h('button', { class: 'link-btn', text: t('manual.title'), title: t('manual.button.title'), 'data-testid': 'manual-button' });
  markManual(): void {
    const n = unseenByPerson().length;
    this.manualButton.classList.toggle('new', n > 0);
    setTitle(this.manualButton, n ? tf('manual.button.new', { n }) : t('manual.button.title'));
  }

  /** 지식 노트 창 열기 */
  readonly notesButton = h('button', { class: 'link-btn', text: t('knowledge.title'), title: t('knowledge.button.title'), 'data-testid': 'knowledge-button' });

  /** 피드백 창 열기 */
  readonly feedbackButton = h('button', { class: 'link-btn', text: t('feedback.title'), title: t('feedback.button.title'), 'data-testid': 'feedback-button' });

  onLang: ((next: Lang) => void) | null = null;
  private savedAt: number | null = null;
  /** 두 언어를 나란히 두고 지금 것을 표시한다. 어느 언어를 쓰는 사람이든 알아보게 저마다의 말로 적는다 */
  private readonly langButtons = (['ko', 'en'] as const).map((l) => {
    const b = h('button', { 'data-testid': `lang-${l}`, lang: l, title: l === 'ko' ? '화면을 한국어로' : 'Switch the interface to English' });
    b.textContent = l === 'ko' ? '한국어' : 'English';
    b.addEventListener('click', () => (b.blur(), this.onLang?.(l)));
    return b;
  });

  /** 언어가 바뀐 뒤 상태에 따라 달라지는 문구를 다시 쓴다 */
  relabel(): void {
    for (const b of this.langButtons) b.classList.toggle('on', b.lang === lang());
    this.markManual();
    this.setLink(this.linkButton.dataset.state as LinkState);
    this.setAutosave(this.savedAt);
  }

  constructor(appTitle: string, onClick: (id: string) => void) {
    this.contextTab = h('div', { class: 'tab ctx', 'data-testid': 'tab-context' });
    const tabs = h(
      'div',
      { class: 'tabs' },
      h('strong', { class: 'app-title', 'data-testid': 'app-title', text: appTitle }),
      h('div', { class: 'tab on', text: t('ribbon.tab.architecture') }),
      this.contextTab,
      this.fileEl,
      this.autosaveEl,
      h('div', { class: 'lang', role: 'group', 'aria-label': '언어 / Language' }, ...this.langButtons),
      this.manualButton,
      this.notesButton,
      this.feedbackButton,
      this.linkButton,
      h('span', { class: 'badge', 'data-testid': 'app-stage', text: t('app.stage') }),
    );
    this.setLink('off');
    this.relabel();
    const bar = h('div', { class: 'bar' });
    for (const g of RIBBON) {
      const btns = h('div', { class: 'btns' });
      for (const b of g.buttons) {
        const el = h('button', { class: `btn${b.cls ? ` ${b.cls}` : ''}`, title: t(b.title), 'data-testid': `rb-${b.id}` }, icon(b.icon), h('span', { class: 'txt', text: t(b.label) }));
        el.addEventListener('click', () => onClick(b.id));
        btns.append(el);
        this.buttons.set(b.id, el);
      }
      const gel = h('div', { class: g.buttons.some((b) => b.cls === 'ok') ? 'grp pin' : 'grp' }, btns, h('div', { class: 'cap', text: t(g.caption) }));
      bar.append(gel);
      this.groups.push({ mode: g.mode, el: gel, ids: g.buttons.map((b) => b.id) });
    }
    this.el = h('div', { class: 'ribbon' }, tabs, bar);
  }

  setLink(state: LinkState): void {
    this.linkButton.textContent = t(`link.button.${state}`);
    this.linkButton.dataset.state = state;
  }

  /** 자동 저장한 시각. 저장 안 한 것이 없으면 null */
  setAutosave(at: number | null): void {
    this.savedAt = at;
    const d = at === null ? null : new Date(at);
    this.autosaveEl.textContent = d ? tf('recover.status', { time: `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` }) : '';
  }

  /** 지금 누를 수 있는 단추인가 */
  enabled(id: string): boolean {
    return !this.buttons.get(id)?.disabled;
  }

  setFile(text: string): void {
    this.fileEl.textContent = text;
  }

  update(mode: RibbonMode, contextLabel: string, state: { on?: readonly string[]; disabled?: readonly string[]; hidden?: readonly string[] }): void {
    for (const g of this.groups) g.el.style.display = g.mode === mode && !g.ids.every((id) => state.hidden?.includes(id)) ? '' : 'none';
    this.contextTab.style.display = mode === 'idle' ? 'none' : '';
    this.contextTab.textContent = contextLabel;
    const on = new Set(state.on);
    const disabled = new Set(state.disabled);
    for (const [id, b] of this.buttons) {
      b.classList.toggle('on', on.has(id));
      b.disabled = disabled.has(id);
      b.style.display = state.hidden?.includes(id) ? 'none' : '';
    }
  }
}
