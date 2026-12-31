// 대지경계선과 정북 방향 높이 제한을 그린다 (결정사항 2026-12-31 (5)). 넘은 부분은 빨갛게.
// 단면도에서는 자른 자리의 제한선만, 평면도에서는 거리가 바뀌는 선만 보인다.
import * as THREE from 'three';
import { envelope, overLimit, setback, type Lot, type Setback } from '../geometry/setback';
import type { Vec3 } from '../geometry/workPlane';
import type { GlobalId } from '../model/globalId';
import { arcPoints, bulgeOf, profileToLoop } from '../model/profile';
import type { Site } from '../model/types';
import { addFatSegments } from './highlight';
import type { Viewport } from './viewport';

const LOT = 0xc2255c;
const LINE = 0x0b7285;
const FILL = 0x22b8cf;
const RED = 0xe03131;

export interface SiteOver {
  readonly id: GlobalId;
  readonly height: number;
  readonly short: number;
}
export type SiteLook = 'full' | 'plan' | { readonly normal: Vec3; readonly at: Vec3 };

/** 대지경계선을 짧은 변들로. 호는 잘게 */
export function lotOf(site: Site | undefined): Lot | null {
  if (!site?.boundary) return null;
  const loop = profileToLoop(site.boundary);
  const pts: [number, number][] = [];
  const edges: number[] = [];
  loop.forEach((v, i) => {
    const b = bulgeOf(v);
    for (const p of [v, ...(b ? arcPoints(v, loop[(i + 1) % loop.length]!, b) : [])]) pts.push([p[0], p[1]]), edges.push(i);
  });
  return { pts, edges };
}
export const northOf = (s: Site): number => (s.trueNorth ?? 0) + (s.setback?.south ? 180 : 0);
export const baseOf = (s: Site): number => s.setback?.base ?? s.ground ?? 0;
export function setbackOf(site: Site | undefined): Setback | null {
  const lot = lotOf(site);
  return lot && site?.setback ? setback(lot, northOf(site), site.setback, site.boundarySides) : null;
}

export class SiteView {
  private readonly group = new THREE.Group();
  private readonly red = new THREE.Group();
  private key = '';

  constructor(private readonly vp: Viewport) {
    this.group.name = 'site';
    this.red.name = 'siteOver';
    vp.scene.add(this.group, this.red);
  }

  private static empty(g: THREE.Group): void {
    for (const o of [...g.children] as THREE.Mesh[]) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
    g.clear();
  }

  /** @param look 뷰의 종류. 단면도는 자르는 면 */
  draw(site: Site | undefined, look: SiteLook, hideLot: boolean): void {
    const key = JSON.stringify([site?.boundary, site?.boundarySides, site?.setback, site?.trueNorth, site?.ground, look, hideLot]);
    if (key === this.key) return;
    this.key = key;
    SiteView.empty(this.group);
    const lot = lotOf(site);
    this.vp.requestRender();
    if (!lot || !site) return;
    const cut = typeof look === 'object' ? look : null;
    const z = site.ground ?? 0;
    if (!hideLot && !cut) addFatSegments(this.group, lot.pts.flatMap((p, i) => { const q = lot.pts[(i + 1) % lot.pts.length]!; return [p[0], p[1], z, q[0], q[1], z]; }), LOT, 2, this.vp, 6, [], look === 'full');
    const s = setbackOf(site);
    if (!s || site.setback!.hidden) return;
    const e = envelope(s, site.setback!, baseOf(site));
    if (look === 'plan') {
      if (e.marks.length) addFatSegments(this.group, e.marks.flatMap((m) => [...m.a, ...m.b]), LINE, 1.2, this.vp, 6, []);
      return;
    }
    if (cut) {
      const d = (p: Vec3) => (p[0] - cut.at[0]) * cut.normal[0] + (p[1] - cut.at[1]) * cut.normal[1] + (p[2] - cut.at[2]) * cut.normal[2];
      const segs: number[] = [];
      for (const f of e.faces) {
        const on: Vec3[] = [];
        f.forEach((p, i) => {
          const q = f[(i + 1) % f.length]!;
          const [a, b] = [d(p), d(q)];
          if (a >= 0 !== b >= 0) on.push([0, 1, 2].map((k) => p[k]! + ((q[k]! - p[k]!) * a) / (a - b)) as unknown as Vec3);
        });
        if (on.length === 2) segs.push(...on[0]!, ...on[1]!);
      }
      if (segs.length) addFatSegments(this.group, segs, LINE, 2, this.vp, 14, []);
      return;
    }
    const tris = e.faces.flatMap((f) => f.slice(2).flatMap((p, i) => [...f[0]!, ...f[i + 1]!, ...p]));
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(tris, 3));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: FILL, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
    m.renderOrder = 5;
    this.group.add(m);
    addFatSegments(this.group, e.lines.flatMap(([a, b]) => [...a, ...b]), LINE, 1.2, this.vp, 6, [], true);
  }

  /** 넘은 부분을 찾아 칠한다. parts = 요소마다의 삼각형 */
  check(site: Site | undefined, parts: Iterable<readonly [GlobalId, Float64Array]>): SiteOver[] {
    this.clearOver();
    const s = setbackOf(site);
    if (!s || !site?.setback) return [];
    const out: SiteOver[] = [];
    const tris: number[] = [];
    for (const [id, t] of parts) {
      const o = overLimit(s, site.setback, baseOf(site), t);
      if (!o) continue;
      out.push({ id, height: o.height, short: o.short });
      for (const v of o.tris) tris.push(v);
    }
    if (tris.length) {
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(tris, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: RED, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, transparent: true, opacity: 0.75 }));
      m.renderOrder = 4;
      this.red.add(m);
    }
    this.vp.requestRender();
    return out.sort((a, b) => b.short - a.short);
  }

  clearOver(): void {
    if (!this.red.children.length) return;
    SiteView.empty(this.red);
    this.vp.requestRender();
  }
  /** 넘은 부분은 3D와 입면도에서만 */
  showOver(on: boolean): void {
    this.red.visible = on;
  }

  /** 시험용 */
  get state() {
    return { parts: this.group.children.length, over: this.red.children.length };
  }

  bounds(site: Site | undefined): THREE.Box3 {
    const b = new THREE.Box3();
    for (const p of lotOf(site)?.pts ?? []) b.expandByPoint(new THREE.Vector3(p[0], p[1], site!.ground ?? 0));
    return b;
  }
}
