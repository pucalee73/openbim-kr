// 리본: 탭 + 버튼 그룹. 모드(기본 / 스케치 / 모델 인플레이스)에 따라 다른 그룹을 보인다.
import type { LinkState } from './link/claudeLink';
import { t, type TermKey } from '../i18n';
import { h, icon } from './dom';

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

const SK = '#c800c8';
const I = {
  extrude:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 17l6 3 10-5-6-3z" fill="#cfe0f7"/><path d="M4 17V8l6 3v9M10 11l10-5v9M4 8l10-5 6 3"/></svg>',
  undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 010 12" transform="translate(0,-6)"/></svg>',
  redo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M15 7l5 5-5 5"/><path d="M20 12H10a6 6 0 000 12" transform="translate(0,-6)"/></svg>',
  editSketch: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="9" width="12" height="11" stroke="${SK}" stroke-dasharray="2.5 1.8"/><path d="M12 14l8-8 2 2-8 8h-2z" fill="#cfe0f7"/></svg>`,
  delete: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>',
  fit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><rect x="8" y="8" width="8" height="8"/></svg>',
  ifc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/><path d="M12.5 11v6M9.5 14.5l3 3 3-3"/></svg>',
  modify: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M6 3l12 9-5.5 1 3 6.5-2.5 1-3-6.5L6 18z" fill="#fff" stroke-linejoin="round"/></svg>',
  line: `<svg viewBox="0 0 24 24" fill="none" stroke="${SK}" stroke-width="1.8"><path d="M4 19L20 5"/><circle cx="4" cy="19" r="1.6" fill="${SK}"/><circle cx="20" cy="5" r="1.6" fill="${SK}"/></svg>`,
  rect: `<svg viewBox="0 0 24 24" fill="none" stroke="${SK}" stroke-width="1.8"><rect x="4" y="6" width="16" height="12"/></svg>`,
  arc: `<svg viewBox="0 0 24 24" fill="none" stroke="${SK}" stroke-width="1.8"><path d="M4 18A8.5 8.5 0 0 1 20 18"/><circle cx="4" cy="18" r="1.6" fill="${SK}"/><circle cx="20" cy="18" r="1.6" fill="${SK}"/><circle cx="12" cy="9.5" r="1.3" fill="${SK}"/></svg>`,
  circle: `<svg viewBox="0 0 24 24" fill="none" stroke="${SK}" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="1.3" fill="${SK}"/></svg>`,
  arcCenter: `<svg viewBox="0 0 24 24" fill="none" stroke="${SK}" stroke-width="1.8"><path d="M5 12a7 7 0 0 1 14 0"/><path d="M12 12L5 12M12 12l7 0" stroke-dasharray="1.6 1.6" stroke-width="1.2"/><circle cx="12" cy="12" r="1.5" fill="${SK}"/></svg>`,
  arcTangent: `<svg viewBox="0 0 24 24" fill="none" stroke="${SK}" stroke-width="1.8"><path d="M3 18h7"/><path d="M10 18a7 7 0 0 0 7-7V5"/><circle cx="10" cy="18" r="1.5" fill="${SK}"/></svg>`,
  pick: `<svg viewBox="0 0 24 24" fill="none" stroke-width="1.6"><rect x="3" y="7" width="13" height="10" stroke="#9aa3ab"/><path d="M3 17h13" stroke="${SK}" stroke-width="2.2"/><path d="M15 4l6 5-3 .5 1.6 3.4-1.4.7-1.6-3.4L15 12z" fill="#fff" stroke="currentColor" stroke-linejoin="round"/></svg>`,
  polygon: `<svg viewBox="0 0 24 24" fill="none" stroke="${SK}" stroke-width="1.8"><path d="M12 3.5l7.4 4.25v8.5L12 20.5l-7.4-4.25v-8.5z"/></svg>`,
  trim: `<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8"><path d="M4 18h10" stroke="${SK}"/><path d="M18 4v10" stroke="${SK}"/><path d="M14 18h4v-4" stroke="${SK}" stroke-dasharray="2 1.6"/><circle cx="18" cy="18" r="1.6" fill="${SK}" stroke="none"/></svg>`,
  offset: `<svg viewBox="0 0 24 24" fill="none" stroke="${SK}" stroke-width="1.6"><rect x="3" y="3" width="18" height="18" rx="3" stroke-dasharray="2.5 1.8"/><rect x="7.5" y="7.5" width="9" height="9"/></svg>`,
  fillet: `<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8"><path d="M4 4v16h16" stroke="#9aa3ab" stroke-dasharray="2 2"/><path d="M4 20V12a8 8 0 0 1 8-8h8" stroke="${SK}"/></svg>`,
  move: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 3v18M3 12h18"/><path d="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="8" width="11" height="11" fill="#cfe0f7"/><rect x="10" y="3" width="11" height="11"/><path d="M16 17l3 3 2-2"/></svg>',
  mirrorPick: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 2v20" stroke="#1f6fd1" stroke-width="2"/><path d="M9 6L3 18h6z" fill="#cfe0f7"/><path d="M15 6l6 12h-6z" stroke-dasharray="2 1.6"/></svg>',
  mirrorDraw: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 2v13" stroke="#1f6fd1" stroke-width="2" stroke-dasharray="2.5 1.5"/><path d="M9 6L3 18h6z" fill="#cfe0f7"/><path d="M15 6l6 12h-6z" stroke-dasharray="2 1.6"/><path d="M12 22l-1.5-4 4-4 1.5 1.5-4 4z" fill="#fff"/></svg>',
  clear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 20h16M7 16l9-9 3 3-9 9H7z"/></svg>',
  finish: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M4 13l5 5L20 6"/></svg>',
  sectionBox:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 8l8-4 8 4v9l-8 4-8-4z" stroke="#e8731a" stroke-dasharray="2.4 1.6"/><path d="M4 8l8 4 8-4M12 12v9" stroke="#e8731a" stroke-dasharray="2.4 1.6"/><path d="M7 12l5 2.5 5-2.5v4l-5 2.5-5-2.5z" fill="#8d969e" stroke="none"/></svg>',
  inPlace:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 15l6 3 6-3-6-3z" fill="#cfe0f7"/><path d="M3 15V9l6 3v6M9 12l6-3v6M3 9l6-3 6 3"/><path d="M14 4l6 3v6l-6 3" stroke="#e8731a" stroke-dasharray="2 1.5"/></svg>',
  solid:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 17l6 3 10-5-6-3z" fill="#bfc6cc"/><path d="M4 17V8l6 3v9M10 11l10-5v9M4 8l10-5 6 3"/></svg>',
  voidForm:
    '<svg viewBox="0 0 24 24" fill="none" stroke="#e8731a" stroke-width="1.5"><path d="M4 17l6 3 10-5-6-3z" fill="#fbe0c8"/><path d="M4 17V8l6 3v9M10 11l10-5v9M4 8l10-5 6 3" stroke-dasharray="2.2 1.6"/></svg>',
  fileNew: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5 3h9l5 5v13H5z" fill="#fff"/><path d="M14 3v5h5M12 11v6M9 14h6"/></svg>',
  fileOpen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 19V5h6l2 2.500h8V10"/><path d="M3 19l3.500-9H22l-3 9z" fill="#ffe9b8"/></svg>',
  fileSave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 4h13l3 3v13H4z" fill="#cfe0f7"/><path d="M8 4v5h7V4M7 20v-7h10v7" fill="#fff"/></svg>',
  fileSaveAs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 4h12l3 3v5M3 4v15h7" /><path d="M7 4v4.500h6V4M6 19v-6h6"/><path d="M13 21l1-3.500 6-6 2.500 2.500-6 6z" fill="#fff"/></svg>',
  revolve:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><ellipse cx="12" cy="7" rx="8" ry="3" fill="#bfc6cc"/><path d="M4 7v9c0 1.7 3.6 3 8 3s8-1.3 8-3V7"/><path d="M12 1.5v21" stroke="#2f9e44" stroke-dasharray="3 1.6"/></svg>',
  revolveVoid:
    '<svg viewBox="0 0 24 24" fill="none" stroke="#e8731a" stroke-width="1.5"><ellipse cx="12" cy="7" rx="8" ry="3" fill="#fbe0c8"/><path d="M4 7v9c0 1.7 3.6 3 8 3s8-1.3 8-3V7" stroke-dasharray="2.2 1.6"/><path d="M12 1.5v21" stroke="#2f9e44" stroke-dasharray="3 1.6"/></svg>',
  sweep:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 15h5v5H3z" fill="#bfc6cc"/><path d="M3 15l4-3M8 15l3-2.5M8 20l6-4.5M7 12c5-3.500 7-4 8-9M11 12.500c4-2 7-4 9-9.500M14 15.500c4-2 6-5 7.500-9M15 3h5l1.500 3.500"/></svg>',
  sweepVoid:
    '<svg viewBox="0 0 24 24" fill="none" stroke="#e8731a" stroke-width="1.5"><path d="M3 15h5v5H3z" fill="#fbe0c8"/><path d="M3 15l4-3M8 15l3-2.5M8 20l6-4.5M7 12c5-3.500 7-4 8-9M11 12.500c4-2 7-4 9-9.500M14 15.500c4-2 6-5 7.500-9M15 3h5l1.500 3.500" stroke-dasharray="2.2 1.6"/></svg>',
  axis: '<svg viewBox="0 0 24 24" fill="none" stroke="#2f9e44" stroke-width="1.8"><path d="M5 21L19 3" stroke-dasharray="6 2 1.500 2"/><path d="M8 8a6 6 0 0 1 7-3M16 16a6 6 0 0 1-7 3" stroke="currentColor" stroke-width="1.4"/></svg>',
  plane: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M7 3l11 4v14L7 17z" fill="#cfe0f7"/><path d="M2 19h20" stroke-dasharray="2.500 1.600"/></svg>',
  path3d: '<svg viewBox="0 0 24 24" fill="none" stroke="#c800c8" stroke-width="1.800"><path d="M3 18h4l8-9h6"/><path d="M7 18v4M15 9v13M21 9v13M3 18v4" stroke="#8d969e" stroke-width="1.200" stroke-dasharray="2 1.500"/><circle cx="7" cy="18" r="1.500" fill="#fff"/><circle cx="15" cy="9" r="1.500" fill="#fff"/></svg>',
  pickEdges:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 8l9-5 9 4v10l-9 5-9-4zM3 8l9 4v10M21 7l-9 5"/><path d="M3 8l9 4 9-5" stroke="#1f6fd1" stroke-width="2.800"/></svg>',
  path: '<svg viewBox="0 0 24 24" fill="none" stroke="#c800c8" stroke-width="1.800"><path d="M4 20V11h7c5 0 8-3 8-8"/><circle cx="4" cy="20" r="1.600" fill="#fff"/></svg>',
  cancel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

export const RIBBON: readonly RibbonGroup[] = [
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
      { id: 'editModel', label: 'ribbon.editModel', title: 'ribbon.editModel.title', icon: I.editSketch },
      { id: 'delete', label: 'ribbon.delete', title: 'ribbon.delete.title', icon: I.delete },
    ],
  },
  {
    mode: 'idle',
    caption: 'ribbon.group.modify',
    buttons: [
      { id: 'op-move', label: 'op.move', title: 'op.move.title', icon: I.move },
      { id: 'op-copy', label: 'op.copy', title: 'op.copy.title', icon: I.copy },
      { id: 'op-mirrorPick', label: 'op.mirrorPick', title: 'op.mirrorPick.title', icon: I.mirrorPick },
      { id: 'op-mirrorDraw', label: 'op.mirrorDraw', title: 'op.mirrorDraw.title', icon: I.mirrorDraw },
    ],
  },
  {
    mode: 'idle',
    caption: 'ribbon.group.view',
    buttons: [
      { id: 'fit', label: 'ribbon.fit', title: 'ribbon.fit.title', icon: I.fit },
      { id: 'sectionBox', label: 'ribbon.sectionBox', title: 'ribbon.sectionBox.title', icon: I.sectionBox },
    ],
  },
  { mode: 'idle', caption: 'ribbon.group.export', buttons: [{ id: 'ifc', label: 'ribbon.ifc', title: 'ribbon.ifc.title', icon: I.ifc }] },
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
    ],
  },
  {
    mode: 'sketch',
    caption: 'ribbon.group.modify',
    buttons: [
      { id: 'sk-op-move', label: 'op.move', title: 'op.move.title', icon: I.move },
      { id: 'sk-op-copy', label: 'op.copy', title: 'op.copy.title', icon: I.copy },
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
  private readonly groups: { mode: RibbonMode; el: HTMLElement }[] = [];
  private readonly contextTab: HTMLElement;
  private readonly fileEl = h('span', { class: 'file-name', 'data-testid': 'file-name' });

  /** 클로드 연결 창 열기 + 상태 표시 */
  readonly linkButton = h('button', { class: 'link-btn', title: t('link.button.title'), 'data-testid': 'link-button' });

  constructor(appTitle: string, onClick: (id: string) => void) {
    this.contextTab = h('div', { class: 'tab ctx', 'data-testid': 'tab-context' });
    const tabs = h(
      'div',
      { class: 'tabs' },
      h('strong', { class: 'app-title', 'data-testid': 'app-title', text: appTitle }),
      h('div', { class: 'tab on', text: t('ribbon.tab.architecture') }),
      this.contextTab,
      this.fileEl,
      this.linkButton,
      h('span', { class: 'badge', 'data-testid': 'app-stage', text: t('app.stage') }),
    );
    this.setLink('off');
    const bar = h('div', { class: 'bar' });
    for (const g of RIBBON) {
      const btns = h('div', { class: 'btns' });
      for (const b of g.buttons) {
        const el = h('button', { class: `btn${b.cls ? ` ${b.cls}` : ''}`, title: t(b.title), 'data-testid': `rb-${b.id}` }, icon(b.icon), t(b.label));
        el.addEventListener('click', () => onClick(b.id));
        btns.append(el);
        this.buttons.set(b.id, el);
      }
      const gel = h('div', { class: g.buttons.some((b) => b.cls === 'ok') ? 'grp pin' : 'grp' }, btns, h('div', { class: 'cap', text: t(g.caption) }));
      bar.append(gel);
      this.groups.push({ mode: g.mode, el: gel });
    }
    this.el = h('div', { class: 'ribbon' }, tabs, bar);
  }

  setLink(state: LinkState): void {
    this.linkButton.textContent = t(`link.button.${state}`);
    this.linkButton.dataset.state = state;
  }

  setFile(text: string): void {
    this.fileEl.textContent = text;
  }

  update(mode: RibbonMode, contextLabel: string, state: { on?: readonly string[]; disabled?: readonly string[]; hidden?: readonly string[] }): void {
    for (const g of this.groups) g.el.style.display = g.mode === mode ? '' : 'none';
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
