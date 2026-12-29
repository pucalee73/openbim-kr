// "클로드 연결" 창: 상태, 처음 설치하는 방법, 연결·끊기
import { t } from '../../i18n';
import { h } from '../dom';
import type { LinkState } from './claudeLink';

export class LinkDialog {
  readonly el: HTMLElement;
  private readonly status = h('p', { class: 'link-state', 'data-testid': 'link-state' });
  private readonly toggle = h('button', { class: 'pbtn primary', 'data-testid': 'link-toggle' });

  constructor(onToggle: () => void) {
    this.toggle.addEventListener('click', onToggle);
    const close = h('button', { class: 'pbtn', text: t('link.close'), 'data-testid': 'link-close' });
    close.addEventListener('click', () => this.show(false));
    const step = (key: 'link.step1' | 'link.step2' | 'link.step3' | 'link.step4') => h('li', { text: t(key) });
    this.el = h(
      'div',
      { class: 'dlg', 'data-testid': 'link-dialog' },
      h(
        'div',
        { class: 'box small' },
        h('header', { text: t('link.title') }),
        this.status,
        h('p', { text: t('link.body') }),
        h('ol', { class: 'link-steps' }, h('li', {}, h('a', { href: `${import.meta.env.BASE_URL}openbim-kr.mcpb`, download: 'openbim-kr.mcpb', text: t('link.download'), 'data-testid': 'link-download' }), ` ${t('link.step0')}`), step('link.step1'), step('link.step2'), step('link.step3'), step('link.step4')),
        h('footer', {}, this.toggle, close),
      ),
    );
    this.el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.show(false);
    });
  }

  get isOpen(): boolean {
    return this.el.classList.contains('show');
  }

  show(on: boolean): void {
    this.el.classList.toggle('show', on);
    if (on) this.toggle.focus();
    else this.toggle.blur();
  }

  update(state: LinkState, blocked = false): void {
    this.status.textContent = t(blocked ? 'link.state.blocked' : `link.state.${state}`);
    this.status.dataset.state = state;
    this.toggle.textContent = t(state === 'off' ? 'link.connect' : 'link.disconnect');
  }
}
