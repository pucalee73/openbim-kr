// 요소 구분 창: 사용자가 만든 구분을 더하고, 이름을 고치고, 지운다. 바꿀 때마다 명령 1회 (실행 취소도 하나씩).
import type { CommandResult } from '../commands/types';
import { failText } from './failText';
import { t, tf } from '../i18n';
import type { GlobalId } from '../model/globalId';
import { customParts, MAX_CUSTOM_PARTS, MAX_PART_NAME, partUse } from '../model/parts';
import type { ModelQuery } from '../model/query';
import { PART_ROLES } from '../model/types';
import { h } from './dom';

export interface PartDialogHost {
  query(): ModelQuery;
  run(command: string, args: object): CommandResult<{ partId?: GlobalId }>;
}

export function openPartDialog(root: HTMLElement, host: PartDialogHost): void {
  const body = h('div', { class: 'mt-body' });
  const close = () => {
    (document.activeElement as HTMLElement | null)?.blur(); // 고치던 이름까지 넣고 닫는다
    window.removeEventListener('keydown', key, true);
    el.remove();
  };
  const fresh = h('input', { placeholder: tf('part.dialog.placeholder', { max: MAX_PART_NAME }), maxlength: String(MAX_PART_NAME), 'data-testid': 'pt-new' });
  const add = h('button', { class: 'pbtn', text: t('part.dialog.create'), 'data-testid': 'pt-add' });
  // 거부된 까닭은 창 안에 (아래의 알림은 창에 가려진다)
  const error = h('div', { class: 'pt-error', 'data-testid': 'pt-error' });
  const run = (command: string, args: object): boolean => {
    const r = host.run(command, args);
    error.textContent = r.ok ? '' : failText(r);
    return r.ok;
  };
  const create = () => {
    if (!fresh.value.trim()) return fresh.focus();
    if (run('part.create', { name: fresh.value })) fresh.value = '';
    draw();
    fresh.focus();
  };
  add.addEventListener('click', create);
  const key = (e: KeyboardEvent) => {
    e.stopPropagation(); // 뒤의 편집기 단축키가 먹지 않게
    if (e.isComposing) return; // 한글을 조합하는 중의 Enter
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && document.activeElement === fresh) e.preventDefault(), create();
    else if (e.key === 'Enter' && document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
  };
  const draw = () => {
    const q = host.query();
    const mine = customParts(q);
    const full = mine.length >= MAX_CUSTOM_PARTS;
    fresh.disabled = add.disabled = full;
    body.replaceChildren(
      h('p', { class: 'mt-note', text: tf('part.dialog.builtin', { names: PART_ROLES.map((p) => t(`part.${p}`)).join(', ') }) }),
      h('div', { class: 'mt-head', text: tf('part.dialog.count', { n: mine.length, max: MAX_CUSTOM_PARTS }), 'data-testid': 'pt-count' }),
      ...(mine.length ? mine.map((p) => {
        const name = h('input', { value: p.name, maxlength: String(MAX_PART_NAME), 'data-testid': `pt-name-${p.name}` });
        name.addEventListener('change', () => {
          if (name.value.trim() && name.value.trim() !== p.name) run('part.rename', { partId: p.id, name: name.value });
          draw();
        });
        const used = partUse(q, p.id);
        const del = h('button', { class: 'ibtn', text: '×', disabled: used.length > 0, title: used.length ? tf('material.inUse', { where: used.slice(0, 3).join(', ') }) : t('part.dialog.delete'), 'data-testid': `pt-delete-${p.name}` });
        del.addEventListener('click', () => (run('part.delete', { partId: p.id }), draw()));
        return h('div', { class: 'mt-row part' }, name, del);
      }) : [h('p', { class: 'mt-note', text: t('part.dialog.empty') })]),
      h('div', { class: 'mt-row part-new' }, fresh, add),
      error,
      h('p', { class: 'mt-note', text: full ? tf('part.dialog.full', { max: MAX_CUSTOM_PARTS }) : t('part.dialog.note') }),
    );
  };
  const ok = h('button', { class: 'pbtn primary', text: t('material.close'), 'data-testid': 'pt-close' });
  ok.addEventListener('click', close);
  const el = h('div', { class: 'dlg show', 'data-testid': 'part-dialog' }, h('div', { class: 'box mt' }, h('header', { text: t('part.dialog') }), body, h('footer', {}, ok)));
  draw();
  window.addEventListener('keydown', key, true);
  root.append(el);
  fresh.focus();
}
