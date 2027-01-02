// 열린 평면도·단면도·입면도 → 도면(선, 글자). 화면에 보이는 것만, 모형 크기 그대로.
import { HiddenLine, type CutPlane, type ViewAxes, type V3 } from '../../geometry/hiddenLine';
import { jointLines, surfaceOn, type Uv } from '../../geometry/surface';
import { hatchLines } from '../../geometry/hatch';
import { shown, t } from '../../i18n';
import { closedLoops, LineSet, type DrawEntity, type DrawLayer, type Drawing } from '../../io/drawing';
import { dimensionLayout, sideOf, viewScale, type DrawingView } from '../../model/dimension';
import { Families, isFamily } from '../../model/family';
import type { GlobalId } from '../../model/globalId';
import type { ParameterRegistry } from '../../model/parameters';
import { bulgeThrough, profileToLoop, tessellateChain } from '../../model/profile';
import type { ModelQuery } from '../../model/query';
import type { Element } from '../../model/types';
import { cutFaces, envelope } from '../../geometry/setback';
import { baseOf, setbackOf } from '../siteView';
import type { PaintOf } from '../batchDraw';
import { DOT, LINE, dimensionShapes } from '../dim/dimDraw';
import { roomLabel, SEPARATOR } from '../room/roomDraw';
import { Rooms, visibleLine } from '../../model/room';
import type { ShownItem } from '../modelView';
import { levelText } from '../viewNotes';

export interface ViewScene {
  readonly view: DrawingView;
  readonly q: ModelQuery;
  readonly registry: ParameterRegistry;
  readonly items: readonly ShownItem[];
  readonly cutLines: readonly { readonly material: GlobalId | null; readonly weight: number; readonly segs: readonly number[] }[];
  /** 잘린 면의 닫힌 윤곽: 해치 */
  readonly cutAreas?: readonly { readonly material: GlobalId | null; readonly segs: readonly number[] }[];
  readonly planes: readonly CutPlane[];
  readonly cut: CutPlane | null;
  readonly paintOf: PaintOf;
  /** 요소가 아닌 것(링크한 .obm)의 재료와 이름 */
  readonly linked?: { material(key: string | null): { readonly name: string } | null; name(id: GlobalId): string | null };
}

/** 보이는 선의 굵기 (mm) */
const SEEN = 0.09;
/** 겉면의 줄눈 (mm) */
const JOINT = 0.05;
/** 화면의 글자 크기(글꼴의 높이)에 대한 CAD 글자 높이(대문자 높이)의 비율 */
const CAP = 0.72;

/** 도면층과 스케치업 태그에 쓰는 요소의 종류 */
export function kindName(el: Element | undefined): string {
  const k = el?.recipe.kind;
  if (!el || !k) return t('drawing.layer.generic');
  if (k === 'wall' || k === 'floor' || k === 'ceiling') return t(`drawing.layer.${k}`);
  if (el.ifcClass === 'IfcWindow') return t('drawing.layer.window');
  if (el.ifcClass === 'IfcDoor') return t('drawing.layer.door');
  if (el.ifcClass.startsWith('IfcStair')) return t('drawing.layer.stair');
  if (el.ifcClass === 'IfcRailing') return t('drawing.layer.railing');
  if (el.ifcClass.startsWith('IfcFurni')) return t('drawing.layer.furniture');
  if (el.ifcClass === 'IfcSanitaryTerminal') return t('drawing.layer.sanitary');
  return t('drawing.layer.generic');
}

export function viewDrawing(s: ViewScene): Drawing {
  const { view, q, registry } = s;
  const side = sideOf(view);
  const axes: ViewAxes = side ? { u: [side.u[0], side.u[1], 0], v: [0, 0, 1], back: [-side.look[0], -side.look[1], 0] } : { u: [1, 0, 0], v: [0, 1, 0], back: [0, 0, 1] };
  const flat = (p: ArrayLike<number>, i: number, z = 0): readonly [number, number] => [axes.u[0] * p[i]! + axes.u[1] * p[i + 1]!, side ? p[i + 2]! + z : p[i + 1]!];
  const layers = new Map<string, DrawLayer>();
  const layer = (name: string, weight: number, dash?: 'center') => {
    if (!layers.has(name)) layers.set(name, { name, weight, ...(dash ? { dash } : {}) });
    return name;
  };
  const lines = new LineSet();

  // 1. 잘린 선. 굵은 것부터: 두 재료가 맞닿은 선은 굵은 쪽으로
  for (const c of [...s.cutLines].sort((a, b) => b.weight - a.weight)) {
    const m = c.material ? q.get(c.material, 'material') : undefined;
    const name = layer(`${t('drawing.layer.cut')}-${m ? shown(m.name) : s.linked?.material(c.material)?.name || t('drawing.layer.generic')}`, c.weight);
    for (let i = 0; i < c.segs.length; i += 6) lines.add(name, [...flat(c.segs, i), ...flat(c.segs, i + 3)]);
  }

  // 2. 그 너머로 보이는 선
  const hl = new HiddenLine(axes, s.planes, s.cut);
  for (const it of s.items) {
    for (const c of it.cuts) if (!s.paintOf(c.material, c.finish).transparency) hl.add({ ...it, start: c.start, count: c.count });
  }
  const { back } = axes;
  for (const it of s.items) {
    const name = `${t('drawing.layer.seen')}-${s.linked?.name(it.id) ?? kindName(q.get(it.id, 'element'))}`;
    const put = (a: ArrayLike<number>, i: number) => {
      const p: V3 = [a[i]!, a[i + 1]!, a[i + 2]! + it.z];
      const r: V3 = [a[i + 3]!, a[i + 4]!, a[i + 5]! + it.z];
      for (const seg of hl.visible(p, r)) lines.add(layer(name, SEEN), seg);
    };
    for (let i = 0; i + 5 < it.edges.length; i += 6) put(it.edges, i);
    // 곡면은 앞면과 뒷면이 갈리는 변만
    for (let i = 0; i + 11 < it.outline.length; i += 12) {
      const [a, b] = [6, 9].map((k) => back[0] * it.outline[i + k]! + back[1] * it.outline[i + k + 1]! + back[2] * it.outline[i + k + 2]!) as [number, number];
      if (a < 0 !== b < 0 && Math.max(Math.abs(a), Math.abs(b)) > 1e-3) put(it.outline, i);
    }
  }

  // 2-1. 겉면의 줄눈: 보는 쪽을 향한 면마다. 가는 줄눈은 가운데 선 하나로, 1/30보다 자세하면 두 줄로
  const double = viewScale(view) <= 30;
  for (const it of s.items) {
    for (const c of it.cuts) {
      const p = s.paintOf(c.material, c.finish);
      if (!p.surface || p.transparency || !it.nor) continue;
      const name = layer(t('drawing.layer.surface'), JOINT);
      const faces = new Map<string, { on: ReturnType<typeof surfaceOn>; tris: number[]; at(u: number, v: number): V3 }>();
      for (let i = c.start; i + 2 < c.start + c.count; i += 3) {
        const k = [0, 1, 2].map((e) => (it.index ? it.index[i + e]! : i + e) * 3) as [number, number, number];
        const n: V3 = [it.nor[k[0]]!, it.nor[k[0] + 1]!, it.nor[k[0] + 2]!];
        if (back[0] * n[0] + back[1] * n[1] + back[2] * n[2] < 0.02 || (it.dress?.wall && Math.abs(n[2]) > 0.9)) continue;
        const pt = k.map((j): V3 => [it.pos[j]!, it.pos[j + 1]!, it.pos[j + 2]! + it.z]) as [V3, V3, V3];
        const key = `${n.map((x) => Math.round(x * 1e4)).join()},${Math.round((n[0] * pt[0][0] + n[1] * pt[0][1] + n[2] * pt[0][2]) * 10)}`;
        const on = faces.get(key)?.on ?? surfaceOn(p.surface, n, pt[0], it.dress);
        const [a, b, d] = pt.map((q) => on.chart.uv(q)) as [Uv, Uv, Uv];
        const D = (b[0] - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (b[1] - a[1]);
        if (Math.abs(D) < 1e-6) continue;
        // 편 자리 → 원래 자리. 휜 벽은 짧은 평면마다 따로 편다
        const at = (u: number, w: number): V3 => {
          const s1 = ((u - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (w - a[1])) / D;
          const s2 = ((b[0] - a[0]) * (w - a[1]) - (u - a[0]) * (b[1] - a[1])) / D;
          const x = (e: 0 | 1 | 2) => pt[0][e] + (pt[1][e] - pt[0][e]) * s1 + (pt[2][e] - pt[0][e]) * s2;
          return [x(0), x(1), x(2)];
        };
        let f = faces.get(key);
        if (!f) faces.set(key, (f = { on, tris: [], at }));
        f.tris.push(...a, ...b, ...d);
      }
      for (const { on, at, tris } of faces.values()) for (const [a, b, x, y] of jointLines(on.size, on.origin, tris, double)) for (const seg of hl.visible(at(a, b), at(x, y))) lines.add(name, seg);
    }
  }

  // 3. 문 열리는 표시
  const level = view.viewType === 'plan' ? q.get(view.levelId, 'level') : undefined;
  if (view.viewType === 'plan' && level) {
    const at = level.elevation + view.cutHeight;
    const all = Families.of(q, registry);
    for (const { id } of s.items) {
      const el = q.get(id, 'element');
      if (!isFamily(el)) continue;
      const shape = all.shape(el);
      const z = q.baseZ(el, registry);
      if (!shape?.symbol.length || z >= at || z + shape.height <= level.elevation + view.viewDepth) continue;
      const name = layer(t('drawing.layer.symbol'), SEEN);
      for (const l of shape.symbol) {
        const pts = tessellateChain([[l.a[0], l.a[1], l.mid ? bulgeThrough(l.a, l.b, l.mid) : 0], [l.b[0], l.b[1]]]);
        pts.slice(1).forEach((p, i) => lines.add(name, [pts[i]![0], pts[i]![1], p[0], p[1]]));
      }
    }
  }
  const bounds = lines.bounds;
  const scale = viewScale(view);

  // 3-1. 잘린 면의 해치. 선보다 먼저 넣어 아래에 깔린다
  const hatches: DrawEntity[] = [];
  for (const a of view.hideHatch ? [] : (s.cutAreas ?? [])) {
    const h = s.paintOf(a.material).hatch;
    if (!h || h.pattern === 'empty') continue;
    const segs: (readonly [number, number, number, number])[] = [];
    for (let i = 0; i < a.segs.length; i += 6) segs.push([...flat(a.segs, i), ...flat(a.segs, i + 3)]);
    const loops = closedLoops(segs);
    if (!loops.length) continue;
    const m = a.material ? q.get(a.material, 'material') : undefined;
    hatches.push({
      t: 'hatch', loops, color: h.color, name: h.pattern === 'solid' ? 'SOLID' : `BIMBLY_${h.pattern.toUpperCase()}`,
      layer: layer(`${t('drawing.layer.hatch')}-${m ? shown(m.name) : s.linked?.material(a.material)?.name || t('drawing.layer.generic')}`, JOINT),
      lines: hatchLines(h).map((l) => ({ angle: l.angle, base: [l.base[0] * scale, l.base[1] * scale], offset: [l.offset[0] * scale, l.offset[1] * scale], dashes: l.dashes.map((d) => d * scale) })),
    });
  }
  const entities: DrawEntity[] = [...hatches, ...lines.entities()];

  // 4. 레벨선 (단면도·입면도)
  if (side && bounds) {
    const name = layer(t('drawing.layer.level'), SEEN, 'center');
    const [x0, x1] = [bounds[0] - 12 * scale, bounds[2] + 12 * scale];
    for (const l of q.levels()) {
      entities.push({ t: 'poly', layer: name, pts: [[x0, l.elevation, 0], [x1, l.elevation, 0]], closed: false });
      const size = 2.5 * CAP * scale;
      entities.push({ t: 'text', layer: name, at: [x1 + scale, l.elevation + 0.6 * scale], size, angle: 0, align: 'left', text: shown(l.name) });
      entities.push({ t: 'text', layer: name, at: [x1 + scale, l.elevation - 0.6 * scale - size], size, angle: 0, align: 'left', text: levelText(l.elevation).replace('−', '-') });
    }
  }

  // 5. 대지경계선(평면도)과 정북 방향 높이 제한(평면도·단면도). 건물의 선과 겹쳐도 끊지 않는다
  const site = q.all('site')[0];
  if (site?.boundary && view.viewType === 'plan') {
    const name = layer(t('drawing.layer.lot'), 0.35, 'center');
    entities.push({ t: 'poly', layer: name, pts: profileToLoop(site.boundary).map((p) => [p[0], p[1], p[2] ?? 0] as const), closed: true });
  }
  const limit = site?.setback && !site.setback.hidden ? setbackOf(site) : null;
  if (limit && view.viewType !== 'elevation') {
    const name = layer(t('drawing.layer.setback'), 0.15, 'center');
    const e = envelope(limit, site!.setback!, baseOf(site!));
    const segs = view.viewType === 'section' ? cutFaces(e.faces, { normal: [side!.look[0], side!.look[1], 0], at: [view.line[0][0], view.line[0][1], 0] }) : e.marks.map((m) => [m.a, m.b] as const);
    const own = new LineSet();
    for (const [a, b] of segs) own.add(name, [...flat(a, 0), ...flat(b, 0)]);
    entities.push(...own.entities());
  }

  // 6. 치수 (선과 글자로)
  for (const d of q.all('dimension')) {
    if (d.viewId !== view.id) continue;
    const type = q.get(d.typeId, 'dimensionType');
    const l = type && dimensionLayout(d, q, registry);
    if (!l) continue;
    const name = layer(t('drawing.layer.dimension'), LINE);
    // 화면과 같은 셈을 하되 y만 뒤집는다
    const g = dimensionShapes(l, type, (p) => [p[0], -p[1]], scale);
    const up = (p: readonly [number, number]): readonly [number, number] => [p[0], -p[1]];
    for (const [a, b] of [...g.lines, ...g.slashes]) entities.push({ t: 'poly', layer: name, pts: [[...up(a), 0], [...up(b), 0]], closed: false });
    for (const p of g.dots) entities.push({ t: 'circle', layer: name, c: up(p), r: DOT * scale });
    for (const a of g.arrows) entities.push({ t: 'fill', layer: name, pts: a.map(up) });
    for (const x of g.texts) {
      const r = (x.angle * Math.PI) / 180;
      entities.push({ t: 'text', layer: name, at: [x.at[0] + Math.sin(r) * x.up, -x.at[1] + Math.cos(r) * x.up], size: x.size * CAP, angle: -x.angle, align: 'center', text: x.text, width: type.widthFactor });
    }
  }

  // 7. 실 이름표와 실 구분선 (평면도)
  if (view.viewType === 'plan') {
    const rooms = Rooms.of(q, registry);
    for (const l of q.all('roomLine')) {
      const seg = l.levelId === view.levelId && rooms.lineOf(l);
      if (!seg) continue;
      const [a, b] = visibleLine(seg, view.levelId, rooms);
      entities.push({ t: 'poly', layer: layer(t('drawing.layer.roomLine'), SEPARATOR, 'center'), pts: [[a[0], a[1], 0], [b[0], b[1], 0]], closed: false });
    }
    for (const r of q.roomsOn(view.levelId)) {
      const name = layer(t('drawing.layer.room'), SEEN);
      for (const x of roomLabel(r, rooms.of(r))) entities.push({ t: 'text', layer: name, at: [r.at[0], r.at[1] - x.dy * scale], size: x.size * CAP * scale, angle: 0, align: 'center', text: x.text });
    }
  }
  return { layers: [...layers.values()], entities, lineScale: scale / 4 };
}
