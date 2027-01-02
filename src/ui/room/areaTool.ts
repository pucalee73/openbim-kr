// 면적선 도구 (결정사항 2027-01-02 (4)): 법정 면적을 재는 선을 보여 주고, 변을 잡아 밀고 당긴다.
// 꼭짓점의 수나 이음이 달라지는 수정은 여기서 하지 않고, 물어본 뒤 바깥 경계만 스케치로 연다.
import { shown, t, tf } from '../../i18n';
import { profileOf, regionArea, type Region } from '../../geometry/clip';
import { areaEdges, basisDepth, mergeShifts, pushEdge, shapeOf, withOutline, type AreaEdge, type EdgeWall, type ShiftInput } from '../../model/areaLine';
import { levelAreas, type LevelAreas } from '../../model/floorArea';
import type { GlobalId } from '../../model/globalId';
import type { ParameterRegistry } from '../../model/parameters';
import type { ModelQuery } from '../../model/query';
import { along, crossOf, dotOf, gap, Rooms, sub, unitOf, type Segment } from '../../model/room';
import { AREA_BASES, type AreaBasis, type AreaLine, type Level, type Point2, type Profile } from '../../model/types';
import type { CommandCall } from '../../commands/types';
import { h } from '../dom';
import { help, numberInput, ro, row, sec } from '../propsPanel';
import type { Viewport } from '../viewport';
import { areaText } from './roomDraw';
import type { RoomLayer } from './roomLayer';

export interface AreaToolHost {
  readonly vp: Viewport;
  readonly layer: RoomLayer;
  readonly registry: ParameterRegistry;
  query(): ModelQuery;
  levelId(): GlobalId;
  step(): number;
  run(call: CommandCall): boolean;
  /** 경계의 모양이 바뀌는 수정: 물어보고 스케치를 연다 */
  free(asked: boolean): void;
  toast(text: string): void;
  done(): void;
  /** 고른 변이 바뀌어 속성창을 다시 그릴 때 */
  changed(): void;
  hint(text: string): void;
}

/** 변을 by만큼 옮기는 방법 */
interface Plan {
  readonly by: number;
  readonly call: CommandCall | null;
  /** 옮긴 뒤 (미리보기) */
  readonly rooms: Rooms | null;
  readonly basis: AreaBasis | null;
  /** topo = 경계의 모양이 바뀜, limit = 벽의 면에서 멈춤 */
  readonly stop: 'topo' | 'limit' | null;
}

const NEAR_PX = 9;
const INK = { in: '#1f6fd1', out: '#8a939c', none: '#c2570c', edited: '#b4232a', bad: '#c0392b' };
const mid = ([a, b]: Segment): Point2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const reach = (p: Point2, [a, b]: Segment): number => gap(p, along(a, unitOf(a, b), Math.min(Math.max(dotOf(sub(p, a), unitOf(a, b)), 0), gap(a, b))));
const f1 = (v: number) => v.toFixed(1);

export class AreaTool {
  readonly op = 'areaLine' as const;
  readonly label = t('op.areaLine');
  private last: { clientX: number; clientY: number } | null = null;
  private seen: { doc: unknown; levelId: GlobalId; edges: AreaEdge[]; table: LevelAreas | null } | null = null;
  private hot: AreaEdge | null = null;
  /** 고른 변: 가운데 점과 종류로 기억한다 (옮길 때마다 변은 새로 계산된다) */
  private mark: { kind: AreaEdge['kind']; at: Point2 } | null = null;
  private drag: { edge: AreaEdge; from: Point2; x: number; y: number; plan: Plan | null } | null = null;
  private readonly up = () => this.release();

  constructor(private readonly host: AreaToolHost) {
    window.addEventListener('pointerup', this.up);
  }
  dispose(): void {
    window.removeEventListener('pointerup', this.up);
    this.host.layer.paint = null;
    this.host.vp.canvas.style.cursor = '';
    this.host.vp.requestRender();
  }
  hint(): string {
    return t(this.drag ? 'hint.areaLine.drag' : 'hint.areaLine.pick');
  }

  rooms(): Rooms {
    return Rooms.of(this.host.query(), this.host.registry);
  }
  line(): AreaLine | undefined {
    return this.rooms().areaLineOf(this.host.levelId());
  }
  stale(): boolean {
    return !!this.line() && this.rooms().outline(this.host.levelId()).stale;
  }
  edges(): AreaEdge[] {
    const q = this.host.query();
    const levelId = this.host.levelId();
    if (this.seen?.doc !== q.doc || this.seen.levelId !== levelId) {
      const rooms = this.rooms();
      this.seen = { doc: q.doc, levelId, edges: areaEdges(rooms.outline(levelId), rooms.all(levelId).flatMap((s) => s.edges)), table: null };
    }
    return this.seen.edges;
  }
  /** 넣고 빼는 것 (그릴 때마다 다시 계산하지 않게) */
  private table(level: Level): LevelAreas {
    this.edges();
    return (this.seen!.table ??= levelAreas(this.host.query(), this.host.registry, level));
  }
  get selected(): AreaEdge | null {
    const m = this.mark;
    if (!m) return null;
    const e = this.edges().filter((x) => x.kind === m.kind).map((x) => ({ x, d: gap(mid(x.seg), m.at) })).sort((a, b) => a.d - b.d)[0];
    return e && e.d < 300 ? e.x : null;
  }
  private select(e: AreaEdge | null, moved = 0): void {
    this.mark = e && { kind: e.kind, at: along(mid(e.seg), e.n, moved) };
    this.host.changed();
  }

  /** 벽 쪽으로 미는 방향이 변의 +방향과 같으면 1 */
  private into(e: AreaEdge, w: EdgeWall): 1 | -1 {
    return dotOf(e.n, w.n) > 0 ? 1 : -1;
  }
  /** 자동으로 정한 선에서 지금 얼마나 옮겨졌나 (변의 +방향). 벽마다 다르거나 벽이 없으면 null */
  offsetOf(e: AreaEdge): number | null {
    const list = e.walls.map((w) => (w.legal - w.auto) * this.into(e, w));
    return list.length && list.every((v) => Math.abs(v - list[0]!) < 0.02) ? list[0]! : null;
  }
  /** 바깥 경계가 벽의 선 그대로인가 (자유롭게 고친 적이 없음) */
  private byWall(e: AreaEdge): boolean {
    const l = this.line();
    return e.kind === 'inner' || (!l?.add && !l?.cut);
  }
  basisOf(e: AreaEdge): AreaBasis | null {
    return e.kind === 'outer' && e.walls.length ? (AREA_BASES.find((b) => e.walls.every((w) => Math.abs(basisDepth(w, b) - w.legal) < 0.05)) ?? null) : null;
  }

  plan(e: AreaEdge, by: number): Plan {
    const levelId = this.host.levelId();
    const rooms = this.rooms();
    const line = this.line();
    const none = (stop: Plan['stop']): Plan => ({ by, call: null, rooms: null, basis: null, stop });
    if (Math.abs(by) < 0.01) return none(null);
    if (e.kind === 'line') {
      const l = this.host.query().get(e.line!, 'roomLine');
      const seg = l && rooms.lineOf(l);
      return seg ? { by, call: { command: 'roomLine.edit', args: { roomLineId: l.id, a: along(seg[0], e.n, by), b: along(seg[1], e.n, by) } }, rooms: null, basis: null, stop: null } : none(null);
    }
    const outer = e.kind === 'outer';
    const levelLine: AreaLine = line ?? { kind: 'areaLine', id: 'draft' as GlobalId, levelId };
    if (e.walls.length && this.byWall(e)) {
      let stop: Plan['stop'] = null;
      if (!outer) {
        // 내벽: 벽의 두 면 사이에서
        for (const w of e.walls) {
          const k = this.into(e, w);
          const to = Math.min(Math.max(w.legal + by * k, 0), w.far);
          if (Math.abs(to - w.legal - by * k) > 0.01) ((stop = 'limit'), (by = (to - w.legal) * k));
        }
        if (Math.abs(by) < 0.01) return none(stop);
      }
      const fits = e.walls.every((w) => w.legal + by * this.into(e, w) >= -0.01 && w.legal + by * this.into(e, w) <= w.far + 0.01);
      if (!outer || fits) {
        const basis = outer ? (AREA_BASES.find((b) => e.walls.every((w) => Math.abs(basisDepth(w, b) - w.legal - by) < 0.05)) ?? null) : null;
        const shifts: ShiftInput[] = e.walls.map((w) => {
          const to = w.legal + by * this.into(e, w);
          if (!outer) return { wallId: w.wall, inner: (to - w.auto) * w.left };
          return { wallId: w.wall, outer: Math.abs(to - w.auto) < 0.05 ? null : (basis ?? to - w.auto) };
        });
        const next = rooms.withArea(mergeShifts(levelLine, shifts));
        if (shapeOf(next.outline(levelId).regions) !== shapeOf(rooms.outline(levelId).regions)) return none('topo');
        return { by, call: { command: 'areaLine.shift', args: { levelId, shifts } }, rooms: next, basis, stop };
      }
    }
    if (!outer || !e.at) return none('topo');
    const o = rooms.outline(levelId);
    const pushed = pushEdge(o.regions, e.at, by);
    if (!pushed) return none('topo');
    const call = outlineCall(levelId, pushed.map(profileOf));
    return { by, call, rooms: rooms.withArea(withOutline(levelLine, o.base, pushed)), basis: null, stop: null };
  }

  /** 가까우면 벽의 중심선이나 마감면에 붙인다 */
  private snap(e: AreaEdge, by: number): number {
    const near = NEAR_PX * this.host.vp.worldPerPixel();
    const spots = e.walls.flatMap((w) => AREA_BASES.map((b) => (basisDepth(w, b) - w.legal) * this.into(e, w)).concat((w.auto - w.legal) * this.into(e, w)));
    const hit = spots.map((s) => ({ s, d: Math.abs(s - by) })).filter((x) => x.d < near).sort((a, b) => a.d - b.d)[0];
    const step = this.host.step() || 1;
    return hit ? hit.s : Math.round(by / step) * step;
  }

  pointerMove(ev: PointerEvent): void {
    this.last = ev;
    const p = this.host.layer.at(ev);
    const g = this.drag;
    if (g && p) {
      if (g.plan || Math.hypot(ev.clientX - g.x, ev.clientY - g.y) >= 3) {
        const by = this.snap(g.edge, dotOf(sub(p, g.from), g.edge.n));
        if (!g.plan || g.plan.by !== by) g.plan = this.plan(g.edge, by);
      }
    }
    this.redraw();
  }
  pointerDown(ev: PointerEvent): void {
    this.pointerMove(ev);
    const p = this.host.layer.at(ev);
    if (ev.button !== 0 || !p) return;
    this.select(this.hot);
    if (this.hot?.curved) this.host.toast(t('msg.areaLine.curved'));
    else if (this.hot && !this.hot.walls.length && this.hot.kind === 'inner') this.host.toast(t('msg.areaLine.fixed'));
    else if (this.hot) this.drag = { edge: this.hot, from: p, x: ev.clientX, y: ev.clientY, plan: null };
    this.redraw();
  }
  private release(): void {
    const g = this.drag;
    this.drag = null;
    if (g?.plan) this.apply(g.edge, g.plan);
    this.redraw();
  }
  private apply(e: AreaEdge, p: Plan): void {
    if (p.stop === 'topo') return this.host.free(true);
    if (!p.call || !this.host.run(p.call)) return;
    this.select(e, p.by);
    if (p.stop === 'limit') this.host.toast(t('msg.areaLine.limit'));
  }

  /** 속성창: 자동에서 옮긴 거리 */
  setOffset(v: number): void {
    const e = this.selected;
    const now = e && this.offsetOf(e);
    if (!e || now === null || !Number.isFinite(v)) return this.host.changed();
    this.apply(e, this.plan(e, v - now));
    this.host.changed();
  }
  setBasis(b: AreaBasis): void {
    const e = this.selected;
    if (!e?.walls.length || !this.byWall(e)) return;
    if (this.host.run({ command: 'areaLine.shift', args: { levelId: this.host.levelId(), shifts: e.walls.map((w) => ({ wallId: w.wall, outer: Math.abs(basisDepth(w, b) - w.auto) < 0.05 ? null : b })) } })) this.select(e, basisDepth(e.walls[0]!, b) - e.walls[0]!.legal);
  }
  canBasis(e: AreaEdge): boolean {
    return e.kind === 'outer' && e.walls.length > 0 && !e.curved && this.byWall(e);
  }

  cancelStep(): void {
    if (this.drag) return (this.drag = null), this.redraw();
    if (this.mark) return this.select(null), this.redraw();
    this.host.done();
  }
  keyDown(e: KeyboardEvent): boolean {
    if (e.key !== 'Escape') return false;
    this.cancelStep();
    return true;
  }

  redraw(): void {
    const p = this.last && this.host.layer.at(this.last);
    const near = NEAR_PX * this.host.vp.worldPerPixel();
    if (!this.drag) this.hot = p ? (this.edges().map((e) => ({ e, d: reach(p, e.seg) })).filter((x) => x.d <= near).sort((a, b) => a.d - b.d)[0]?.e ?? null) : null;
    this.host.vp.canvas.style.cursor = !this.hot || this.hot.curved ? '' : Math.abs(this.hot.n[0]) > Math.abs(this.hot.n[1]) ? 'ew-resize' : 'ns-resize';
    this.host.layer.paint = (to, font) => this.draw(to, font, p);
    this.host.hint(this.hint());
    this.host.vp.requestRender();
  }

  private draw(to: (p: Point2) => readonly [number, number], font: (size: number, weight: number) => string, p: Point2 | null): string {
    const levelId = this.host.levelId();
    const q = this.host.query();
    const level = q.get(levelId, 'level');
    if (!level) return '';
    const plan = this.drag?.plan ?? null;
    const rooms = plan?.rooms ?? this.rooms();
    const area = (r: Region) => [r.outer, ...r.holes].map((ring) => `M${ring.map((x) => to(x).map(f1).join(' ')).join('L')}z`).join('');
    const path = (l: Segment) => `M${to(l[0]).map(f1).join(' ')}L${to(l[1]).map(f1).join(' ')}`;
    const table = this.table(level);
    let out = '';
    const o = rooms.outline(levelId);
    for (const [i, s] of rooms.all(levelId).entries()) {
      const row = table.rows.find((r) => !r.check?.match(/open|twin/) && rooms.at(levelId, r.room.at) === s);
      const key = !row ? 'none' : row.counted ? 'in' : 'out';
      out += `<path data-testid="legal-${key}" d="${(o.rooms[i] ?? s.legalRegion).map(area).join('')}" fill="${INK[key]}" fill-opacity="${key === 'in' ? 0.13 : 0.1}" fill-rule="evenodd"/>`;
    }
    for (const r of o.orphans) out += `<path data-testid="legal-loose" d="${area(r)}" fill="${INK.none}" fill-opacity="0.25" fill-rule="evenodd"/>`;
    const selected = this.drag?.edge ?? this.selected;
    const list = plan?.rooms ? areaEdges(o, rooms.all(levelId).flatMap((s) => s.edges)) : this.edges();
    const auto = this.rooms().outline(levelId).base;
    const rim = auto.flatMap((r) => [r.outer, ...r.holes]).flatMap((r) => r.map((a, i): Segment => [a, r[(i + 1) % r.length]!]));
    let [halo, lines] = ['', ''];
    for (const e of list) {
      const shifted = e.walls.some((w) => Math.abs(w.legal - w.auto) > 0.05) || (e.kind === 'outer' && !plan && !rim.some((s) => Math.abs(crossOf(unitOf(...s), sub(mid(e.seg), s[0]))) < 0.5 && reach(mid(e.seg), s) < 0.5));
      const on = !plan && (e === this.hot || e === selected);
      const color = e === selected || on ? '#0b4fa8' : shifted ? INK.edited : INK.in;
      halo += `<path d="${path(e.seg)}" fill="none" stroke="#fff" stroke-width="${on ? 7 : 5.5}" stroke-opacity="0.85" stroke-linecap="square"/>`;
      lines += `<path data-testid="area-edge" data-kind="${e.kind}"${shifted ? ' data-edited="1"' : ''} d="${path(e.seg)}" fill="none" stroke="${color}" stroke-width="${on ? 4 : e.kind === 'outer' ? 2.2 : 1.5}"${e.kind === 'outer' ? '' : ' stroke-dasharray="9 4"'}/>`;
    }
    out += halo + lines;
    if (plan && !plan.rooms) {
      const color = plan.stop ? INK.bad : '#0b4fa8';
      out += `<path data-testid="area-push" d="${path([along(this.drag!.edge.seg[0], this.drag!.edge.n, plan.by), along(this.drag!.edge.seg[1], this.drag!.edge.n, plan.by)])}" fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="6 4"/>`;
    }
    // 고른 변: + 방향의 화살표
    if (selected && !this.drag) {
      const [a, b] = [to(mid(selected.seg)), to(along(mid(selected.seg), selected.n, 26 * this.host.vp.worldPerPixel()))];
      const d = [(b[0] - a[0]) / 26, (b[1] - a[1]) / 26] as const;
      out += `<path d="M${f1(a[0])} ${f1(a[1])}L${f1(b[0])} ${f1(b[1])}M${f1(b[0] - d[0] * 7 - d[1] * 5)} ${f1(b[1] - d[1] * 7 + d[0] * 5)}L${f1(b[0])} ${f1(b[1])}L${f1(b[0] - d[0] * 7 + d[1] * 5)} ${f1(b[1] - d[1] * 7 - d[0] * 5)}" fill="none" stroke="#0b4fa8" stroke-width="2"/>`;
    }
    if (plan && p) {
      const notes = [
        plan.stop === 'topo' ? t('areaLine.note.topo') : `${plan.by > 0 ? '+' : '−'}${Math.abs(Math.round(plan.by * 10) / 10)} mm${plan.basis ? ` · ${t(`areaLine.basis.${plan.basis}`)}` : ''}${plan.stop === 'limit' ? ` · ${t('areaLine.note.limit')}` : ''}`,
        ...(plan.rooms ? [tf('areaLine.note.total', { from: areaText(regionArea(this.rooms().outline(levelId).regions)), to: areaText(regionArea(o.regions)) })] : []),
      ];
      const [x, y] = to(p);
      out += notes.map((s, i) => `<text data-testid="area-note" x="${f1(x + 16)}" y="${f1(y - 14 + i * 17)}" fill="${plan.stop === 'topo' ? INK.bad : '#0b4fa8'}" class="halo" ${font(13, 700)}>${s}</text>`).join('');
    }
    return out;
  }

  /** 변을 나누는 두 실의 이름 (내벽과 구분선) */
  sides(e: AreaEdge): string[] {
    const q = this.host.query();
    const levelId = this.host.levelId();
    const rooms = this.rooms();
    return [1, -1].flatMap((k) => {
      const s = rooms.at(levelId, along(mid(e.seg), e.n, k * ((e.walls[0]?.far ?? 0) + 60)));
      const r = s && q.roomsOn(levelId).find((x) => rooms.at(levelId, x.at) === s);
      return r ? [shown(r.name)] : [];
    });
  }
}

export const outlineCall = (levelId: GlobalId, profiles: readonly Profile[]): CommandCall => ({
  command: 'areaLine.setOutline',
  args: { levelId, profiles: profiles.map((p) => ({ profile: p.outer.map((v) => [v[0], v[1]]), ...(p.holes?.length ? { holes: p.holes.map((h) => h.outer.map((v) => [v[0], v[1]])) } : {}) })) },
});

/** 경계의 모양이 바뀌는 수정을 시작할지 묻는다 */
export function askFree(root: HTMLElement, asked: boolean): Promise<boolean> {
  return new Promise((done) => {
    const answer = (a: boolean) => {
      window.removeEventListener('keydown', key, true);
      el.remove();
      done(a);
    };
    const key = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') answer(false);
    };
    const btn = (a: boolean, text: string, id: string) => {
      const b = h('button', { class: `pbtn${a ? ' primary' : ''}`, text, 'data-testid': id });
      b.addEventListener('click', () => answer(a));
      return b;
    };
    const go = btn(true, t('areaLine.free.go'), 'area-free-go');
    const el = h('div', { class: 'dlg show', 'data-testid': 'area-free-dialog' }, h('div', { class: 'box small' }, h('header', { text: t('areaLine.free.title') }), h('p', { text: `${asked ? `${t('areaLine.free.why')} ` : ''}${t('areaLine.free.body')}` }), h('footer', {}, btn(false, t('areaLine.free.cancel'), 'area-free-cancel'), go)));
    window.addEventListener('keydown', key, true);
    root.append(el);
    go.focus();
  });
}

export interface AreaPanelActions {
  mode(mode: 'room' | 'line' | 'area'): void;
  free(): void;
  reset(): void;
  confirm(): void;
  areas(): void;
}
const button = (text: string, id: string, run: () => void, on = false) => {
  const b = h('button', { class: `lv-add${on ? ' on' : ''}`, 'data-testid': id, text });
  b.addEventListener('click', () => (b.blur(), run()));
  return b;
};
/** [실] 도구의 세 가지: 실, 구분선, 면적선 */
export const modeRow = (now: 'room' | 'line' | 'area', set: AreaPanelActions['mode']): HTMLElement =>
  h('div', { class: 'ar-mode', 'aria-label': t('room.mode') }, ...(['room', 'line', 'area'] as const).map((m) => button(t(`room.mode.${m}`), `room-mode-${m}`, () => set(m), m === now)));

export function areaToolProps(tool: AreaTool, act: AreaPanelActions): HTMLElement[] {
  const line = tool.line();
  const e = tool.selected;
  const off = e && tool.offsetOf(e);
  const basis = e && tool.basisOf(e);
  const sides = e && e.kind !== 'outer' ? tool.sides(e) : [];
  return [
    h('h3', { text: tf('props.op', { op: t('op.room') }) }),
    modeRow('area', act.mode),
    row(t('areaLine.state'), ro(t(line?.add || line?.cut ? 'areaLine.state.free' : line ? 'areaLine.state.shift' : 'areaLine.state.auto')), 'prop-area-state'),
    ...(tool.stale() ? [h('div', { class: 'ar-stale', 'data-testid': 'area-stale' }, h('p', { text: t('areaLine.stale') }), button(t('areaLine.confirm'), 'area-confirm', act.confirm))] : []),
    sec(t('areaLine.edge')),
    ...(e
      ? [
          row(t('areaLine.kind'), ro(`${t(`areaLine.kind.${e.kind}`)}${sides.length === 2 ? ` (${sides.join(' / ')})` : ''}`), 'prop-area-kind'),
          ...(tool.canBasis(e) ? [h('div', { class: 'ar-basis' }, ...AREA_BASES.filter((b) => b !== 'core' || e.walls.every((w) => w.core !== null)).map((b) => button(t(`areaLine.basis.${b}`), `area-basis-${b}`, () => tool.setBasis(b), b === basis)))] : []),
          ...(off !== null && (e.kind === 'inner' || tool.canBasis(e)) && !e.curved ? [row(t('areaLine.offset'), numberInput(off, (v) => tool.setOffset(v), 'prop-area-offset')), ...(Math.abs(off) > 0.05 ? [row('', button(t('areaLine.toAuto'), 'area-to-auto', () => tool.setOffset(0)))] : [])] : []),
        ]
      : [help(t('help.areaLine.pick'))]),
    h('div', { class: 'sp-open' }, button(t('areaLine.free'), 'area-free', act.free), ...(line ? [button(t('areaLine.reset'), 'area-reset', act.reset)] : []), button(t('area.button'), 'room-areas', act.areas)),
    help(t('help.areaLine.free'), t('help.areaLine.color')),
  ];
}
