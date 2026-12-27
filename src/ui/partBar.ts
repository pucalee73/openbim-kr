// 구성 필터 막대 (화면 왼쪽 아래): 구조·마감·창호·가구·사이트·안투라지·구분없음 가운데 볼 것을 고른다. 열린 뷰에 저장된다.
// 끝의 [재료 색]은 이 뷰를 색으로 그릴지 회색으로 그릴지.
// 모두 보일 때 하나를 누르면 그것만, 그 뒤로는 누를 때마다 더하고 뺀다. 다 빼거나 다 더하면 다시 모두.
import { t } from '../i18n';
import { isColored } from '../model/materials';
import { PART_ROLES, type PartRole, type View } from '../model/types';
import { h } from './dom';

export class PartBar {
  private readonly all = h('button', { class: 'part-chip', text: t('part.all'), title: t('part.bar.all'), 'data-testid': 'part-all' });
  private readonly chips = PART_ROLES.map((p) => [p, h('button', { class: `part-chip part-${p}`, text: t(`part.${p}`), title: t('part.bar.title'), 'data-testid': `part-${p}` })] as const);
  private readonly dim = h('button', { class: 'part-chip part-dim', text: t('part.bar.dim'), title: t('part.bar.dimTitle'), 'data-testid': 'part-dim' });
  private readonly color = h('button', { class: 'part-chip part-color', text: t('view.colored'), title: t('view.colored.title'), 'data-testid': 'view-colored' });
  private colored = false;
  private show: readonly PartRole[] | null = null;
  private dimmed = false;

  constructor(host: HTMLElement, change: (c: { showParts?: PartRole[] | null; dimOthers?: boolean; colored?: boolean }) => void) {
    const on = (b: HTMLElement, f: () => void) => b.addEventListener('click', () => (b.blur(), f()));
    on(this.all, () => this.show && change({ showParts: null }));
    on(this.dim, () => change({ dimOthers: !this.dimmed }));
    on(this.color, () => change({ colored: !this.colored }));
    for (const [p, b] of this.chips) {
      on(b, () => {
        const cur = this.show ?? [];
        change({ showParts: cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p] });
      });
    }
    host.append(h('div', { class: 'part-bar', 'data-testid': 'part-bar' }, this.all, ...this.chips.map(([, b]) => b), this.dim, this.color));
  }

  sync(v: View | undefined): void {
    this.show = v?.showParts ?? null;
    this.dimmed = !!v?.dimOthers;
    this.colored = isColored(v);
    this.color.classList.toggle('on', this.colored);
    this.all.classList.toggle('on', !this.show);
    for (const [p, b] of this.chips) b.classList.toggle('on', !!this.show?.includes(p));
    this.dim.classList.toggle('on', this.dimmed);
    this.dim.style.display = this.show ? '' : 'none';
  }
}
