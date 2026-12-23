// 프로젝트 탐색기 (레빗 "프로젝트 탐색기"): 뷰 목록 — 3D 뷰, 평면도(레벨 높이순). 클릭하면 그 뷰를 연다.
import { t } from '../i18n';
import type { GlobalId } from '../model/globalId';
import type { ModelQuery } from '../model/query';
import { h } from './dom';

export class ProjectBrowser {
  readonly el = h('div', { class: 'browser', 'data-testid': 'browser' });
  private collapsed = new Set<string>();

  constructor(private readonly open: (viewId: GlobalId) => void) {}

  render(q: ModelQuery, activeViewId: GlobalId | null): void {
    const views = q.views();
    const groups: { key: string; label: string; items: typeof views }[] = [
      { key: '3d', label: t('browser.views3d'), items: views.filter((v) => v.viewType === '3d') },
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
        this.render(q, activeViewId);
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
    this.el.replaceChildren(root);
  }
}
