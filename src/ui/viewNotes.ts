// 뷰 기호 (결정사항 2026-12-23 (9)). 모델이 아니라 화면 위에 그린다(SVG).
// - 평면도: 단면선 — 클릭해 고르고, 끌어서 옮기고, 끝점·뷰 깊이 손잡이로 고치고, 더블클릭해 단면도를 연다
// - 단면도·입면도: 레벨선 — 높이 숫자를 클릭하면 레벨 높이를 고친다
import * as THREE from 'three';
import { sectionFrame, type SideFrame } from '../geometry/viewPlane';
import { t } from '../i18n';
import type { GlobalId } from '../model/globalId';
import type { Level, Point2, SectionView } from '../model/types';
import { fmtS, roundTo } from './format';
import type { Viewport } from './viewport';

export type SectionChange = { line?: [Point2, Point2]; depth?: number };

export interface ViewNotesHost {
  readonly vp: Viewport;
  /** 평면도면 단면선들, 아니면 빈 목록 */
  sections(): readonly SectionView[];
  /** 단면도·입면도면 레벨들과 그릴 가로 범위(화면 오른쪽 방향 u에서 [왼쪽, 오른쪽] 점) */
  levels(): { readonly list: readonly Level[]; readonly from: Point2; readonly to: Point2; readonly frame: SideFrame } | null;
  selected(): GlobalId | null;
  /** 다른 도구를 쓰는 중이면 false (연하게 보이기만) */
  interactive(): boolean;
  ortho(): boolean;
  snapIncrement(): number;
  select(id: GlobalId): void;
  open(id: GlobalId): void;
  commit(id: GlobalId, change: SectionChange): void;
  editLevel(id: GlobalId, elevation: number, at: { x: number; y: number }): void;
}

const INK = '#33404c';
const BLUE = '#1f6fd1';
const LEVEL = '#4b7a9b';
const MIN_DEPTH = 10;
const ORTHO_TOL = (3 * Math.PI) / 180;

type Drag = { id: GlobalId; part: 'line' | 'a' | 'b' | 'depth'; grab: Point2; line: readonly [Point2, Point2]; depth: number; x: number; y: number; moved: boolean };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const n1 = (v: number) => v.toFixed(1);

/** 레벨 높이 표기: ±0, +3000, −600 */
export const levelText = (z: number): string => (Math.abs(z) < 0.005 ? '±0' : `${z > 0 ? '+' : '−'}${fmtS(Math.abs(z))}`);

export class ViewNotes {
  private readonly svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private drag: Drag | null = null;
  /** 끄는 동안의 임시 모양 */
  private draft: { id: GlobalId; line: readonly [Point2, Point2]; depth: number } | null = null;
  private last = { id: '' as string, t: 0 };
  private html = '';

  constructor(private readonly host: ViewNotesHost) {
    this.svg.classList.add('view-notes');
    this.svg.dataset.testid = 'view-notes';
    host.vp.overlay.prepend(this.svg);
    host.vp.onRender(() => this.render());
    this.svg.addEventListener('pointerdown', (e) => this.down(e));
    this.svg.addEventListener('wheel', (e) => host.vp.forwardWheel(e), { passive: false });
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', () => this.up());
  }

  get dragging(): boolean {
    return !!this.drag;
  }

  cancel(): void {
    this.drag = this.draft = null;
    this.host.vp.requestRender();
  }

  // ───────── 입력 ─────────
  private down(e: PointerEvent): void {
    if (e.button !== 0 || !this.host.interactive()) return;
    const el = (e.target as Element).closest<SVGElement>('[data-part]');
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    const id = el.dataset.id as GlobalId;
    const part = el.dataset.part!;
    if (part === 'level') {
      const r = el.getBoundingClientRect();
      const c = this.host.vp.canvas.getBoundingClientRect();
      const l = this.host.levels()?.list.find((x) => x.id === id);
      if (l) this.host.editLevel(id, l.elevation, { x: r.left - c.left + r.width / 2, y: r.top - c.top + r.height / 2 });
      return;
    }
    const v = this.host.sections().find((s) => s.id === id);
    if (!v) return;
    if (part === 'flip') return this.host.commit(id, { line: [v.line[1], v.line[0]] });
    // 다시 그리면 요소가 바뀌어 dblclick이 오지 않을 수 있어 직접 잰다
    const now = performance.now();
    const twice = part === 'line' && this.last.id === id && now - this.last.t < 350;
    this.last = { id, t: now };
    if (twice) {
      this.cancel();
      return this.host.open(id);
    }
    this.host.select(id);
    const p = this.host.vp.planePoint(e, 0);
    if (!p) return;
    this.drag = { id, part: part as Drag['part'], grab: [p.x, p.y], line: v.line, depth: v.depth, x: e.clientX, y: e.clientY, moved: false };
  }

  private move(e: PointerEvent): void {
    const d = this.drag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 3) return;
    const hit = this.host.vp.planePoint(e, 0);
    if (!hit) return;
    d.moved = true;
    const p: Point2 = [hit.x, hit.y];
    const inc = this.host.snapIncrement();
    const { u, look } = sectionFrame(d.line);
    let line = d.line;
    let depth = d.depth;
    if (d.part === 'line') {
      const m: Point2 = [p[0] - d.grab[0], p[1] - d.grab[1]];
      const s = roundTo(m[0] * u[0] + m[1] * u[1], inc);
      const f = roundTo(m[0] * look[0] + m[1] * look[1], inc);
      const go = (q: Point2): Point2 => [roundTo(q[0] + u[0] * s + look[0] * f, 0), roundTo(q[1] + u[1] * s + look[1] * f, 0)];
      line = [go(d.line[0]), go(d.line[1])];
    } else if (d.part === 'depth') {
      depth = Math.max(MIN_DEPTH, roundTo((p[0] - d.line[0][0]) * look[0] + (p[1] - d.line[0][1]) * look[1], inc));
    } else {
      const fixed = d.part === 'a' ? d.line[1] : d.line[0];
      const raw = Math.atan2(p[1] - fixed[1], p[0] - fixed[0]);
      let ang = raw;
      if (this.host.ortho() !== e.shiftKey) {
        // 가로·세로·45°, 그리고 지금 방향
        const now = Math.atan2(u[1], u[0]) + (d.part === 'a' ? Math.PI : 0);
        const diff = (a: number) => Math.abs(Math.atan2(Math.sin(a - raw), Math.cos(a - raw)));
        const near = [Math.round(raw / (Math.PI / 4)) * (Math.PI / 4), now].sort((x, y) => diff(x) - diff(y))[0]!;
        if (diff(near) < ORTHO_TOL) ang = near;
      }
      const len = Math.max(MIN_DEPTH, roundTo(Math.hypot(p[0] - fixed[0], p[1] - fixed[1]) * Math.cos(raw - ang), inc));
      const q: Point2 = [roundTo(fixed[0] + len * Math.cos(ang), 0), roundTo(fixed[1] + len * Math.sin(ang), 0)];
      line = d.part === 'a' ? [q, d.line[1]] : [d.line[0], q];
    }
    this.draft = { id: d.id, line, depth };
    this.host.vp.requestRender();
  }

  private up(): void {
    const { drag: d, draft } = this;
    this.drag = null;
    if (!d) return;
    if (d.moved && draft) this.host.commit(d.id, d.part === 'depth' ? { depth: draft.depth } : { line: [draft.line[0], draft.line[1]] });
    this.draft = null;
    this.host.vp.requestRender();
  }

  // ───────── 그리기 ─────────
  private render(): void {
    const parts: string[] = [];
    const sel = this.host.selected();
    for (const v of this.host.sections()) parts.push(this.section(this.draft?.id === v.id ? { ...v, ...this.draft } : v, v.id === sel));
    const lv = this.host.levels();
    if (lv) parts.push(...this.levelLines(lv));
    const html = parts.join('');
    this.svg.classList.toggle('off', !this.host.interactive());
    if (html === this.html) return;
    this.html = html;
    this.svg.innerHTML = html;
  }

  private section(v: SectionView, on: boolean): string {
    const s = (p: Point2) => {
      const q = this.host.vp.toScreen(p[0], p[1], 0);
      return new THREE.Vector2(q.x, q.y);
    };
    const { u, look } = sectionFrame(v.line);
    const [a, b] = [s(v.line[0]), s(v.line[1])];
    const w = 1000;
    const o = s([0, 0]);
    const su = s([u[0] * w, u[1] * w]).sub(o).normalize();
    const sl = s([look[0] * w, look[1] * w]).sub(o).normalize();
    const c = on ? BLUE : INK;
    const tag = (part: string) => `data-id="${v.id}" data-part="${part}"`;
    const pt = (p: THREE.Vector2) => `${n1(p.x)} ${n1(p.y)}`;
    const at = (p: THREE.Vector2, x: number, y: number) => p.clone().addScaledVector(su, x).addScaledVector(sl, y);
    // 머리: 동그라미와 바라보는 쪽의 세모
    const head = (p: THREE.Vector2, dir: number) => {
      const m = at(p, dir * 10, 0);
      return `<path d="M${pt(at(m, -10, 1))}L${pt(at(m, 0, 17))}L${pt(at(m, 10, 1))}z" fill="${c}"/><circle cx="${n1(m.x)}" cy="${n1(m.y)}" r="9" fill="#fff" stroke="${c}" stroke-width="1.5"/>`;
    };
    const name = at(b, 26, 0);
    const anchor = su.x < -0.3 ? 'end' : Math.abs(su.x) <= 0.3 ? 'middle' : 'start';
    const ny = Math.abs(su.x) <= 0.3 ? name.y + Math.sign(su.y) * 8 + 4 : name.y + 4;
    let out = `<g data-testid="section-${esc(v.name)}" class="${on ? 'on' : ''}">`;
    if (on) {
      const [fa, fb] = [s([v.line[0][0] + look[0] * v.depth, v.line[0][1] + look[1] * v.depth]), s([v.line[1][0] + look[0] * v.depth, v.line[1][1] + look[1] * v.depth])];
      out += `<path d="M${pt(a)}L${pt(fa)}L${pt(fb)}L${pt(b)}" fill="rgba(31,111,209,.05)" stroke="${BLUE}" stroke-width="1" stroke-dasharray="5 4"/>`;
      const f = fa.clone().add(fb).multiplyScalar(0.5);
      out += `<path d="M${pt(at(f, -8, 0))}L${pt(at(f, 0, 8))}L${pt(at(f, 8, 0))}L${pt(at(f, 0, -8))}z" class="h" fill="#fff" stroke="${BLUE}" stroke-width="1.6" ${tag('depth')}><title>${t('notes.depth')}</title></path>`;
    }
    out += `<path d="M${pt(a)}L${pt(b)}" stroke="${c}" stroke-width="${on ? 2 : 1.4}" stroke-dasharray="16 4 3 4" fill="none"/>`;
    out += head(a, -1) + head(b, 1);
    out += `<text x="${n1(name.x)}" y="${n1(ny)}" text-anchor="${anchor}" fill="${c}" class="nm">${esc(v.name)}</text>`;
    out += `<path d="M${pt(at(a, -20, 0))}L${pt(at(b, 20, 0))}" class="hit" ${tag('line')}><title>${esc(v.name)} — ${t('notes.section')}</title></path>`;
    if (on) {
      for (const [p, part] of [[a, 'a'], [b, 'b']] as const) out += `<rect x="${n1(p.x - 5)}" y="${n1(p.y - 5)}" width="10" height="10" class="h" fill="#fff" stroke="${BLUE}" stroke-width="1.6" ${tag(part)}><title>${t('notes.end')}</title></rect>`;
      const m = at(a.clone().add(b).multiplyScalar(0.5), 0, -20);
      out += `<g class="h" ${tag('flip')}><title>${t('notes.flip')}</title><circle cx="${n1(m.x)}" cy="${n1(m.y)}" r="10" fill="#fff" stroke="${BLUE}" stroke-width="1.4"/><text x="${n1(m.x)}" y="${n1(m.y + 5)}" text-anchor="middle" fill="${BLUE}" class="fl">⇅</text></g>`;
    }
    return `${out}</g>`;
  }

  private levelLines(lv: NonNullable<ReturnType<ViewNotesHost['levels']>>): string[] {
    const { vp } = this.host;
    return lv.list.flatMap((l) => {
      const a = vp.toScreen(lv.from[0], lv.from[1], l.elevation);
      const b = vp.toScreen(lv.to[0], lv.to[1], l.elevation);
      if (a.y < -20 || a.y > vp.height + 20) return [];
      // 확대해도 이름표는 화면 안에
      const x = Math.min(Math.max(b.x + 44, 60), vp.width - 96);
      const [name, text] = [esc(l.name), levelText(l.elevation)];
      const y = b.y;
      return [
        `<g data-testid="level-line-${name}"><path d="M${n1(Math.max(-10, a.x - 30))} ${n1(y)}H${n1(x)}" stroke="${LEVEL}" stroke-width="1" stroke-dasharray="12 4 2 4" fill="none"/>` +
          `<path d="M${n1(x - 12)} ${n1(y - 9)}h10l-5 9z" fill="${LEVEL}"/><path d="M${n1(x - 12)} ${n1(y - 9)}H${n1(x + 78)}" stroke="${LEVEL}" stroke-width="1"/>` +
          `<text x="${n1(x + 4)}" y="${n1(y - 13)}" fill="${LEVEL}" class="nm">${name}</text>` +
          `<g data-id="${l.id}" data-part="level" data-testid="level-z-note-${name}" class="lv"><title>${t('notes.level')}</title><rect x="${n1(x + 1)}" y="${n1(y - 7)}" width="66" height="16" rx="2"/><text x="${n1(x + 4)}" y="${n1(y + 5)}" fill="${LEVEL}">${text}</text></g></g>`,
      ];
    });
  }
}
