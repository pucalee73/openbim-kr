// 잘린 면의 해치를 칠하는 재질. 선을 하나하나 만들지 않고, 픽셀마다 되풀이하는 칸 안의 가장 가까운 선까지의 거리를 재어 칠한다.
// 자리는 화면 좌표에서 구한다: 도면 뷰는 늘 면을 똑바로 보므로, 픽셀 하나가 몇 mm인지와 화면 구석의 자리만 있으면 된다(큰 면의 좌표를 보간하면 끝자리가 흔들린다).
import * as THREE from 'three';
import { hatchTile, MAX_SEGS } from '../geometry/hatch';
import type { CutHatch } from '../model/types';

/** 해치 선의 굵기 (출력 mm)와 점의 지름 */
const LINE_MM = 0.05;
const DOT_MM = 0.12;

const VERTEX = `
#include <common>
#include <clipping_planes_pars_vertex>
void main() {
  #include <begin_vertex>
  #include <project_vertex>
  #include <clipping_planes_vertex>
}`;
const FRAGMENT = `
#include <common>
#include <clipping_planes_pars_fragment>
uniform vec3 ink; uniform vec3 paper;
uniform int count; uniform vec4 segs[${MAX_SEGS}];
uniform vec2 tile; uniform vec2 corner; uniform vec2 stepX; uniform vec2 stepY;
uniform float gap; uniform float density; uniform float px;
void main() {
  #include <clipping_planes_fragment>
  float a = 0.0;
  if (count < 0) a = 1.0;
  else if (count > 0) {
    vec2 p = mod(corner + stepX * gl_FragCoord.x + stepY * gl_FragCoord.y, tile);
    float d = 1e6;
    for (int i = 0; i < ${MAX_SEGS}; i++) {
      if (i >= count) break;
      vec4 s = segs[i];
      vec2 e = s.zw - s.xy;
      float l = dot(e, e);
      vec2 q = p - s.xy - e * (l > 0.0 ? clamp(dot(p - s.xy, e) / l, 0.0, 1.0) : 0.0);
      // 점은 선보다 조금 굵게
      d = min(d, length(q) - (l > 0.0 ? 0.0 : max(${(DOT_MM / 2).toFixed(3)}, px * 0.9) - max(${LINE_MM.toFixed(3)}, px) * 0.5));
    }
    a = clamp(0.5 + (max(${LINE_MM.toFixed(3)}, px) * 0.5 - d) / px, 0.0, 1.0);
    // 줄이 몇 픽셀 안으로 붙으면 평균만큼만 옅게 (물결무늬가 생기지 않게)
    a = mix(a, min(density * ${(LINE_MM * 2).toFixed(3)}, 1.0), smoothstep(0.22, 0.45, px / gap));
  }
  gl_FragColor = vec4(mix(paper, ink, a), 1.0);
  #include <colorspace_fragment>
}`;

/** @param like 단색 채움의 재질: 자르기와 스텐실을 똑같이 쓴다. */
export function hatchMaterial(h: CutHatch, like: THREE.MeshBasicMaterial): THREE.ShaderMaterial {
  const t = hatchTile(h);
  const segs = Array.from({ length: MAX_SEGS }, (_, i) => new THREE.Vector4(...(t?.segs.slice(i * 4, i * 4 + 4) ?? [0, 0, 0, 0])));
  const m = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: THREE.DoubleSide,
    clipping: true,
    uniforms: {
      ink: { value: new THREE.Color(h.color) },
      paper: { value: new THREE.Color(0xffffff) },
      count: { value: t ? t.segs.length / 4 : h.pattern === 'solid' ? -1 : 0 },
      segs: { value: segs },
      tile: { value: new THREE.Vector2(t?.w ?? 1, t?.h ?? 1) },
      corner: { value: new THREE.Vector2() },
      stepX: { value: new THREE.Vector2() },
      stepY: { value: new THREE.Vector2() },
      gap: { value: t?.gap ?? 1 },
      density: { value: t?.density ?? 0 },
      px: { value: 1 },
    },
  });
  m.clippingPlanes = like.clippingPlanes; // 상자를 따라 움직이는 바로 그 평면들
  for (const k of ['stencilWrite', 'stencilRef', 'stencilFunc', 'stencilFail', 'stencilZFail', 'stencilZPass', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits'] as const) (m as unknown as Record<string, unknown>)[k] = like[k];
  return m;
}

const [A, B, C, D, VP] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector4()];
/** 그리기 직전: 화면 구석의 자리와 픽셀마다의 걸음을 종이 mm로. u·v = 도면의 오른쪽과 위 */
export function placeHatch(m: THREE.ShaderMaterial, renderer: THREE.WebGLRenderer, camera: THREE.Camera, plane: THREE.Plane, u: THREE.Vector3, v: THREE.Vector3, scale: number): void {
  renderer.getCurrentViewport(VP);
  camera.getWorldDirection(D);
  const k = D.dot(plane.normal) || 1;
  const at = (p: THREE.Vector3, x: number, y: number) => {
    p.set(x, y, 0).unproject(camera);
    return p.addScaledVector(D, -plane.distanceToPoint(p) / k);
  };
  at(A, -1, -1);
  at(B, 1, -1).sub(A);
  at(C, -1, 1).sub(A);
  const q = m.uniforms;
  const tile = q.tile!.value as THREE.Vector2;
  const mod = (x: number, n: number) => x - Math.floor(x / n) * n;
  const sx = (q.stepX!.value as THREE.Vector2).set(B.dot(u), B.dot(v)).divideScalar(VP.z * scale);
  const sy = (q.stepY!.value as THREE.Vector2).set(C.dot(u), C.dot(v)).divideScalar(VP.w * scale);
  // 큰 수는 여기서(배정도) 덜어 낸다
  const [x, y] = [A.dot(u) / scale - sx.x * VP.x - sy.x * VP.y, A.dot(v) / scale - sx.y * VP.x - sy.y * VP.y];
  (q.corner!.value as THREE.Vector2).set(mod(x, tile.x), mod(y, tile.y));
  q.px!.value = sx.length();
  m.uniformsNeedUpdate = true;
}
