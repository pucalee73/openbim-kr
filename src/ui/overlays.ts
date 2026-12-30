// 뷰포트 오버레이: 임시 치수 라벨, 스냅 표시, 숫자 입력창, 알림.
import { calc } from './calc';
import type { LineSnap } from '../geometry/lineSnap';
import { t, shown } from '../i18n';
import type { Point2 } from '../model/types';
import type { Viewport } from './viewport';

export interface LabelSpec {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly z?: number;
  /** 'ang' = 각도(회색), 'grip' = 그립 치수(파랑 바탕) */
  readonly kind?: 'ang' | 'grip';
  /** 화면에서 더 띄울 픽셀 */
  readonly dx?: number;
  readonly dy?: number;
  /** 클릭해서 고칠 수 있는 치수 */
  readonly edit?: { readonly id: string; readonly title: string; run(at: { x: number; y: number }): void };
}

/** 선 스냅 이름표: "직각", "근처점", 레벨 면이면 "레벨 1 · 직각" */
export function lineSnapLabel(s: LineSnap, p: Point2, z: number): LabelSpec {
  const kind = t(`snap.${s.kind}`);
  return { text: s.line.name ? `${shown(s.line.name)} · ${kind}` : kind, x: p[0], y: p[1], z, kind: 'ang', dx: 34, dy: 18 };
}

/** 스냅 표시의 모양: 끝점 등은 네모, 중간점은 세모, 중심점은 동그라미, 사분점은 마름모, 접점은 선에 닿은 동그라미 */
export type SnapMark = LineSnap['kind'] | 'end' | 'face';
const MARKS: Partial<Record<SnapMark, string>> = {
  mid: '<path d="M8 2.500L14 13H2z"/>',
  center: '<circle cx="8" cy="8" r="5.500"/>',
  quad: '<path d="M8 1.500L14.500 8 8 14.500 1.500 8z"/>',
  tan: '<circle cx="8" cy="9.500" r="4.800"/><path d="M1.500 3.500h13"/>',
};
const BOX = '<path d="M2.500 2.500h11v11h-11z"/>';

export class Overlays {
  private readonly labelsEl: HTMLDivElement;
  private readonly snapEl: HTMLDivElement;
  private labels: readonly LabelSpec[] = [];
  private snap: readonly [number, number, number] | null = null;

  constructor(private readonly vp: Viewport) {
    this.labelsEl = document.createElement('div');
    this.snapEl = document.createElement('div');
    this.snapEl.className = 'snap-mark';
    this.snapEl.dataset.testid = 'snap-mark';
    vp.overlay.append(this.labelsEl, this.snapEl);
    // 누르는 순간에 연다: 다시 그리면 이름표가 바뀌어 click이 오지 않을 수 있다
    this.labelsEl.addEventListener('pointerdown', (e) => {
      const L = this.labels[Array.prototype.indexOf.call(this.labelsEl.children, e.target)];
      if (!L?.edit || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const s = this.vp.toScreen(L.x, L.y, L.z ?? 0);
      L.edit.run({ x: s.x + (L.dx ?? 0), y: s.y + (L.dy ?? 0) });
    });
    this.labelsEl.addEventListener('mousedown', (e) => e.preventDefault());
    // 치수 위를 지나는 커서도 도구가 알게: 모르면 "커서 쪽으로" 미는 숫자가 반대쪽으로 갈 수 있다
    this.labelsEl.addEventListener('pointermove', (e) => void (!e.buttons && vp.canvas.dispatchEvent(new PointerEvent('pointermove', e))));
    vp.onRender(() => this.place());
  }

  set(labels: readonly LabelSpec[], snap: readonly [number, number, number] | null = this.snap, mark: SnapMark = 'end'): void {
    this.labels = labels;
    this.snap = snap;
    if (snap && this.snapEl.dataset.kind !== mark) {
      this.snapEl.dataset.kind = mark;
      this.snapEl.innerHTML = `<svg viewBox="0 0 16 16">${MARKS[mark] ?? BOX}</svg>`;
    }
    this.vp.requestRender();
  }

  setSnap(snap: readonly [number, number, number] | null): void {
    this.snap = snap;
    this.vp.requestRender();
  }

  clear(): void {
    this.set([], null);
  }

  private place(): void {
    // 이름표 요소를 다시 써서 마우스를 올린 상태가 깜박이지 않게 한다
    const els = this.labelsEl.children;
    while (els.length > this.labels.length) els[els.length - 1]!.remove();
    this.labels.forEach((L, i) => {
      const s = this.vp.toScreen(L.x, L.y, L.z ?? 0);
      const d = (els[i] ?? this.labelsEl.appendChild(document.createElement('div'))) as HTMLDivElement;
      d.className = 'lbl' + (L.kind ? ` lbl-${L.kind}` : '') + (L.edit ? ' lbl-edit' : '');
      if (d.textContent !== L.text) d.textContent = L.text;
      if (L.edit) {
        d.dataset.testid = L.edit.id;
        d.title = L.edit.title;
      } else {
        delete d.dataset.testid;
        d.removeAttribute('title');
      }
      d.style.left = `${s.x + (L.dx ?? 0)}px`;
      d.style.top = `${s.y + (L.dy ?? 0)}px`;
    });
    if (this.snap) {
      const s = this.vp.toScreen(this.snap[0], this.snap[1], this.snap[2]);
      this.snapEl.style.display = 'block';
      this.snapEl.style.left = `${s.x}px`;
      this.snapEl.style.top = `${s.y}px`;
    } else this.snapEl.style.display = 'none';
  }
}

/** 커서 옆에 뜨는 숫자 입력창 */
export class NumberInput {
  readonly el: HTMLInputElement;
  private onEnter: ((v: string) => void) | null = null;

  constructor(host: HTMLElement) {
    this.el = document.createElement('input');
    this.el.className = 'num-input';
    this.el.autocomplete = 'off';
    this.el.spellcheck = false;
    this.el.dataset.testid = 'num-input';
    host.append(this.el);
    this.el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const v = this.el.value;
        const cb = this.onEnter;
        this.close();
        cb?.(v);
      } else if (e.key === 'Escape') this.close();
    });
    this.el.addEventListener('blur', () => this.close());
  }

  get isOpen(): boolean {
    return this.el.style.display === 'block';
  }

  open(at: { x: number; y: number }, bounds: { width: number; height: number }, first: string, placeholder: string, onEnter: (v: string) => void): void {
    this.onEnter = onEnter;
    this.el.value = first;
    this.el.placeholder = placeholder;
    this.el.style.display = 'block';
    this.el.style.left = `${Math.min(at.x + 18, bounds.width - 190)}px`;
    this.el.style.top = `${Math.min(at.y + 18, bounds.height - 30)}px`;
    this.el.focus();
  }

  /** 이름표 자리에서 지금 값을 고친다 (전체 선택된 채로) */
  edit(at: { x: number; y: number }, bounds: { width: number; height: number }, value: string, placeholder: string, onEnter: (v: string) => void): void {
    this.open({ x: Math.max(0, at.x - 90) - 18, y: Math.max(0, at.y - 12) - 18 }, bounds, value, placeholder, onEnter);
    this.el.select();
  }

  close(): void {
    if (!this.isOpen) return;
    this.onEnter = null;
    this.el.style.display = 'none';
    this.el.blur();
  }
}

/** 화면 아래 잠깐 뜨는 알림 */
export class Toast {
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly el: HTMLElement) {}
  hide(): void {
    clearTimeout(this.timer);
    this.el.classList.remove('show');
    this.el.textContent = '';
  }
  show(msg: string, ms = 2200): void {
    this.el.textContent = msg;
    this.el.classList.add('show');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.el.classList.remove('show'), ms);
  }
}

/** "3000" / "1200,800" / "@500,0" 해석. 자리마다 셈을 쓸 수 있다("3600/2,800"). 실패하면 null */
export function parseNumbers(input: string): { values: number[]; relative: boolean } | null {
  let s = input.trim().replace(/\s+/g, '');
  if (!s) return null;
  const relative = s.startsWith('@');
  if (relative) s = s.slice(1);
  const values = s.split(/[,;]/).map(calc);
  if (!values.length || values.some((v) => !Number.isFinite(v))) return null;
  return { values, relative };
}
