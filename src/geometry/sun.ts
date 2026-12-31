// 태양의 자리 (NOAA 태양 계산식). 고도와 방위는 0.05° 안에서 맞는다.
// 해마다 조금씩 다른 것(윤년)은 그림자에서 보이지 않아 연도를 저장하지 않고 2026년으로 계산한다.
import type { Site, SunTime, View } from '../model/types';
import type { Vec3 } from './workPlane';

const RAD = Math.PI / 180;
const YEAR = 2026;

/** 위치를 정하지 않은 프로젝트: 서울시청 */
export const SEOUL = { latitude: 37.5665, longitude: 126.978 } as const;
/** 처음 값: 춘분 14:30. 서울에서 해가 남서쪽 약 45°, 높이 약 45°에 온다 */
export const DEFAULT_SUN: SunTime = { month: 3, day: 21, minute: 870 };

/** 고를 수 있는 지역 (시청·도청 부근, 소수 둘째 자리까지) */
export const PLACES: readonly { readonly key: string; readonly latitude: number; readonly longitude: number }[] = [
  { key: 'seoul', ...SEOUL },
  { key: 'incheon', latitude: 37.46, longitude: 126.71 },
  { key: 'suwon', latitude: 37.26, longitude: 127.03 },
  { key: 'chuncheon', latitude: 37.88, longitude: 127.73 },
  { key: 'gangneung', latitude: 37.75, longitude: 128.88 },
  { key: 'cheongju', latitude: 36.64, longitude: 127.49 },
  { key: 'sejong', latitude: 36.48, longitude: 127.29 },
  { key: 'daejeon', latitude: 36.35, longitude: 127.38 },
  { key: 'jeonju', latitude: 35.82, longitude: 127.15 },
  { key: 'gwangju', latitude: 35.16, longitude: 126.85 },
  { key: 'mokpo', latitude: 34.81, longitude: 126.39 },
  { key: 'daegu', latitude: 35.87, longitude: 128.6 },
  { key: 'pohang', latitude: 36.02, longitude: 129.34 },
  { key: 'ulsan', latitude: 35.54, longitude: 129.31 },
  { key: 'busan', latitude: 35.18, longitude: 129.08 },
  { key: 'jeju', latitude: 33.5, longitude: 126.53 },
];

export interface SolarSite {
  readonly latitude: number;
  readonly longitude: number;
  /** 표준시 (UTC에서 시간) */
  readonly utcOffset: number;
  /** 진북: 도면 위쪽(+Y)에서 시계 방향으로 (도) */
  readonly trueNorth: number;
}
export const solarSite = (s: Site | undefined): SolarSite => ({
  latitude: s?.latitude ?? SEOUL.latitude,
  longitude: s?.longitude ?? SEOUL.longitude,
  utcOffset: s?.utcOffset ?? 9,
  trueNorth: s?.trueNorth ?? 0,
});

export interface SunPosition {
  /** 고도 (도). 음수면 해가 진 뒤 */
  readonly altitude: number;
  /** 방위 (도): 진북에서 시계 방향 */
  readonly azimuth: number;
}

/** @param solar true면 t를 진태양시로 읽는다 (해가 정남에 오는 때가 12시) */
export function sunPosition(at: Pick<SolarSite, 'latitude' | 'longitude' | 'utcOffset'>, t: SunTime, solar = false): SunPosition {
  const jd = Date.UTC(YEAR, t.month - 1, t.day) / 86_400_000 + 2_440_587.5 + t.minute / 1440 - at.utcOffset / 24;
  const c = (jd - 2_451_545) / 36_525;
  const l0 = (280.46646 + c * (36_000.76983 + c * 0.0003032)) % 360;
  const m = (357.52911 + c * (35_999.05029 - 0.0001537 * c)) * RAD;
  const e = 0.016708634 - c * (0.000042037 + 0.0000001267 * c);
  const center = Math.sin(m) * (1.914602 - c * (0.004817 + 0.000014 * c)) + Math.sin(2 * m) * (0.019993 - 0.000101 * c) + Math.sin(3 * m) * 0.000289;
  const om = (125.04 - 1934.136 * c) * RAD;
  const lambda = (l0 + center - 0.00569 - 0.00478 * Math.sin(om)) * RAD;
  const eps = (23 + (26 + (21.448 - c * (46.815 + c * (0.00059 - c * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(om)) * RAD;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const y = Math.tan(eps / 2) ** 2;
  const l = l0 * RAD;
  // 균시차 (분)
  const eot = (4 / RAD) * (y * Math.sin(2 * l) - 2 * e * Math.sin(m) + 4 * e * y * Math.sin(m) * Math.cos(2 * l) - 0.5 * y * y * Math.sin(4 * l) - 1.25 * e * e * Math.sin(2 * m));
  const h = ((solar ? t.minute : t.minute + eot + 4 * at.longitude - 60 * at.utcOffset) / 4 - 180) * RAD;
  const lat = at.latitude * RAD;
  const up = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h);
  const east = -Math.cos(dec) * Math.sin(h);
  const north = Math.sin(dec) * Math.cos(lat) - Math.cos(dec) * Math.sin(lat) * Math.cos(h);
  return { altitude: Math.asin(Math.max(-1, Math.min(1, up))) / RAD, azimuth: (Math.atan2(east, north) / RAD + 360) % 360 };
}

/** 모델에서 해가 있는 쪽 (단위 벡터) */
export function sunVector(p: SunPosition, trueNorth: number): Vec3 {
  const b = (p.azimuth + trueNorth) * RAD;
  const a = p.altitude * RAD;
  return [Math.sin(b) * Math.cos(a), Math.cos(b) * Math.cos(a), Math.sin(a)];
}

/** 해가 뜨고 지는 시각 (분). 대기의 굴절과 해의 크기(-0.833°)를 넣는다. 해가 안 뜨거나 안 지는 날은 null */
export function sunriseSunset(at: SolarSite, t: SunTime): { rise: number; set: number } | null {
  const alt = (minute: number) => sunPosition(at, { ...t, minute }).altitude + 0.833;
  // 남중: 하루에서 가장 높은 때
  let noon = 0;
  for (let m = 0; m < 1440; m += 10) if (alt(m) > alt(noon)) noon = m;
  if (alt(noon) <= 0) return null;
  const cross = (dir: 1 | -1): number | null => {
    let m = noon;
    while (alt(m) > 0) if (Math.abs((m += dir * 10) - noon) > 720) return null;
    let [day, night] = [m - dir * 10, m];
    while (Math.abs(day - night) > 0.1) alt((day + night) / 2) > 0 ? (day = (day + night) / 2) : (night = (day + night) / 2);
    return (day + night) / 2;
  };
  const [rise, set] = [cross(-1), cross(1)];
  return rise === null || set === null ? null : { rise, set };
}

/** 그 달의 날수 (2월은 28일) */
export const daysIn = (month: number): number => new Date(Date.UTC(YEAR, month, 0)).getUTCDate();

/** 뷰의 해: 정하지 않았으면 입면도와 단면도는 왼쪽 위에서, 나머지는 춘분 14:30 */
export const sunOf = (v: Pick<View, 'viewType' | 'sun'>): SunTime | 'left' | 'right' => v.sun ?? (v.viewType === 'elevation' || v.viewType === 'section' ? 'left' : DEFAULT_SUN);

/** 도면에서 쓰는 빛: 보는 사람의 왼쪽(오른쪽) 위 뒤에서 45°로. 그림자의 폭과 길이가 튀어나온 깊이와 같다 */
export function drawingLight(from: 'left' | 'right', axes: { readonly right: Vec3; readonly up: Vec3; readonly back: Vec3 }): Vec3 {
  const s = (from === 'left' ? -1 : 1) / Math.sqrt(3);
  const k = 1 / Math.sqrt(3);
  return [0, 1, 2].map((i) => axes.right[i]! * s + axes.up[i]! * k + axes.back[i]! * k) as unknown as Vec3;
}
