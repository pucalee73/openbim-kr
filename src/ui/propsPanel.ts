// 속성창. 모든 값 변경은 명령으로 (요소 파라미터 = params.set, 이름 = entity.rename).
// 요소 파라미터 행은 파라미터 레지스트리(그룹·자료형·파생값)를 따라 만든다.
import { t, tf, tWithIfc, type TermKey } from '../i18n';
import { circleInfo } from '../geometry/sketch2d';
import type { GlobalId } from '../model/globalId';
import type { ParamGroup, ParameterRegistry } from '../model/parameters';
import { arcInfo, bulgeOf, profileToLoop } from '../model/profile';
import type { ModelQuery } from '../model/query';
import type { Element, ParamValue } from '../model/types';
import { h, rich, type Child } from './dom';
import { fmt, fmtS } from './format';
import type { SketchController, SketchTool } from './sketch/sketchTool';
import type { TransformOptions, TransformTool } from './transformTool';

export interface PropsActions {
  setParam(id: GlobalId, key: string, value: ParamValue): void;
  rename(id: GlobalId, name: string): void;
  sketchParam(key: 'height' | 'baseOffset' | 'sides' | 'offset' | 'fillet', value: number): void;
  toast(msg: string): void;
  /** 레벨 (작업 4) */
  readonly activeLevelId: GlobalId | null;
  setActiveLevel(id: GlobalId): void;
  addLevel(): void;
  editLevel(id: GlobalId, change: { name?: string; elevation?: number }): void;
  deleteLevel(id: GlobalId): void;
  setElementLevel(ids: GlobalId[], levelId: GlobalId): void;
}

/** 레벨 고르기: "이름 (높이)" */
function levelSelect(q: ModelQuery, value: GlobalId | null, onChange: (id: GlobalId) => void, testid: string, disabled = false): HTMLSelectElement {
  const el = h('select', { 'data-testid': testid, class: 'lsel' });
  for (const l of q.levels()) el.append(h('option', { value: l.id, text: tf('props.levelOption', { name: l.name, z: fmtS(l.elevation) }), selected: l.id === value }));
  el.disabled = disabled;
  el.addEventListener('change', () => {
    onChange(el.value as GlobalId);
    el.blur();
  });
  return el;
}

const row = (label: string, value: Child, testid?: string) =>
  h('div', { class: 'prow', 'data-testid': testid }, h('label', { text: label }), h('div', { class: 'v' }, value));
const ro = (text: string) => h('div', { class: 'ro', text });
const sec = (label: string) => h('div', { class: 'sec', text: label });
const help = (...lines: string[]) => h('div', { class: 'help' }, ...lines.flatMap((l, i) => (i ? [h('br'), rich(l)] : [rich(l)])));

function numberInput(value: number, onCommit: (v: number) => void, testid: string, attrs: Record<string, string> = {}): HTMLInputElement {
  const el = h('input', { type: 'number', step: '0.01', value: fmt(value), 'data-testid': testid, ...attrs });
  el.addEventListener('change', () => onCommit(parseFloat(el.value)));
  el.addEventListener('keydown', (e) => e.key === 'Enter' && el.blur());
  return el;
}

function textInput(value: string, onCommit: (v: string) => void, testid: string): HTMLInputElement {
  const el = h('input', { class: 'l', value, 'data-testid': testid });
  el.addEventListener('change', () => onCommit(el.value));
  el.addEventListener('keydown', (e) => e.key === 'Enter' && el.blur());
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
  offset: 'tool.offset',
  fillet: 'tool.fillet',
  trim: 'tool.trim',
};

export function sketchProps(sk: SketchController, q: ModelQuery, act: PropsActions): HTMLElement[] {
  const s = sk.session.state;
  const out: HTMLElement[] = [h('h3', { text: sk.editingId ? t('props.sketchEdit') : t('props.sketch') })];
  if (sk.setup.editing) out.push(row(t('props.editTarget'), ro(sk.setup.editing.name)));
  out.push(sec(t('group.constraints')));
  out.push(row(`${t('param.height')} (mm)`, numberInput(sk.height, (v) => act.sketchParam('height', v), 'prop-sk-height')));
  out.push(row(`${t('param.baseOffset')} (mm)`, numberInput(sk.baseOffset, (v) => act.sketchParam('baseOffset', v), 'prop-sk-base')));
  // 작업 기준면: 새 스케치는 레벨을 고를 수 있고, 편집 중엔 요소의 레벨 고정
  out.push(
    row(
      t('props.workPlane'),
      sk.editingId ? ro(tf('props.workPlane.value', { name: sk.setup.levelName, z: fmtS(sk.setup.elevation) })) : levelSelect(q, sk.setup.levelId, (id) => act.setActiveLevel(id), 'prop-sk-level'),
      'prop-workplane',
    ),
  );
  out.push(sec(t('props.sketchSection')));
  out.push(row(t('props.tool'), ro(t(TOOL_NAME[sk.tool])), 'prop-tool'));
  if (sk.tool === 'polygon') out.push(row(t('props.sides'), numberInput(sk.options.sides, (v) => act.sketchParam('sides', v), 'prop-sides', { step: '1', min: '3', max: '64' })));
  if (sk.tool === 'offset') out.push(row(`${t('props.offsetDistance')} (mm)`, numberInput(sk.options.offset, (v) => act.sketchParam('offset', v), 'prop-offset')));
  if (sk.tool === 'fillet') out.push(row(`${t('props.filletRadius')} (mm)`, numberInput(sk.options.fillet, (v) => act.sketchParam('fillet', v), 'prop-fillet')));
  out.push(row(t('props.loops'), ro(tf('props.count', { n: s.loops.length })), 'prop-loops'));
  out.push(row(t('props.opens'), ro(tf('props.count', { n: s.opens.length })), 'prop-opens'));
  out.push(row(t('props.pending'), ro(tf('props.count', { n: sk.pendingCount() }))));
  out.push(
    help(
      t('help.sketch.number'),
      t('help.sketch.ortho'),
      t('help.sketch.close'),
      t('help.sketch.arc'),
      t('help.sketch.arcMore'),
      t('help.sketch.endChain'),
      t('help.sketch.pick'),
      t('help.sketch.circle'),
      t('help.sketch.offsetFillet'),
      t('help.sketch.modify'),
      t(sk.editingId ? 'help.sketch.editOneLoop' : 'help.sketch.manyLoops'),
    ),
  );
  return out;
}

export function elementProps(el: Element, q: ModelQuery, registry: ParameterRegistry, act: PropsActions): HTMLElement[] {
  const out: HTMLElement[] = [h('h3', { text: `${t('props.title')} — ${tWithIfc('element.genericExtrusion')}` })];
  out.push(row(t('props.name'), textInput(el.name, (v) => act.rename(el.id, v), 'prop-name')));
  const type = q.typeOf(el.id);
  out.push(row(t('props.type'), ro(type?.name ?? t('props.none'))));
  out.push(row(t('props.baseLevel'), levelSelect(q, q.levelOf(el.id)?.id ?? null, (id) => act.setElementLevel([el.id], id), 'prop-level')));
  const derived = q.derived(el, registry);
  const groups: ParamGroup[] = ['constraints', 'dimensions', 'identity'];
  for (const g of groups) {
    const defs = registry.forClass(el.ifcClass, 'instance').filter((d) => d.group === g);
    if (!defs.length) continue;
    out.push(sec(t(`group.${g}` as TermKey)));
    for (const d of defs) {
      const label = t(d.termKey);
      if (d.derived) {
        const v = d.key === 'footprintArea' ? `${(derived.footprintArea / 1e6).toFixed(4)} m²` : d.key === 'volume' ? `${(derived.volume / 1e9).toFixed(4)} m³` : '';
        out.push(row(label, ro(v), `prop-${d.key}`));
        continue;
      }
      const value = registry.valueOf(el.params, d.key);
      if (d.dataType === 'length') out.push(row(`${label} (mm)`, numberInput(Number(value), (v) => act.setParam(el.id, d.key, v), `prop-${d.key}`)));
      else if (d.dataType === 'text') out.push(row(label, textInput(String(value ?? ''), (v) => act.setParam(el.id, d.key, v), `prop-${d.key}`)));
      else out.push(row(label, ro(String(value ?? ''))));
    }
  }
  const loop = profileToLoop(el.recipe.profile);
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
  const holes = el.recipe.profile.holes ?? [];
  if (holes.length) out.push(row(t('props.holes'), ro(tf('props.count', { n: holes.length })), 'prop-holes'));
  return out;
}

export function projectProps(q: ModelQuery, act: PropsActions): HTMLElement[] {
  const project = q.project();
  const out: HTMLElement[] = [h('h3', { text: `${t('props.title')} — ${t('spatial.project')}` })];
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
    name.addEventListener('change', () => (name.value.trim() ? act.editLevel(l.id, { name: name.value }) : act.toast(t('msg.needName'))));
    name.addEventListener('keydown', (e) => e.key === 'Enter' && name.blur());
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
export function multiProps(els: readonly Element[]): HTMLElement[] {
  const out: HTMLElement[] = [h('h3', { text: tf('props.multi', { n: els.length }) })];
  out.push(row(t('props.elementCount'), ro(tf('props.count', { n: els.length })), 'prop-selection-count'));
  els.slice(0, 12).forEach((e, i) => out.push(row(String(i + 1), ro(e.name))));
  if (els.length > 12) out.push(row('…', ro(tf('props.count', { n: els.length - 12 }))));
  out.push(help(t('help.multi')));
  return out;
}

function checkbox(label: string, value: boolean, onChange: (v: boolean) => void, testid: string): HTMLElement {
  const box = h('input', { type: 'checkbox', 'data-testid': testid, class: 'chk' });
  box.checked = value;
  box.addEventListener('change', () => {
    onChange(box.checked);
    box.blur();
  });
  return row(label, box);
}

/** 이동·복사·대칭 중: 도구 이름과 옵션 (레빗 옵션 막대 자리) */
export function opProps(op: TransformTool, opt: TransformOptions, changed: () => void): HTMLElement[] {
  const out: HTMLElement[] = [h('h3', { text: tf('props.op', { op: op.label }) })];
  if (op.op === 'copy') out.push(checkbox(t('op.opt.multiple'), opt.multiple, (v) => ((opt.multiple = v), changed()), 'opt-multiple'));
  if (op.op === 'mirrorPick' || op.op === 'mirrorDraw') out.push(checkbox(t('op.opt.copy'), opt.mirrorCopy, (v) => ((opt.mirrorCopy = v), changed()), 'opt-mirror-copy'));
  out.push(help(t('help.op')));
  return out;
}
