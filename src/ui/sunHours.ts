// 일조시간 분석 (결정사항 2026-12-31 (4)): 점을 찍으면 그 자리에 해가 드는 시간을, 면을 클릭하면 칸마다의 시간을 색으로 보인다.
// - 가리는 것 = 지금 화면에 보이는 것 (숨긴 것과 유리는 빼고, 3D 링크는 넣고). 단면 상자로 잘라 낸 것은 넣는다.
// - 모델에 남기지 않는다. 모델이나 보이는 것이 바뀌면 저절로 다시 계산한다.
import * as THREE from 'three';
import type { PlanarFace } from '../geometry/planarFace';
import { solarSite } from '../geometry/sun';
import { DAY_FROM, DAY_TO, litMinutes, measured, ruleOf, spans, SUN_RULES, sunMinutes, type SunRule } from '../geometry/sunHours';
import { TriTree } from '../geometry/triTree';
import { cross3, dot3, type Vec3 } from '../geometry/workPlane';
import { t, tf, type TermKey } from '../i18n';
import type { Site } from '../model/types';
import { h } from './dom';
import { fmtS } from './format';
import { clock, readDay } from './sunPanel';
import type { Viewport } from './viewport';

export interface SunHit {
  readonly p: Vec3;
  /** 면이 바라보는 쪽 */
  readonly n: Vec3;
  /** 유리처럼 비치는 재료 */
  readonly clear: boolean;
  /** 그 평평한 면 전체. 곡면이면 null */
  face(): PlanarFace | null;
}
export interface SunHoursHost {
  readonly vp: Viewport;
  /** 보이는 것이 바뀌었는지 견줄 글 */
  signature(): string;
  /** 가리는 삼각형들 (꼭짓점 XYZ) */
  blockers(): Float64Array;
  hit(ev: PointerEvent): SunHit | null;
  site(): Site | undefined;
  toast(m: string): void;
  changed(): void;
}

/** 면에서 띄우는 거리 (mm): 자기 면에 가려지지 않게 */
const OFF = 2;
const MAX_CELLS = 6000;
const CELLS = [250, 500, 1000, 2000] as const;
/** 지도의 단계: 기준에 못 미치면 파랑, 넘으면 노랑에서 빨강 */
const COLORS = ['#26336b', '#3f5fa8', '#6d9bd1', '#a9cbe6', '#ffe08a', '#ffbf47', '#f58a2b', '#d94f1e'];
export const stepsOf = (r: SunRule): number[] => [0, 1, 2, 3].map((i) => (r.need * i) / 4).concat([0, 1, 2, 3].map((i) => r.need + ((r.to - r.from - r.need) * i) / 4));
const classOf = (r: SunRule, v: number): number => stepsOf(r).reduce((k, s, i) => (v >= s ? i : k), 0);
const add = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const hm = (min: number): string => `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')}`;

interface Pin {
  readonly no: number;
  readonly p: Vec3;
  readonly n: Vec3;
  lit: Uint8Array;
}
interface FaceMap {
  readonly no: number;
  readonly face: PlanarFace;
  readonly n: Vec3;
  mesh: THREE.Mesh | null;
  /** 면 안에 든 칸마다 기준별 시간 (분) */
  values: number[][];
  cell: number;
}

/** 면을 칸으로: 자리의 축과 칸의 수 */
function gridOf(f: PlanarFace, n: Vec3, cell: number) {
  const u: Vec3 = Math.abs(n[2]) > 0.99 ? [1, 0, 0] : ((x) => { const l = Math.hypot(...x); return [x[0] / l, x[1] / l, x[2] / l] as Vec3; })(cross3([0, 0, 1], n));
  const v = cross3(n, u);
  const at = Array.from({ length: f.tris.length / 3 }, (_, i): Vec3 => [f.tris[i * 3]!, f.tris[i * 3 + 1]!, f.tris[i * 3 + 2]!]);
  const [us, vs] = [at.map((p) => dot3(p, u)), at.map((p) => dot3(p, v))];
  const min = (a: number[]) => a.reduce((x, y) => Math.min(x, y), Infinity);
  const max = (a: number[]) => a.reduce((x, y) => Math.max(x, y), -Infinity);
  const [u0, v0, w, d] = [min(us), min(vs), max(us) - min(us), max(vs) - min(vs)];
  let c = cell;
  while ((w / c) * (d / c) > MAX_CELLS) c *= 2;
  const [nx, ny] = [Math.max(1, Math.ceil(w / c)), Math.max(1, Math.ceil(d / c))];
  // 칸의 가운데가 면 안에 있는가
  const inside = new Uint8Array(nx * ny);
  for (let k = 0; k < us.length; k += 3) {
    const [ax, ay, bx, by, cx, cy] = [us[k]!, vs[k]!, us[k + 1]!, vs[k + 1]!, us[k + 2]!, vs[k + 2]!];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-6) continue;
    const lo = (x: number, o: number) => Math.max(0, Math.floor((x - o) / c - 0.5));
    for (let j = lo(Math.min(ay, by, cy), v0); j < ny && v0 + (j + 0.5) * c <= Math.max(ay, by, cy); j++)
      for (let i = lo(Math.min(ax, bx, cx), u0); i < nx && u0 + (i + 0.5) * c <= Math.max(ax, bx, cx); i++) {
        const [px, py] = [u0 + (i + 0.5) * c, v0 + (j + 0.5) * c];
        const s = ((bx - ax) * (py - ay) - (by - ay) * (px - ax)) / area;
        const q = ((cx - bx) * (py - by) - (cy - by) * (px - bx)) / area;
        if (s >= 0 && q >= 0 && s + q <= 1) inside[j * nx + i] = 1;
      }
  }
  const base = add([0, 0, 0], n, dot3(at[0]!, n));
  return { u, v, u0, v0, nx, ny, c, inside, us, vs, at, center: (i: number, j: number): Vec3 => add(add(base, u, u0 + (i + 0.5) * c), v, v0 + (j + 0.5) * c) };
}

export class SunHours {
  private readonly svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private readonly group = new THREE.Group();
  private readonly tip = h('div', { class: 'sh-tip', 'data-testid': 'sh-tip', hidden: true });
  private readonly list = h('div', { class: 'sh-list', 'data-testid': 'sh-list' });
  private readonly warn = h('p', { class: 'sh-warn', 'data-testid': 'sh-warn' });
  private readonly dayText = h('input', { type: 'text', autocomplete: 'off', 'data-testid': 'sh-day' });
  private readonly basis = h('select', { 'data-testid': 'sh-basis' }, h('option', { value: 'solar', text: t('sunHours.solar') }), h('option', { value: 'clock', text: t('sunHours.clock') }));
  private readonly cellSel = h('select', { 'data-testid': 'sh-cell' }, ...CELLS.map((c) => h('option', { value: String(c), text: `${fmtS(c)} mm` })));
  private readonly chips = new Map<string, HTMLButtonElement>();
  private readonly mapRows: HTMLElement;
  private readonly legend = h('div', { class: 'sh-legend', 'data-testid': 'sh-legend' });
  private readonly note = h('p', { class: 'sh-note', 'data-testid': 'sh-note' });
  private readonly box: HTMLElement;
  private active = false;
  private mode: 'point' | 'face' = 'point';
  private metric: SunRule['id'] = 'run';
  private cell = 500;
  private day = { month: 12, day: 22 };
  private solar = true;
  private pins: Pin[] = [];
  private maps: FaceMap[] = [];
  private tree: TriTree | null = null;
  private sig = '';
  private suns: (Vec3 | null)[] = [];
  private job = 0;
  private hover = 0;
  /** 계산하는 중 (면의 지도) */
  private working = false;

  constructor(private readonly host: SunHoursHost, parent: HTMLElement) {
    const chip = (key: string, text: TermKey, f: () => void) => {
      const b = h('button', { class: 'part-chip', text: t(text), 'data-testid': `sh-${key}` });
      b.addEventListener('click', () => (b.blur(), f()));
      this.chips.set(key, b);
      return b;
    };
    const days = ([['winter', 12, 22], ['equinox', 3, 21], ['summer', 6, 21]] as const).map(([k, month, day]) => chip(k, `sun.day.${k}`, () => this.setDay({ month, day })));
    const row = (k: TermKey, ...x: HTMLElement[]) => h('div', { class: 'sh-row' }, h('span', { text: t(k) }), ...x);
    this.mapRows = h('div', {}, row('sunHours.metric', ...SUN_RULES.map((r) => chip(r.id, `sunHours.${r.id}`, () => ((this.metric = r.id), this.paintAll(), this.render())))), row('sunHours.cell', this.cellSel), this.legend);
    const head = h('div', { class: 'sh-head' }, h('b', { text: t('sunHours') }), h('button', { class: 'ibtn', text: '×', title: t('sunHours.close'), 'aria-label': t('sunHours.close'), 'data-testid': 'sh-close', onclick: () => this.toggle(false) }));
    const btn = (k: TermKey, id: string, f: () => void) => h('button', { class: 'pbtn', text: t(k), 'data-testid': id, onclick: f });
    this.box = h('div', { class: 'sh-box', 'data-testid': 'sh-box', hidden: true }, head,
      row('sun.day', ...days, this.dayText), row('sunHours.basis', this.basis), row('sunHours.mode', chip('point', 'sunHours.point', () => this.setMode('point')), chip('face', 'sunHours.face', () => this.setMode('face'))),
      this.mapRows, this.warn, this.list,
      h('div', { class: 'sh-foot' }, btn('sunHours.copy', 'sh-copy', () => void this.copy()), btn('sunHours.clear', 'sh-clear', () => this.clear())),
      this.note);
    this.writeNote();
    this.basis.addEventListener('change', () => ((this.solar = this.basis.value === 'solar'), this.basis.blur(), this.recalc()));
    this.cellSel.value = String(this.cell);
    this.cellSel.addEventListener('change', () => ((this.cell = Number(this.cellSel.value)), this.cellSel.blur(), this.recalc()));
    this.dayText.addEventListener('change', () => {
      const d = readDay(this.dayText.value);
      d ? this.setDay(d) : (this.dayText.value = `${this.day.month}/${this.day.day}`);
    });
    this.box.addEventListener('keydown', (e) => {
      const el = document.activeElement as HTMLElement | null;
      if (e.key === 'Escape' && el?.tagName === 'BUTTON') this.toggle(false);
      if (e.key === 'Enter' && el?.tagName === 'BUTTON') return; // 단추를 누르는 글쇠
      if (e.key === 'Enter' || e.key === 'Escape') el?.blur();
      e.stopPropagation();
    });
    this.svg.classList.add('sh-layer');
    parent.append(this.svg, this.tip, this.box);
    this.group.name = 'sunHours';
    this.group.visible = false;
    host.vp.scene.add(this.group);
    host.vp.onCamera(() => this.active && this.drawPins());
  }

  get on(): boolean {
    return this.active;
  }
  /** 시험용 */
  get state() {
    return { pins: this.pins.map((p) => ({ p: p.p, n: p.n, run: measured(p.lit, ruleOf('run')), sum: measured(p.lit, ruleOf('sum')) })), maps: this.maps.map((m) => ({ cells: m.values.length, cell: m.cell, values: m.values })), working: this.working, triangles: this.tree?.count ?? 0 };
  }

  toggle(on = !this.active): void {
    if (on === this.active) return;
    this.active = on;
    this.group.visible = on;
    this.box.hidden = !on;
    this.tip.hidden = true;
    if (on) {
      this.sig = '';
      this.sync();
      this.render();
    } else {
      this.job++;
      this.working = false;
      this.tree = null;
    }
    this.drawPins();
    this.host.vp.requestRender();
    this.host.changed();
  }

  clear(): void {
    this.job++;
    this.working = false;
    this.pins = [];
    for (const m of this.maps) this.dropMesh(m);
    this.maps = [];
    this.render();
    this.drawPins();
    this.host.vp.requestRender();
  }

  hint(): string {
    return t(this.mode === 'point' ? 'hint.sunHours.point' : 'hint.sunHours.face');
  }

  private writeNote(): void {
    this.note.replaceChildren(...SUN_RULES.map((r) => h('span', { title: `${t(`sunHours.basis.${r.id}`)} (${r.checked})`, text: tf(`sunHours.rule.${r.kind}`, { from: r.from / 60, to: r.to / 60, need: r.need / 60 }) })), h('span', { text: t('sunHours.note') }));
  }

  /** 화면의 언어를 바꿨다 */
  relabel(): void {
    this.tip.textContent = '';
    this.tip.hidden = true;
    this.writeNote();
    this.render();
  }

  private setMode(m: 'point' | 'face'): void {
    this.mode = m;
    this.render();
    this.host.changed();
  }

  private setDay(d: { month: number; day: number }): void {
    this.day = d;
    this.recalc();
  }

  private timer = 0;
  /** 모델·보이는 것·위치가 바뀌었으면 다시 계산한다 (화면을 새로 그릴 때마다 불린다) */
  sync(): void {
    if (!this.active) return;
    const sig = `${JSON.stringify(this.host.site())}|${this.host.signature()}`;
    if (sig === this.sig) return;
    this.sig = sig;
    this.tree = null;
    clearTimeout(this.timer);
    if (this.pins.length || this.maps.length) this.timer = window.setTimeout(() => this.active && this.recalc(), 150);
    this.renderWarn();
  }

  private ready(): TriTree {
    if (!this.tree) {
      this.tree = new TriTree(this.host.blockers());
      this.suns = [];
    }
    if (!this.suns.length) this.suns = sunMinutes(solarSite(this.host.site()), { ...this.day, solar: this.solar });
    return this.tree;
  }

  private recalc(): void {
    this.suns = [];
    const tree = this.ready();
    for (const p of this.pins) p.lit = litMinutes(tree, add(p.p, p.n, OFF), p.n, this.suns);
    this.render();
    this.drawPins();
    void this.fill(this.maps);
  }

  pointerMove(ev: PointerEvent): void {
    cancelAnimationFrame(this.hover);
    this.hover = requestAnimationFrame(() => {
      const x = this.active ? this.host.hit(ev) : null;
      this.tip.hidden = !x;
      if (!x) return;
      const lit = litMinutes(this.ready(), add(x.p, x.n, OFF), x.n, this.suns, 4);
      const m = this.host.vp.local(ev);
      this.tip.textContent = SUN_RULES.map((r) => `${t(`sunHours.${r.id}`)} ${hm(measured(lit, r))}`).join(' · ');
      this.tip.style.left = `${m.x + 14}px`;
      this.tip.style.top = `${m.y + 16}px`;
    });
  }

  pointerDown(ev: PointerEvent): void {
    const near = this.mode === 'point' ? this.pinAt(ev) : null;
    if (near) return this.remove(near);
    const x = this.host.hit(ev);
    if (!x) return this.host.toast(t('msg.sunHours.none'));
    const tree = this.ready();
    if (this.mode === 'point') {
      let p = x.p;
      const f = x.clear ? x.face() : null;
      if (f) {
        // 유리: 그 유리의 가운데로
        const b = new THREE.Box3();
        for (const q of f.pts) b.expandByPoint(new THREE.Vector3(...q));
        const c = b.getCenter(new THREE.Vector3());
        p = [c.x, c.y, c.z];
      }
      this.pins.push({ no: (this.pins.at(-1)?.no ?? 0) + 1, p, n: x.n, lit: litMinutes(tree, add(p, x.n, OFF), x.n, this.suns) });
      this.render();
      this.drawPins();
      return;
    }
    const old = this.maps.find((m) => Math.abs(dot3(m.n, x.n) - 1) < 1e-6 && this.covers(m, x.p));
    if (old) {
      this.dropMesh(old);
      this.maps = this.maps.filter((m) => m !== old);
      this.render();
      this.host.vp.requestRender();
      return;
    }
    const face = x.face();
    if (!face) return this.host.toast(t('msg.sunHours.curved'));
    const map: FaceMap = { no: (this.maps.at(-1)?.no ?? 0) + 1, face, n: x.n, mesh: null, values: [], cell: this.cell };
    this.maps.push(map);
    void this.fill(this.working ? this.maps : [map]);
  }

  private covers(m: FaceMap, p: Vec3): boolean {
    const r = new THREE.Raycaster(new THREE.Vector3(...add(p, m.n, 10)), new THREE.Vector3(-m.n[0], -m.n[1], -m.n[2]), 0, 20);
    return !!m.mesh && r.intersectObject(m.mesh).length > 0;
  }

  /** 면의 칸들을 조금씩 계산한다 (화면이 멈추지 않게) */
  private async fill(maps: readonly FaceMap[]): Promise<void> {
    const job = ++this.job;
    if (!maps.length) return;
    const tree = this.ready();
    const { suns } = this;
    this.working = true;
    this.render();
    for (const m of maps) {
      const g = gridOf(m.face, m.n, this.cell);
      const values: number[][] = [];
      const cells: (number[] | null)[] = [];
      let from = performance.now();
      for (let j = 0; j < g.ny; j++)
        for (let i = 0; i < g.nx; i++) {
          if (!g.inside[j * g.nx + i]) {
            cells.push(null);
            continue;
          }
          const lit = litMinutes(tree, add(g.center(i, j), m.n, OFF), m.n, suns, 6);
          const v = SUN_RULES.map((r) => measured(lit, r));
          cells.push(v);
          values.push(v);
          if (performance.now() - from > 25) {
            await new Promise((ok) => setTimeout(ok));
            if (job !== this.job) return;
            from = performance.now();
          }
        }
      m.values = values;
      m.cell = g.c;
      this.paint(m, g, cells);
      this.host.vp.requestRender();
    }
    this.working = false;
    this.render();
  }

  private dropMesh(m: FaceMap): void {
    if (!m.mesh) return;
    this.group.remove(m.mesh);
    m.mesh.geometry.dispose();
    const mat = m.mesh.material as THREE.MeshBasicMaterial;
    mat.map?.dispose();
    mat.dispose();
    m.mesh = null;
  }

  private paint(m: FaceMap, g: ReturnType<typeof gridOf>, cells: readonly (number[] | null)[]): void {
    this.dropMesh(m);
    // 가운데가 면 밖인 가장자리 칸은 이웃 칸의 값으로
    const full = cells.map((c, k) => {
      if (c) return c;
      const [x, y] = [k % g.nx, Math.floor(k / g.nx)];
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        const [i, j] = [x + dx, y + dy];
        const near = i >= 0 && j >= 0 && i < g.nx && j < g.ny ? cells[j * g.nx + i] : null;
        if (near) return near;
      }
      return null;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(g.at.flatMap((p) => add(p, m.n, 3)), 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.us.flatMap((x, i) => [(x - g.u0) / (g.nx * g.c), (g.vs[i]! - g.v0) / (g.ny * g.c)]), 2));
    const tex = new THREE.DataTexture(new Uint8Array(g.nx * g.ny * 4), g.nx, g.ny);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
    mesh.userData.cells = full;
    m.mesh = mesh;
    this.group.add(mesh);
    this.tint(m);
  }

  /** 고른 기준의 색으로 */
  private tint(m: FaceMap): void {
    if (!m.mesh) return;
    const r = ruleOf(this.metric);
    const k = SUN_RULES.indexOf(r);
    const tex = (m.mesh.material as THREE.MeshBasicMaterial).map as THREE.DataTexture;
    const data = tex.image.data as unknown as Uint8Array;
    (m.mesh.userData.cells as (number[] | null)[]).forEach((c, i) => {
      const rgb = c ? parseInt(COLORS[classOf(r, c[k]!)]!.slice(1), 16) : 0xb8bec4;
      data.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255], i * 4);
    });
    tex.needsUpdate = true;
  }
  private paintAll(): void {
    for (const m of this.maps) this.tint(m);
    this.host.vp.requestRender();
  }

  private pinAt(ev: PointerEvent): Pin | null {
    const m = this.host.vp.local(ev);
    return this.pins.find((p) => { const s = this.host.vp.toScreen(...p.p); return Math.hypot(s.x - m.x, s.y - m.y) < 10; }) ?? null;
  }

  private remove(p: Pin): void {
    this.pins = this.pins.filter((x) => x !== p);
    this.render();
    this.drawPins();
  }

  private grade(lit: Uint8Array): 'run' | 'sum' | 'none' {
    return SUN_RULES.find((r) => measured(lit, r) >= r.need)?.id ?? 'none';
  }

  private drawPins(): void {
    this.svg.innerHTML = !this.active ? '' : this.pins.map((p) => {
      const s = this.host.vp.toScreen(...p.p);
      return `<g class="sh-${this.grade(p.lit)}" transform="translate(${s.x.toFixed(1)} ${s.y.toFixed(1)})"><circle r="9"/><text y="4">${p.no}</text></g>`;
    }).join('');
  }

  private renderWarn(): void {
    const s = this.host.site();
    const lack = [...(s?.latitude === undefined ? [t('sunHours.noPlace')] : []), ...(s?.trueNorth === undefined ? [t('sunHours.noNorth')] : [])];
    this.warn.textContent = lack.length ? `${lack.join(' ')} ${t('sunHours.setSite')}` : '';
    this.warn.hidden = !lack.length;
  }

  private render(): void {
    if (!this.active) return;
    const { day } = this;
    const on = (k: string, v: boolean) => this.chips.get(k)!.classList.toggle('on', v);
    for (const [k, m, d] of [['winter', 12, 22], ['equinox', 3, 21], ['summer', 6, 21]] as const) on(k, day.month === m && day.day === d);
    on('point', this.mode === 'point');
    on('face', this.mode === 'face');
    for (const r of SUN_RULES) on(r.id, r.id === this.metric);
    this.dayText.value = `${day.month}/${day.day}`;
    this.mapRows.hidden = this.mode === 'point' && !this.maps.length;
    this.renderWarn();
    const r = ruleOf(this.metric);
    const steps = stepsOf(r);
    this.legend.replaceChildren(...COLORS.map((c, i) => h('span', { style: `background:${c}`, class: i < 4 ? 'dark' : '', text: hm(steps[i]!) })));
    const value = (v: number, x: SunRule) => h('span', { class: v >= x.need ? 'ok' : 'no', 'data-testid': `sh-${x.id}-value`, text: `${t(`sunHours.${x.id}`)} ${hm(v)} ${v >= x.need ? '✓' : '✗'}` });
    const pins = this.pins.map((p) =>
      h('div', { class: `sh-pin sh-${this.grade(p.lit)}`, 'data-testid': 'sh-pin' },
        h('div', {}, h('b', { text: String(p.no) }), ...SUN_RULES.map((x) => value(measured(p.lit, x), x)), h('button', { class: 'ibtn', text: '×', title: t('sunHours.remove'), 'aria-label': t('sunHours.remove'), onclick: () => this.remove(p) })),
        h('div', { class: 'sh-bar', title: spans(p.lit).map(([a, b]) => `${clock(a)}~${clock(b)}`).join(', ') || t('sunHours.never') },
          ...spans(p.lit).map(([a, b]) => h('i', { style: `left:${((a - DAY_FROM) / (DAY_TO - DAY_FROM)) * 100}%;width:${((b - a) / (DAY_TO - DAY_FROM)) * 100}%` })))));
    const maps = this.maps.map((m) =>
      h('div', { class: 'sh-map', 'data-testid': 'sh-map' }, h('b', { text: tf('sunHours.faceNo', { no: m.no }) }),
        h('span', { text: m.values.length ? SUN_RULES.map((x, k) => tf('sunHours.share', { name: t(`sunHours.${x.id}`), pct: Math.round((m.values.filter((v) => v[k]! >= x.need).length / m.values.length) * 100) })).join(' · ') + (m.cell === this.cell ? '' : ` · ${tf('sunHours.coarse', { cell: fmtS(m.cell) })}`) : t(this.working ? 'sunHours.working' : 'sunHours.small') })));
    this.list.replaceChildren(...pins, ...maps, ...(pins.length || maps.length ? [] : [h('p', { class: 'sh-empty', text: this.hint() })]));
  }

  /** 스프레드시트에 붙여 넣을 표 */
  table(): string {
    const s = solarSite(this.host.site());
    const head = [t('sunHours.col.no'), 'X', 'Y', 'Z', ...SUN_RULES.map((r) => tf('sunHours.col.min', { name: t(`sunHours.${r.id}`) })), t('sunHours.col.spans')];
    return [
      tf('sunHours.cond', { day: `${this.day.month}/${this.day.day}`, basis: t(this.solar ? 'sunHours.solar' : 'sunHours.clock'), lat: s.latitude, lon: s.longitude, north: s.trueNorth }),
      head.join('\t'),
      ...this.pins.map((p) => [p.no, ...p.p.map((v) => Math.round(v)), ...SUN_RULES.map((r) => measured(p.lit, r)), spans(p.lit).map(([a, b]) => `${clock(a)}~${clock(b)}`).join(', ')].join('\t')),
    ].join('\n');
  }

  private async copy(): Promise<void> {
    if (!this.pins.length) return this.host.toast(t('msg.sunHours.noPins'));
    try {
      await navigator.clipboard.writeText(this.table());
      this.host.toast(t('msg.sunHours.copied'));
    } catch {
      this.host.toast(t('msg.sunHours.copyFailed'));
    }
  }
}
