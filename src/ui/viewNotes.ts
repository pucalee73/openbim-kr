// 뷰 기호 (결정사항 2026-12-23 (9)). 모델이 아니라 화면 위에 그린다(SVG).
// - 평면도: 단면선 — 클릭해 고르고, 끌어서 옮기고, 끝점·뷰 깊이 손잡이로 고치고, 더블클릭해 단면도를 연다
// - 평면도: 그 층에 선 투시 카메라 — 고르기, 옮기기, 고르면 화각과 두 점(설 자리, 볼 곳) 손잡이, 더블클릭해 투시 뷰를 연다
// - 모든 뷰: 옆에서 보여 선이 되는 참조 평면 — 고르기, 옮기기, (그은 뷰와 같은 방향이면) 끝점 손잡이. 작업면을 고를 때는 3D 뷰에서도 네모로
// - 단면도·입면도: 레벨선 — 높이 숫자를 클릭하면 레벨 높이를 고친다
import * as THREE from 'three';
import { sectionFrame, type SideFrame } from '../geometry/viewPlane';
import { t, shown } from '../i18n';
import type { GlobalId } from '../model/globalId';
import { refPlaneNormal, type Vec3 } from '../geometry/workPlane';
import type { Level, Point2, Point3, RefPlane, SectionView, View3D, ViewCamera } from '../model/types';
import { fmtS, roundTo } from './format';
import type { Viewport } from './viewport';

export type SectionChange = { line?: [Point2, Point2]; depth?: number };

export interface ViewNotesHost {
  readonly vp: Viewport;
  /** 평면도면 단면선들, 아니면 빈 목록 */
  sections(): readonly SectionView[];
  /** 평면도면 그 층의 투시 뷰들 */
  cameras(): readonly (View3D & { readonly camera: ViewCamera })[];
  commitCamera(id: GlobalId, change: { eye?: Point3; target?: Point3 }): void;
  /** 단면도·입면도면 레벨들과 그릴 가로 범위(화면 오른쪽 방향 u에서 [왼쪽, 오른쪽] 점) */
  levels(): { readonly list: readonly Level[]; readonly from: Point2; readonly to: Point2; readonly frame: SideFrame } | null;
  refPlanes(): readonly RefPlane[];
  /** 참조 평면을 dir 방향으로 보여 줄 범위 (line[0]에서) */
  refExtent(r: RefPlane): readonly [number, number];
  /** 3D 뷰에서도 참조 평면을 네모로 보여 줄까 (작업면을 고르는 중) */
  showAllRefs(): boolean;
  selectRef(id: GlobalId): void;
  commitRef(id: GlobalId, line: [Point3, Point3]): void;
  /** 참조 평면을 면에 수직으로 d만큼 옮길 때 붙을 거리: 나란한 면, 아니면 커서 가까이의 점. 없으면 null */
  alignRef(r: RefPlane, d: number, e: PointerEvent): number | null;
  /** 커서 가까이의 끝점·중간점 등. 없으면 null */
  snapPoint(e: PointerEvent): Vec3 | null;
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
const REF = '#2b8a3e';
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
  private camDrag: { id: GlobalId; camera: ViewCamera; part: 'cline' | 'ceye' | 'ctgt'; grab: Point2; x: number; y: number; moved: boolean } | null = null;
  private camDraft: { id: GlobalId; camera: ViewCamera } | null = null;
  private refDrag: { r: RefPlane; part: 'rline' | 'ra' | 'rb'; grab: THREE.Vector3; x: number; y: number; moved: boolean } | null = null;
  private refDraft: { id: GlobalId; line: readonly [Point3, Point3] } | null = null;
  /** 화면에 그려진 참조 평면의 선분들 (작업면을 고를 때 맞히기용) */
  private refSegs: { r: RefPlane; a: THREE.Vector2; b: THREE.Vector2 }[] = [];
  private refHover: GlobalId | null = null;
  /** 이동·복사·회전·대칭의 미리보기. hide면 원본 대신 보인다 */
  private refGhost: { id: GlobalId; hide: boolean; at: RefPlane } | null = null;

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
    return !!this.drag || !!this.refDrag || !!this.camDrag;
  }

  cancel(): void {
    this.drag = this.draft = this.refDrag = this.refDraft = this.camDrag = this.camDraft = null;
    this.host.vp.requestRender();
  }

  /** 마우스 아래의 참조 평면 */
  refAt(ev: { clientX: number; clientY: number }, px = 7): RefPlane | null {
    const m = this.host.vp.local(ev);
    let best: { r: RefPlane; d: number } | null = null;
    for (const { r, a, b } of this.refSegs) {
      const [vx, vy] = [b.x - a.x, b.y - a.y];
      const k = Math.min(1, Math.max(0, ((m.x - a.x) * vx + (m.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
      const d = Math.hypot(a.x + vx * k - m.x, a.y + vy * k - m.y);
      if (d < px && d < (best?.d ?? Infinity)) best = { r, d };
    }
    return best?.r ?? null;
  }

  hoverRef(id: GlobalId | null): void {
    if (this.refHover === id) return;
    this.refHover = id;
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
    if (part.startsWith('r')) {
      const r = this.host.refPlanes().find((x) => x.id === id);
      if (!r) return;
      this.host.selectRef(id);
      this.refDrag = { r, part: part as 'rline' | 'ra' | 'rb', grab: this.onRef(e, r), x: e.clientX, y: e.clientY, moved: false };
      return;
    }
    if (part.startsWith('c')) {
      const c = this.host.cameras().find((x) => x.id === id);
      const p = this.host.vp.planePoint(e, 0);
      if (!c || !p) return;
      if (part === 'cline' && this.twice(id)) {
        this.cancel();
        return this.host.open(id);
      }
      this.host.select(id);
      this.camDrag = { id, camera: c.camera, part: part as 'cline' | 'ceye' | 'ctgt', grab: [p.x, p.y], x: e.clientX, y: e.clientY, moved: false };
      return;
    }
    const v = this.host.sections().find((s) => s.id === id);
    if (!v) return;
    if (part === 'flip') return this.host.commit(id, { line: [v.line[1], v.line[0]] });
    // 다시 그리면 요소가 바뀌어 dblclick이 오지 않을 수 있어 직접 잰다
    if (this.twice(id) && part === 'line') {
      this.cancel();
      return this.host.open(id);
    }
    this.host.select(id);
    const p = this.host.vp.planePoint(e, 0);
    if (!p) return;
    this.drag = { id, part: part as Drag['part'], grab: [p.x, p.y], line: v.line, depth: v.depth, x: e.clientX, y: e.clientY, moved: false };
  }

  /** 도구가 켜지면 곧바로 클릭을 통과시킨다. 다음 화면을 그릴 때까지 기다리면 참조 평면 위를 찍은 첫 클릭을 여기서 먹는다 */
  sync(): void {
    this.svg.classList.toggle('off', !this.host.interactive());
  }

  private twice(id: GlobalId): boolean {
    const now = performance.now();
    const twice = this.last.id === id && now - this.last.t < 350;
    this.last = { id, t: now };
    return twice;
  }

  private moveCamera(e: PointerEvent): void {
    const d = this.camDrag!;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 3) return;
    const p = this.host.vp.planePoint(e, 0);
    if (!p) return;
    d.moved = true;
    const inc = this.host.snapIncrement();
    const [mx, my] = [roundTo(p.x - d.grab[0], inc), roundTo(p.y - d.grab[1], inc)];
    const go = (q: Point3): Point3 => [roundTo(q[0] + mx, 0), roundTo(q[1] + my, 0), q[2]];
    const { eye, target } = d.camera;
    this.camDraft = { id: d.id, camera: { ...d.camera, ...(d.part !== 'ctgt' ? { eye: go(eye) } : {}), ...(d.part !== 'ceye' ? { target: go(target) } : {}) } };
    this.host.vp.requestRender();
  }

  /** 참조 평면의 첫 점을 지나고 화면과 나란한 면 위의 마우스 자리 */
  private onRef(e: PointerEvent, r: RefPlane): THREE.Vector3 {
    const ray = this.host.vp.ray(e);
    const s = new THREE.Vector3(...r.line[0]).sub(ray.origin).dot(ray.direction);
    return ray.origin.addScaledVector(ray.direction, s);
  }

  previewRef(at: RefPlane | null, hide = false): void {
    this.refGhost = at && { id: at.id, hide, at };
    this.host.vp.requestRender();
  }

  private moveRef(e: PointerEvent): void {
    const d = this.refDrag!;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 3) return;
    d.moved = true;
    const p = this.onRef(e, d.r);
    const inc = this.host.snapIncrement();
    const [a, b] = d.r.line.map((q) => new THREE.Vector3(...q)) as [THREE.Vector3, THREE.Vector3];
    const out = (v: THREE.Vector3): Point3 => [roundTo(v.x, 0), roundTo(v.y, 0), roundTo(v.z, 0)];
    let line: readonly [Point3, Point3];
    if (d.part === 'rline') {
      // 면에 수직으로만 옮긴다 (면을 따라 미끄러지는 것은 같은 면)
      const n = new THREE.Vector3(...refPlaneNormal(d.r));
      const raw = p.clone().sub(d.grab).dot(n);
      const m = n.multiplyScalar(this.host.alignRef(d.r, raw, e) ?? roundTo(raw, inc));
      line = [out(a.add(m)), out(b.add(m))];
    } else {
      const fixed = d.part === 'ra' ? b : a;
      const moving = d.part === 'ra' ? a : b;
      const { right, up } = this.host.vp.axes();
      const v = p.sub(fixed);
      const raw = Math.atan2(v.dot(up), v.dot(right));
      let ang = raw;
      if (this.host.ortho() !== e.shiftKey) {
        const old = moving.clone().sub(fixed);
        const now = Math.atan2(old.dot(up), old.dot(right));
        const diff = (x: number) => Math.abs(Math.atan2(Math.sin(x - raw), Math.cos(x - raw)));
        const near = [Math.round(raw / (Math.PI / 4)) * (Math.PI / 4), now].sort((x, y) => diff(x) - diff(y))[0]!;
        if (diff(near) < ORTHO_TOL) ang = near;
      }
      const len = Math.max(MIN_DEPTH, roundTo(v.length() * Math.cos(raw - ang), inc));
      const at = this.host.snapPoint(e);
      const s = at && new THREE.Vector3(...at).sub(fixed);
      const q = out(s && Math.hypot(s.dot(right), s.dot(up)) >= MIN_DEPTH ? fixed.clone().addScaledVector(right, s.dot(right)).addScaledVector(up, s.dot(up)) : fixed.clone().addScaledVector(right, len * Math.cos(ang)).addScaledVector(up, len * Math.sin(ang)));
      line = d.part === 'ra' ? [q, d.r.line[1]] : [d.r.line[0], q];
    }
    this.refDraft = { id: d.r.id, line };
    this.host.vp.requestRender();
  }

  private move(e: PointerEvent): void {
    if (this.refDrag) return this.moveRef(e);
    if (this.camDrag) return this.moveCamera(e);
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
    if (this.camDrag) {
      const { id, moved, part } = this.camDrag;
      const c = this.camDraft?.camera;
      this.camDrag = this.camDraft = null;
      if (moved && c) this.host.commitCamera(id, { ...(part !== 'ctgt' ? { eye: c.eye } : {}), ...(part !== 'ceye' ? { target: c.target } : {}) });
      return this.host.vp.requestRender();
    }
    if (this.refDrag) {
      const { r, moved } = this.refDrag;
      const line = this.refDraft?.line;
      this.refDrag = this.refDraft = null;
      if (moved && line) this.host.commitRef(r.id, [line[0], line[1]]);
      return this.host.vp.requestRender();
    }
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
    for (const v of this.host.cameras()) parts.push(this.camera(v.id, v.name, this.camDraft?.id === v.id ? this.camDraft.camera : v.camera, v.id === sel));
    this.refSegs = [];
    const g = this.refGhost;
    if (g) parts.push(this.refPlane(g.at, true, false));
    for (const r of this.host.refPlanes()) if (!(g?.hide && g.id === r.id)) parts.push(this.refPlane(this.refDraft?.id === r.id ? { ...r, line: this.refDraft.line } : r, r.id === sel, r.id === this.refHover));
    const lv = this.host.levels();
    if (lv) parts.push(...this.levelLines(lv));
    const html = parts.join('');
    this.sync();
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
    out += `<text x="${n1(name.x)}" y="${n1(ny)}" text-anchor="${anchor}" fill="${c}" class="nm">${esc(shown(v.name))}</text>`;
    out += `<path d="M${pt(at(a, -20, 0))}L${pt(at(b, 20, 0))}" class="hit" ${tag('line')}><title>${esc(shown(v.name))} — ${t('notes.section')}</title></path>`;
    if (on) {
      for (const [p, part] of [[a, 'a'], [b, 'b']] as const) out += `<rect x="${n1(p.x - 5)}" y="${n1(p.y - 5)}" width="10" height="10" class="h" fill="#fff" stroke="${BLUE}" stroke-width="1.6" ${tag(part)}><title>${t('notes.end')}</title></rect>`;
      const m = at(a.clone().add(b).multiplyScalar(0.5), 0, -20);
      out += `<g class="h" ${tag('flip')}><title>${t('notes.flip')}</title><circle cx="${n1(m.x)}" cy="${n1(m.y)}" r="10" fill="#fff" stroke="${BLUE}" stroke-width="1.4"/><text x="${n1(m.x)}" y="${n1(m.y + 5)}" text-anchor="middle" fill="${BLUE}" class="fl">⇅</text></g>`;
    }
    return `${out}</g>`;
  }

  private camera(id: GlobalId, name: string, cam: ViewCamera, on: boolean): string {
    const s = (x: number, y: number) => {
      const q = this.host.vp.toScreen(x, y, 0);
      return new THREE.Vector2(q.x, q.y);
    };
    const [ex, ey] = cam.eye;
    const [tx, ty] = cam.target;
    const [e, g] = [s(ex, ey), s(tx, ty)];
    // 곧장 내려다보는 카메라는 방향이 없다: 위쪽을 보는 것으로 그린다
    const u = g.clone().sub(e);
    if (u.length() < 1) u.set(0, -1);
    u.normalize();
    const n = new THREE.Vector2(-u.y, u.x);
    const at = (x: number, y: number) => e.clone().addScaledVector(u, x).addScaledVector(n, y);
    const pt = (p: THREE.Vector2) => `${n1(p.x)} ${n1(p.y)}`;
    const c = on ? BLUE : INK;
    const tag = (part: string) => `data-id="${id}" data-part="${part}"`;
    let out = `<g data-testid="camera-${esc(name)}" class="${on ? 'on' : ''}">`;
    if (on) {
      const k = 18 / cam.lens;
      const [dx, dy] = [tx - ex, ty - ey];
      out += `<path d="M${pt(e)}L${pt(s(tx - dy * k, ty + dx * k))}L${pt(s(tx + dy * k, ty - dx * k))}z" fill="rgba(31,111,209,.07)" stroke="${BLUE}" stroke-width="1"/>`;
      out += `<path d="M${pt(e)}L${pt(g)}" stroke="${BLUE}" stroke-width="1" stroke-dasharray="5 4"/>`;
    }
    out += `<path d="M${pt(at(-9, -7))}L${pt(at(5, -7))}L${pt(at(5, 7))}L${pt(at(-9, 7))}zM${pt(at(5, 0))}L${pt(at(14, -7))}L${pt(at(14, 7))}z" fill="#fff" stroke="${c}" stroke-width="1.6" stroke-linejoin="round"/>`;
    const label = at(-20, 0);
    out += `<text x="${n1(label.x)}" y="${n1(label.y + 4)}" text-anchor="${u.x > 0.3 ? 'end' : u.x < -0.3 ? 'start' : 'middle'}" fill="${c}" class="nm">${esc(name)}</text>`;
    out += `<path d="M${pt(at(-9, 0))}L${pt(at(14, 0))}" class="hit" ${tag('cline')}><title>${esc(name)} — ${t('notes.camera')}</title></path>`;
    if (on) {
      out += `<circle cx="${n1(e.x)}" cy="${n1(e.y)}" r="5" class="h" fill="#fff" stroke="${BLUE}" stroke-width="1.6" ${tag('ceye')}><title>${t('notes.eye')}</title></circle>`;
      out += `<circle cx="${n1(g.x)}" cy="${n1(g.y)}" r="6" class="h" fill="#fff" stroke="${BLUE}" stroke-width="1.6" ${tag('ctgt')}><title>${t('notes.target')}</title></circle>`;
    }
    return `${out}</g>`;
  }

  private refPlane(r: RefPlane, on: boolean, hover: boolean): string {
    const { vp } = this.host;
    const f = vp.camera.getWorldDirection(new THREE.Vector3());
    const n = refPlaneNormal(r);
    const [t0, t1] = this.host.refExtent(r);
    const at = (p: Vec3, t: number) => {
      const q = vp.toScreen(p[0] + r.dir[0] * t, p[1] + r.dir[1] * t, p[2] + r.dir[2] * t);
      return new THREE.Vector2(q.x, q.y);
    };
    const [a, b] = r.line;
    const quad = [at(a, t0), at(b, t0), at(b, t1), at(a, t1)];
    const c = on || hover ? BLUE : REF;
    const pt = (p: THREE.Vector2) => `${n1(p.x)} ${n1(p.y)}`;
    const tag = (part: string) => `data-id="${r.id}" data-part="${part}"`;
    const w = on || hover ? 2 : 1.3;
    let out = `<g data-testid="ref-${esc(r.name)}" class="${on ? 'on' : ''}">`;
    if (Math.abs(f.x * n[0] + f.y * n[1] + f.z * n[2]) > 2e-3) {
      // 옆에서 본 것이 아니면 네모 (고르는 중이거나 고른 것만)
      if (!on && !hover && !this.host.showAllRefs()) return '';
      quad.forEach((p, i) => this.refSegs.push({ r, a: p, b: quad[(i + 1) % 4]! }));
      const top = quad.reduce((x, p) => (p.y < x.y ? p : x));
      return `${out}<path d="M${quad.map(pt).join('L')}z" fill="${c}" fill-opacity=".07" stroke="${c}" stroke-width="${w}" stroke-dasharray="9 5"/><text x="${n1(top.x + 6)}" y="${n1(top.y - 5)}" fill="${c}" class="nm">${esc(shown(r.name))}</text></g>`;
    }
    // 화면에서 가장 먼 두 점을 잇는 선. 그은 뷰와 같은 방향이면 그은 선 그대로
    const same = Math.abs(f.x * r.dir[0] + f.y * r.dir[1] + f.z * r.dir[2]) > 1 - 1e-6;
    let [p, q] = [quad[0]!, quad[1]!];
    if (!same) for (const x of quad) for (const y of quad) if (x.distanceTo(y) > p.distanceTo(q)) [p, q] = [x, y];
    if (p.distanceTo(q) < 1) return '';
    this.refSegs.push({ r, a: p, b: q });
    // 이름은 오른쪽(세로선이면 위쪽) 끝에
    const [lo, hi] = q.x - p.x > 1 || (Math.abs(q.x - p.x) <= 1 && q.y < p.y) ? [p, q] : [q, p];
    const u = hi.clone().sub(lo).normalize();
    const vert = Math.abs(u.x) < 0.3;
    const e0 = hi.clone().addScaledVector(u, 14);
    out += `<path d="M${pt(lo.clone().addScaledVector(u, -14))}L${pt(e0)}" stroke="${c}" stroke-width="${w}" stroke-dasharray="9 5" fill="none"/>`;
    out += `<text x="${n1(e0.x + (vert ? 0 : 6))}" y="${n1(e0.y + (vert ? -6 : 4))}" text-anchor="${vert ? 'middle' : 'start'}" fill="${c}" class="nm">${esc(shown(r.name))}</text>`;
    out += `<path d="M${pt(lo)}L${pt(e0)}" class="hit" ${tag('rline')}><title>${esc(shown(r.name))} — ${t('notes.ref')}</title></path>`;
    if (on && same) for (const [s, part] of [[quad[0]!, 'ra'], [quad[1]!, 'rb']] as const) out += `<rect x="${n1(s.x - 5)}" y="${n1(s.y - 5)}" width="10" height="10" class="h" fill="#fff" stroke="${BLUE}" stroke-width="1.6" ${tag(part)}><title>${t('notes.refEnd')}</title></rect>`;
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
          `<text x="${n1(x + 4)}" y="${n1(y - 13)}" fill="${LEVEL}" class="nm">${esc(shown(l.name))}</text>` +
          `<g data-id="${l.id}" data-part="level" data-testid="level-z-note-${name}" class="lv"><title>${t('notes.level')}</title><rect x="${n1(x + 1)}" y="${n1(y - 7)}" width="66" height="16" rx="2"/><text x="${n1(x + 4)}" y="${n1(y + 5)}" fill="${LEVEL}">${text}</text></g></g>`,
      ];
    });
  }
}
