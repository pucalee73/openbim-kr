// 줄눈 맞추기: 면의 줄눈을 클릭하고, 맞출 자리(모서리, 벽 끝, 창 옆)를 클릭한다. 움직이는 동안 줄눈이 바로 따라온다.
// 면의 가장자리에 맞추면 줄눈의 가운데가 아니라 벽돌의 끝이 거기에 닿는다.
import * as THREE from 'three';
import { planarFace, type PlanarFace } from '../geometry/planarFace';
import { nearestJoint, pitch, surfaceAxes, surfaceChart, type SurfaceArc, type SurfaceChart, type Uv } from '../geometry/surface';
import { dot3, type Vec3 } from '../geometry/workPlane';
import { t, tf } from '../i18n';
import type { GlobalId } from '../model/globalId';
import type { SurfaceAnchor, SurfacePattern } from '../model/types';
import { addSegmentsHighlight } from './highlight';
import type { Viewport } from './viewport';

export interface JointToolHost {
  readonly vp: Viewport;
  toast(msg: string): void;
  meshes(): THREE.Mesh[];
  /** 가리기만 하는 것 (링크 파일) */
  blockers(): THREE.Mesh[];
  /** 그 삼각형의 재료와 무늬. 무늬가 없으면 null */
  pattern(mesh: THREE.Mesh, tri: number): { readonly material: string; readonly surface: SurfacePattern } | null;
  anchors(id: GlobalId): readonly SurfaceAnchor[] | undefined;
  /** 휜 벽의 중심 */
  arc(mesh: THREE.Mesh): SurfaceArc | undefined;
  exactPoints(mesh: THREE.Mesh): Vec3[];
  onArc(mesh: THREE.Mesh, p: Vec3, n: Vec3): boolean;
  /** 저장하지 않고 화면에만. null이면 되돌림 */
  preview(ids: readonly GlobalId[], anchor: SurfaceAnchor | null): void;
  apply(ids: readonly GlobalId[], normal: Vec3 | null, at: Vec3 | null): void;
  cancel(): void;
  changed(): void;
}

type Axis = 'u' | 'v' | 'both';
interface Face {
  readonly id: GlobalId;
  readonly mesh: THREE.Mesh;
  readonly material: string;
  readonly surface: SurfacePattern;
  readonly chart: SurfaceChart;
  /** 평평한 면: 바깥 방향과 그쪽으로의 거리 */
  readonly normal: Vec3;
  readonly d: number;
  /** 휜 벽의 둥근 면 */
  readonly round?: { readonly arc: SurfaceArc; readonly r: number; readonly side: 1 | -1 };
  /** 테두리 (u0, v0, u1, v1) */
  readonly border: readonly number[];
  readonly box: readonly [number, number, number, number];
  has(tri: number): boolean;
}

const MISS = { none: 'hint.joints.none', curved: 'hint.joints.curved', fit: 'hint.joints.fit' } as const;
const PICK_PX = 12;
/** 이만큼(mm) 안에서 이어지면 한 벽면으로 본다 */
const TOUCH = 30;

export class JointTool {
  readonly op = 'joints' as const;
  /** 같은 평면에 이어진 같은 재료의 면을 함께 */
  together = true;
  private readonly group = new THREE.Group();
  private hover: { face: Face; axis: Axis; at: Uv } | null = null;
  private miss: keyof typeof MISS | null = null;
  private from: { faces: Face[]; axis: Axis; joint: Uv; origin: Uv } | null = null;
  private target: { at: Uv; snapped: boolean } | null = null;
  private forced: Axis | null = null;
  private last: { clientX: number; clientY: number } | null = null;
  private readonly found = new Map<THREE.Mesh, { at: THREE.BufferGeometry; faces: Face[] }>();

  constructor(private readonly host: JointToolHost) {
    host.vp.scene.add(this.group);
  }

  get label(): string {
    return t('op.joints');
  }
  get busy(): boolean {
    return !!this.from;
  }

  hint(): string {
    if (!this.from) return t(this.miss ? MISS[this.miss] : 'hint.joints');
    const m = this.shift();
    return tf('hint.joints.to', { n: m ? [m[0], m[1]].map((x) => Math.round(x)).join(', ') : '0, 0' });
  }

  dispose(): void {
    this.back();
    this.clear();
    this.host.vp.scene.remove(this.group);
    this.host.vp.requestRender();
  }

  /** 모델이 바뀌었다 */
  sync(): void {
    if (this.from) this.back();
    this.found.clear();
    this.hover = null;
    this.redraw();
  }

  // ── 면 ──
  /** 옮길 수 있는 줄눈만 남긴 무늬: 등분한 쪽은 저절로 나뉘므로 옮기지 않는다 */
  private pattern(mesh: THREE.Mesh, tri: number): { material: string; surface: SurfacePattern } | null {
    const p = this.host.pattern(mesh, tri);
    const fit = p?.surface.fit;
    return p && { material: p.material, surface: { ...p.surface, ...(fit && fit !== 'height' ? { width: 0 } : {}), ...(fit && fit !== 'width' ? { height: 0 } : {}) } };
  }
  /** 메시에서 그 삼각형이 든 면. 무늬가 없거나 둥글면 null */
  private faceAt(mesh: THREE.Mesh, tri: number): Face | null {
    let c = this.found.get(mesh);
    if (!c || c.at !== mesh.geometry) this.found.set(mesh, (c = { at: mesh.geometry, faces: [] }));
    const known = c.faces.find((f) => f.has(tri));
    if (known) return known;
    const p = this.pattern(mesh, tri);
    if (!p) return null;
    const g = mesh.geometry;
    const round = this.roundFace(mesh, tri, p);
    if (round) {
      c.faces.push(round);
      return round;
    }
    const f: PlanarFace | null = planarFace({ pos: g.getAttribute('position').array, index: g.getIndex()?.array ?? null, normals: g.getAttribute('normal')?.array ?? null, offset: [mesh.position.x, mesh.position.y, mesh.position.z] }, tri, this.host.exactPoints(mesh));
    if (!f || !f.pts.length || this.host.onArc(mesh, f.pts[0]!, f.normal)) return null;
    const chart = surfaceChart(f.normal, f.pts[0]!);
    const border: number[] = [];
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < f.border.length; i += 3) {
      const q: Vec3 = [f.border[i]!, f.border[i + 1]!, f.border[i + 2]!];
      const [a, b] = chart.uv(q);
      border.push(a, b);
      box[0] = Math.min(box[0], a);
      box[1] = Math.min(box[1], b);
      box[2] = Math.max(box[2], a);
      box[3] = Math.max(box[3], b);
    }
    const face: Face = { id: mesh.userData.id as GlobalId, mesh, ...p, chart, normal: f.normal, d: dot3(f.pts[0]!, f.normal), border, box, has: f.has };
    c.faces.push(face);
    return face;
  }

  /** 휜 벽의 둥근 면: 짧은 평면들을 한 면으로 모아 편다. 둥근 면이 아니면 null */
  private roundFace(mesh: THREE.Mesh, tri: number, p: { material: string; surface: SurfacePattern }): Face | null {
    const arc = this.host.arc(mesh);
    if (!arc) return null;
    const g = mesh.geometry;
    const [pos, nor, idx] = [g.getAttribute('position').array, g.getAttribute('normal').array, g.getIndex()?.array];
    const at = (k: number, e: number) => (idx ? idx[k * 3 + e]! : k * 3 + e) * 3;
    const point = (i: number): Vec3 => [pos[i]!, pos[i + 1]!, pos[i + 2]! + mesh.position.z];
    const normal = (i: number): Vec3 => [nor[i]!, nor[i + 1]!, nor[i + 2]!];
    const first = at(tri, 0);
    const chart = surfaceChart(normal(first), point(first), arc);
    if (!chart.side) return null;
    const far = (q: Vec3) => Math.hypot(q[0] - arc.c[0], q[1] - arc.c[1]);
    const r = far(point(first));
    const set = new Set<number>();
    const edges = new Map<string, { n: number; a: Uv; b: Uv }>();
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let k = 0; k < (idx?.length ?? pos.length / 3) / 3; k++) {
      const q = [0, 1, 2].map((e) => point(at(k, e)));
      if (q.some((x) => Math.abs(far(x) - r) > 0.5) || surfaceChart(normal(at(k, 0)), q[0]!, arc).side !== chart.side || this.host.pattern(mesh, k)?.material !== p.material) continue;
      set.add(k);
      const uv = q.map((x) => chart.uv(x));
      uv.forEach(([a, b], e) => {
        (box[0] = Math.min(box[0], a)), (box[1] = Math.min(box[1], b)), (box[2] = Math.max(box[2], a)), (box[3] = Math.max(box[3], b));
        const w = uv[(e + 1) % 3]!;
        const [x, y] = [[a, b], w].map((z) => z.map((t) => Math.round(t * 20)).join(','));
        const key = x! < y! ? `${x}|${y}` : `${y}|${x}`;
        const old = edges.get(key);
        if (old) old.n++;
        else edges.set(key, { n: 1, a: [a, b], b: w });
      });
    }
    const border = [...edges.values()].filter((e) => e.n === 1).flatMap((e) => [...e.a, ...e.b]);
    return { id: mesh.userData.id as GlobalId, mesh, ...p, chart, normal: [0, 0, 0], d: 0, round: { arc, r, side: chart.side }, border, box, has: (k) => set.has(k) };
  }

  /** 같은 평면(휜 벽이면 같은 원통)에서 이어진, 같은 재료의 면들 */
  private joined(first: Face): Face[] {
    if (!this.together) return [first, ...this.coplanar(first).filter((f) => f.id === first.id && f !== first)];
    const rest = this.coplanar(first).filter((f) => f !== first);
    const out = [first];
    for (let i = 0; i < out.length; i++) {
      const a = out[i]!.box;
      for (let k = rest.length - 1; k >= 0; k--) {
        const b = rest[k]!.box;
        if (a[0] <= b[2] + TOUCH && a[2] >= b[0] - TOUCH && a[1] <= b[3] + TOUCH && a[3] >= b[1] - TOUCH) out.push(...rest.splice(k, 1));
      }
    }
    return out;
  }
  private coplanar(f: Face): Face[] {
    const out: Face[] = [];
    if (f.round) {
      const { arc, r, side } = f.round;
      for (const mesh of this.host.meshes()) {
        const own = this.host.arc(mesh);
        if (!own || Math.hypot(own.c[0] - arc.c[0], own.c[1] - arc.c[1]) > 0.5) continue;
        const n = (mesh.geometry.getIndex()?.count ?? mesh.geometry.getAttribute('position')?.count ?? 0) / 3;
        for (let k = 0; k < n; k++) {
          const x = this.host.pattern(mesh, k)?.material === f.material ? this.faceAt(mesh, k) : null;
          if (x?.round && x.round.side === side && Math.abs(x.round.r - r) < 0.5 && !out.includes(x)) out.push(x);
        }
      }
      return out;
    }
    for (const mesh of this.host.meshes()) {
      const g = mesh.geometry;
      const [pos, nor, idx] = [g.getAttribute('position')?.array, g.getAttribute('normal')?.array, g.getIndex()?.array];
      if (!pos || !nor) continue;
      const n = (idx?.length ?? pos.length / 3) / 3;
      for (let k = 0; k < n; k++) {
        const i = (idx ? idx[k * 3]! : k * 3) * 3;
        if (nor[i]! * f.normal[0] + nor[i + 1]! * f.normal[1] + nor[i + 2]! * f.normal[2] < 0.99999) continue;
        if (Math.abs(pos[i]! * f.normal[0] + pos[i + 1]! * f.normal[1] + (pos[i + 2]! + mesh.position.z) * f.normal[2] - f.d) > 0.5) continue;
        const x = this.faceAt(mesh, k);
        if (x && x.material === f.material && !out.includes(x)) out.push(x);
      }
    }
    return out;
  }

  private point(f: Face, at: Uv): Vec3 {
    if (f.round) {
      const { arc, r, side } = f.round;
      const a = (at[0] / r) * side;
      return [arc.c[0] + r * Math.cos(a), arc.c[1] + r * Math.sin(a), at[1]];
    }
    const { u, v } = surfaceAxes(f.normal);
    return [0, 1, 2].map((k) => u[k]! * at[0] + v[k]! * at[1] + f.normal[k]! * f.d) as unknown as Vec3;
  }
  private screen(f: Face, at: Uv): { x: number; y: number } {
    return this.host.vp.toScreen(...this.point(f, at));
  }
  private origin(f: Face): Uv {
    return f.chart.origin(f.surface, this.host.anchors(f.id));
  }
  /** 커서의 광선이 면(의 연장)과 만나는 자리 */
  private onPlane(ev: { clientX: number; clientY: number }, f: Face): Uv | null {
    if (f.round) {
      // 원통과 만나는 두 자리 가운데 이쪽을 보는 면
      const { origin: o, direction: d } = this.host.vp.ray(ev);
      const { arc, r, side } = f.round;
      const [x, y] = [o.x - arc.c[0], o.y - arc.c[1]];
      const [A, B, C] = [d.x * d.x + d.y * d.y, x * d.x + y * d.y, x * x + y * y - r * r];
      const q = B * B - A * C;
      if (A < 1e-9 || q < 0) return null;
      const t = (-B - side * Math.sqrt(q)) / A;
      return f.chart.uv([o.x + d.x * t, o.y + d.y * t, o.z + d.z * t]);
    }
    const hit = this.host.vp.ray(ev).intersectPlane(new THREE.Plane(new THREE.Vector3(...f.normal), -f.d), new THREE.Vector3());
    if (!hit) return null;
    return f.chart.uv([hit.x, hit.y, hit.z]);
  }

  // ── 고르기 ──
  pointerMove(ev: { clientX: number; clientY: number }): void {
    this.last = { clientX: ev.clientX, clientY: ev.clientY };
    if (this.from) this.moveTo(ev);
    else this.find(ev);
    this.redraw();
    this.host.changed();
  }

  private find(ev: { clientX: number; clientY: number }): void {
    this.hover = this.miss = null;
    const hit = this.host.vp.intersect(ev, [...this.host.meshes(), ...this.host.blockers()]);
    if (!hit) return;
    const mesh = hit.object as THREE.Mesh;
    const tri = hit.faceIndex ?? -1;
    const p = mesh.userData.id ? this.pattern(mesh, tri) : null;
    if (p && !p.surface.width && !p.surface.height) return void (this.miss = 'fit');
    const face = p && this.faceAt(mesh, tri);
    if (!face) return void (this.miss = p ? 'curved' : 'none');
    const at = face.chart.uv([hit.point.x, hit.point.y, hit.point.z]);
    const j = nearestJoint(face.surface, this.origin(face), at);
    const m = this.screen(face, at);
    const px = (q: Uv) => {
      const s = this.screen(face, q);
      return Math.hypot(s.x - m.x, s.y - m.y);
    };
    const [du, dv] = [j.u === null ? Infinity : px([j.u, at[1]]), j.v === null ? Infinity : px([at[0], j.v])];
    const [pu, pv] = pitch(face.surface);
    // 둘 다 가까우면 만나는 자리. 멀리서 보아 촘촘할 때는 가까운 것 하나만
    const close = (d: number, step: Uv) => d < Math.min(PICK_PX, px([at[0] + step[0], at[1] + step[1]]) / 5);
    const both = j.u !== null && j.v !== null;
    const axis: Axis = both && (this.forced === 'both' || (!this.forced && close(du, [pu, 0]) && close(dv, [0, pv]))) ? 'both' : both && this.forced && this.forced !== 'both' ? this.forced : du < dv ? 'u' : 'v';
    this.hover = { face, axis, at: [axis === 'v' ? at[0] : j.u!, axis === 'u' ? at[1] : j.v!] };
  }

  private moveTo(ev: { clientX: number; clientY: number }): void {
    const from = this.from!;
    const first = from.faces[0]!;
    const free = this.onPlane(ev, first);
    if (!free) return;
    const r = this.host.vp.canvas.getBoundingClientRect();
    const m = { x: ev.clientX - r.left, y: ev.clientY - r.top };
    // 이 벽면의 테두리와, 커서 밑에 있는 다른 것의 모서리
    let best: { d: number; at: Uv } | null = null;
    const take = (at: Uv, px: number, gain: number) => {
      const s = this.screen(first, at);
      const d = Math.hypot(s.x - m.x, s.y - m.y);
      if (d < px && d - gain < (best?.d ?? Infinity)) best = { d: d - gain, at };
    };
    for (const f of from.faces) {
      const b = f.border;
      for (let i = 0; i < b.length; i += 4) {
        const [p, q]: [Uv, Uv] = [[b[i]!, b[i + 1]!], [b[i + 2]!, b[i + 3]!]];
        take(p, PICK_PX, 100);
        take(q, PICK_PX, 100);
        const [x, y] = [q[0] - p[0], q[1] - p[1]];
        const k = Math.min(1, Math.max(0, ((free[0] - p[0]) * x + (free[1] - p[1]) * y) / (x * x + y * y || 1)));
        take([p[0] + x * k, p[1] + y * k], PICK_PX, 0);
      }
    }
    const hit = this.host.vp.intersect(ev, this.host.meshes());
    if (hit) {
      for (const p of this.host.exactPoints(hit.object as THREE.Mesh)) take(first.chart.uv(p), PICK_PX, 90);
    }
    this.target = { at: (best as { at: Uv } | null)?.at ?? free, snapped: !!best };
    this.host.preview(this.ids(), this.anchor());
  }

  private ids(): GlobalId[] {
    return [...new Set(this.from?.faces.map((f) => f.id) ?? [])];
  }

  /** 그 점이 면들의 안쪽인가 */
  private inside(at: Uv): boolean {
    return this.from!.faces.some(({ border: b }) => {
      let odd = false;
      for (let i = 0; i < b.length; i += 4) {
        const [x0, y0, x1, y1] = [b[i]!, b[i + 1]!, b[i + 2]!, b[i + 3]!];
        if (y0 > at[1] !== y1 > at[1] && at[0] < x0 + ((at[1] - y0) / (y1 - y0)) * (x1 - x0)) odd = !odd;
      }
      return odd;
    });
  }

  /** 줄눈이 움직이는 거리 (u, v) */
  private shift(): Uv | null {
    const { from, target } = this;
    if (!from || !target) return null;
    const { joint } = from.faces[0]!.surface;
    const [u, v] = target.at;
    let [eu, ev] = [0, 0];
    if (target.snapped) {
      // 가장자리면 줄눈은 면의 바깥에: 벽돌이 거기서 시작하거나 끝난다
      const e = 2;
      const [a, b, c, d] = [this.inside([u - e, v - e]), this.inside([u + e, v - e]), this.inside([u - e, v + e]), this.inside([u + e, v + e])];
      const side = (low: boolean, high: boolean) => (low === high ? 0 : high ? -joint / 2 : joint / 2);
      eu = side(a || c, b || d);
      ev = side(a || b, c || d);
      // 창의 모서리처럼 셋이 안쪽인 자리: 빈 쪽으로
      if ([a, b, c, d].filter(Boolean).length === 3) [eu, ev] = [!a || !c ? joint / 2 * -1 : joint / 2, !a || !b ? -joint / 2 : joint / 2];
    }
    return [from.axis === 'v' ? 0 : u + eu - from.joint[0], from.axis === 'u' ? 0 : v + ev - from.joint[1]];
  }

  private anchor(): SurfaceAnchor | null {
    const m = this.shift();
    const f = this.from!.faces[0]!;
    if (!m) return null;
    let [u, v] = [this.from!.origin[0] + m[0], this.from!.origin[1] + m[1]];
    if (!f.round) return { normal: f.normal, at: this.point(f, [u, v]) };
    // 휜 벽: 각도가 한 바퀴를 넘지 않게 벽 가운데 가까이로 (간격의 배수만큼 옮긴다)
    const { arc, r, side } = f.round;
    const [pu, pv] = pitch(f.surface);
    if (pv && pu && f.surface.shift) {
      const rows = Math.round((this.from!.joint[1] - v) / pv);
      (v += rows * pv), (u += rows * f.surface.shift * pu);
    }
    const middle = (f.box[0] + f.box[2]) / 2;
    u = pu ? u + Math.round((middle - u) / pu) * pu : middle;
    const at = this.point(f, [u, v]);
    return { normal: [((at[0] - arc.c[0]) / r) * side, ((at[1] - arc.c[1]) / r) * side, 0], at };
  }

  pointerDown(ev: { clientX: number; clientY: number }): void {
    this.pointerMove(ev);
    if (!this.from) {
      if (!this.hover) return this.host.toast(t(MISS[this.miss ?? 'none']));
      const { face, axis, at } = this.hover;
      const origin = this.origin(face);
      this.from = { faces: this.joined(face), axis, joint: at, origin };
      this.target = null;
      this.hover = null;
    } else {
      const a = this.anchor();
      const ids = this.ids();
      if (!a) return;
      this.back();
      this.host.apply(ids, a.normal as Vec3, a.at as Vec3);
    }
    this.redraw();
    this.host.changed();
  }

  /** 고른 면을 처음 자리로 */
  reset(): void {
    const f = this.from?.faces[0];
    if (!f) return;
    const ids = this.ids();
    this.back();
    this.host.apply(ids, f.round ? null : f.normal, null);
  }

  setTogether(on: boolean): void {
    this.together = on;
    if (!this.from) return;
    this.host.preview(this.ids(), null);
    this.from = { ...this.from, faces: this.joined(this.from.faces[0]!) };
    if (this.target) this.host.preview(this.ids(), this.anchor());
    this.redraw();
  }

  private back(): void {
    if (this.from) this.host.preview(this.ids(), null);
    this.from = this.target = this.forced = null;
  }

  cancelStep(): void {
    if (!this.from) return this.host.cancel();
    this.back();
    this.redraw();
    this.host.changed();
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey) return false;
    if (e.key === 'Escape') this.cancelStep();
    else if (e.key === 'Enter' && !this.from) this.host.cancel();
    else if (e.key === 'Tab' && !this.from) {
      const now = this.hover?.axis ?? 'v';
      this.forced = now === 'v' ? 'u' : now === 'u' ? 'both' : 'v';
      if (this.last) this.pointerMove(this.last);
    } else return false;
    return true;
  }

  private clear(): void {
    for (const c of this.group.children.slice()) {
      this.group.remove(c);
      const o = c as THREE.Mesh;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }

  /** 고른 줄눈: 가로는 벽면 끝까지, 세로는 한 단만큼 */
  redraw(): void {
    this.clear();
    const { from, hover } = this;
    const f = from?.faces[0] ?? hover?.face;
    if (f) {
      const m = this.shift() ?? [0, 0];
      const at: Uv = from ? [from.joint[0] + m[0], from.joint[1] + m[1]] : hover!.at;
      const axis = (from ?? hover)!.axis;
      const faces = from?.faces ?? [f];
      const [u0, u1] = [Math.min(...faces.map((x) => x.box[0])), Math.max(...faces.map((x) => x.box[2]))];
      const pv = pitch(f.surface)[1];
      const segs: Vec3[] = [];
      const parts = f.round ? Math.ceil((u1 - u0) / f.round.r / 0.05) : 1;
      if (axis !== 'u') for (let k = 0; k < parts; k++) segs.push(this.point(f, [u0 + ((u1 - u0) * k) / parts, at[1]]), this.point(f, [u0 + ((u1 - u0) * (k + 1)) / parts, at[1]]));
      if (axis !== 'v') {
        // 그 줄눈이 든 단
        const o = from ? ([from.origin[0] + m[0], from.origin[1] + m[1]] as const) : this.origin(f);
        const row = pv ? Math.floor((at[1] - o[1] + (axis === 'both' ? 1 : 0)) / pv) : 0;
        const [a, b] = pv ? [o[1] + row * pv, o[1] + (row + 1) * pv] : [Math.min(...faces.map((x) => x.box[1])), Math.max(...faces.map((x) => x.box[3]))];
        segs.push(this.point(f, [at[0], a]), this.point(f, [at[0], b]));
      }
      addSegmentsHighlight(this.group, segs.flatMap((p) => [...p]), from ? 'picked' : 'hover', this.host.vp);
      if (from && this.target?.snapped) {
        const s = 6 * this.host.vp.worldPerPixel();
        const [u, v] = this.target.at;
        addSegmentsHighlight(this.group, [[u - s, v - s], [u + s, v + s], [u - s, v + s], [u + s, v - s]].flatMap((p) => [...this.point(f, p as unknown as Uv)]), 'hover', this.host.vp);
      }
    }
    this.host.vp.requestRender();
  }
}
