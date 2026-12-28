// 선 강조 (레빗의 사전 강조처럼): WebGL 기본 선은 굵기를 바꿀 수 없어 three.js의 굵은 선(Line2)을 쓴다.
// - hover: 마우스를 올린 선 — 연한 발광 + 파란 선
// - picked: 고른 선 — 진한 발광 + 굵은 파란 선
import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { Point2 } from '../model/types';
import type { Viewport } from './viewport';

/** box…: 단면 상자의 테두리. 화면을 크게 두르는 선이라 다른 강조보다 가늘게 (콜리, 2026-12-28) */
export type HighlightKind = 'hover' | 'picked' | 'boxHover' | 'boxPicked';

const BLUE = 0x1f6fd1;
const GLOW = 0x5aa0ff;

const STYLE: Record<HighlightKind, { glow: number; glowOpacity: number; core: number }> = {
  hover: { glow: 7, glowOpacity: 0.22, core: 2 },
  picked: { glow: 12, glowOpacity: 0.45, core: 3 },
  boxHover: { glow: 4, glowOpacity: 0.2, core: 1 },
  boxPicked: { glow: 5, glowOpacity: 0.35, core: 1.5 },
};

function fat(points: readonly THREE.Vector3[], color: number, widthPx: number, opacity: number, vp: Viewport, order: number): Line2 {
  const g = new LineGeometry();
  g.setPositions(points.flatMap((p) => [p.x, p.y, p.z]));
  const m = new LineMaterial({ color, linewidth: widthPx, transparent: true, opacity, depthTest: false, worldUnits: false });
  m.resolution.set(vp.width, vp.height);
  const line = new Line2(g, m);
  line.computeLineDistances();
  line.renderOrder = order;
  return line;
}

/** 점열(닫힌 루프면 closed) 강조 객체 두 개(발광 + 선)를 group에 넣는다 */
export function addHighlight(group: THREE.Object3D, pts: readonly Point2[], z: number, kind: HighlightKind, vp: Viewport, closed = false): void {
  if (pts.length < 2) return;
  const v = pts.map((p) => new THREE.Vector3(p[0], p[1], z));
  if (closed) v.push(v[0]!.clone());
  const s = STYLE[kind];
  group.add(fat(v, GLOW, s.glow, s.glowOpacity, vp, 9));
  group.add(fat(v, BLUE, s.core, 1, vp, 13));
}

/** 3D 선분들 강조 (positions: 두 점씩 XYZ). 단면 상자 테두리처럼 높이가 제각각인 선에 */
export function addSegmentsHighlight(group: THREE.Object3D, positions: readonly number[], kind: HighlightKind, vp: Viewport): void {
  const s = STYLE[kind];
  for (const [color, width, opacity, order] of [
    [GLOW, s.glow, s.glowOpacity, 9],
    [BLUE, s.core, 1, 13],
  ] as const) {
    const g = new LineSegmentsGeometry();
    g.setPositions(positions as number[]);
    const m = new LineMaterial({ color, linewidth: width, transparent: true, opacity, depthTest: false, worldUnits: false });
    m.resolution.set(vp.width, vp.height);
    const l = new LineSegments2(g, m);
    l.renderOrder = order;
    group.add(l);
  }
}

/** 굵기(px)가 일정한 선분들. planes로 자른다 (잘린 면 외곽선). hidden = 앞의 물체에 가려진다 (3D */
export function addFatSegments(group: THREE.Object3D, positions: number[], color: number, width: number, vp: Viewport, order: number, planes: THREE.Plane[], hidden = false): THREE.Mesh {
  const g = new LineSegmentsGeometry();
  g.setPositions(positions);
  const m = new LineMaterial({ color, linewidth: width, depthTest: hidden, worldUnits: false });
  if (hidden) {
    // 잘린 면을 비스듬히 봐도 선의 반쪽이 그 면에 묻히지 않게 조금 앞으로
    m.polygonOffset = true;
    m.polygonOffsetFactor = -4;
    m.polygonOffsetUnits = -4;
  }
  m.clippingPlanes = planes;
  m.resolution.set(vp.width, vp.height);
  const l = new LineSegments2(g, m);
  l.renderOrder = order;
  l.onBeforeRender = () => m.resolution.set(vp.width, vp.height); // 창 크기가 바뀌어도 굵기 그대로
  group.add(l);
  return l;
}
