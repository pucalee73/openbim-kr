// 실 이름표와 구분선의 모양. 화면과 도면 파일이 함께 쓴다. 크기는 출력 mm.
import { shown, t } from '../../i18n';
import type { Space } from '../../model/room';
import type { Room } from '../../model/types';

/** 이름과 면적 글자의 높이 */
export const NAME_SIZE = 3;
export const AREA_SIZE = 2.2;
const LEAD = 1.45;
export const SEPARATOR = 0.18;

/** 제곱미터, 소수 둘째 자리까지 */
export const areaText = (mm2: number): string => `${(Math.round(mm2 / 1e4) / 100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ',')} m²`;
export const netText = (s: Pick<Space, 'net'>): string => `${t('room.net')} ${areaText(s.net)}`;
export const legalText = (s: Pick<Space, 'legal'>): string => `${t('room.legal')} ${areaText(s.legal)}`;

/** 이름표의 줄들: 가운데 정렬, dy = 놓는 점에서 글자 아랫줄까지 (아래로, 출력 mm) */
export function roomLabel(room: Pick<Room, 'name' | 'number'>, space: Space | null): { readonly text: string; readonly size: number; readonly dy: number; readonly bold: boolean }[] {
  const lines = [
    { text: [room.number, shown(room.name)].filter(Boolean).join(' '), size: NAME_SIZE, bold: true },
    ...(space ? [netText(space), legalText(space)] : [t('room.open.label')]).map((text) => ({ text, size: AREA_SIZE, bold: false })),
  ];
  const all = lines.reduce((n, l) => n + l.size * LEAD, 0);
  let y = -all / 2;
  return lines.map((l) => ((y += l.size * LEAD), { ...l, dy: y - l.size * (LEAD - 1) * 0.7 }));
}
