// 뷰포트 오버레이: 임시 치수 라벨, 스냅 표시, 숫자 입력창, 알림.
import type { LineSnap } from '../geometry/lineSnap';
import { t } from '../i18n';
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
}

/** 선 스냅 이름표: "직각", "근처점", 레벨 면이면 "레벨 1 · 직각" */
export function lineSnapLabel(s: LineSnap, p: Point2, z: number): LabelSpec {
  const kind = t(s.kind === 'near' ? 'snap.near' : s.kind === 'perp' ? 'snap.perp' : 'snap.cross');
  return { text: s.line.name ? `${s.line.name} · ${kind}` : kind, x: p[0], y: p[1], z, kind: 'ang', dx: 34, dy: 18 };
}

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
    vp.onRender(() => this.place());
  }

  set(labels: readonly LabelSpec[], snap: readonly [number, number, number] | null = this.snap): void {
    this.labels = labels;
    this.snap = snap;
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
    this.labelsEl.replaceChildren(
      ...this.labels.map((L) => {
        const s = this.vp.toScreen(L.x, L.y, L.z ?? 0);
        const d = document.createElement('div');
        d.className = 'lbl' + (L.kind ? ` lbl-${L.kind}` : '');
        d.textContent = L.text;
        d.style.left = `${s.x + (L.dx ?? 0)}px`;
        d.style.top = `${s.y + (L.dy ?? 0)}px`;
        return d;
      }),
    );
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
  show(msg: string): void {
    this.el.textContent = msg;
    this.el.classList.add('show');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.el.classList.remove('show'), 2200);
  }
}

/** "3000" / "1200,800" / "@500,0" 해석. 실패하면 null */
export function parseNumbers(input: string): { values: number[]; relative: boolean } | null {
  let s = input.trim().replace(/\s+/g, '');
  if (!s) return null;
  const relative = s.startsWith('@');
  if (relative) s = s.slice(1);
  const values = s.split(/[,;]/).map(Number);
  if (!values.length || values.some((v) => !Number.isFinite(v))) return null;
  return { values, relative };
}
