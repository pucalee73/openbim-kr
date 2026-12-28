// 구성요소(바닥 위에 놓는 패밀리) 놓기: 마우스가 가리키는 자리에 미리 보이고 클릭하면 놓는다. Space로 90°씩 돌린다.
import type { SnapLine } from '../../geometry/lineSnap';
import { snapBody } from '../../geometry/refSnap';
import { t, errorText, shown } from '../../i18n';
import { buildFamily, FamilyError, floorFrame, levelHeight, type FamilyShape } from '../../model/family';
import type { GlobalId } from '../../model/globalId';
import type { ModelQuery } from '../../model/query';
import type { Point2 } from '../../model/types';
import { roundInput } from '../../model/units';
import type { LabelSpec } from '../overlays';
import type { Viewport } from '../viewport';
import { currentComponentType, type ComponentSettings } from './openingPanel';
import { shapeSegments, solidSegments } from './shapeLines';

export interface ComponentHost {
  readonly vp: Viewport;
  query(): ModelQuery;
  levelId(): GlobalId | null;
  snapIncrement(): number;
  /** 다른 요소의 끝점 */
  snapPoints(): readonly Point2[];
  /** 참조 평면 */
  refLines(): readonly SnapLine[];
  labels(specs: readonly LabelSpec[]): void;
  settings: ComponentSettings;
  ghost(segments: readonly Float32Array[]): void;
  place(args: { typeId: GlobalId; levelId: GlobalId; at: Point2; angle: number; offset: number; handFlipped: boolean }): boolean;
  toast(msg: string): void;
  done(): void;
  /** 방향이 바뀌었다 (속성창의 각도도 고친다) */
  turned(): void;
  changed(): void;
}

const SNAP_PX = 10;

/** 바닥에 내린 점들 */
const footprint = (s: FamilyShape): Point2[] => {
  const v = s.solids.flatMap((x) => solidSegments(x.solid));
  return Array.from({ length: v.length / 3 }, (_, i): Point2 => [v[i * 3]!, v[i * 3 + 1]!]);
};

export class ComponentTool {
  readonly op = 'component' as const;
  readonly label = t('op.component');
  private last: PointerEvent | null = null;
  private at: Point2 | null = null;
  private problem: string | null = null;
  /** 붙은 참조 평면의 방향 (도) */
  private along: number | null = null;
  private foot: { key: readonly [unknown, string]; points: Point2[] } | null = null;

  constructor(private readonly host: ComponentHost) {}

  hint(): string {
    return this.problem ?? t('hint.component');
  }

  dispose(): void {
    this.host.ghost([]);
    this.host.labels([]);
  }

  pointerMove(ev: PointerEvent): void {
    this.last = ev;
    this.redraw();
  }

  pointerDown(ev: PointerEvent): void {
    this.pointerMove(ev);
    const type = currentComponentType(this.host.settings, this.host.query());
    const levelId = this.host.levelId();
    if (!type || !levelId || !this.at) return this.problem ? this.host.toast(this.problem) : undefined;
    const { angle, offset, handFlipped } = this.host.settings;
    this.host.place({ typeId: type.id, levelId, at: this.at, angle, offset, handFlipped });
    this.redraw();
  }

  cancelStep(): void {
    this.host.done();
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.key === 'Escape') return this.host.done(), true;
    if (e.key !== ' ') return false;
    // 비스듬한 참조 평면에 붙어 있으면 먼저 거기에 나란하게, 그다음부터 90°씩
    const s = this.host.settings;
    const k = this.along === null ? 0 : (s.angle - this.along) / 90;
    const next = Math.abs(k - Math.round(k)) > 1e-4 ? this.along! + Math.round(k) * 90 : s.angle + 90;
    s.angle = Math.round((((next % 360) + 360) % 360) * 1e4) / 1e4;
    this.redraw();
    this.host.turned();
    return true;
  }

  redraw(): void {
    this.at = this.along = null;
    this.problem = null;
    const labels: LabelSpec[] = [];
    const { vp, settings } = this.host;
    const q = this.host.query();
    const type = currentComponentType(settings, q);
    const family = type?.family && q.get(type.family, 'family');
    const level = q.get(this.host.levelId() ?? '', 'level');
    const p = this.last && level && vp.planePoint(this.last, level.elevation);
    const out: Float32Array[] = [];
    if (type && family && level && p) {
      // 옆면이나 가운데가 참조 평면에 가까우면 거기에, 끝점이 가까우면 끝점에, 아니면 간격에 맞춘다
      const near = SNAP_PX * vp.worldPerPixel();
      let best: { at: Point2; d: number } | null = null;
      for (const c of this.host.snapPoints()) {
        const d = Math.hypot(c[0] - p.x, c[1] - p.y);
        if (d <= near && (!best || d < best.d)) best = { at: c, d };
      }
      const inc = this.host.snapIncrement();
      const step = (v: number) => roundInput(inc ? Math.round(v / inc) * inc : v);
      try {
        const make = (o: Point2) => buildFamily(family, type.values ?? {}, settings.handFlipped ? { handFlipped: true } : {}, floorFrame(o, settings.angle, levelHeight(q, level.id)));
        const lines = this.host.refLines();
        // 마우스를 움직일 때마다 다시 만들지 않게, 유형·값·각도가 같으면 담아 둔 것을 쓴다
        const key = [family, JSON.stringify([type.values, settings.angle, settings.handFlipped, levelHeight(q, level.id)])] as const;
        if (lines.length && (this.foot?.key[0] !== key[0] || this.foot.key[1] !== key[1])) this.foot = { key, points: footprint(make([0, 0])) };
        const points = lines.length ? this.foot!.points : [];
        const ref = lines.length ? snapBody({ raw: [p.x, p.y], points, lines, near, increment: inc }) : null;
        const at: Point2 = ref ? [roundInput(ref.at[0]), roundInput(ref.at[1])] : (best?.at ?? [step(p.x), step(p.y)]);
        for (const l of ref?.lines ?? []) {
          const [a, b] = [l.seg[0]!, l.seg[1]!];
          const z = level.elevation + settings.offset;
          out.push(new Float32Array([a[0], a[1], z, b[0], b[1], z]));
          this.along ??= (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
        }
        // 붙은 평면의 이름은 물체를 가리지 않게 그 아래에
        const low = points.reduce((m, q) => Math.min(m, q[1]), 0) - 18 * vp.worldPerPixel();
        if (ref) labels.push({ text: ref.lines.map((l) => shown(l.name ?? '')).join(' · '), x: at[0], y: at[1] + low, z: level.elevation + settings.offset });
        const shape = make(at);
        out.push(shapeSegments(shape, level.elevation + settings.offset));
        this.at = at;
      } catch (e) {
        if (!(e instanceof FamilyError)) throw e;
        this.problem = errorText(e.message);
      }
    }
    this.host.ghost(out);
    this.host.labels(labels);
    this.host.changed();
  }
}
