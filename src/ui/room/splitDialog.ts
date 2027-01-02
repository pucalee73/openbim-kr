// [이 층 실 나누기] 창: 프로그램의 규칙으로 바로 나눌지, 연결한 클로드에게 부탁할지 고른다 (결정사항 2027-01-02 (2)).
// 빔블리가 클로드를 부를 수는 없으므로, 부탁은 문장을 복사해 클로드 대화창에 붙여 넣는 것이다.
import { t, tf } from '../../i18n';
import { h } from '../dom';

export interface SplitDialogHost {
  level(): string;
  linked(): boolean;
  rule(): void;
  connect(): void;
  toast(text: string): void;
}

export class SplitDialog {
  readonly el = h('div', { class: 'dlg', 'data-testid': 'split-dialog' });

  constructor(private readonly host: SplitDialogHost) {
    this.el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.show(false);
    });
  }
  get isOpen(): boolean {
    return this.el.classList.contains('show');
  }
  show(on: boolean): void {
    if (on) this.render();
    this.el.classList.toggle('show', on);
    if (on) this.el.querySelector<HTMLElement>('button')?.focus();
  }

  /** 연결 상태가 바뀌면 다시 그린다 */
  render(): void {
    const button = (text: string, id: string, run: () => void, main = false) => {
      const b = h('button', { class: `pbtn${main ? ' primary' : ''}`, text, 'data-testid': id });
      b.addEventListener('click', run);
      return b;
    };
    const ask = h('input', { class: 'l', readOnly: true, value: tf('split.ask', { level: this.host.level() }), 'aria-label': t('split.claude'), 'data-testid': 'split-ask' });
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(ask.value);
        this.show(false);
        this.host.toast(t('split.copied'));
      } catch {
        ask.select();
        this.host.toast(t('split.copyFailed'));
      }
    };
    const linked = this.host.linked();
    this.el.replaceChildren(
      h('div', { class: 'box small' },
        h('header', { text: tf('split.title', { level: this.host.level() }) }),
        h('section', { class: 'sp-way' }, h('b', { text: t('split.rule') }), h('p', { text: t('split.rule.body') }), button(t('split.rule.go'), 'split-rule', () => (this.show(false), this.host.rule()), true)),
        h('section', { class: 'sp-way' }, h('b', { text: t('split.claude') }), h('p', { text: t('split.claude.body') }),
          ...(linked
            ? [h('p', { text: t('split.claude.on') }), h('div', { class: 'sp-ask' }, ask, button(t('split.copy'), 'split-copy', () => void copy()))]
            : [h('p', { class: 'sp-off', text: t('split.claude.off'), 'data-testid': 'split-off' }), button(t('split.connect'), 'split-connect', () => (this.show(false), this.host.connect()))])),
        h('footer', {}, button(t('link.close'), 'split-close', () => this.show(false))),
      ),
    );
  }
}
