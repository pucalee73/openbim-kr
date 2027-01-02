// 프로젝트 탐색기 (레빗 "프로젝트 탐색기"): 뷰 목록 — 3D 뷰, 투시 뷰, 평면도(레벨 높이순). 클릭하면 그 뷰를 연다.
import { t } from '../i18n';
import type { GlobalId } from '../model/globalId';
import type { ModelQuery } from '../model/query';
import { h } from './dom';
import type { Underlay } from '../model/types';
import type { SourceState } from './underlay/linkSources';
import type { UnderlayStatus } from './underlay/underlayView';

export interface LinkFolder {
  state(u: Underlay): SourceState;
  /** 프로젝트 폴더의 이름. 정하지 않았으면 null */
  folder(): string | null;
  chooseFolder(): void;
}

export class ProjectBrowser {
  readonly el = h('div', { class: 'browser', 'data-testid': 'browser' });
  private collapsed = new Set<string>();

  constructor(
    private readonly open: (viewId: GlobalId) => void,
    private readonly pickLink: (id: GlobalId) => void,
    private readonly source: LinkFolder,
    private readonly openAreas: () => void,
  ) {}

  render(q: ModelQuery, activeViewId: GlobalId | null, linkStatus: (id: GlobalId) => UnderlayStatus): void {
    const views = q.views();
    const groups: { key: string; label: string; items: typeof views }[] = [
      { key: '3d', label: t('browser.views3d'), items: views.filter((v) => v.viewType === '3d' && !v.camera) },
      { key: 'camera', label: t('browser.cameras'), items: views.filter((v) => v.viewType === '3d' && v.camera) },
      { key: 'plan', label: t('browser.plans'), items: views.filter((v) => v.viewType === 'plan') },
      { key: 'elevation', label: t('browser.elevations'), items: views.filter((v) => v.viewType === 'elevation') },
      { key: 'section', label: t('browser.sections'), items: views.filter((v) => v.viewType === 'section') },
    ];
    const root = h('div', { class: 'tree' }, h('div', { class: 'tree-root', text: t('browser.views') }));
    for (const g of groups) {
      if (!g.items.length) continue;
      const shut = this.collapsed.has(g.key);
      const head = h('button', { class: 'tree-group', 'data-testid': `browser-group-${g.key}`, text: `${shut ? '▸' : '▾'} ${g.label}` });
      head.addEventListener('click', () => {
        if (shut) this.collapsed.delete(g.key);
        else this.collapsed.add(g.key);
        this.render(q, activeViewId, linkStatus);
      });
      root.append(head);
      if (shut) continue;
      for (const v of g.items) {
        const on = v.id === activeViewId;
        const item = h('button', { class: `tree-item${on ? ' on' : ''}`, 'data-testid': `browser-view-${v.name}`, title: t('browser.open'), text: v.name });
        item.addEventListener('click', () => this.open(v.id));
        root.append(item);
      }
    }
    const areas = h('button', { class: 'tree-item flat', 'data-testid': 'browser-areas', text: t('area.title') });
    areas.addEventListener('click', () => this.openAreas());
    root.append(h('div', { class: 'tree-root', text: t('browser.schedules') }), areas);
    const links = q.underlays();
    if (links.length) {
      root.append(h('div', { class: 'tree-root', text: t('browser.links') }));
      const folder = this.source.folder();
      const set = h('button', { class: 'tree-folder', 'data-testid': 'link-folder', title: t('underlay.folder.title') }, h('span', { text: `${t('underlay.folder')}: ` }), h('b', { text: folder ?? t('underlay.folder.none') }), h('i', { text: t(folder ? 'underlay.folder.change' : 'underlay.folder.choose') }));
      set.addEventListener('click', () => this.source.chooseFolder());
      root.append(set);
      for (const u of links) {
        const st = linkStatus(u.id);
        const src = this.source.state(u);
        const mark = st === 'missing' || st === 'failed' ? ' ⚠' : st === 'loading' ? ' …' : src === 'changed' ? ' ●' : src === 'missing' ? ' ⚠' : '';
        const pin = u.pinned ? '🔒 ' : '';
        const item = h('button', { class: `tree-item${u.id === activeViewId ? ' on' : ''}${u.hidden ? ' dim' : ''}`, 'data-testid': `browser-link-${u.name}`, title: t(src === 'changed' ? 'underlay.source.changed' : src === 'missing' ? 'underlay.source.missing' : 'browser.link'), text: pin + u.name + mark });
        item.addEventListener('click', () => this.pickLink(u.id));
        root.append(item);
      }
    }
    this.el.replaceChildren(root);
  }
}
