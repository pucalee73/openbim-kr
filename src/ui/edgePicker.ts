// 기존 모델의 3D 모서리 고르기 (레빗 스윕의 "경로 선택"). 여러 뷰에서 돌려 보며 고르고, 다 고르면 작업면과 선으로 바꾼다.
// 클릭 = 더하기/빼기, Tab = 같은 높이로 이어진 모서리 전체, Enter = 완료. 앞이 가려진 모서리는 고르지 않는다.
import * as THREE from 'three';
import { edgeChain, edgePolyline, type ModelEdge } from '../geometry/modelEdges';
import type { Vec3 } from '../geometry/workPlane';
import { t, tf } from '../i18n';
import { addFatSegments, addSegmentsHighlight, type HighlightKind } from './highlight';
import type { Viewport } from './viewport';

export interface EdgePickerHost {
  readonly vp: Viewport;
  toast(msg: string): void;
  edges(): ModelEdge[];
  /** 요소마다 나눠 둔 모서리 (모델이 크면 마우스가 지나는 요소의 것만 계산하게). 있으면 edges 대신 쓴다 */
  owners?(): { readonly box: THREE.Box3; edges(): ModelEdge[] }[];
  /** 선 숨기기로 쓸 때: 지금 숨겨 둔 선들. 다른 색으로 보이고, 겹친 것보다 먼저 골라진다 */
  hidden?(): readonly ModelEdge[];
  /** 선 숨기기로 쓸 때: 클릭한 선을 바로 넘긴다 (모아 두지 않음) */
  toggle?(edges: readonly ModelEdge[]): void;
  /** 마우스 근처의 링크 파일 모서리 (가려진 것은 빼고) */
  nearEdges?(): ModelEdge[];
  /** 모서리를 가리는 메시들 */
  occluders(): THREE.Mesh[];
  done(edges: readonly ModelEdge[]): void;
  cancel(): void;
  changed(): void;
}

const PICK_PX = 8;
const HIDDEN_COLOR = 0xc2287f;
interface Entry {
  readonly e: ModelEdge;
  readonly pts: Vec3[];
}
const entry = (e: ModelEdge): Entry => ({ e, pts: edgePolyline(e) });

export class EdgePicker {
  readonly op: 'pickEdges' | 'hideLines';
  readonly picked: ModelEdge[] = [];
  private hover: { e: ModelEdge; chain: boolean } | null = null;
  private readonly group = new THREE.Group();
  private readonly all: Entry[] = [];
  private owners: { box: THREE.Box3; load(): ModelEdge[]; list: Entry[] | null }[] = [];
  private hiddenNow: Entry[] = [];
  /** 한 번이라도 가까이 간 링크 모서리 (all에 더해 둠) */
  private readonly seen = new Set<string>();

  constructor(private readonly host: EdgePickerHost) {
    this.op = host.toggle ? 'hideLines' : 'pickEdges';
    if (!host.owners) for (const e of host.edges()) this.all.push(entry(e));
    host.vp.scene.add(this.group);
    this.sync();
  }

  get label(): string {
    return t(this.op === 'hideLines' ? 'op.hideLines' : 'op.pickEdges');
  }

  /** 모델이나 숨긴 선이 바뀌었다 (선 숨기기) */
  sync(): void {
    const { host } = this;
    if (host.owners) this.owners = host.owners().map((o) => ({ box: o.box, load: () => o.edges(), list: null }));
    this.hiddenNow = (host.hidden?.() ?? []).map(entry);
    this.hover = null;
    this.redraw();
  }

  /** 커서 근처를 지나는 요소들의 모서리 */
  private near(m: { x: number; y: number }): Entry[] {
    const { vp } = this.host;
    const c = new THREE.Vector3();
    const out = [...this.hiddenNow, ...this.all];
    for (const o of this.owners) {
      if (!vp.isPerspective) {
        let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i < 8; i++) {
          c.set(i & 1 ? o.box.max.x : o.box.min.x, i & 2 ? o.box.max.y : o.box.min.y, i & 4 ? o.box.max.z : o.box.min.z);
          const s = vp.toScreen(c.x, c.y, c.z);
          (x0 = Math.min(x0, s.x)), (x1 = Math.max(x1, s.x)), (y0 = Math.min(y0, s.y)), (y1 = Math.max(y1, s.y));
        }
        if (m.x < x0 - PICK_PX || m.x > x1 + PICK_PX || m.y < y0 - PICK_PX || m.y > y1 + PICK_PX) continue;
      }
      for (const x of (o.list ??= o.load().map(entry))) out.push(x);
    }
    return out;
  }
  get empty(): boolean {
    return !this.all.length && !this.owners.length && !this.host.nearEdges;
  }

  hint(): string {
    if (this.op === 'hideLines') return t(this.hover && this.isHidden(this.hover.e) ? 'hint.hideLines.back' : this.hover?.chain ? 'hint.hideLines.chain' : 'hint.hideLines');
    if (this.hover?.chain) return t('hint.pickEdges.chain');
    return this.picked.length ? tf('hint.pickEdges.more', { n: this.picked.length }) : t('hint.pickEdges');
  }

  dispose(): void {
    this.clear();
    this.host.vp.scene.remove(this.group);
    this.host.vp.requestRender();
  }

  isHidden(e: ModelEdge): boolean {
    return this.hiddenNow.some((x) => x.e === e);
  }

  /** 커서 아래의 보이는 모서리 */
  private at(ev: { clientX: number; clientY: number }): ModelEdge | null {
    const { vp } = this.host;
    for (const e of this.host.nearEdges?.() ?? []) {
      const k = `${e.owner}|${e.pts.join('|')}`;
      if (this.seen.has(k)) continue;
      this.seen.add(k);
      this.all.push({ e, pts: edgePolyline(e) });
    }
    const m = vp.local(ev);
    const fwd = vp.camera.getWorldDirection(new THREE.Vector3());
    const found: { e: ModelEdge; d: number; p: THREE.Vector3; depth: number }[] = [];
    for (const { e, pts } of this.near(m)) {
      let best: { d: number; p: THREE.Vector3 } | null = null;
      let a = vp.toScreen(...pts[0]!);
      for (let i = 1; i < pts.length; i++) {
        const b = vp.toScreen(...pts[i]!);
        const [vx, vy] = [b.x - a.x, b.y - a.y];
        const k = Math.min(1, Math.max(0, ((m.x - a.x) * vx + (m.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
        const d = Math.hypot(a.x + vx * k - m.x, a.y + vy * k - m.y);
        if (d < PICK_PX && d < (best?.d ?? Infinity)) best = { d, p: new THREE.Vector3(...pts[i - 1]!).lerp(new THREE.Vector3(...pts[i]!), k) };
        a = b;
      }
      if (best && vp.unclipped(best.p, 1)) found.push({ e, ...best, depth: best.p.dot(fwd) });
    }
    // 커서에 가까운 것(3 px 안은 같게 봄) → 앞에 있는 것 차례로, 가려지지 않은 첫 모서리
    const hid = (x: { e: ModelEdge }) => (this.isHidden(x.e) ? 0 : 1);
    found.sort((x, y) => hid(x) - hid(y) || (Math.abs(x.d - y.d) > 3 ? x.d - y.d : x.depth - y.depth));
    const r = vp.canvas.getBoundingClientRect();
    const tol = Math.max(1, vp.worldPerPixel() * 6);
    const meshes = this.host.occluders();
    for (const f of found) {
      const s = vp.toScreen(f.p.x, f.p.y, f.p.z);
      const hit = vp.intersect({ clientX: r.left + s.x, clientY: r.top + s.y }, meshes);
      if (!hit || hit.point.dot(fwd) > f.depth - tol) return f.e;
    }
    return null;
  }

  private targets(): ModelEdge[] {
    const h = this.hover;
    return !h ? [] : h.chain && !this.isHidden(h.e) ? edgeChain(h.e, this.loaded().map((x) => x.e)) : [h.e];
  }
  private loaded(): Entry[] {
    return [...this.all, ...this.owners.flatMap((o) => o.list ?? []), ...this.hiddenNow];
  }

  pointerMove(ev: PointerEvent): void {
    const e = this.at(ev);
    const chain = !!e && !!this.hover?.chain && this.targets().includes(e);
    if (e === (this.hover?.e ?? null) && chain === !!this.hover?.chain) return;
    this.hover = e ? { e, chain } : null;
    this.redraw();
    this.host.changed();
  }

  pointerDown(ev: PointerEvent): void {
    this.pointerMove(ev);
    const set = this.targets();
    if (!set.length) return;
    if (this.host.toggle) return this.host.toggle(set);
    const add = set.filter((e) => !this.picked.includes(e));
    if (!add.length) for (const e of set) this.picked.splice(this.picked.indexOf(e), 1);
    else this.picked.push(...add);
    this.redraw();
    this.host.changed();
  }

  /** 우클릭·Esc: 고른 것 비우기, 비어 있으면 그만두기 */
  cancelStep(): void {
    if (!this.picked.length) return this.host.cancel();
    this.picked.length = 0;
    this.redraw();
    this.host.changed();
  }

  finish(): void {
    if (this.host.toggle) this.host.cancel();
    else if (this.picked.length) this.host.done([...this.picked]);
    else this.host.toast(t('msg.pickEdgesNone'));
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey) return false;
    if (e.key === 'Escape') this.cancelStep();
    else if (e.key === 'Enter') this.finish();
    else if (e.key === 'Tab') {
      if (this.hover) this.hover = { ...this.hover, chain: !this.hover.chain };
      this.redraw();
      this.host.changed();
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

  redraw(): void {
    this.clear();
    const draw = (edges: readonly ModelEdge[], kind: HighlightKind) => {
      const pos: number[] = [];
      if (!edges.length) return;
      for (const { e, pts } of this.loaded()) if (edges.includes(e)) for (let i = 1; i < pts.length; i++) pos.push(...pts[i - 1]!, ...pts[i]!);
      if (pos.length) addSegmentsHighlight(this.group, pos, kind, this.host.vp);
    };
    const gone = this.hiddenNow.flatMap(({ pts }) => pts.slice(1).flatMap((p, i) => [...pts[i]!, ...p]));
    if (gone.length) addFatSegments(this.group, gone, HIDDEN_COLOR, 2, this.host.vp, 12, [...(this.host.vp.clipPlanes ?? [])], true);
    draw(this.picked, 'picked');
    draw(this.targets().filter((e) => !this.picked.includes(e)), 'hover');
    this.host.vp.requestRender();
  }
}
