// 패밀리 편집기의 보기 도구: 줄자, 영역 묻기, 단면 상자, 그리드, 가는 선, 재료 색, 표시 필터, 형상 숨기기, 견본 벽 숨기기 (결정사항 2026-12-30 (4)).
// 프로젝트 화면과 같은 부품을 쓴다. 모두 보는 설정이라 패밀리에 저장하지 않고, 편집기를 새로 열면 처음으로 돌아간다 (그리드와 가는 선은 브라우저가 기억).
import * as THREE from 'three';
import { planeFrame, type Vec3 } from '../../geometry/workPlane';
import { t } from '../../i18n';
import type { CaptureView } from '../../mcp/tools';
import { newGlobalId, type GlobalId } from '../../model/globalId';
import { isColored } from '../../model/materials';
import type { ModelQuery } from '../../model/query';
import type { PartRole, View, View3D } from '../../model/types';
import { calc } from '../calc';
import { CAPTURE_ANGLES } from '../captureAngles';
import { h, icon } from '../dom';
import { roundTo } from '../format';
import { GRID_DEFAULT, gridSettings, type GridSettings } from '../gridPlane';
import { applyGrip, Grips } from '../grips';
import { ICONS, VIEW_ICONS } from '../icons';
import { KEY_COMMANDS } from '../keyCommands';
import { MeasureTool } from '../measureTool';
import type { ExtrusionShape, ModelView } from '../modelView';
import { Overlays } from '../overlays';
import { RegionAsk, type RegionFamily } from '../region/regionAsk';
import { NO_MATERIAL_WEIGHT, SectionBox } from '../sectionBox';
import { ViewBar } from '../viewBar';
import { viewDirection, type ScreenRect, type Viewport } from '../viewport';

export interface EditorToolsHost {
  readonly vp: Viewport;
  readonly vpHost: HTMLElement;
  readonly view: ModelView;
  /** 미리보기 문서 */
  query(): ModelQuery;
  /** 요소 구분과 이름 */
  parts(): readonly (readonly [PartRole, string])[];
  title(): string;
  linked(): boolean;
  say(msg: string, bad?: boolean): void;
  /** 고른 형상(안에 든 패밀리 포함)과 전체 */
  picked(): GlobalId | null;
  formIds(): readonly GlobalId[];
  /** 견본 벽. 바닥 위에 놓는 패밀리면 null */
  wallId(): GlobalId | null;
  /** 영역 안에 보이는 형상과 지금 패밀리 */
  describe(rect: ScreenRect): RegionFamily;
  /** 숫자 하나 묻기 */
  ask(at: { x: number; y: number }, run: (v: string) => void): void;
  /** 숨긴 형상이나 고른 것이 바뀜: 미리보기부터 다시 */
  redraw(): void;
}

const GRID_KEY = 'openbim-kr.familyGrid';
const THIN_KEY = 'openbim-kr.thinLines'; // 프로젝트 화면과 같이 쓴다
const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, v: string): void => {
  try {
    localStorage.setItem(key, v);
  } catch {
    // 이번에만
  }
};
function savedGrid(): GridSettings {
  try {
    const raw = JSON.parse(read(GRID_KEY) ?? 'null');
    return raw ? gridSettings(raw) : { ...GRID_DEFAULT, spacing: 100 }; // 창 하나를 보는 화면이라 촘촘하게
  } catch {
    return GRID_DEFAULT;
  }
}

/** 편집기에서도 되는 단축키 */
const KEYS = ['fit', 'measure', 'askRegion', 'thinLines', 'edges', 'wireframe', 'sectionBox', 'hide', 'isolate', 'endTemp'] as const;
type Key = (typeof KEYS)[number];

export class FamilyEditorTools {
  readonly bar: ViewBar;
  readonly measure: MeasureTool;
  readonly region: RegionAsk;
  readonly sectionBox: SectionBox;
  private readonly boxGrips: Grips;
  private readonly boxLabels: Overlays;
  private readonly boxBtn: HTMLButtonElement;
  private readonly wallBtn: HTMLButtonElement;
  private readonly viewId = newGlobalId();
  private look: Pick<View3D, 'showParts' | 'dimOthers' | 'colored' | 'hideEdges' | 'wireframe'> = {};
  /** 숨긴 형상 */
  readonly hidden = new Set<GlobalId>();
  private wallOff = false;
  private box: THREE.Box3 | null = null;
  private lastBox: THREE.Box3 | null = null;
  private grid = savedGrid();
  private thin = !!read(THIN_KEY);
  private keyBuf = '';
  private keyTime = 0;

  constructor(private readonly host: EditorToolsHost) {
    const { vp, vpHost, view } = host;
    const none = () => {};
    this.bar = new ViewBar({
      change: (c) => {
        const { showParts, dimOthers, colored, hideEdges, wireframe } = { ...this.look, ...c };
        this.look = { ...(showParts?.length && showParts.length < host.parts().length ? { showParts } : {}), ...(dimOthers ? { dimOthers: true as const } : {}), ...(colored === undefined ? {} : { colored }), ...(hideEdges ? { hideEdges: true as const } : {}), ...(wireframe ? { wireframe: true as const } : {}) };
        this.sync();
      },
      thinLines: () => this.run('thinLines'),
      editParts: none,
      grid: ({ on, ...c }) => {
        this.grid = { ...this.grid, ...c, ...(on === undefined ? {} : { on3d: on }) };
        write(GRID_KEY, JSON.stringify(this.grid));
        this.sync();
      },
      measure: () => this.run('measure'),
      askRegion: () => this.run('askRegion'),
      hideTemp: () => this.run('hide'),
      isolate: () => this.run('isolate'),
      endTemp: () => this.run('endTemp'),
      keepTemp: none, hideLines: none, hideInView: none, reveal: none, unhideInView: none, // 뷰에 저장하는 것이라 편집기에는 없다
    }, 'fe-');
    const extra = (svg: string, label: 'family.view.wall' | 'ribbon.sectionBox', title: 'family.view.wall.title' | 'ribbon.sectionBox.title', id: string, run: () => void) => {
      const b = h('button', { class: 'vb-icon vb-extra', title: t(title), 'aria-label': t(label), 'data-testid': id }, icon(svg), h('span', { text: t(label) }));
      b.addEventListener('click', () => (b.blur(), run()));
      return b;
    };
    this.boxBtn = extra(ICONS.sectionBox, 'ribbon.sectionBox', 'ribbon.sectionBox.title', 'fe-view-section-box', () => this.run('sectionBox'));
    this.wallBtn = extra(VIEW_ICONS.hideTemp, 'family.view.wall', 'family.view.wall.title', 'fe-view-wall', () => {
      this.wallOff = !this.wallOff;
      host.redraw();
    });
    this.bar.el.querySelector('.vb-parts')!.before(h('div', { class: 'vb-group' }, this.boxBtn, this.wallBtn));

    this.sectionBox = new SectionBox(vp);
    this.sectionBox.setThin(this.thin);
    view.onMeshesChanged = () => this.caps();
    this.boxLabels = new Overlays(vp);
    let before: ExtrusionShape | null = null;
    const small = () => host.say(t('msg.sectionBoxTooSmall'), true);
    const keep = () => {
      this.box = this.sectionBox.box.clone();
      this.sync();
    };
    this.boxGrips = new Grips({
      vp,
      preview: (_id, edit) => {
        before ??= this.sectionBox.shape();
        if (!this.sectionBox.setFromShape(edit?.shape ?? before)) this.sectionBox.setFromShape(before);
        if (!edit) before = null;
      },
      commit: (_id, edit) => {
        before = null;
        if (this.sectionBox.setFromShape(edit.shape)) keep();
        else small();
      },
      askDistance: (_id, key, at) => host.ask(at, (s) => {
        const v = calc(s);
        if (!Number.isFinite(v)) return host.say(t('msg.needNumber'), true);
        const edit = applyGrip(this.sectionBox.shape(), key, roundTo(v, 0));
        if (edit && this.sectionBox.setFromShape(edit.shape)) keep();
        else small();
      }),
      doubleClick: none,
      rejected: small,
      labels: (specs) => this.boxLabels.set(specs, null),
      alignCandidates: () => [],
      snapIncrement: () => 10,
    }, 'fe-sbox');

    this.measure = new MeasureTool({
      vp,
      edges: () => view.ids().filter((id) => view.isShown(id)).flatMap((id) => view.edgesOf(id)),
      nearEdges: () => [],
      points: () => [],
      surface: (e) => view.surfaceAt(e),
      plane: (e) => {
        const ray = vp.ray(e);
        const { frame: f } = vp.gridState;
        const n = new THREE.Vector3(...f.w);
        const on = Math.abs(ray.direction.dot(n)) > 0.02 ? new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(...f.o)) : new THREE.Plane().setFromNormalAndCoplanarPoint(ray.direction, vp.view.target);
        const p = ray.intersectPlane(on, new THREE.Vector3());
        return p && [p.x, p.y, p.z];
      },
      facing: () => {
        const d = viewDirection(vp.view.theta, vp.view.phi);
        return ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).find((a) => Math.abs(d.x * a[0] + d.y * a[1] + d.z * a[2]) > 1 - 1e-6) ?? null;
      },
      ortho: () => false,
      changed: () => {
        this.bar.setMeasure(this.measure.on);
        host.say(this.measure.on ? this.measure.hint() : '');
      },
    }, vpHost);
    this.region = new RegionAsk({
      vp,
      model: view,
      query: () => host.query(),
      view: () => this.asView(),
      camera: () => ({ theta: vp.view.theta, phi: vp.view.phi, target: vp.view.target.clone(), halfHeight: vp.view.halfHeight }),
      goTo: (_id, cam) => {
        Object.assign(vp.view, { theta: cam.theta, phi: cam.phi, halfHeight: cam.halfHeight });
        vp.view.target.copy(cam.target);
        vp.updateCamera();
      },
      linked: () => host.linked(),
      toast: (m) => host.say(m),
      armed: (on) => this.bar.setRegion(on),
      family: (rect) => host.describe(rect),
    }, vpHost);

    // 줄자와 단면 상자는 형상 고르기보다 먼저 받는다
    const c = vp.canvas;
    let took = false;
    c.addEventListener('pointerdown', (e) => {
      took = false;
      if (e.button === 1 || vp.navigating) return;
      if (this.measure.on) {
        took = true;
        if (e.button === 2) this.measure.back();
        else this.measure.pointerDown(e);
      } else if (e.button === 0) {
        took = this.sectionBox.hitTest(e);
        if (took) this.boxGrips.noteCanvasDown(e);
        if (took !== this.sectionBox.selected) {
          this.sectionBox.select(took);
          this.showGrips();
        }
      }
      if (took) e.stopImmediatePropagation();
    }, { capture: true });
    c.addEventListener('pointerup', (e) => {
      if (took && e.button !== 1) e.stopImmediatePropagation();
    }, { capture: true });
    c.addEventListener('pointermove', (e) => {
      if (vp.navigating) return;
      if (this.measure.on) return this.measure.pointerMove(e);
      this.sectionBox.hover(e);
      c.style.cursor = this.sectionBox.hovered ? 'pointer' : '';
    });
  }

  private asView(): View {
    return { kind: 'view', id: this.viewId, name: this.host.title(), viewType: '3d', ...this.look };
  }

  /** 편집기를 새로 열거나 닫을 때 */
  reset(): void {
    this.look = {};
    this.hidden.clear();
    this.wallOff = false;
    this.box = this.lastBox = null;
    this.sectionBox.select(false);
    this.measure.toggle(false);
    this.region.disarm();
    this.region.clear();
    this.keyBuf = '';
    this.grid = savedGrid();
    this.thin = !!read(THIN_KEY);
    this.sectionBox.setThin(this.thin);
  }

  /** 미리보기를 새로 만든 뒤: 보이는 것을 맞춘다 */
  sync(): void {
    const { vp, view } = this.host;
    const forms = this.host.formIds();
    for (const id of this.hidden) if (!forms.includes(id)) this.hidden.delete(id);
    const wall = this.host.wallId();
    view.setHidden(new Set(wall && this.wallOff ? [wall] : []));
    const v = this.asView();
    view.setColored(isColored(v));
    const wire = !!this.look.wireframe;
    view.setEdges(wire || !this.look.hideEdges);
    view.setWire(wire);
    this.sectionBox.setFilled(!wire);
    this.sectionBox.setOutlineShown(wire || !this.look.hideEdges);
    view.setFilter(this.look.showParts ?? null, !!this.look.dimOthers);
    this.bar.sync(v, { temp: this.hidden.size, kept: 0, revealing: false, targets: !!this.host.picked(), keptTargets: false }, this.host.parts());
    this.wallBtn.hidden = !wall;
    this.wallBtn.classList.toggle('on', this.wallOff);
    vp.setGrid({ frame: planeFrame({ z: 0 }), layer: 'paper' }, this.grid.on3d, this.grid);
    this.bar.setGrid(this.grid.on3d, this.grid);
    this.bar.setThin(this.thin);
    if (!this.boxGrips.dragging) this.sectionBox.apply(this.box ? { kind: 'box', box: this.box } : { kind: 'off' });
    this.boxBtn.classList.toggle('on', !!this.box);
    this.caps();
    this.showGrips();
    this.region.follow();
  }

  private showGrips(): void {
    const sb = this.sectionBox;
    this.boxGrips.show(sb.enabled && sb.selected ? { id: this.viewId, shape: sb.shape() } : null);
  }

  private caps(): void {
    const { view } = this.host;
    const sb = this.sectionBox;
    view.setClipping(sb.enabled ? sb.planes : null);
    const q = this.host.query();
    sb.rebuildCaps(view.visibleMeshes(), () => view.drawnMeshes(), (id) => (id && q.get(id, 'material')?.cutWeight) || NO_MATERIAL_WEIGHT);
  }

  private toggleBox(): void {
    if (this.box) {
      this.lastBox = this.box;
      this.box = null;
      this.sectionBox.select(false);
      return this.sync();
    }
    const fit = this.host.view.bounds();
    if (fit.isEmpty()) return this.host.say(t('msg.sectionBoxEmpty'), true);
    this.box = this.lastBox ?? fit.expandByScalar(100);
    this.sync();
    this.sectionBox.select(true);
    this.showGrips();
    this.host.say(t('msg.sectionBoxOn'));
  }

  private run(k: Key): void {
    const { host } = this;
    if (k === 'fit') return host.vp.fit();
    if (k === 'measure') {
      this.region.disarm();
      return this.measure.toggle();
    }
    if (k === 'askRegion') {
      this.measure.toggle(false);
      return this.region.toggle();
    }
    if (k === 'sectionBox') return this.toggleBox();
    if (k === 'thinLines') {
      this.thin = !this.thin;
      write(THIN_KEY, this.thin ? '1' : '');
      this.sectionBox.setThin(this.thin);
      return this.bar.setThin(this.thin);
    }
    if (k === 'wireframe') {
      const { wireframe, ...rest } = this.look;
      this.look = wireframe ? rest : { ...rest, wireframe: true };
      return this.sync();
    }
    if (k === 'edges') {
      const { hideEdges, ...rest } = this.look;
      this.look = hideEdges ? rest : { ...rest, hideEdges: true };
      return this.sync();
    }
    if (k === 'endTemp') this.hidden.clear();
    else {
      const id = host.picked();
      if (!id) return host.say(t('family.view.pickFirst'), true);
      if (k === 'hide') this.hidden.add(id);
      else for (const x of host.formIds()) if (x !== id) this.hidden.add(x);
    }
    host.redraw();
  }

  /** 도구가 쓴 글쇠면 true. 글자 칸에 쓰는 중에는 부르지 않는다 */
  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && this.region.armed) return this.region.disarm(), true;
    if (this.measure.on && this.measure.keyDown(e)) return true;
    if (e.key === 'Escape' && this.sectionBox.selected) return this.sectionBox.select(false), this.showGrips(), true;
    if (e.ctrlKey || e.metaKey || e.altKey || !/^[a-zA-Z]$/.test(e.key)) return false;
    const now = performance.now();
    if (now - this.keyTime > 900) this.keyBuf = '';
    this.keyTime = now;
    this.keyBuf = (this.keyBuf + e.key.toUpperCase()).slice(-2);
    const cmd = KEYS.find((k) => k === KEY_COMMANDS[this.keyBuf]);
    if (!cmd) return false;
    this.keyBuf = '';
    this.run(cmd);
    return true;
  }

  /** 형상 계산이 끝날 때까지 */
  async whenDrawn(timeout: number): Promise<boolean> {
    const end = performance.now() + timeout;
    while (this.host.view.busy) {
      if (performance.now() > end) return false;
      await new Promise((r) => setTimeout(r, 50));
    }
    return true;
  }

  /** 편집기 화면을 PNG(base64)로. 사용자의 화면은 그대로 */
  capture(view: CaptureView): string {
    const { vp } = this.host;
    if (view === 'current') return vp.snapshot();
    const was = { theta: vp.view.theta, phi: vp.view.phi, halfHeight: vp.view.halfHeight, target: vp.view.target.clone() };
    try {
      [vp.view.theta, vp.view.phi] = CAPTURE_ANGLES[view];
      vp.fit();
      return vp.snapshot();
    } finally {
      const { target, ...rest } = was;
      Object.assign(vp.view, rest);
      vp.view.target.copy(target);
      vp.updateCamera();
    }
  }
}
