// 바닥 속성창: 스케치 중의 설정, 고른 바닥, 여러 바닥.
import { t, tWithIfc } from '../i18n';
import type { FloorElement } from '../model/floor';
import { elementParts } from '../model/forms';
import type { GlobalId } from '../model/globalId';
import type { ParameterRegistry } from '../model/parameters';
import type { ModelQuery } from '../model/query';
import type { ElementType } from '../model/types';
import { typeLayers, wallWidth } from '../model/wall';
import { h } from './dom';
import { fmtS } from './format';
import { help, levelSelect, numberInput, partVolumeRows, ro, row, sec, textInput, type KernelInfo, type PropsActions } from './propsPanel';
import type { SketchController } from './sketch/sketchTool';

export const floorTypes = (q: ModelQuery): ElementType[] =>
  q.all('type').filter((x) => x.ifcClass === 'IfcSlabType').sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));

/** 새 바닥의 유형: 마지막에 쓴 것, 없으면 마감까지 있는 유형 */
export const currentFloorType = (id: GlobalId | null, q: ModelQuery): ElementType | undefined => {
  const all = floorTypes(q);
  return all.find((x) => x.id === id) ?? all.find((x) => typeLayers(x).length > 1) ?? all[0];
};

export interface FloorActions {
  /** 스케치 중인 새 바닥의 유형 */
  pickType(id: GlobalId): void;
  setType(ids: GlobalId[], typeId: GlobalId): void;
  editType(typeId: GlobalId): void;
  /** 벽 구조의 바깥선을 경계로 넣기 */
  fromWalls(): void;
  editSketch(id: GlobalId): void;
}

function typeSelect(q: ModelQuery, value: GlobalId | null, onChange: (id: GlobalId) => void): HTMLSelectElement {
  const el = h('select', { class: 'lsel', 'data-testid': 'prop-floor-type' });
  if (!value) el.append(h('option', { value: '', text: t('part.mixed'), selected: true, disabled: true }));
  for (const x of floorTypes(q)) el.append(h('option', { value: x.id, text: x.name, selected: x.id === value }));
  el.addEventListener('change', () => (el.blur(), onChange(el.value as GlobalId)));
  return el;
}
const button = (text: string, id: string, run: () => void) => {
  const b = h('button', { class: 'lv-add', 'data-testid': id, text });
  b.addEventListener('click', run);
  return b;
};
const typeRows = (q: ModelQuery, type: ElementType, fa: FloorActions, set: (id: GlobalId) => void) => [
  row(t('props.type'), typeSelect(q, type.id, set)),
  row('', button(t('wallType.edit'), 'floor-edit-type', () => fa.editType(type.id))),
  row(t('floor.thickness'), ro(`${fmtS(wallWidth(typeLayers(type)))} mm`), 'prop-floor-thickness'),
];

/** 스케치 속성창 위쪽: 유형, 윗면 높이, 벽 바깥선 */
export function floorSketchRows(sk: SketchController, q: ModelQuery, act: PropsActions, fa: FloorActions, typeId: GlobalId | null): HTMLElement[] {
  const type = sk.editingId ? q.typeOf(sk.editingId) : currentFloorType(typeId, q);
  const out = type ? typeRows(q, type, fa, (id) => (sk.editingId ? fa.setType([sk.editingId], id) : fa.pickType(id))) : [];
  out.push(row(`${t('floor.topOffset')} (mm)`, numberInput(sk.baseOffset, (v) => act.sketchParam('baseOffset', v), 'prop-sk-base')));
  if (!sk.editingId) out.push(row('', button(t('floor.fromWalls'), 'floor-from-walls', () => fa.fromWalls())));
  out.push(help(t('help.floor.sketch')));
  return out;
}

/** 고른 바닥 하나 */
export function floorProps(el: FloorElement, q: ModelQuery, registry: ParameterRegistry, act: PropsActions, fa: FloorActions, info: KernelInfo | null): HTMLElement[] {
  const val = (key: string) => registry.valueOf(el.params, key);
  const out: HTMLElement[] = [h('h3', { text: `${t('props.title')} — ${tWithIfc('element.floor')}` })];
  out.push(row(t('props.name'), textInput(el.name, (v) => act.rename(el.id, v), 'prop-name')));
  out.push(...typeRows(q, q.typeOf(el.id)!, fa, (id) => fa.setType([el.id], id)));
  out.push(row(t('param.part'), ro([...new Set(elementParts(el, registry, q).map((p) => t(`part.${p.part}`)))].join(' · ')), 'prop-floor-parts'));
  out.push(sec(t('group.constraints')));
  out.push(row(t('spatial.level'), levelSelect(q, q.levelOf(el.id)!.id, (id) => act.setElementLevel([el.id], id), 'prop-level')));
  out.push(row(`${t('floor.topOffset')} (mm)`, numberInput(Number(val('baseOffset')), (v) => act.setParam(el.id, 'baseOffset', v), 'prop-baseOffset')));
  out.push(row('', button(t('floor.editSketch'), 'floor-edit-sketch', () => fa.editSketch(el.id))));
  out.push(sec(t('group.dimensions')));
  out.push(row(t('floor.area'), ro(`${((q.derived(el, registry)?.footprintArea ?? 0) / 1e6).toFixed(4)} m²`), 'prop-footprintArea'));
  const holes = el.recipe.profile.holes?.length ?? 0;
  if (holes) out.push(row(t('props.holes'), ro(String(holes)), 'prop-holes'));
  out.push(row(t('param.volume'), ro(`${((info?.volume ?? 0) / 1e9).toFixed(4)} m³`), 'prop-volume'), ...partVolumeRows(info?.parts, 'prop-volume', q));
  out.push(sec(t('group.identity')));
  for (const key of ['mark', 'comments'] as const) out.push(row(t(`param.${key}`), textInput(String(val(key) ?? ''), (v) => act.setParam(el.id, key, v), `prop-${key}`)));
  out.push(help(t('help.floor.selected')));
  return out;
}

/** 바닥만 여럿 골랐을 때 더하는 줄 */
export function floorMultiRows(els: readonly FloorElement[], q: ModelQuery, fa: FloorActions): HTMLElement[] {
  const types = new Set(els.map((e) => q.typeOf(e.id)?.id));
  return [row(t('props.type'), typeSelect(q, types.size === 1 ? [...types][0]! : null, (id) => fa.setType(els.map((e) => e.id), id)))];
}
