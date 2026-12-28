// 재료 창: 이름, 기본색, 잘린 선 굵기, 투명도, 마감색 목록, 요소 구분의 기본 재료. 바꿀 때마다 명령 1회 (실행 취소도 하나씩).
import { t, tf, stored, storedf } from '../i18n';
import type { CommandResult } from '../commands/types';
import type { GlobalId } from '../model/globalId';
import { finishUse, materialUse } from '../model/materials';
import type { ModelQuery } from '../model/query';
import type { BuiltinPart } from '../model/types';
import { h, nameValue } from './dom';

export interface MaterialHost {
  query(): ModelQuery;
  run(command: string, args: object): CommandResult<{ materialId?: GlobalId; finishId?: GlobalId }>;
  closed?(): void;
}

const DEFAULT_ROLES: readonly BuiltinPart[] = ['structure', 'interior', 'exterior'];

/** 색을 정하지 않은 재료의 회색 */
const NO_COLOR = '#d6d6d6';
function colorInput(value: string, testid: string, set: (color: string) => void): HTMLInputElement {
  const el = h('input', { type: 'color', value, 'data-testid': testid });
  el.addEventListener('change', () => set(el.value));
  return el;
}

export function openMaterialDialog(root: HTMLElement, host: MaterialHost): void {
  const body = h('div', { class: 'mt-body' });
  const close = () => {
    (document.activeElement as HTMLElement | null)?.blur(); // 고치던 칸까지 넣고 닫는다
    window.removeEventListener('keydown', key, true);
    el.remove();
    host.closed?.();
  };
  const key = (e: KeyboardEvent) => {
    e.stopPropagation(); // 뒤의 편집기 단축키가 먹지 않게
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
  };
  const run = (command: string, args: object) => {
    const r = host.run(command, args);
    draw();
    return r;
  };
  const draw = () => {
    const q = host.query();
    const mats = q.materials();
    const defaults = q.project().defaultMaterials ?? {};
    body.replaceChildren(
      h('div', { class: 'mt-row head' }, h('span', { text: t('material.col.name') }), h('span', { text: t('material.col.color') }), h('span', { text: t('material.col.weight') }), h('span', { text: t('material.col.transparency') })),
      h('div', { class: 'mt-list' }, ...mats.map((m) => {
        const name = h('input', { value: m.name, 'data-testid': `mt-name-${m.name}` });
        name.addEventListener('change', () => (nameValue(name).trim() ? run('material.edit', { materialId: m.id, name: nameValue(name) }) : draw()));
        const c = colorInput(m.color ?? NO_COLOR, `mt-color-${m.name}`, (color) => run('material.edit', { materialId: m.id, color }));
        const w = h('input', { type: 'number', step: '0.01', min: '0.01', max: '5', value: String(m.cutWeight), 'data-testid': `mt-weight-${m.name}` });
        w.addEventListener('change', () => (parseFloat(w.value) > 0 ? run('material.edit', { materialId: m.id, cutWeight: parseFloat(w.value) }) : draw()));
        const tr = h('input', { type: 'number', step: '5', min: '0', max: '100', value: String(m.transparency ?? 0), title: t('material.transparency.title'), 'data-testid': `mt-transparency-${m.name}` });
        tr.addEventListener('change', () => {
          const v = parseFloat(tr.value);
          if (v >= 0 && v <= 100) run('material.edit', { materialId: m.id, transparency: v });
          else draw();
        });
        const used = materialUse(q, m.id);
        const del = h('button', { class: 'ibtn', text: '×', disabled: used.length > 0, title: used.length ? tf('material.inUse', { where: used.slice(0, 3).join(', ') }) : t('material.delete'), 'data-testid': `mt-delete-${m.name}` });
        del.addEventListener('click', () => run('material.delete', { materialId: m.id }));
        return h('div', { class: 'mt-row' }, name, c, w, tr, del);
      })),
      add,
      h('div', { class: 'mt-head', text: t('finish.title') }),
      h('div', { class: 'mt-list finish' }, ...q.finishes().map((f) => {
        const name = h('input', { value: f.name, 'data-testid': `mt-finish-${f.name}` });
        name.addEventListener('change', () => (nameValue(name).trim() ? run('finish.edit', { finishId: f.id, name: nameValue(name) }) : draw()));
        const c = colorInput(f.color, `mt-finish-color-${f.name}`, (color) => run('finish.edit', { finishId: f.id, color }));
        const used = finishUse(q, f.id);
        const del = h('button', { class: 'ibtn', text: '×', disabled: used.length > 0, title: used.length ? tf('material.inUse', { where: used.slice(0, 3).join(', ') }) : t('finish.delete'), 'data-testid': `mt-finish-delete-${f.name}` });
        del.addEventListener('click', () => run('finish.delete', { finishId: f.id }));
        return h('div', { class: 'mt-row finish' }, name, c, del);
      }), ...(q.finishes().length ? [] : [h('p', { class: 'mt-note', text: t('finish.empty') })])),
      addFinish,
      h('p', { class: 'mt-note', text: t('finish.note') }),
      h('div', { class: 'mt-head', text: t('material.defaults') }),
      ...DEFAULT_ROLES.map((part) => {
        const sel = h('select', { 'data-testid': `mt-default-${part}` });
        sel.append(h('option', { value: '', text: t('material.none'), selected: !defaults[part] }));
        for (const m of mats) sel.append(h('option', { value: m.id, text: m.name, selected: defaults[part] === m.id }));
        sel.addEventListener('change', () => run('project.setDefaultMaterial', { part, materialId: sel.value || null }));
        return h('label', { class: 'mt-default' }, h('span', { text: t(`part.${part}`) }), sel);
      }),
      h('p', { class: 'mt-note', text: t('material.note') }),
    );
  };
  const add = h('button', { class: 'pbtn', text: t('material.add'), 'data-testid': 'mt-add' });
  const create = (list: readonly { readonly name: string }[], base: string, id: string, make: (name: string) => CommandResult<unknown>) => {
    const names = new Set(list.map((m) => m.name));
    let name = base;
    while (names.has(name)) name = storedf('wallType.copyName', { name });
    if (!make(name).ok) return;
    const input = body.querySelector<HTMLInputElement>(`[data-testid="${id}-${name}"]`);
    input?.focus();
    input?.select();
  };
  add.addEventListener('click', () => create(host.query().materials(), stored('material.new'), 'mt-name', (name) => run('material.create', { name, cutWeight: 0.1 })));
  const addFinish = h('button', { class: 'pbtn', text: t('finish.add'), 'data-testid': 'mt-finish-add' });
  addFinish.addEventListener('click', () => create(host.query().finishes(), stored('finish.new'), 'mt-finish', (name) => run('finish.create', { name, color: '#f5f5f2' })));
  const ok = h('button', { class: 'pbtn primary', text: t('material.close'), 'data-testid': 'mt-close' });
  ok.addEventListener('click', close);
  const el = h('div', { class: 'dlg show', 'data-testid': 'material-dialog' }, h('div', { class: 'box mt' }, h('header', { text: t('material.title') }), body, h('footer', {}, ok)));
  draw();
  window.addEventListener('keydown', key, true);
  root.append(el);
}
