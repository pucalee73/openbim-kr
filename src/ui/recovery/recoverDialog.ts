// 시작할 때: "저장하지 않은 작업이 있습니다" — 초안마다 복구 / 버리기, 아니면 나중에
import { t, tf } from '../../i18n';
import { h } from '../dom';

export interface RecoverItem {
  readonly id: string;
  readonly name: string;
  readonly savedAt: number;
  /** 요소 수, 편집 중이던 것 */
  readonly detail: string;
}

export function whenText(at: number, now = new Date()): string {
  const d = new Date(at);
  const time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(now) - day(d)) / 86_400_000);
  return ago === 0 ? tf('recover.today', { time }) : ago === 1 ? tf('recover.yesterday', { time }) : tf('recover.date', { m: d.getMonth() + 1, d: d.getDate(), time });
}

/** 되살릴 초안의 id, 나중에면 null. 버리기는 discard로 바로 처리하고, 남은 것이 없으면 닫는다 */
export function askRecover(root: HTMLElement, items: readonly RecoverItem[], discard: (id: string) => Promise<void>): Promise<string | null> {
  return new Promise((done) => {
    let left = items.length;
    const close = (id: string | null) => {
      window.removeEventListener('keydown', key, true);
      el.remove();
      done(id);
    };
    const key = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') close(null);
    };
    const button = (text: string, testid: string, cls: string, run: (b: HTMLButtonElement) => void) => {
      const b = h('button', { class: cls, text, 'data-testid': testid });
      b.addEventListener('click', () => run(b));
      return b;
    };
    const rows = items.map((it, i) => {
      const main = button(t('recover.restore'), `recover-${i}`, i ? 'pbtn' : 'pbtn primary', () => close(it.id));
      const drop = button(t('recover.discard'), `recover-discard-${i}`, 'pbtn', (b) => {
        // 되돌릴 수 없으므로 한 번 더 눌러야 지운다
        if (b.dataset.sure !== '1') {
          b.dataset.sure = '1';
          b.textContent = t('recover.discardSure');
          b.classList.add('danger');
          return;
        }
        b.disabled = main.disabled = true;
        void discard(it.id).finally(() => {
          row.remove();
          if (--left === 0) close(null);
        });
      });
      const row = h('div', { class: 'recover-row', 'data-testid': 'recover-item' }, h('div', { class: 'what' }, h('b', { text: it.name }), h('span', { text: whenText(it.savedAt) }), h('span', { text: it.detail })), main, drop);
      return row;
    });
    const el = h(
      'div',
      { class: 'dlg show', 'data-testid': 'recover-dialog' },
      h(
        'div',
        { class: 'box recover' },
        h('header', { text: t('recover.title') }),
        h('p', { text: t('recover.body') }),
        h('div', { class: 'recover-list' }, ...rows),
        h('footer', {}, button(t('recover.later'), 'recover-later', 'pbtn', () => close(null))),
      ),
    );
    window.addEventListener('keydown', key, true);
    root.append(el);
    rows[0]?.querySelector('button')?.focus();
  });
}
