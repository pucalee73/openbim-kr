// 지식 노트 창: 찾고 읽기만 한다. 모델은 바꾸지 않는다.
import { t, tf } from '../i18n';
import { findNotes, NOTE_CATEGORIES, type KnowledgeNote, type NoteCategory } from '../knowledge';
import { h } from './dom';

export function openKnowledgeDialog(root: HTMLElement): void {
  if (root.querySelector('[data-testid="knowledge-dialog"]')) return;
  let category: NoteCategory | null = null;
  const search = h('input', { placeholder: t('knowledge.search'), 'data-testid': 'kn-search' });
  const cats = h('div', { class: 'kn-cats' });
  const list = h('div', { class: 'kn-list', 'data-testid': 'kn-list' });
  const count = h('span', { class: 'info', 'data-testid': 'kn-count' });
  const line = (label: string, text: string, cls = '') => h('p', { class: cls }, h('b', { text: label }), ` ${text}`);
  const card = (n: KnowledgeNote) => {
    const b = n.basis;
    const text = b.checked ? `${b.text} · ${tf('knowledge.checked', { date: b.checked })}` : b.text;
    return h('article', { class: 'kn-card', 'data-testid': `kn-${n.id}` },
      h('h3', {}, n.title, h('span', { class: `kn-basis ${b.kind}`, text: t(`knowledge.basis.${b.kind}`) })),
      h('p', { text: n.rule }),
      line(t('knowledge.why'), n.why),
      line(t('knowledge.inApp'), n.inApp),
      ...(n.caution ? [line(t('knowledge.caution'), n.caution, 'kn-caution')] : []),
      h('p', { class: 'kn-src' }, b.url ? h('a', { href: b.url, target: '_blank', rel: 'noopener', text }) : text));
  };
  const draw = () => {
    cats.replaceChildren(...[null, ...NOTE_CATEGORIES].map((c) => {
      const el = h('button', { class: `pbtn${c === category ? ' primary' : ''}`, text: t(c ? `knowledge.cat.${c}` : 'knowledge.cat.all'), 'data-testid': `kn-cat-${c ?? 'all'}` });
      el.addEventListener('click', () => ((category = c), draw()));
      return el;
    }));
    const found = findNotes(search.value, category);
    list.replaceChildren(...(found.length ? found.map(card) : [h('p', { class: 'mt-note', text: t('knowledge.none') })]));
    list.scrollTop = 0;
    count.textContent = tf('knowledge.count', { n: found.length });
  };
  const close = () => (window.removeEventListener('keydown', key, true), el.remove());
  const key = (e: KeyboardEvent) => {
    e.stopPropagation(); // 뒤의 편집기 단축키가 먹지 않게
    if (e.key === 'Escape' && !e.isComposing) close();
  };
  search.addEventListener('input', draw);
  const ok = h('button', { class: 'pbtn primary', text: t('material.close'), 'data-testid': 'kn-close' });
  ok.addEventListener('click', close);
  const el = h('div', { class: 'dlg show', 'data-testid': 'knowledge-dialog' }, h('div', { class: 'box kn' }, h('header', { text: t('knowledge.title') }), h('p', { class: 'kn-lead', text: t('knowledge.lead') }), h('div', { class: 'row' }, search), cats, list, h('footer', {}, count, ok)));
  draw();
  window.addEventListener('keydown', key, true);
  root.append(el);
  search.focus();
}
