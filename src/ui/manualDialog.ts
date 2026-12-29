// 사용법 창: 왼쪽 목차, 오른쪽 내용, 찾기, 업데이트 목록. 모델은 바꾸지 않는다.
import { t, type TermKey } from '../i18n';
import { MANUAL_GROUPS, updateDate, type ManualSection } from '../manual/types';
import { markPerson, unseenByPerson, updatesNow } from '../manual/updates';
import { h } from './dom';

/** [단추]와 `키`를 화면의 모양으로 */
const rich = (s: string): (Node | string)[] =>
  s.split(/(\[[^\]]+\]|`[^`]+`)/).filter(Boolean).map((x) => (/^\[.+\]$/.test(x) ? h('span', { class: 'ui', text: x }) : /^`.+`$/.test(x) ? h('kbd', { text: x.slice(1, -1) }) : x));

export async function openManualDialog(root: HTMLElement, seen: () => void): Promise<void> {
  const { findManual, manualNow } = await import('../manual');
  if (root.querySelector('[data-testid="manual-dialog"]')) return;
  const fresh = new Set(unseenByPerson().map((u) => u.id));
  /** 업데이트 목록이면 null */
  let id: string | null = fresh.size ? null : manualNow()[0]!.id;

  const search = h('input', { placeholder: t('manual.search'), 'data-testid': 'man-search' });
  const toc = h('nav', { class: 'man-toc', 'data-testid': 'man-toc' });
  const page = h('div', { class: 'man-page', 'data-testid': 'man-page' });
  const tabs = { manual: h('button', { class: 'pbtn', text: t('manual.title'), 'data-testid': 'man-tab-manual' }), updates: h('button', { class: 'pbtn', text: t('manual.updates'), 'data-testid': 'man-tab-updates' }) };
  const go = (next: string | null) => ((id = next), draw());

  const section = (s: ManualSection) => [
    h('h2', { text: s.title }),
    h('p', {}, ...rich(s.lead)),
    ...(s.steps.length ? [h('ol', {}, ...s.steps.map((x) => h('li', {}, ...rich(x))))] : []),
    ...(s.notes.length ? [h('ul', {}, ...s.notes.map((x) => h('li', {}, ...rich(x))))] : []),
    ...(s.keys ? [h('div', { class: 'man-keys' }, ...s.keys.map(([k, v]) => h('div', {}, h('kbd', { text: k! }), v!)))] : []),
    ...(s.limits.length ? [h('div', { class: 'man-limits' }, h('b', { text: t('manual.limits') }), ...s.limits.map((x) => h('div', {}, ...rich(x))))] : []),
    ...(s.group === 'claude' ? [] : [h('p', { class: 'mt-note', text: t('manual.askClaude') })]),
  ];
  const updates = () => [
    h('h2', { text: t('manual.updates') }),
    ...updatesNow().flatMap((u) => [
      h('h3', { 'data-testid': `man-update-${u.id}` }, u.title, h('span', { class: 'man-date', text: updateDate(u) }), ...(fresh.has(u.id) ? [h('span', { class: 'man-new', text: t('manual.new') })] : [])),
      h('ul', {}, ...u.items.map((x) => h('li', {}, ...rich(x)))),
      h('div', { class: 'man-see' }, ...u.see.map((sid) => {
        const b = h('button', { text: manualNow().find((s) => s.id === sid)!.title, title: t('manual.see') });
        b.addEventListener('click', () => ((search.value = ''), go(sid)));
        return b;
      })),
    ]),
  ];

  const draw = () => {
    const query = search.value.trim();
    const list = query ? findManual(query) : manualNow();
    if (query && !list.some((s) => s.id === id)) id = list[0]?.id ?? id;
    toc.replaceChildren(...MANUAL_GROUPS.flatMap((g) => {
      const own = list.filter((s) => s.group === g);
      return own.length ? [h('b', { text: t(`manual.group.${g}` as TermKey) }), ...own.map((s) => {
        const b = h('button', { class: s.id === id ? 'on' : '', text: s.title, 'data-testid': `man-${s.id}` });
        b.addEventListener('click', () => go(s.id));
        return b;
      })] : [];
    }));
    const now = list.find((s) => s.id === id);
    page.replaceChildren(...(id === null ? updates() : now ? section(now) : [h('p', { class: 'mt-note', text: t('manual.none') })]));
    page.scrollTop = 0;
    tabs.manual.classList.toggle('primary', id !== null);
    tabs.updates.classList.toggle('primary', id === null);
    if (id === null) {
      markPerson();
      seen();
    }
  };
  const close = () => (window.removeEventListener('keydown', key, true), el.remove());
  const key = (e: KeyboardEvent) => {
    e.stopPropagation(); // 뒤의 편집기 단축키가 먹지 않게
    if (e.key === 'Escape' && !e.isComposing) close();
  };
  search.addEventListener('input', draw);
  tabs.manual.addEventListener('click', () => go(id ?? manualNow()[0]!.id));
  tabs.updates.addEventListener('click', () => ((search.value = ''), go(null)));
  const ok = h('button', { class: 'pbtn primary', text: t('material.close'), 'data-testid': 'man-close' });
  ok.addEventListener('click', close);
  const el = h('div', { class: 'dlg show', 'data-testid': 'manual-dialog' }, h('div', { class: 'box man' }, h('header', { text: t('manual.title') }), h('div', { class: 'man-tabs' }, tabs.manual, tabs.updates, search), h('div', { class: 'man-body' }, toc, page), h('footer', {}, ok)));
  draw();
  window.addEventListener('keydown', key, true);
  root.append(el);
  search.focus();
}
