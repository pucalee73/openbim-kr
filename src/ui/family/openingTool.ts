// 문·창 놓기: 벽 위에 마우스를 올리면 그 자리에 미리 보이고, 클릭하면 놓는다. Space로 좌우·안팎을 돌려 가며 뒤집는다.
import type * as THREE from 'three';
import type { SnapLine } from '../../geometry/lineSnap';
import { snapAlong } from '../../geometry/refSnap';
import { t, errorText } from '../../i18n';
import { buildFamily, FamilyError, freeFrame, hostFrame, isFamily, onLine, pointOnLine, type FamilyShape, type HostFrame } from '../../model/family';
import type { GlobalId } from '../../model/globalId';
import type { ParameterRegistry } from '../../model/parameters';
import type { ModelQuery } from '../../model/query';
import type { ElementType, Family, Point2 } from '../../model/types';
import { isPlate } from '../../model/floor';
import { isWall, wallHeight, wallPlan, type WallElement } from '../../model/wall';
import { fmtS } from '../format';
import type { LabelSpec } from '../overlays';
import type { Viewport } from '../viewport';
import { currentOpeningType, type OpeningSettings, type WallCategory } from './openingPanel';
import { freeSpotInPlan, freeSpotOnFace, type FreeSpot } from './freeWall';
import { shapeSegments } from './shapeLines';

export interface OpeningHost {
  readonly vp: Viewport;
  readonly registry: ParameterRegistry;
  query(): ModelQuery;
  meshes(): THREE.Mesh[];
  /** 놓을 레벨 (평면도의 레벨) */
  levelId(): GlobalId | null;
  snapIncrement(): number;
  /** 참조 평면 */
  refLines(): readonly SnapLine[];
  settings: OpeningSettings;
  labels(specs: readonly LabelSpec[]): void;
  ghost(segments: readonly Float32Array[]): void;
  place(args: { hostId?: GlobalId; free?: { angle: number; thickness: number }; typeId: GlobalId; at: Point2; sill: number; levelId: GlobalId; faceFlipped: boolean; handFlipped: boolean; lining?: boolean }): boolean;
  toast(msg: string): void;
  done(): void;
  changed(): void;
}

/** 마우스가 벽에서 이만큼 떨어져도 그 벽으로 본다 (화면 px) */
const NEAR_PX = 14;

interface Spot {
  /** 벽 요소가 아닌 솔리드에 놓으면 free */
  readonly wall: WallElement | null;
  readonly free?: { angle: number; thickness: number };
  readonly typeId: GlobalId;
  readonly frame: HostFrame;
  readonly shape: FamilyShape;
  readonly levelId: GlobalId;
  readonly z: number;
}

/** 문·창 양옆에 남은 벽 길이의 치수 (벽 선의 끝에서) */
export function gapLabels(f: HostFrame, wall: WallElement, width: number, z: number, edit?: (side: 'a' | 'b', at: { x: number; y: number }) => void): LabelSpec[] {
  const [a, b] = [f.s - width / 2, f.length - f.s - width / 2];
  const on = (s: number): Point2 => pointOnLine(wall.recipe.line, s);
  const label = (v: number, p: Point2, side: 'a' | 'b'): LabelSpec => ({
    text: fmtS(Math.round(v * 100) / 100), x: p[0], y: p[1], z,
    ...(edit ? { edit: { id: `opening-gap-${side}`, title: t('opening.gap.title'), run: (at: { x: number; y: number }) => edit(side, at) } } : {}),
  });
  return [label(a, on(a / 2), 'a'), label(b, on(f.length - b / 2), 'b')];
}

export class OpeningTool {
  readonly label: string;
  private spot: Spot | null = null;
  private last: PointerEvent | null = null;
  private problem: string | null = null;

  constructor(private readonly host: OpeningHost, readonly op: WallCategory) {
    this.label = t(`op.${op}`);
  }

  hint(): string {
    return this.problem ?? t('hint.opening');
  }

  dispose(): void {
    this.host.ghost([]);
    this.host.labels([]);
    this.spot = null;
  }

  pointerMove(ev: PointerEvent): void {
    this.last = ev;
    this.update();
  }

  redraw(): void {
    if (this.last) this.update();
  }

  pointerDown(ev: PointerEvent): void {
    this.pointerMove(ev);
    const s = this.spot;
    if (!s) return this.host.toast(this.problem ?? t('msg.opening.noWall'));
    const { faceFlipped, handFlipped, sill, lining } = this.host.settings;
    this.host.place({ ...(s.wall ? { hostId: s.wall.id } : { free: s.free! }), typeId: s.typeId, at: [...s.frame.origin], sill: sill[this.op], levelId: s.levelId, faceFlipped, handFlipped, ...(this.op === 'opening' ? { lining } : {}) });
    this.update();
  }

  cancelStep(): void {
    this.host.done();
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.key === 'Escape') return this.host.done(), true;
    if (e.key !== ' ') return false;
    // 좌우 → 안팎+좌우 → … 네 가지를 차례로
    const s = this.host.settings;
    if (s.handFlipped) s.faceFlipped = !s.faceFlipped;
    s.handFlipped = !s.handFlipped;
    this.host.changed();
    this.redraw();
    return true;
  }

  private wallAt(ev: PointerEvent): { wall: WallElement; at: Point2 } | null {
    const { vp } = this.host;
    const q = this.host.query();
    const hit = vp.intersect(ev, this.host.meshes());
    const el = hit && q.get(hit.object.userData.id as GlobalId, 'element');
    if (hit && isWall(el)) return { wall: el, at: [hit.point.x, hit.point.y] };
    // 평면에서 벽 가까이 (바닥이나 다른 문·창 위에 있어도)
    const z = q.get(this.host.levelId() ?? '', 'level')?.elevation ?? 0;
    const p = vp.planePoint(ev, z);
    if (!p || Math.abs(Math.sin(vp.view.phi)) < 0.98) return null;
    const near = NEAR_PX * vp.worldPerPixel();
    let best: { wall: WallElement; at: Point2; d: number } | null = null;
    for (const w of q.all('element')) {
      if (!isWall(w) || !q.typeOf(w.id)) continue;
      const base = q.baseZ(w, this.host.registry);
      if (base > z + 1200 || base + wallHeight(w, q, this.host.registry) <= z + 1) continue;
      const on = onLine(wallPlan(w, q, this.host.registry).line, [p.x, p.y]);
      if (on.s < 0 || on.s > on.length) continue;
      const f = hostFrame(q, this.host.registry, w, [p.x, p.y]);
      const y = (p.x - f.origin[0]) * f.y[0] + (p.y - f.origin[1]) * f.y[1];
      const d = Math.max(0, y - f.wallOut, f.wallIn - y);
      if (d <= near && (!best || d < best.d)) best = { wall: w, at: [p.x, p.y], d };
    }
    return best;
  }

  private update(): void {
    this.spot = null;
    this.problem = null;
    const s = this.last && this.find(this.last);
    this.spot = s || null;
    this.host.ghost(s ? [shapeSegments(s.shape, s.z)] : []);
    this.host.labels(s?.wall ? gapLabels(s.frame, s.wall, s.shape.width, s.z) : []);
    this.host.changed();
  }

  /** 벽 요소가 아닌 솔리드(인플레이스 벽 등) 위, 또는 거기 직접 뚫어 둔 자리 */
  private findFree(ev: PointerEvent, type: ElementType, family: Family): Spot | null {
    const { vp, settings } = this.host;
    const q = this.host.query();
    const solid = (m: THREE.Object3D) => {
      const el = q.get(m.userData.id as GlobalId, 'element');
      return !!el && !isWall(el) && !isPlate(el) && !isFamily(el);
    };
    const meshes = this.host.meshes().filter(solid);
    if (!meshes.length) return null;
    const sill = settings.sill[this.op];
    let level = q.get(this.host.levelId() ?? '', 'level');
    let spot: FreeSpot | null;
    if (Math.abs(Math.sin(vp.view.phi)) >= 0.98) {
      const z = (level?.elevation ?? 0) + sill + 10;
      const p = vp.planePoint(ev, z);
      spot = p && freeSpotInPlan([p.x, p.y, z], meshes);
    } else {
      const hit = vp.intersect(ev, this.host.meshes());
      if (!hit || !solid(hit.object)) return null;
      level ??= q.levelOf(hit.object.userData.id as GlobalId);
      spot = freeSpotOnFace(hit, vp.ray(ev).origin, meshes);
    }
    level ??= q.levels()[0];
    if (!spot || !level) return null;
    const free = { angle: Math.round(((Math.atan2(spot.y[1], spot.y[0]) * 180) / Math.PI) * 1e6) / 1e6, thickness: Math.round(spot.thickness * 100) / 100 };
    const recipe = { at: spot.at, free, ...(settings.faceFlipped ? { faceFlipped: true as const } : {}), ...(settings.handFlipped ? { handFlipped: true as const } : {}) };
    try {
      const frame = freeFrame(recipe);
      return { wall: null, free, typeId: type.id, frame, shape: buildFamily(family, type.values ?? {}, recipe, frame), levelId: level.id, z: level.elevation + sill };
    } catch (e) {
      if (!(e instanceof FamilyError)) throw e;
      this.problem = errorText(e.message);
      return null;
    }
  }

  private find(ev: PointerEvent): Spot | null {
    const { registry, settings } = this.host;
    const q = this.host.query();
    const type = currentOpeningType(settings, this.op, q);
    const family = type?.family && q.get(type.family, 'family');
    const on = this.wallAt(ev);
    if (!type || !family) return null;
    if (!on) return this.findFree(ev, type, family);
    const line = wallPlan(on.wall, q, registry).line;
    const raw = onLine(line, on.at);
    const recipe = { ...(settings.handFlipped ? { handFlipped: true as const } : {}) };
    try {
      const first = buildFamily(family, type.values ?? {}, recipe, hostFrame(q, registry, on.wall, on.at, settings.faceFlipped));
      const half = first.width / 2;
      if (raw.length < first.width) {
        this.problem = t('msg.opening.tooWide');
        return null;
      }
      // 벽 시작에서 문·창 옆까지를 간격에 맞춘다. 벽 가운데도 문다
      const inc = this.host.snapIncrement();
      const edge = raw.s - half;
      const mid = Math.abs(raw.s - raw.length / 2) < 8 * this.host.vp.worldPerPixel();
      // 참조 평면이 먼저: 문·창의 옆이나 가운데를 맞춘다
      const ref = line.mid ? null : snapAlong({ a: line.a, b: line.b, s: raw.s, width: first.width, lines: this.host.refLines(), near: NEAR_PX * this.host.vp.worldPerPixel() });
      const want = ref ? ref.s : mid ? raw.length / 2 : (inc ? Math.round(edge / inc) * inc : edge) + half;
      const at = pointOnLine(line, Math.min(raw.length - half, Math.max(half, want)));
      const frame = hostFrame(q, registry, on.wall, at, settings.faceFlipped);
      const own = q.levelOf(on.wall.id)!;
      const base = q.baseZ(on.wall, registry);
      const here = q.get(this.host.levelId() ?? '', 'level');
      const sill = settings.sill[this.op];
      const level = here && here.elevation + sill >= base - 1 && here.elevation + sill < base + wallHeight(on.wall, q, registry) ? here : own;
      return { wall: on.wall, typeId: type.id, frame, shape: buildFamily(family, type.values ?? {}, recipe, frame), levelId: level.id, z: level.elevation + sill };
    } catch (e) {
      if (!(e instanceof FamilyError)) throw e;
      this.problem = errorText(e.message);
      return null;
    }
  }
}
