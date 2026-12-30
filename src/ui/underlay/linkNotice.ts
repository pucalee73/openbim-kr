// 화면 위쪽의 알림 띠: 링크 원본이 바뀌었을 때, 폴더를 정하거나 접근을 다시 허락해야 할 때.
import { t, tf, shown } from '../../i18n';
import type { Underlay } from '../../model/types';
import { h } from '../dom';
import { LinkSources } from './linkSources';

/** 원본을 모른다는 알림을 다시 띄우지 않을 프로젝트들 */
const MUTED = 'openbim-kr.link-none';
const muted = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(MUTED) ?? '[]') as string[];
  } catch {
    return [];
  }
};

export interface LinkNoticeHost {
  project(): string;
  readonly sources: LinkSources;
  links(): readonly Underlay[];
  reload(list: readonly Underlay[]): void;
  chooseFolder(): void;
  unlock(): void;
}

export class LinkNotice {
  readonly el = h('div', { class: 'link-notice', 'data-testid': 'link-notice', role: 'status' });
  /** [나중에]를 누른 것: 링크 → 그때의 원본 내용. 원본이 또 바뀌면 다시 알린다 */
  private readonly later = new Map<string, string | undefined>();
  private key = '';

  constructor(private readonly host: LinkNoticeHost) {}

  reset(): void {
    this.later.clear();
    this.render();
  }

  render(): void {
    const { sources } = this.host;
    const links = this.host.links();
    const by = (s: string) => links.filter((u) => sources.info(u).state === s);
    const changed = by('changed').filter((u) => this.later.get(u.id) !== sources.sourceId(u.id));
    const wait = (!this.later.has('locked') && by('locked')) || [];
    const lost = (!this.later.has('noFolder') && by('noFolder')) || [];
    // 예전에 만든 링크나 원본 없이 넣은 링크: 조용하면 지켜보는 줄 안다
    const blind = LinkSources.supported && !this.later.has('none') && !muted().includes(this.host.project()) ? by('none') : [];
    const held = changed.some((u) => sources.info(u).held);
    const key = JSON.stringify([t('underlay.notice.later'), changed.map((u) => [u.id, sources.sourceId(u.id), u.name]), held, wait.length, lost.length, blind.length]);
    if (key === this.key) return;
    this.key = key;
    const button = (text: string, id: string, run: () => void, main = false) => {
      const b = h('button', { class: `pbtn${main ? ' primary' : ''}`, text, 'data-testid': id });
      b.addEventListener('click', run);
      return b;
    };
    const show = (text: string, main: HTMLElement, later: () => void) =>
      this.el.replaceChildren(h('span', { text }), main, button(t('underlay.notice.later'), 'link-notice-later', () => (later(), this.render())));
    if (changed.length) {
      const text = changed.length === 1 ? tf('underlay.notice.changed', { name: shown(changed[0]!.name) }) : tf('underlay.notice.changedMany', { name: shown(changed[0]!.name), n: changed.length - 1 });
      show(held ? `${text} — ${t('underlay.notice.held')}` : text, button(t('underlay.reload'), 'link-notice-reload', () => this.host.reload(changed), true), () => changed.forEach((u) => this.later.set(u.id, sources.sourceId(u.id))));
    } else if (wait.length) show(tf('underlay.notice.locked', { n: wait.length }), button(t('underlay.notice.allow'), 'link-notice-allow', () => this.host.unlock(), true), () => this.later.set('locked', ''));
    else if (lost.length) show(tf('underlay.notice.noFolder', { n: lost.length }), button(t('underlay.folder.choose'), 'link-notice-folder', () => this.host.chooseFolder(), true), () => this.later.set('noFolder', ''));
    else if (blind.length)
      show(tf('underlay.notice.none', { n: blind.length }), button(t('underlay.folder.choose'), 'link-notice-folder', () => this.host.chooseFolder(), true), () => {
        try {
          localStorage.setItem(MUTED, JSON.stringify([...muted(), this.host.project()].slice(-200)));
        } catch {
          this.later.set('none', '');
        }
      });
    else this.el.replaceChildren();
    this.el.classList.toggle('show', this.el.childElementCount > 0);
  }
}
