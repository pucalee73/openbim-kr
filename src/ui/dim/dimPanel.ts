// 치수 속성창(긋는 중, 고른 치수)과 치수 유형 창
import type { DimensionTypeFields } from '../../commands/dimensions';
import type { CommandResult } from '../../commands/types';
import { shown, t, tf } from '../../i18n';
import { dimensionLayout, dimensionText, TICKS } from '../../model/dimension';
import type { GlobalId } from '../../model/globalId';
import type { ParameterRegistry } from '../../model/parameters';
import type { ModelQuery } from '../../model/query';
import type { Dimension, DimensionType } from '../../model/types';
import { h, nameValue } from '../dom';
import { failText } from '../failText';
import { checkbox, help, ro, row, sec } from '../propsPanel';
import { fontFamily } from './dimDraw';
import { currentDimType, DIM_PICKS, refLabel, type DimPick, type DimSettings } from './dimTool';

export interface DimActions {
  setType(id: GlobalId, typeId: GlobalId): void;
  remove(id: GlobalId): void;
  editType(typeId: GlobalId): void;
  settings(change: Partial<DimSettings>): void;
}

function typeSelect(q: ModelQuery, value: GlobalId, onChange: (id: GlobalId) => void): HTMLSelectElement {
  const el = h('select', { class: 'lsel', 'data-testid': 'prop-dim-type' });
  for (const x of q.dimensionTypes()) el.append(h('option', { value: x.id, text: shown(x.name), selected: x.id === value }));
  el.addEventListener('change', () => (el.blur(), onChange(el.value as GlobalId)));
  return el;
}
const button = (text: string, id: string, run: () => void) => {
  const b = h('button', { class: 'lv-add', 'data-testid': id, text });
  b.addEventListener('click', () => (b.blur(), run()));
  return b;
};

export function dimToolProps(s: DimSettings, q: ModelQuery, act: DimActions): HTMLElement[] {
  const type = currentDimType(s, q);
  const pick = h('select', { class: 'lsel', 'data-testid': 'opt-dim-pick' });
  for (const p of DIM_PICKS) pick.append(h('option', { value: p, text: t(`dim.pick.${p}`), selected: p === s.pick }));
  pick.addEventListener('change', () => (pick.blur(), act.settings({ pick: pick.value as DimPick })));
  return [
    h('h3', { text: tf('props.op', { op: t('op.dimension') }) }),
    row(t('props.type'), typeSelect(q, type.id, (typeId) => act.settings({ typeId }))),
    row('', button(t('dim.type.edit'), 'dim-edit-type', () => act.editType(type.id))),
    row(t('dim.pick'), pick),
    help(t('help.dimension.pick'), t('help.dimension.place')),
  ];
}

export function dimensionProps(d: Dimension, q: ModelQuery, registry: ParameterRegistry, act: DimActions): HTMLElement[] {
  const type = q.get(d.typeId, 'dimensionType')!;
  const l = dimensionLayout(d, q, registry);
  return [
    h('h3', { text: `${t('props.title')} — ${t('op.dimension')}` }),
    row(t('props.type'), typeSelect(q, type.id, (id) => act.setType(d.id, id))),
    row('', button(t('dim.type.edit'), 'dim-edit-type', () => act.editType(type.id))),
    row(t('dim.values'), ro(l ? l.values.map((v) => dimensionText(v, type)).join(' · ') : '?'), 'prop-dim-values'),
    row(t('dim.refs'), ro([...new Set(d.refs.map((r) => refLabel(r, q)))].join(' · ')), 'prop-dim-refs'),
    row('', button(t('dim.delete'), 'prop-dim-delete', () => act.remove(d.id))),
    help(...(l ? [] : [t('help.dimension.broken')]), t('help.dimension.selected')),
  ];
}

// ───────── 치수 유형 창 ─────────
export interface DimTypeHost {
  query(): ModelQuery;
  run(command: string, args: object): CommandResult<{ typeId?: GlobalId } | null>;
}

/** 이 컴퓨터에 그 글꼴이 있는가: 없는 글꼴이면 두 대체 글꼴의 폭이 그대로 나온다 */
export function hasFont(name: string): boolean {
  const g = document.createElement('canvas').getContext('2d')!;
  const width = (f: string) => ((g.font = `72px ${f}`), g.measureText('0123456789 가나다 Wim').width);
  const safe = `"${name.replace(/["\\]/g, '')}"`;
  return ['monospace', 'serif'].some((f) => Math.abs(width(`${safe}, ${f}`) - width(f)) > 0.01);
}

export function openDimTypeDialog(root: HTMLElement, host: DimTypeHost, first: GlobalId, changed: (typeId: GlobalId) => void): void {
  let id = first;
  const body = h('div', { class: 'mt-body' });
  const error = h('div', { class: 'pt-error', 'data-testid': 'dt-error' });
  const run = (command: string, args: object) => {
    const r = host.run(command, args);
    error.textContent = r.ok ? '' : failText(r);
    if (r.ok && r.result?.typeId) id = r.result.typeId;
    draw();
    return r.ok;
  };
  const edit = (f: DimensionTypeFields) => run('dimensionType.edit', { typeId: id, ...f });
  const close = () => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.removeEventListener('keydown', key, true);
    el.remove();
    changed(id);
  };
  const key = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
  };
  const draw = () => {
    const q = host.query();
    const types = q.dimensionTypes();
    const type: DimensionType = types.find((x) => x.id === id) ?? types[0]!;
    id = type.id;
    const pick = h('select', { class: 'lsel', 'data-testid': 'dt-type' });
    for (const x of types) pick.append(h('option', { value: x.id, text: shown(x.name), selected: x.id === id }));
    pick.addEventListener('change', () => ((id = pick.value as GlobalId), (error.textContent = ''), draw()));
    const text = (value: string, testid: string, set: (v: string) => void, more: object = {}) => {
      const x = h('input', { class: 'l', value, 'data-testid': testid, ...more });
      x.addEventListener('change', () => set(x.value));
      return x;
    };
    const num = (v: number, testid: string, set: (v: number) => void, step: string) => text(String(v), testid, (s) => (Number.isFinite(Number(s)) && s.trim() ? set(Number(s)) : draw()), { type: 'number', step });
    const tick = h('select', { class: 'lsel', 'data-testid': 'dt-tick' });
    for (const k of TICKS) tick.append(h('option', { value: k, text: t(`dim.tick.${k}`), selected: k === type.tick }));
    tick.addEventListener('change', () => edit({ tick: tick.value as DimensionType['tick'] }));
    const decimals = h('select', { class: 'lsel', 'data-testid': 'dt-decimals' });
    for (const n of [0, 1, 2]) decimals.append(h('option', { value: String(n), text: n ? (1 / 10 ** n).toFixed(n) : '1', selected: n === type.decimals }));
    decimals.addEventListener('change', () => edit({ decimals: Number(decimals.value) }));
    const name = text(shown(type.name), 'dt-name', () => (name.value.trim() ? edit({ name: nameValue(name) }) : draw()));
    const missing = !!type.font && !hasFont(type.font);
    const sample = h('div', { class: 'dt-sample', 'data-testid': 'dt-sample' }, h('span', { text: `${dimensionText(12345.6, type)}  ${dimensionText(2700, type)}  ${dimensionText(9.5, type)}` }));
    Object.assign((sample.firstElementChild as HTMLElement).style, { fontFamily: fontFamily(type), fontWeight: type.bold ? '700' : '400', transform: `scaleX(${type.widthFactor})` });
    body.replaceChildren(
      row(t('props.type'), pick),
      h('div', { class: 'dt-buttons' },
        button(t('dim.type.copy'), 'dt-copy', () => {
          const { kind: _k, id: _i, name: old, ...f } = type;
          let n = tf('wallType.copyName', { name: old });
          while (types.some((x) => x.name === n)) n = tf('wallType.copyName', { name: n });
          run('dimensionType.create', { ...f, name: n });
        }),
        button(t('dim.type.delete'), 'dt-delete', () => run('dimensionType.delete', { typeId: id }))),
      sample,
      row(t('props.name'), name),
      sec(t('dim.type.text')),
      row(t('dim.type.font'), text(type.font ?? '', 'dt-font', (v) => edit({ font: v.trim() || null }), { placeholder: t('dim.type.fontDefault'), maxlength: '100' })),
      ...(missing ? [h('p', { class: 'mt-note warn', text: tf('dim.type.fontMissing', { name: type.font! }), 'data-testid': 'dt-font-missing' })] : []),
      row(t('dim.type.size'), num(type.textSize, 'dt-size', (textSize) => edit({ textSize }), '0.1')),
      row(t('dim.type.width'), num(type.widthFactor, 'dt-width', (widthFactor) => edit({ widthFactor }), '0.05')),
      checkbox(t('dim.type.bold'), !!type.bold, (bold) => edit({ bold }), 'dt-bold'),
      sec(t('dim.type.line')),
      row(t('dim.type.tick'), tick),
      row(t('dim.type.decimals'), decimals),
      checkbox(t('dim.type.comma'), type.comma !== false, (comma) => edit({ comma }), 'dt-comma'),
      error,
      h('p', { class: 'mt-note', text: t('dim.type.note') }),
    );
  };
  const ok = h('button', { class: 'pbtn primary', text: t('material.close'), 'data-testid': 'dt-close' });
  ok.addEventListener('click', close);
  const el = h('div', { class: 'dlg show', 'data-testid': 'dim-type-dialog' }, h('div', { class: 'box mt dt' }, h('header', { text: t('dim.type.title') }), body, h('footer', {}, ok)));
  draw();
  window.addEventListener('keydown', key, true);
  root.append(el);
}
