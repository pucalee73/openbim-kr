// 재료 창: 이름, 잘린 선 굵기, 구조·마감 구분의 기본 재료. 바꿀 때마다 명령 1회 (실행 취소도 하나씩).
import { t, tf } from '../i18n';
import type { CommandResult } from '../commands/types';
import type { GlobalId } from '../model/globalId';
import { materialUse } from '../model/materials';
import type { ModelQuery } from '../model/query';
import type { PartRole } from '../model/types';
import { h } from './dom';

export interface MaterialHost {
  query(): ModelQuery;
  run(command: string, args: object): CommandResult<{ materialId?: GlobalId }>;
  closed?(): void;
}

const DEFAULT_ROLES: readonly PartRole[] = ['structure', 'interior', 'exterior'];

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
      h('div', { class: 'mt-row head' }, h('span', { text: t('material.col.name') }), h('span', { text: t('material.col.weight') }), h('span', { text: t('material.col.transparency') })),
      h('div', { class: 'mt-list' }, ...mats.map((m) => {
        const name = h('input', { value: m.name, 'data-testid': `mt-name-${m.name}` });
        name.addEventListener('change', () => (name.value.trim() ? run('material.edit', { materialId: m.id, name: name.value }) : draw()));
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
        return h('div', { class: 'mt-row' }, name, w, tr, del);
      })),
      add,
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
  add.addEventListener('click', () => {
    const names = new Set(host.query().materials().map((m) => m.name));
    let name = t('material.new');
    while (names.has(name)) name = tf('wallType.copyName', { name });
    if (!run('material.create', { name, cutWeight: 0.1 }).ok) return;
    const input = body.querySelector<HTMLInputElement>(`[data-testid="mt-name-${name}"]`);
    input?.focus();
    input?.select();
  });
  const ok = h('button', { class: 'pbtn primary', text: t('material.close'), 'data-testid': 'mt-close' });
  ok.addEventListener('click', close);
  const el = h('div', { class: 'dlg show', 'data-testid': 'material-dialog' }, h('div', { class: 'box mt' }, h('header', { text: t('material.title') }), body, h('footer', {}, ok)));
  draw();
  window.addEventListener('keydown', key, true);
  root.append(el);
}
