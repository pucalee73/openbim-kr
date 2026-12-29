// 오른쪽 버튼 메뉴. 그리는 중의 오른쪽 버튼은 전처럼 "끝내기·취소"이고, 하던 것이 없을 때만 열린다.
import { h } from './dom';

export interface MenuItem {
  readonly id: string;
  readonly text: string;
  /** 오른쪽에 적는 단축키 */
  readonly key?: string;
  readonly disabled?: boolean;
  run(): void;
}

export class ContextMenu {
  readonly el = h('div', { class: 'ctx-menu', role: 'menu', 'data-testid': 'ctx-menu' });

  constructor() {
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    document.body.append(this.el);
    // 메뉴 밖을 누르거나 휠을 굴리면 닫는다. 그 누름은 그대로 화면에 전해진다
    for (const ev of ['pointerdown', 'wheel'] as const) window.addEventListener(ev, (e) => !this.el.contains(e.target as Node) && this.close(), { capture: true, passive: true });
    window.addEventListener('blur', () => this.close());
    window.addEventListener('resize', () => this.close());
    window.addEventListener('keydown', (e) => this.onKey(e), { capture: true });
  }

  get isOpen(): boolean {
    return this.el.classList.contains('show');
  }

  /** 묶음마다 가는 선으로 나눈다. 빈 묶음은 건너뛴다 */
  open(at: { clientX: number; clientY: number }, groups: readonly (readonly MenuItem[])[]): void {
    const full = groups.filter((g) => g.length);
    if (!full.length) return;
    this.el.replaceChildren(
      ...full.flatMap((g, i) => [
        ...(i ? [h('div', { class: 'ctx-sep' })] : []),
        ...g.map((m) => {
          const b = h('button', { role: 'menuitem', 'data-testid': `ctx-${m.id}` }, h('span', { text: m.text }), h('kbd', { text: m.key ?? '' }));
          b.disabled = !!m.disabled;
          b.addEventListener('click', () => (this.close(), m.run()));
          return b;
        }),
      ]),
    );
    this.el.classList.add('show');
    const { offsetWidth: w, offsetHeight: ht } = this.el;
    this.el.style.left = `${Math.max(4, Math.min(at.clientX + 2, window.innerWidth - w - 4))}px`;
    this.el.style.top = `${Math.max(4, Math.min(at.clientY + 2, window.innerHeight - ht - 4))}px`;
  }

  close(): void {
    if (!this.isOpen) return;
    this.el.classList.remove('show');
    if (this.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.isOpen) return;
    const items = [...this.el.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') items[(i + (e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : -1) + items.length) % items.length]?.focus();
    else if (e.key === 'Enter' && i >= 0) items[i]!.click();
    else {
      this.close();
      if (e.key !== 'Escape') return; // 다른 키는 단축키로 쓰인다
    }
    e.preventDefault();
    e.stopPropagation();
  }
}
