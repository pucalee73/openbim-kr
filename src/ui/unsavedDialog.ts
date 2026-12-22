// "저장하지 않은 변경이 있습니다" 물음: 저장 / 저장 안 함 / 취소
import { t } from '../i18n';
import { h } from './dom';

export type UnsavedAnswer = 'save' | 'discard' | 'cancel';

export function askUnsaved(root: HTMLElement): Promise<UnsavedAnswer> {
  return new Promise((done) => {
    const answer = (a: UnsavedAnswer) => {
      window.removeEventListener('keydown', key, true);
      el.remove();
      done(a);
    };
    const key = (e: KeyboardEvent) => {
      e.stopPropagation(); // 뒤의 편집기 단축키가 먹지 않게
      if (e.key === 'Escape') answer('cancel');
    };
    const btn = (a: UnsavedAnswer, cls = 'pbtn') => {
      const b = h('button', { class: cls, text: t(`file.unsaved.${a}`), 'data-testid': `unsaved-${a}` });
      b.addEventListener('click', () => answer(a));
      return b;
    };
    const save = btn('save', 'pbtn primary');
    const el = h(
      'div',
      { class: 'dlg show', 'data-testid': 'unsaved-dialog' },
      h('div', { class: 'box small' }, h('header', { text: t('file.unsaved.title') }), h('p', { text: t('file.unsaved.body') }), h('footer', {}, save, btn('discard'), btn('cancel'))),
    );
    window.addEventListener('keydown', key, true);
    root.append(el);
    save.focus();
  });
}
