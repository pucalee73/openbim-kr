// 구성요소(바닥 위에 놓는 패밀리) 놓기: 마우스가 가리키는 자리에 미리 보이고 클릭하면 놓는다. Space로 90°씩 돌린다.
import { t } from '../../i18n';
import { buildFamily, FamilyError, floorFrame, levelHeight } from '../../model/family';
import type { GlobalId } from '../../model/globalId';
import type { ModelQuery } from '../../model/query';
import type { Point2 } from '../../model/types';
import { roundInput } from '../../model/units';
import type { Viewport } from '../viewport';
import { currentComponentType, type ComponentSettings } from './openingPanel';
import { shapeSegments } from './shapeLines';

export interface ComponentHost {
  readonly vp: Viewport;
  query(): ModelQuery;
  levelId(): GlobalId | null;
  snapIncrement(): number;
  /** 다른 요소의 끝점 */
  snapPoints(): readonly Point2[];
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

export class ComponentTool {
  readonly op = 'component' as const;
  readonly label = t('op.component');
  private last: PointerEvent | null = null;
  private at: Point2 | null = null;
  private problem: string | null = null;

  constructor(private readonly host: ComponentHost) {}

  hint(): string {
    return this.problem ?? t('hint.component');
  }

  dispose(): void {
    this.host.ghost([]);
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
    this.host.settings.angle = (this.host.settings.angle + 90) % 360;
    this.redraw();
    this.host.turned();
    return true;
  }

  redraw(): void {
    this.at = null;
    this.problem = null;
    const { vp, settings } = this.host;
    const q = this.host.query();
    const type = currentComponentType(settings, q);
    const family = type?.family && q.get(type.family, 'family');
    const level = q.get(this.host.levelId() ?? '', 'level');
    const p = this.last && level && vp.planePoint(this.last, level.elevation);
    const out: Float32Array[] = [];
    if (type && family && level && p) {
      // 끝점이 가까우면 끝점에, 아니면 간격에 맞춘다
      const near = SNAP_PX * vp.worldPerPixel();
      let best: { at: Point2; d: number } | null = null;
      for (const c of this.host.snapPoints()) {
        const d = Math.hypot(c[0] - p.x, c[1] - p.y);
        if (d <= near && (!best || d < best.d)) best = { at: c, d };
      }
      const inc = this.host.snapIncrement();
      const step = (v: number) => roundInput(inc ? Math.round(v / inc) * inc : v);
      const at: Point2 = best?.at ?? [step(p.x), step(p.y)];
      try {
        const shape = buildFamily(family, type.values ?? {}, settings.handFlipped ? { handFlipped: true } : {}, floorFrame(at, settings.angle, levelHeight(q, level.id)));
        out.push(shapeSegments(shape, level.elevation + settings.offset));
        this.at = at;
      } catch (e) {
        if (!(e instanceof FamilyError)) throw e;
        this.problem = e.message;
      }
    }
    this.host.ghost(out);
    this.host.changed();
  }
}
