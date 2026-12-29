// 사용법. 글이 많아 필요할 때 불러온다(import('../manual')).
import { lang } from '../i18n';
import english from './manual.en.json';
import list from './manual.json';
import type { ManualSection, ManualText } from './types';

export const MANUAL = list as readonly ManualSection[];

export function manualNow(): readonly ManualSection[] {
  if (lang() === 'ko') return MANUAL;
  return MANUAL.map((s) => ({ ...s, ...(english as Record<string, ManualText | undefined>)[s.id] }));
}

/** 낱말이 모두 들어 있는 것(띄어쓰기 무시). 제목에 있는 것이 먼저 */
export function findManual(query: string): ManualSection[] {
  const flat = (s: string) => s.toLowerCase().replace(/[\s[\]`]/g, '');
  const words = query.split(/\s+/).map(flat).filter(Boolean);
  const title = (s: ManualSection) => words.some((w) => flat(s.title).includes(w));
  return manualNow()
    .filter((s) => {
      const all = flat([s.title, s.lead, ...s.steps, ...s.notes, ...s.limits, ...(s.keys ?? []).flat()].join('|'));
      return words.every((w) => all.includes(w));
    })
    .sort((a, b) => Number(title(b)) - Number(title(a)));
}
