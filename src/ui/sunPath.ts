// 태양 길: 태양과 그림자 설정을 열어 둔 동안 3D 뷰에 방위와 그날 해가 지나는 길, 하지와 동지의 길을 그린다
import * as THREE from 'three';
import { sunPosition, sunVector, type SolarSite } from '../geometry/sun';
import type { SunTime } from '../model/types';

const line = (pts: THREE.Vector3[], color: number, opacity = 1) =>
  new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));

function label(text: string, color: string, size: number): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.font = '600 76px Pretendard, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = color;
  g.fillText(text, 64, 68);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  s.scale.setScalar(size);
  return s;
}

export class SunPath {
  private readonly group = new THREE.Group();

  constructor(scene: THREE.Scene) {
    this.group.name = 'sunPath';
    this.group.visible = false;
    scene.add(this.group);
  }

  get visible(): boolean {
    return this.group.visible;
  }

  hide(): void {
    this.group.visible = false;
  }

  /** @param names 북·동·남·서 */
  show(site: SolarSite, t: SunTime, box: THREE.Box3, ground: number, names: readonly [string, string, string, string]): void {
    const g = this.group;
    for (const o of [...g.children] as THREE.Mesh[]) {
      const m = o.material as THREE.SpriteMaterial;
      m.map?.dispose();
      m.dispose();
      if (!(o as unknown as THREE.Sprite).isSprite) o.geometry.dispose(); // 스프라이트의 형상은 three가 함께 쓴다
    }
    g.clear();
    g.visible = true;
    const c = box.getCenter(new THREE.Vector3()).setZ(ground);
    const R = Math.max(3000, box.getSize(new THREE.Vector3()).length() * 0.62);
    const at = (v: readonly [number, number, number], r = R) => c.clone().add(new THREE.Vector3(...v).multiplyScalar(r));
    const compass = (az: number, r: number) => at(sunVector({ azimuth: az, altitude: 0 }, site.trueNorth), r);
    g.add(line(Array.from({ length: 121 }, (_, i) => compass(i * 3, R)), 0x8a97a4));
    for (let az = 0; az < 360; az += 15) g.add(line([compass(az, R), compass(az, R * (az % 90 ? 1.02 : 1.05))], 0x8a97a4));
    names.forEach((n, i) => {
      const s = label(n, i ? '#5b6772' : '#d02b2b', R * 0.13);
      s.position.copy(compass(i * 90, R * 1.13));
      g.add(s);
    });
    const arc = (day: SunTime): THREE.Vector3[] => {
      const pts: THREE.Vector3[] = [];
      for (let m = 0; m < 1440; m += 6) {
        const p = sunPosition(site, { ...day, minute: m });
        if (p.altitude > -0.5) pts.push(at(sunVector(p, site.trueNorth)));
      }
      return pts;
    };
    for (const d of [{ month: 6, day: 21, minute: 0 }, { month: 12, day: 22, minute: 0 }]) g.add(line(arc(d), 0xe8a33d, 0.45));
    g.add(line(arc(t), 0xe07b00));
    // 시각마다의 점
    const hours: THREE.Vector3[] = [];
    for (let h = 0; h < 24; h++) {
      const p = sunPosition(site, { ...t, minute: h * 60 });
      if (p.altitude > 0) hours.push(at(sunVector(p, site.trueNorth)));
    }
    g.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(hours), new THREE.PointsMaterial({ color: 0xe07b00, size: 5, sizeAttenuation: false })));
    const now = sunPosition(site, t);
    if (now.altitude > 0) {
      const p = at(sunVector(now, site.trueNorth));
      const ball = new THREE.Mesh(new THREE.SphereGeometry(R * 0.035, 24, 16), new THREE.MeshBasicMaterial({ color: 0xffb400 }));
      ball.position.copy(p);
      g.add(ball, line([p, c], 0xffb400, 0.7));
    }
  }
}
