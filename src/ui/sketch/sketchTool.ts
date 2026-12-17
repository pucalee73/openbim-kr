// 스케치 모드 (익스트루전 작성·편집)
//
// 도구: 수정, 선, 직사각형, 호(시작·끝·통과점), 원, 정다각형, 간격띄우기, 모깎기.
// 입력: 마우스(끝점·호 중심 스냅, Ortho 각도 스냅, 정렬 스냅, 스냅 증분) + 숫자 입력(길이 · x,y · @dx,dy · 반지름).
// 상태는 SketchSession(모델 밖, 자체 실행 취소)에 두고, [완료] 때 명령 1회 (결정사항 2026-12-17).
import * as THREE from 'three';
import type { CommandExecutor } from '../../commands/executor';
import type { CommandResult } from '../../commands/types';
import { t, tf, type TermKey } from '../../i18n';
import {
  arcCenters,
  bulgeByRadius,
  circleLoop,
  deleteVertex,
  filletLoop,
  moveVertex,
  offsetLoop,
  polygonLoop,
  samePoint,
} from '../../geometry/sketch2d';
import type { GlobalId } from '../../model/globalId';
import {
  arcInfo,
  arcMid,
  arcPoints,
  bulgeOf,
  bulgeThrough,
  canCloseLoop,
  tessellateChain,
  tessellateLoop,
  withBulge,
  xy,
  type Loop,
  type LoopVertex,
} from '../../model/profile';
import type { Point2 } from '../../model/types';
import { SketchSession } from '../tools/sketchSession';
import { fmt, fmtS, roundTo } from '../format';
import { parseNumbers, type LabelSpec, type NumberInput, type Overlays } from '../overlays';
import type { Viewport } from '../viewport';
import { clearPending, closeChain, EMPTY_SKETCH, finishCommand, hasPending, type SketchState } from './sketchState';

export type SketchTool = 'modify' | 'line' | 'rect' | 'arc' | 'circle' | 'polygon' | 'offset' | 'fillet';
export const DRAW_TOOLS: readonly SketchTool[] = ['line', 'rect', 'arc', 'circle', 'polygon'];

export interface SketchHost {
  readonly vp: Viewport;
  readonly overlays: Overlays;
  readonly numInput: NumberInput;
  toast(msg: string): void;
  ortho(): boolean;
  snapIncrement(): number;
  /** 다른 요소의 꼭짓점·호 중심 (평면 좌표) */
  elementSnapPoints(): Point2[];
  /** 리본·속성창·힌트 다시 그리기 */
  changed(): void;
}

export interface SketchOptions {
  sides: number;
  offset: number;
  fillet: number;
}

export interface SketchSetup {
  readonly levelId: GlobalId;
  readonly levelName: string;
  readonly elevation: number;
  readonly typeId?: GlobalId;
  readonly tool: SketchTool;
  readonly height: number;
  readonly baseOffset: number;
  /** 스케치 편집이면 대상 요소와 그 프로파일 */
  readonly editing?: { readonly id: GlobalId; readonly name: string; readonly loop: Loop };
}

interface Preview {
  p: Point2;
  snap: boolean;
  guide: { a: Point2; ang: number } | null;
  align: Point2 | null;
}

const SK_COLOR = 0xc800c8;
const BLUE = 0x1f6fd1;
const ORANGE = 0xf08c00;
const ORTHO_TOL = (3 * Math.PI) / 180;

/** 스케치 안 단계 이름 (세션 실행 취소용) */
type StepKey = 'sketch.step.point' | 'sketch.step.cancelInput' | 'sketch.step.close' | 'sketch.step.loop' | 'sketch.step.vertex' | 'sketch.step.delete' | 'sketch.step.clear' | 'sketch.step.offset' | 'sketch.step.fillet' | 'sketch.step.arc';

const ERROR_TERMS: Record<string, TermKey> = {
  'sketch.noLoop': 'sketch.error.noLoop',
  'sketch.height': 'sketch.error.height',
  'sketch.editLoops': 'sketch.error.editLoops',
  'sketch.zeroArea': 'sketch.error.zeroArea',
  'sketch.selfIntersect': 'sketch.error.selfIntersect',
};

export class SketchController {
  readonly session: SketchSession<SketchState>;
  readonly group = new THREE.Group();
  tool: SketchTool;
  readonly options: SketchOptions;
  height: number;
  baseOffset: number;
  /** 수정 도구 선택: 루프 li, 꼭짓점 vi (null이면 루프 전체) */
  selection: { li: number; vi: number | null } | null = null;
  private hoverV: { li: number; vi: number } | null = null;
  private preview: Preview | null = null;
  /** 간격띄우기·모깎기 미리보기 */
  private toolPreview: { loop: Loop; li: number | null } | null = null;
  private toolKey = '';
  /** 꼭짓점 드래그 중의 임시 상태 (놓을 때 세션 1단계) */
  private drag: { li: number; vi: number; x: number; y: number; moved: boolean; state: SketchState } | null = null;
  private lastMouse = { x: 200, y: 200 };

  constructor(
    private readonly host: SketchHost,
    private readonly executor: CommandExecutor,
    readonly setup: SketchSetup,
    options: SketchOptions,
  ) {
    this.options = options;
    this.tool = setup.editing ? 'modify' : setup.tool === 'modify' || setup.tool === 'offset' || setup.tool === 'fillet' ? 'rect' : setup.tool;
    this.height = setup.height;
    this.baseOffset = setup.baseOffset;
    const initial: SketchState = setup.editing ? { ...EMPTY_SKETCH, loops: [setup.editing.loop] } : EMPTY_SKETCH;
    this.session = new SketchSession(initial, {
      toCommand: (s) =>
        finishCommand(s, {
          levelId: setup.levelId,
          typeId: setup.typeId,
          editingId: setup.editing?.id ?? null,
          height: this.height,
          baseOffset: this.baseOffset,
        }),
    });
    this.group.renderOrder = 10;
    host.vp.scene.add(this.group);
    this.redraw();
  }

  get editingId(): GlobalId | null {
    return this.setup.editing?.id ?? null;
  }
  get z(): number {
    return this.setup.elevation;
  }
  /** 화면에 보이는 상태 (드래그 중이면 임시 상태) */
  get state(): SketchState {
    return this.drag?.state ?? this.session.state;
  }

  dispose(): void {
    this.host.numInput.close();
    this.clearGroup();
    this.host.vp.scene.remove(this.group);
    this.host.overlays.clear();
    this.host.vp.requestRender();
  }

  // ───────── 상태 바꾸기 ─────────
  private apply(label: StepKey, next: SketchState): void {
    this.session.apply(t(label), next);
    this.redraw();
    this.host.changed();
  }

  undo(): void {
    if (this.drag) return;
    if (!this.session.undo()) {
      this.host.toast(t('sketch.msg.nothingToUndo'));
      return;
    }
    this.selection = null;
    this.redraw();
    this.host.changed();
  }

  redo(): void {
    if (this.drag || !this.session.redo()) return;
    this.selection = null;
    this.redraw();
    this.host.changed();
  }

  clearAll(): void {
    this.selection = null;
    this.apply('sketch.step.clear', EMPTY_SKETCH);
  }

  setTool(tool: SketchTool): void {
    const chainTool = (x: SketchTool) => x === 'line' || x === 'arc';
    const keep = chainTool(tool) && chainTool(this.tool); // 선 ↔ 호 전환 때는 체인을 이어 그림
    this.tool = tool;
    this.selection = null;
    this.hoverV = null;
    this.toolPreview = null;
    this.toolKey = '';
    this.preview = null;
    const s = this.session.state;
    const drops = (!keep && s.chain.length > 0) || !!s.rectStart || !!s.arcEnd || !!s.center;
    if (hasPending(s) && drops) this.session.apply(t('sketch.step.cancelInput'), clearPending(s, keep));
    this.redraw();
    this.host.changed();
  }

  /** [완료] */
  finish(): CommandResult<unknown> {
    const r = this.session.finish(this.executor);
    if (!r.ok) {
      const key = r.reason === 'rejected' ? ERROR_TERMS[r.code] : undefined;
      if (key) this.host.toast(key === 'sketch.error.editLoops' ? tf(key, { n: this.countLoops() }) : t(key));
      else this.host.toast(t('sketch.error.invalid'));
    }
    return r;
  }

  private countLoops(): number {
    const s = this.session.state;
    return s.loops.length + (canCloseLoop(s.chain) ? 1 : 0);
  }

  // ───────── 스냅 ─────────
  private anchor(): Point2 | null {
    const s = this.state;
    const last = s.chain.length ? xy(s.chain[s.chain.length - 1]!) : null;
    switch (this.tool) {
      case 'line':
        return last;
      case 'arc':
        return s.arcEnd ?? last;
      case 'rect':
        return s.rectStart;
      case 'circle':
      case 'polygon':
        return s.center;
      default:
        return null;
    }
  }

  private lineLike(): boolean {
    return this.tool === 'line' || this.tool === 'circle' || this.tool === 'polygon' || (this.tool === 'arc' && !this.state.arcEnd);
  }

  /** 끝점 스냅 후보. except = 끌고 있는 꼭짓점 (드래그 전 상태에서 그 점만 뺀다) */
  private snapPoints(except?: { li: number; vi: number }): Point2[] {
    const s = except ? this.session.state : this.state;
    const out: Point2[] = [];
    s.loops.forEach((l, li) => {
      out.push(...l.filter((_, vi) => !(except && li === except.li && vi === except.vi)).map(xy));
      if (!except || li !== except.li) out.push(...arcCenters(l)); // 끄는 루프의 호 중심은 함께 움직이므로 뺀다
    });
    out.push(...s.chain.map(xy));
    for (const q of [s.rectStart, s.arcEnd, s.center]) if (q) out.push(q);
    out.push(...this.host.elementSnapPoints());
    return out;
  }

  private sketchPoint(ev: PointerEvent | MouseEvent): Preview | null {
    const hit = this.host.vp.planePoint(ev, this.z);
    if (!hit) return null;
    const m = this.host.vp.local(ev);
    const cands = this.snapPoints();
    let p: [number, number] = [hit.x, hit.y];
    let snap = false;
    let best = 11;
    for (const c of cands) {
      const s = this.host.vp.toScreen(c[0], c[1], this.z);
      const d = Math.hypot(s.x - m.x, s.y - m.y);
      if (d < best) {
        best = d;
        p = [c[0], c[1]];
        snap = true;
      }
    }
    let guide: Preview['guide'] = null;
    let align: Point2 | null = null;
    const a = this.anchor();
    const inc = this.host.snapIncrement();
    if (!snap) {
      if (!a) p = [roundTo(p[0], inc), roundTo(p[1], inc)];
      else if (this.lineLike()) {
        const dx = p[0] - a[0];
        const dy = p[1] - a[1];
        const L = Math.hypot(dx, dy);
        const raw = Math.atan2(dy, dx);
        let ang = raw;
        let snapped = false;
        const orthoOn = this.host.ortho() !== ev.shiftKey; // Shift = 누르는 동안 반전
        if (orthoOn) {
          const step = Math.PI / 4;
          const nn = Math.round(raw / step) * step;
          if (Math.abs(raw - nn) < ORTHO_TOL) {
            ang = nn;
            snapped = true;
          }
        }
        const len = roundTo(L * Math.cos(raw - ang), inc);
        const ux = roundTo(Math.cos(ang), 0);
        const uy = roundTo(Math.sin(ang), 0);
        const isH = snapped && Math.abs(uy) < 1e-9;
        const isV = snapped && Math.abs(ux) < 1e-9;
        p = [a[0] + len * Math.cos(ang), a[1] + len * Math.sin(ang)];
        if (isH) p[1] = a[1];
        if (isV) p[0] = a[0];
        if (isH || isV) {
          // 정렬 스냅: 수평/수직 진행 중 다른 점의 X 또는 Y에 맞춤
          const tol = 8 * this.host.vp.worldPerPixel();
          for (const c of cands) {
            if (samePoint(c, a)) continue;
            if (isH && Math.abs(c[0] - p[0]) < tol) {
              p[0] = c[0];
              align = c;
              break;
            }
            if (isV && Math.abs(c[1] - p[1]) < tol) {
              p[1] = c[1];
              align = c;
              break;
            }
          }
        }
        p = [roundTo(p[0], 0), roundTo(p[1], 0)];
        if (snapped) guide = { a, ang };
      } else {
        p = [roundTo(a[0] + roundTo(p[0] - a[0], inc), 0), roundTo(a[1] + roundTo(p[1] - a[1], inc), 0)];
      }
    }
    return { p, snap, guide, align };
  }

  // ───────── 점 추가 ─────────
  addPoint(p: Point2): void {
    const s = this.session.state;
    const last = s.chain.length ? s.chain[s.chain.length - 1]! : null;
    switch (this.tool) {
      case 'line': {
        if (canCloseLoop(s.chain) && samePoint(p, s.chain[0]!)) return this.apply('sketch.step.close', closeChain(s));
        if (last && samePoint(p, last)) return;
        return this.apply('sketch.step.point', { ...s, chain: [...s.chain, p] });
      }
      case 'arc': {
        if (!last) return this.apply('sketch.step.point', { ...s, chain: [p] });
        if (!s.arcEnd) {
          if (samePoint(p, last)) return;
          return this.apply('sketch.step.point', { ...s, arcEnd: p });
        }
        const b = bulgeThrough(xy(last), s.arcEnd, p);
        if (!b) return this.host.toast(t('sketch.msg.arcCollinear'));
        return this.commitArc(b);
      }
      case 'rect': {
        if (!s.rectStart) return this.apply('sketch.step.point', { ...s, rectStart: p });
        const a = s.rectStart;
        if (Math.abs(p[0] - a[0]) < 0.01 || Math.abs(p[1] - a[1]) < 0.01) return this.host.toast(t('sketch.msg.rectZero'));
        const loop: Loop = [[a[0], a[1]], [p[0], a[1]], [p[0], p[1]], [a[0], p[1]]];
        return this.apply('sketch.step.loop', { ...s, loops: [...s.loops, loop], rectStart: null });
      }
      case 'circle':
      case 'polygon': {
        if (!s.center) return this.apply('sketch.step.point', { ...s, center: p });
        const c = s.center;
        const r = Math.hypot(p[0] - c[0], p[1] - c[1]);
        if (r < 0.5) return this.host.toast(t('sketch.msg.radiusSmall'));
        const ang = Math.atan2(p[1] - c[1], p[0] - c[0]);
        const loop = this.tool === 'circle' ? circleLoop(c, roundTo(r, 0), ang) : polygonLoop(c, r, this.options.sides, ang);
        return this.apply('sketch.step.loop', { ...s, loops: [...s.loops, loop], center: null });
      }
      default:
        return;
    }
  }

  /** 호 확정: 체인 마지막 점의 벌지를 정하고 끝점을 잇는다. 시작점이면 닫힘 */
  private commitArc(bulge: number): void {
    const s = this.session.state;
    const i = s.chain.length - 1;
    const e = s.arcEnd!;
    const chain = s.chain.map((v, k) => (k === i ? withBulge(xy(v), bulge) : v));
    this.preview = null;
    if (chain.length >= 2 && samePoint(e, chain[0]!)) {
      this.apply('sketch.step.close', { ...s, loops: [...s.loops, chain], chain: [], arcEnd: null });
      this.host.toast(t('sketch.msg.loopClosed'));
    } else this.apply('sketch.step.arc', { ...s, chain: [...chain, e], arcEnd: null });
  }

  closeChain(): void {
    const s = this.session.state;
    if (!canCloseLoop(s.chain)) return this.host.toast(t('sketch.msg.closeNeedsPoints'));
    this.apply('sketch.step.close', closeChain(s));
  }

  // ───────── 마우스 ─────────
  pointerDown(ev: PointerEvent): void {
    this.host.numInput.close();
    if (this.tool === 'modify') return this.modifyDown(ev);
    if (this.tool === 'offset' || this.tool === 'fillet') return this.toolClick(ev);
    const res = this.sketchPoint(ev);
    if (!res) return this.host.toast(t('sketch.msg.planeParallel'));
    this.addPoint(res.p);
  }

  pointerMove(ev: PointerEvent): void {
    this.lastMouse = this.host.vp.local(ev);
    if (this.tool === 'modify') return this.modifyMove(ev);
    if (this.tool === 'offset' || this.tool === 'fillet') return this.toolHover(ev);
    this.preview = this.sketchPoint(ev);
    this.redraw();
  }

  pointerUp(ev: PointerEvent): void {
    const d = this.drag;
    if (!d) return;
    // 마지막 pointermove가 pointerup에 합쳐져 오지 않을 수 있으므로 놓은 위치로 한 번 더 계산
    if (d.moved) {
      const p = this.vertexDragPoint(ev, d);
      if (p) {
        const base = this.session.state;
        d.state = { ...base, loops: base.loops.map((l, li) => (li === d.li ? moveVertex(l, d.vi, p) : l)) };
      }
    }
    this.drag = null;
    if (d.moved) this.apply('sketch.step.vertex', d.state);
    else this.redraw();
  }

  pointerLeave(): void {
    this.preview = null;
    this.toolPreview = null;
    this.toolKey = '';
    this.redraw();
  }

  /** 상태 표시줄 좌표 (스냅 반영) */
  cursorXY(ev: PointerEvent): Point2 | null {
    if (this.preview && this.tool !== 'modify') return this.preview.p;
    const hp = this.host.vp.planePoint(ev, this.z);
    return hp ? [hp.x, hp.y] : null;
  }

  private hitVertex(ev: PointerEvent): { li: number; vi: number } | null {
    const m = this.host.vp.local(ev);
    let best = 10;
    let res: { li: number; vi: number } | null = null;
    this.state.loops.forEach((l, li) =>
      l.forEach((p, vi) => {
        const q = this.host.vp.toScreen(p[0], p[1], this.z);
        const d = Math.hypot(q.x - m.x, q.y - m.y);
        if (d < best) {
          best = d;
          res = { li, vi };
        }
      }),
    );
    return res;
  }

  private hitEdge(ev: PointerEvent): { li: number; ei: number } | null {
    const m = this.host.vp.local(ev);
    let best = 7;
    let res: { li: number; ei: number } | null = null;
    this.state.loops.forEach((l, li) =>
      l.forEach((p, ei) => {
        const q = l[(ei + 1) % l.length]!;
        const seg: Point2[] = [xy(p), ...(bulgeOf(p) ? arcPoints(p, q, bulgeOf(p)) : []), xy(q)];
        for (let k = 0; k < seg.length - 1; k++) {
          const a = this.host.vp.toScreen(seg[k]![0], seg[k]![1], this.z);
          const b = this.host.vp.toScreen(seg[k + 1]![0], seg[k + 1]![1], this.z);
          const vx = b.x - a.x;
          const vy = b.y - a.y;
          const L2 = vx * vx + vy * vy || 1;
          const tt = Math.min(1, Math.max(0, ((m.x - a.x) * vx + (m.y - a.y) * vy) / L2));
          const d = Math.hypot(a.x + vx * tt - m.x, a.y + vy * tt - m.y);
          if (d < best) {
            best = d;
            res = { li, ei };
          }
        }
      }),
    );
    return res;
  }

  private modifyDown(ev: PointerEvent): void {
    const hv = this.hitVertex(ev);
    if (hv) {
      this.selection = { li: hv.li, vi: hv.vi };
      this.drag = { ...hv, x: ev.clientX, y: ev.clientY, moved: false, state: this.session.state };
      this.host.vp.canvas.setPointerCapture(ev.pointerId);
    } else {
      const he = this.hitEdge(ev);
      this.selection = he ? { li: he.li, vi: null } : null;
    }
    this.redraw();
    this.host.changed();
  }

  private modifyMove(ev: PointerEvent): void {
    const d = this.drag;
    if (d) {
      if (!d.moved) {
        if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 3) return;
        d.moved = true;
      }
      const p = this.vertexDragPoint(ev, d);
      if (!p) return;
      const base = this.session.state;
      d.state = { ...base, loops: base.loops.map((l, li) => (li === d.li ? moveVertex(l, d.vi, p) : l)) };
      this.redraw();
      return;
    }
    const hv = this.hitVertex(ev);
    if (JSON.stringify(hv) !== JSON.stringify(this.hoverV)) {
      this.hoverV = hv;
      this.redraw();
    }
  }

  private vertexDragPoint(ev: PointerEvent, d: { li: number; vi: number }): Point2 | null {
    const hit = this.host.vp.planePoint(ev, this.z);
    if (!hit) return null;
    const loop = this.session.state.loops[d.li]!;
    const n = loop.length;
    const inc = this.host.snapIncrement();
    const m = this.host.vp.local(ev);
    let p: Point2 = [hit.x, hit.y];
    let best = 11;
    let snapped = false;
    for (const c of this.snapPoints(d)) {
      const q = this.host.vp.toScreen(c[0], c[1], this.z);
      const dd = Math.hypot(q.x - m.x, q.y - m.y);
      if (dd < best) {
        best = dd;
        p = [c[0], c[1]];
        snapped = true;
      }
    }
    if (!snapped) {
      let ax = false;
      let ay = false;
      if (this.host.ortho() !== ev.shiftKey) {
        // 이웃 꼭짓점과 수평/수직 정렬 (±3°)
        const tn = Math.tan(ORTHO_TOL);
        for (const nb of [loop[(d.vi - 1 + n) % n]!, loop[(d.vi + 1) % n]!]) {
          const dx = p[0] - nb[0];
          const dy = p[1] - nb[1];
          if (!ay && Math.abs(dy) <= tn * Math.abs(dx)) {
            p = [p[0], nb[1]];
            ay = true;
          } else if (!ax && Math.abs(dx) <= tn * Math.abs(dy)) {
            p = [nb[0], p[1]];
            ax = true;
          }
        }
      }
      p = [ax ? p[0] : roundTo(p[0], inc), ay ? p[1] : roundTo(p[1], inc)];
    }
    return [roundTo(p[0], 0), roundTo(p[1], 0)];
  }

  /** 수정 도구: 선택한 꼭짓점 또는 루프 삭제 */
  deleteSelection(): void {
    const sel = this.selection;
    const s = this.session.state;
    const l = sel ? s.loops[sel.li] : undefined;
    if (!sel || !l) return;
    if (sel.vi !== null) {
      const nl = deleteVertex(l, sel.vi);
      if (!canCloseLoop(nl)) return this.host.toast(t('sketch.msg.tooFewVertices'));
      this.selection = null;
      return this.apply('sketch.step.delete', { ...s, loops: s.loops.map((x, i) => (i === sel.li ? nl : x)) });
    }
    this.selection = null;
    this.apply('sketch.step.delete', { ...s, loops: s.loops.filter((_, i) => i !== sel.li) });
  }

  // ───────── 간격띄우기 · 모깎기 ─────────
  private offsetAt(ev: PointerEvent): { li: number; inside: boolean; loop: LoopVertex[] | null } | null {
    const he = this.hitEdge(ev);
    if (!he) return null;
    const L = this.state.loops[he.li]!;
    const hp = this.host.vp.planePoint(ev, this.z);
    const inside = !!hp && insidePolygon([hp.x, hp.y], tessellateLoop(L));
    return { li: he.li, inside, loop: offsetLoop(L, inside ? -this.options.offset : this.options.offset) };
  }

  private toolHover(ev: PointerEvent): void {
    let next: { loop: Loop; li: number | null } | null = null;
    let hv: { li: number; vi: number } | null = null;
    if (this.tool === 'offset') {
      const r = this.offsetAt(ev);
      if (r) next = r.loop ? { loop: r.loop, li: r.li } : { loop: [], li: r.li };
    } else {
      hv = this.hitVertex(ev);
      if (hv) {
        const r = filletLoop(this.state.loops[hv.li]!, hv.vi, this.options.fillet);
        if (r.ok) next = { loop: r.loop, li: null };
      }
    }
    const key = JSON.stringify([next, hv]);
    if (key === this.toolKey) return;
    this.toolKey = key;
    this.toolPreview = next;
    this.hoverV = hv;
    this.redraw();
  }

  private toolClick(ev: PointerEvent): void {
    const s = this.session.state;
    if (this.tool === 'offset') {
      const r = this.offsetAt(ev);
      if (!r) return this.host.toast(t('sketch.msg.offsetPick'));
      const d = fmtS(this.options.offset);
      if (!r.loop) return this.host.toast(tf(r.inside ? 'sketch.msg.offsetFailIn' : 'sketch.msg.offsetFailOut', { d }));
      this.apply('sketch.step.offset', { ...s, loops: [...s.loops, r.loop] });
      this.host.toast(tf(r.inside ? 'sketch.msg.offsetDoneIn' : 'sketch.msg.offsetDoneOut', { d }));
    } else {
      const hv = this.hitVertex(ev);
      if (!hv) return this.host.toast(t('sketch.msg.filletPick'));
      const r = filletLoop(s.loops[hv.li]!, hv.vi, this.options.fillet);
      if (!r.ok) {
        const key: TermKey = r.reason === 'tooLarge' ? 'sketch.msg.filletTooLarge' : r.reason === 'notLines' ? 'sketch.msg.filletNotLines' : r.reason === 'straight' ? 'sketch.msg.filletStraight' : 'sketch.msg.filletOverlap';
        return this.host.toast(tf(key, { max: fmtS(r.max ?? 0) }));
      }
      this.apply('sketch.step.fillet', { ...s, loops: s.loops.map((l, i) => (i === hv.li ? r.loop : l)) });
      this.host.toast(tf('sketch.msg.filletDone', { r: fmtS(this.options.fillet) }));
    }
    this.toolKey = '';
    this.toolPreview = null;
    this.hoverV = null;
    this.redraw();
  }

  // ───────── 키보드 · 숫자 입력 ─────────
  /** 스케치가 처리한 키면 true */
  keyDown(e: KeyboardEvent): boolean {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      this.undo();
      return true;
    }
    if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      this.redo();
      return true;
    }
    if (mod) return false;
    if (/^[0-9.\-@]$/.test(e.key)) {
      this.openNumberInput(e.key);
      return true;
    }
    const s = this.session.state;
    if (e.key === 'Escape') {
      if (s.arcEnd || s.center) this.session.apply(t('sketch.step.cancelInput'), { ...s, arcEnd: null, center: null });
      else if (s.chain.length || s.rectStart) this.session.apply(t('sketch.step.cancelInput'), clearPending(s));
      else if (this.tool !== 'modify') return this.setTool('modify'), true;
      else this.selection = null;
      this.redraw();
      this.host.changed();
      return true;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.tool === 'modify') {
      this.deleteSelection();
      return true;
    }
    if (e.key === 'Enter') {
      if ((this.tool === 'line' || this.tool === 'arc') && s.chain.length && !s.arcEnd) this.closeChain();
      return true;
    }
    return false;
  }

  private openNumberInput(first: string): void {
    const at = this.lastMouse;
    const size = { width: this.host.vp.width, height: this.host.vp.height };
    if (this.tool === 'offset' || this.tool === 'fillet') {
      const ph = t(this.tool === 'offset' ? 'sketch.input.offset' : 'sketch.input.fillet');
      return this.host.numInput.open(at, size, first, ph, (v) => this.applyOption(v));
    }
    if (this.tool === 'modify') {
      if (this.selection?.vi == null) return this.host.toast(t('sketch.msg.pickVertexFirst'));
      return this.host.numInput.open(at, size, first, t('sketch.input.vertex'), (v) => this.applyVertexNumeric(v));
    }
    this.host.numInput.open(at, size, first, this.placeholder(), (v) => this.applyNumeric(v));
  }

  private placeholder(): string {
    const s = this.state;
    if (!this.anchor()) return t('sketch.input.xy');
    if (this.tool === 'arc' && s.arcEnd) return t('sketch.input.arcRadius');
    if (this.tool === 'circle' || this.tool === 'polygon') return t('sketch.input.radius');
    if (this.tool === 'rect') return t('sketch.input.rect');
    return t('sketch.input.length');
  }

  private applyOption(str: string): void {
    const v = roundTo(parseFloat(str), 0);
    if (!str.trim()) return;
    if (!(v > 0)) return this.host.toast(t('sketch.msg.positive'));
    if (this.tool === 'offset') this.options.offset = v;
    else this.options.fillet = v;
    this.host.toast(tf(this.tool === 'offset' ? 'sketch.msg.offsetSet' : 'sketch.msg.filletSet', { v: fmtS(v) }));
    this.toolKey = '';
    this.toolPreview = null;
    this.redraw();
    this.host.changed();
  }

  private applyVertexNumeric(str: string): void {
    const sel = this.selection;
    if (!sel || sel.vi === null) return;
    const parsed = parseNumbers(str);
    if (!parsed || parsed.values.length !== 2) return this.host.toast(t('sketch.msg.vertexFormat'));
    const s = this.session.state;
    const cur = s.loops[sel.li]![sel.vi]!;
    const [a, b] = parsed.values as [number, number];
    const p: Point2 = parsed.relative ? [roundTo(cur[0] + a, 0), roundTo(cur[1] + b, 0)] : [roundTo(a, 0), roundTo(b, 0)];
    this.apply('sketch.step.vertex', { ...s, loops: s.loops.map((l, i) => (i === sel.li ? moveVertex(l, sel.vi!, p) : l)) });
  }

  applyNumeric(str: string): void {
    const parsed = parseNumbers(str);
    if (!str.trim()) return;
    if (!parsed) return this.host.toast(t('sketch.msg.badNumber'));
    const { values, relative } = parsed;
    const s = this.session.state;
    const a = this.anchor();
    const pv = this.preview?.p;
    // 호 세 번째 입력의 숫자 하나 = 반지름 (커서 쪽으로 볼록한 180° 이하 호)
    if (this.tool === 'arc' && s.arcEnd && values.length === 1 && !relative) {
      const start = xy(s.chain[s.chain.length - 1]!);
      const e = s.arcEnd;
      const left = pv ? (e[0] - start[0]) * (pv[1] - start[1]) - (e[1] - start[1]) * (pv[0] - start[0]) > 0 : false;
      const b = bulgeByRadius(start, e, values[0]!, left ? -1 : 1);
      if (b === null) return this.host.toast(tf('sketch.msg.arcRadiusSmall', { min: fmtS(Math.hypot(e[0] - start[0], e[1] - start[1]) / 2) }));
      return this.commitArc(b);
    }
    const sign = (k: 0 | 1) => (pv && a && pv[k] < a[k] ? -1 : 1);
    let p: Point2;
    if (values.length === 2) {
      const [x, y] = values as [number, number];
      if (relative) {
        if (!a) return this.host.toast(t('sketch.msg.noAnchor'));
        p = [a[0] + x, a[1] + y];
      } else if (this.tool === 'rect' && a) p = [a[0] + (x < 0 ? x : x * sign(0)), a[1] + (y < 0 ? y : y * sign(1))];
      else p = [x, y];
    } else if (values.length === 1) {
      if (!a) return this.host.toast(t('sketch.msg.firstPointXY'));
      const L = values[0]!;
      if (this.tool === 'rect') p = [a[0] + L * sign(0), a[1] + L * sign(1)];
      else {
        let d: Point2 = [1, 0];
        if (pv) {
          const dx = pv[0] - a[0];
          const dy = pv[1] - a[1];
          const l = Math.hypot(dx, dy);
          if (l > 1e-9) d = [dx / l, dy / l];
        }
        p = [a[0] + L * d[0], a[1] + L * d[1]];
      }
    } else return this.host.toast(t('sketch.msg.tooManyValues'));
    this.addPoint([roundTo(p[0], 0), roundTo(p[1], 0)]);
    this.preview = null;
    this.redraw();
  }

  // ───────── 그리기 ─────────
  private clearGroup(): void {
    for (const c of this.group.children.slice()) {
      this.group.remove(c);
      const o = c as THREE.Line;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }

  private line(pts: readonly (Point2 | LoopVertex)[], o: { loop?: boolean; color?: number; dashed?: boolean; opacity?: number } = {}): void {
    if (pts.length < 2) return;
    const z = this.z;
    const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(p[0], p[1], z)));
    const wpp = this.host.vp.worldPerPixel();
    const common = { color: o.color ?? SK_COLOR, depthTest: false, transparent: true, opacity: o.opacity ?? 1 };
    const m = o.dashed ? new THREE.LineDashedMaterial({ ...common, dashSize: 6 * wpp, gapSize: 4 * wpp }) : new THREE.LineBasicMaterial(common);
    const obj = o.loop ? new THREE.LineLoop(g, m) : new THREE.Line(g, m);
    if (o.dashed) obj.computeLineDistances();
    obj.renderOrder = 10;
    this.group.add(obj);
  }

  private points(pts: readonly Point2[], color: number, size: number): void {
    if (!pts.length) return;
    const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(p[0], p[1], this.z)));
    const o = new THREE.Points(g, new THREE.PointsMaterial({ color, size, sizeAttenuation: false, depthTest: false }));
    o.renderOrder = 11;
    this.group.add(o);
  }

  redraw(): void {
    this.clearGroup();
    const s = this.state;
    const pv = this.preview;
    const labels: LabelSpec[] = [];
    const label = (text: string, p: Point2, kind?: LabelSpec['kind'], dx?: number, dy?: number) =>
      labels.push({ text, x: p[0], y: p[1], z: this.z, kind, dx, dy });
    let snap: Point2 | null = null;
    const sel = this.tool === 'modify' ? this.selection : null;
    const offsetLi = this.tool === 'offset' ? this.toolPreview?.li ?? null : null;

    s.loops.forEach((l, li) => this.line(tessellateLoop(l), { loop: true, color: (sel && sel.li === li) || offsetLi === li ? BLUE : SK_COLOR }));
    if (this.toolPreview?.loop.length) this.line(tessellateLoop(this.toolPreview.loop), { loop: true, color: BLUE, dashed: true, opacity: 0.9 });

    if (sel && sel.vi !== null && s.loops[sel.li]) {
      const l = s.loops[sel.li]!;
      const n = l.length;
      const v = l[sel.vi]!;
      for (const nb of [l[(sel.vi - 1 + n) % n]!, l[(sel.vi + 1) % n]!]) label(fmtS(Math.hypot(nb[0] - v[0], nb[1] - v[1])), [(nb[0] + v[0]) / 2, (nb[1] + v[1]) / 2]);
      this.points([xy(v)], BLUE, 10);
    }
    if ((this.tool === 'modify' || this.tool === 'fillet') && this.hoverV && !this.drag?.moved) {
      const hv = s.loops[this.hoverV.li]?.[this.hoverV.vi];
      if (hv) snap = xy(hv);
    }

    const ch = tessellateChain(s.chain);
    if (this.tool === 'arc') {
      if (ch.length > 1) this.line(ch);
      const a = s.chain.length ? xy(s.chain[s.chain.length - 1]!) : null;
      if (a && !s.arcEnd && pv) {
        this.line([a, pv.p], { dashed: true, opacity: 0.6 });
        const len = Math.hypot(pv.p[0] - a[0], pv.p[1] - a[1]);
        if (len > 0) label(tf('sketch.label.chord', { l: fmtS(len) }), [(a[0] + pv.p[0]) / 2, (a[1] + pv.p[1]) / 2]);
      }
      if (a && s.arcEnd) {
        const e = s.arcEnd;
        const b = pv ? bulgeThrough(a, e, pv.p) : 0;
        if (b) {
          this.line([a, ...arcPoints(a, e, b), e]);
          const ai = arcInfo(a, e, b);
          label(tf('sketch.label.arc', { r: fmtS(ai.radius), deg: fmtS((Math.abs(ai.sweep) * 180) / Math.PI) }), arcMid(a, e, b));
        } else this.line([a, e], { dashed: true, opacity: 0.6 });
      }
    } else if ((this.tool === 'circle' || this.tool === 'polygon') && s.center && pv) {
      const c = s.center;
      const r = Math.hypot(pv.p[0] - c[0], pv.p[1] - c[1]);
      if (r > 0.01) {
        const ang = Math.atan2(pv.p[1] - c[1], pv.p[0] - c[0]);
        const loop = this.tool === 'circle' ? circleLoop(c, r, ang) : polygonLoop(c, r, this.options.sides, ang);
        this.line(tessellateLoop(loop), { loop: true, opacity: 0.85 });
        this.line([c, pv.p], { dashed: true, opacity: 0.6 });
        const text = this.tool === 'polygon' ? tf('sketch.label.polygon', { r: fmtS(r), n: this.options.sides }) : tf('sketch.label.radius', { r: fmtS(r) });
        label(text, [(c[0] + pv.p[0]) / 2, (c[1] + pv.p[1]) / 2]);
      }
    } else if (this.tool === 'line') {
      if (s.chain.length) this.line(pv ? [...ch, pv.p] : ch);
      if (s.chain.length && pv) {
        const a = xy(s.chain[s.chain.length - 1]!);
        const len = Math.hypot(pv.p[0] - a[0], pv.p[1] - a[1]);
        if (len > 0) {
          label(fmtS(len), [(a[0] + pv.p[0]) / 2, (a[1] + pv.p[1]) / 2]);
          let deg = (Math.atan2(pv.p[1] - a[1], pv.p[0] - a[0]) * 180) / Math.PI;
          if (deg < 0) deg += 360;
          label(`∠ ${fmtS(deg)}°`, pv.p, 'ang', 34, -18);
        }
      }
    } else if (this.tool === 'rect' && s.rectStart && pv) {
      const a = s.rectStart;
      const b = pv.p;
      this.line([[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]], { loop: true, opacity: 0.85 });
      const w = Math.abs(b[0] - a[0]);
      const hh = Math.abs(b[1] - a[1]);
      if (w > 0) label(fmtS(w), [(a[0] + b[0]) / 2, a[1]]);
      if (hh > 0) label(fmtS(hh), [b[0], (a[1] + b[1]) / 2]);
    }
    if (pv?.guide) {
      const { a, ang } = pv.guide;
      const F = this.host.vp.view.halfHeight * 6;
      this.line([[a[0] - Math.cos(ang) * F, a[1] - Math.sin(ang) * F], [a[0] + Math.cos(ang) * F, a[1] + Math.sin(ang) * F]], { color: BLUE, dashed: true, opacity: 0.55 });
    }
    if (pv?.align) this.line([pv.align, pv.p], { color: ORANGE, dashed: true, opacity: 0.8 });

    const verts: Point2[] = [...s.loops.flatMap((l) => l.map(xy)), ...s.chain.map(xy)];
    for (const q of [s.rectStart, s.arcEnd, s.center]) if (q) verts.push(q);
    if (pv && this.tool !== 'modify') verts.push(pv.p);
    this.points(verts, SK_COLOR, 5);
    if (pv?.snap) snap = pv.p;

    this.host.overlays.set(labels, snap ? [snap[0], snap[1], this.z] : null);
    this.host.vp.requestRender();
  }

  /** 전체 보기 범위에 넣을 점 */
  boundsPoints(): THREE.Vector3[] {
    const s = this.state;
    const pts = [...s.loops.flatMap((l) => tessellateLoop(l)), ...s.chain.map(xy)];
    return pts.map((p) => new THREE.Vector3(p[0], p[1], this.z));
  }

  // ───────── 안내 ─────────
  hint(): string {
    const s = this.state;
    const a = this.anchor();
    switch (this.tool) {
      case 'modify':
        if (this.selection?.vi != null) return t('hint.modify.vertex');
        if (this.selection) return t('hint.modify.loop');
        return t('hint.modify');
      case 'line':
        return t(a ? 'hint.line.next' : 'hint.line.start');
      case 'rect':
        return t(a ? 'hint.rect.next' : 'hint.rect.start');
      case 'arc':
        if (!s.chain.length) return t('hint.arc.start');
        return t(s.arcEnd ? 'hint.arc.through' : 'hint.arc.end');
      case 'circle':
        return t(a ? 'hint.circle.next' : 'hint.circle.start');
      case 'polygon':
        return tf(a ? 'hint.polygon.next' : 'hint.polygon.start', { n: this.options.sides });
      case 'offset':
        return tf('hint.offset', { d: fmtS(this.options.offset) });
      case 'fillet':
        return tf('hint.fillet', { r: fmtS(this.options.fillet) });
    }
  }

  /** 진행 중인 점 수 (속성창) */
  pendingCount(): number {
    const s = this.state;
    return s.chain.length + [s.rectStart, s.arcEnd, s.center].filter(Boolean).length;
  }

  /** 정밀 표기 */
  static fmtXY(p: Point2): string {
    return `X ${fmt(p[0])}   Y ${fmt(p[1])}`;
  }
}

function insidePolygon(pt: Point2, pts: readonly Point2[]): boolean {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a[1] > pt[1] !== b[1] > pt[1] && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
