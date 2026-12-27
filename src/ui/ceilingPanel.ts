// 천장 속성창: 놓는 중(방 클릭)·경계 그리는 중의 설정, 고른 천장, 여러 천장.
import { t, tf, tWithIfc } from '../i18n';
import { ceilingThickness } from '../model/ceiling';
import type { CeilingElement } from '../model/floor';
import { FloorJoins } from '../model/floorJoin';
import type { GlobalId } from '../model/globalId';
import type { ParameterRegistry } from '../model/parameters';
import type { ModelQuery } from '../model/query';
import type { ElementType } from '../model/types';
import { typeLayers } from '../model/wall';
import { faceRows, type FaceActions } from './floorPanel';
import { h } from './dom';
import { fmtS } from './format';
import { checkbox, help, levelSelect, numberInput, partVolumeRows, ro, row, sec, textInput, type KernelInfo, type PropsActions } from './propsPanel';
import type { SketchController } from './sketch/sketchTool';

export const ceilingTypes = (q: ModelQuery): ElementType[] =>
  q.all('type').filter((x) => x.ifcClass === 'IfcCoveringType').sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
/** 새 천장의 유형: 마지막에 쓴 것, 없으면 레이어가 많은 유형 */
export const currentCeilingType = (id: GlobalId | null, q: ModelQuery): ElementType | undefined => {
  const all = ceilingTypes(q);
  return all.find((x) => x.id === id) ?? [...all].sort((a, b) => typeLayers(b).length - typeLayers(a).length)[0];
};

export interface CeilingActions extends FaceActions {
  pickType(id: GlobalId): void;
  setType(ids: GlobalId[], typeId: GlobalId): void;
  editType(typeId: GlobalId): void;
  setHeight(v: number): void;
  /** 방 클릭 대신 경계를 직접 그리기 */
  draw(): void;
  editSketch(id: GlobalId): void;
}

const button = (text: string, id: string, run: () => void) => {
  const b = h('button', { class: 'lv-add', 'data-testid': id, text });
  b.addEventListener('click', run);
  return b;
};
function typeSelect(q: ModelQuery, value: GlobalId | null, onChange: (id: GlobalId) => void): HTMLSelectElement {
  const el = h('select', { class: 'lsel', 'data-testid': 'prop-ceiling-type' });
  if (!value) el.append(h('option', { value: '', text: t('part.mixed'), selected: true, disabled: true }));
  for (const x of ceilingTypes(q)) el.append(h('option', { value: x.id, text: x.name, selected: x.id === value }));
  el.addEventListener('change', () => (el.blur(), onChange(el.value as GlobalId)));
  return el;
}
const typeRows = (q: ModelQuery, type: ElementType, ca: CeilingActions, set: (id: GlobalId) => void) => [
  row(t('props.type'), typeSelect(q, type.id, set)),
  row('', button(t('wallType.edit'), 'ceiling-edit-type', () => ca.editType(type.id))),
  row(t('ceiling.thickness'), ro(`${fmtS(ceilingThickness(typeLayers(type)))} mm`), 'prop-ceiling-thickness'),
];

/** [천장]을 누르고 방을 고르는 중 */
export function ceilingPlaceProps(q: ModelQuery, act: PropsActions, ca: CeilingActions, typeId: GlobalId | null, height: number): HTMLElement[] {
  const type = currentCeilingType(typeId, q);
  return [
    h('h3', { text: t('ceiling.placing') }),
    ...(type ? typeRows(q, type, ca, (id) => ca.pickType(id)) : []),
    row(`${t('ceiling.height')} (mm)`, numberInput(height, (v) => (Number.isFinite(v) ? ca.setHeight(v) : act.toast(t('msg.needNumber'))), 'prop-ceiling-height')),
    row('', button(t('ceiling.draw'), 'ceiling-draw', () => ca.draw())),
    help(t('help.ceiling.place')),
  ];
}

/** 경계를 그리는 중 */
export function ceilingSketchRows(sk: SketchController, q: ModelQuery, act: PropsActions, ca: CeilingActions, typeId: GlobalId | null): HTMLElement[] {
  const type = sk.editingId ? q.typeOf(sk.editingId) : currentCeilingType(typeId, q);
  return [
    ...(type ? typeRows(q, type, ca, (id) => (sk.editingId ? ca.setType([sk.editingId], id) : ca.pickType(id))) : []),
    row(`${t('ceiling.height')} (mm)`, numberInput(sk.baseOffset, (v) => act.sketchParam('baseOffset', v), 'prop-sk-base')),
    help(t('help.ceiling.sketch')),
  ];
}

/** 고른 천장 하나 */
export function ceilingProps(el: CeilingElement, q: ModelQuery, registry: ParameterRegistry, act: PropsActions, ca: CeilingActions, info: KernelInfo | null): HTMLElement[] {
  const val = (key: string) => registry.valueOf(el.params, key);
  const type = q.typeOf(el.id)!;
  const height = Number(val('baseOffset'));
  const out: HTMLElement[] = [h('h3', { text: `${t('props.title')} — ${tWithIfc('element.ceiling')}` })];
  out.push(row(t('props.name'), textInput(el.name, (v) => act.rename(el.id, v), 'prop-name')));
  out.push(...typeRows(q, type, ca, (id) => ca.setType([el.id], id)));
  out.push(sec(t('group.constraints')));
  out.push(row(t('spatial.level'), levelSelect(q, q.levelOf(el.id)!.id, (id) => act.setElementLevel([el.id], id), 'prop-level')));
  out.push(row(`${t('ceiling.height')} (mm)`, numberInput(height, (v) => act.setParam(el.id, 'baseOffset', v), 'prop-baseOffset')));
  if (typeLayers(type).some((l) => l.variable)) {
    const p = FloorJoins.of(q, registry).plenum(el.id);
    if (!p) out.push(row(t('ceiling.plenum'), ro(t('ceiling.plenum.none')), 'prop-ceiling-plenum'));
    else {
      const flat = p.max - p.min < 0.01;
      // 플레넘을 넣으면 그만큼 되도록 천장고를 바꾼다. 저장하는 것은 천장고다
      if (flat) out.push(row(`${t('ceiling.plenum')} (mm)`, numberInput(Math.round(p.min * 100) / 100, (v) => (Number.isFinite(v) ? act.setParam(el.id, 'baseOffset', height + p.min - v) : act.toast(t('msg.needNumber'))), 'prop-ceiling-plenum')));
      else out.push(row(`${t('ceiling.plenum')} (mm)`, ro(`${fmtS(p.min)} ~ ${fmtS(p.max)}`), 'prop-ceiling-plenum'));
      if (p.min < -0.01) out.push(h('div', { class: 'help warn', 'data-testid': 'ceiling-warn', text: tf('ceiling.plenum.negative', { n: fmtS(-p.min) }) }));
    }
  }
  out.push(checkbox(t('param.closeEdges'), val('closeEdges') === true, (v) => act.setParam(el.id, 'closeEdges', v), 'prop-closeEdges'));
  out.push(row('', button(t('floor.editSketch'), 'ceiling-edit-sketch', () => ca.editSketch(el.id))), ...faceRows(el, q, ca));
  out.push(sec(t('group.dimensions')));
  out.push(row(t('floor.area'), ro(`${((q.derived(el, registry)?.footprintArea ?? 0) / 1e6).toFixed(4)} m²`), 'prop-footprintArea'));
  const holes = el.recipe.profile.holes?.length ?? 0;
  if (holes) out.push(row(t('props.holes'), ro(String(holes)), 'prop-holes'));
  out.push(row(t('param.volume'), ro(`${((info?.volume ?? 0) / 1e9).toFixed(4)} m³`), 'prop-volume'), ...partVolumeRows(info?.parts, 'prop-volume', q));
  out.push(sec(t('group.identity')));
  for (const key of ['mark', 'comments'] as const) out.push(row(t(`param.${key}`), textInput(String(val(key) ?? ''), (v) => act.setParam(el.id, key, v), `prop-${key}`)));
  out.push(help(t('help.ceiling.selected')));
  return out;
}

/** 천장만 여럿 골랐을 때 더하는 줄 */
export function ceilingMultiRows(els: readonly CeilingElement[], q: ModelQuery, ca: CeilingActions): HTMLElement[] {
  const types = new Set(els.map((e) => q.typeOf(e.id)?.id));
  return [row(t('props.type'), typeSelect(q, types.size === 1 ? [...types][0]! : null, (id) => ca.setType(els.map((e) => e.id), id)))];
}
