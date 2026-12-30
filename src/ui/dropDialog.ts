// 창에 .obm이나 IFC를 끌어다 놓았을 때: 열 것인가, 링크할 것인가, 우리 요소로 가져올 것인가
import { t, tf } from '../i18n';
import { h } from './dom';

export type DropAnswer = 'open' | 'link' | 'import' | 'cancel';

export function askDrop(root: HTMLElement, name: string, canOpen: boolean): Promise<DropAnswer> {
  return new Promise((done) => {
    const answer = (a: DropAnswer) => {
      window.removeEventListener('keydown', key, true);
      el.remove();
      done(a);
    };
    const key = (e: KeyboardEvent) => {
      e.stopPropagation(); // 뒤의 편집기 단축키가 먹지 않게
      if (e.key === 'Escape') answer('cancel');
    };
    const row = (a: 'open' | 'link' | 'import') => {
      const b = h('button', { class: 'pbtn', text: t(`drop.${a}`), 'data-testid': `drop-${a}` });
      b.addEventListener('click', () => answer(a));
      return h('div', { class: 'row' }, b, h('span', { text: t(`drop.${a}.help`) }));
    };
    const cancel = h('button', { class: 'pbtn', text: t('file.unsaved.cancel'), 'data-testid': 'drop-cancel' });
    cancel.addEventListener('click', () => answer('cancel'));
    const el = h('div', { class: 'dlg show drop', 'data-testid': 'drop-dialog' }, h('div', { class: 'box small' }, h('header', { text: tf('drop.title', { name }) }), ...(canOpen ? [row('open')] : []), row('link'), row('import'), h('footer', {}, cancel)));
    window.addEventListener('keydown', key, true);
    root.append(el);
    el.querySelector('button')!.focus();
  });
}
