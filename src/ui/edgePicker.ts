// 기존 모델의 3D 모서리 고르기 (레빗 스윕의 "경로 선택"). 여러 뷰에서 돌려 보며 고르고, 다 고르면 작업면과 선으로 바꾼다.
// 클릭 = 더하기/빼기, Tab = 같은 높이로 이어진 모서리 전체, Enter = 완료. 앞이 가려진 모서리는 고르지 않는다.
import * as THREE from 'three';
import { edgeChain, edgePolyline, type ModelEdge } from '../geometry/modelEdges';
import type { Vec3 } from '../geometry/workPlane';
import { t, tf } from '../i18n';
import { addSegmentsHighlight, type HighlightKind } from './highlight';
import type { Viewport } from './viewport';

export interface EdgePickerHost {
  readonly vp: Viewport;
  toast(msg: string): void;
  edges(): ModelEdge[];
  /** 마우스 근처의 링크 파일 모서리 (가려진 것은 빼고) */
  nearEdges?(): ModelEdge[];
  /** 모서리를 가리는 메시들 */
  occluders(): THREE.Mesh[];
  done(edges: readonly ModelEdge[]): void;
  cancel(): void;
  changed(): void;
}

const PICK_PX = 8;

export class EdgePicker {
  readonly op = 'pickEdges' as const;
  readonly picked: ModelEdge[] = [];
  private hover: { e: ModelEdge; chain: boolean } | null = null;
  private readonly group = new THREE.Group();
  private readonly all: { e: ModelEdge; pts: Vec3[] }[];
  /** 한 번이라도 가까이 간 링크 모서리 (all에 더해 둠) */
  private readonly seen = new Set<string>();

  constructor(private readonly host: EdgePickerHost) {
    this.all = host.edges().map((e) => ({ e, pts: edgePolyline(e) }));
    host.vp.scene.add(this.group);
  }

  get label(): string {
    return t('op.pickEdges');
  }
  get empty(): boolean {
    return !this.all.length && !this.host.nearEdges;
  }

  hint(): string {
    if (this.hover?.chain) return t('hint.pickEdges.chain');
    return this.picked.length ? tf('hint.pickEdges.more', { n: this.picked.length }) : t('hint.pickEdges');
  }

  dispose(): void {
    this.clear();
    this.host.vp.scene.remove(this.group);
    this.host.vp.requestRender();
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
    for (const { e, pts } of this.all) {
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
    found.sort((x, y) => (Math.abs(x.d - y.d) > 3 ? x.d - y.d : x.depth - y.depth));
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
    return !h ? [] : h.chain ? edgeChain(h.e, this.all.map((x) => x.e)) : [h.e];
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
    if (this.picked.length) this.host.done([...this.picked]);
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
      for (const { e, pts } of this.all) if (edges.includes(e)) for (let i = 1; i < pts.length; i++) pos.push(...pts[i - 1]!, ...pts[i]!);
      if (pos.length) addSegmentsHighlight(this.group, pos, kind, this.host.vp);
    };
    draw(this.picked, 'picked');
    draw(this.targets().filter((e) => !this.picked.includes(e)), 'hover');
    this.host.vp.requestRender();
  }
}
