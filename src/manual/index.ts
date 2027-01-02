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

/** 낱말이 모두 들어 있는 것(띄어쓰기 무시). 제목에 있는 것이 먼저, 모든 기능을 조금씩 말하는 소개(about)는 맨 뒤 */
export function findManual(query: string): ManualSection[] {
  const flat = (s: string) => s.toLowerCase().replace(/[\s[\]`]/g, '');
  const words = query.split(/\s+/).map(flat).filter(Boolean);
  const title = (s: ManualSection) => words.some((w) => flat(s.title).includes(w));
  const rank = (s: ManualSection) => (title(s) ? 0 : s.id === 'about' ? 2 : 1);
  return manualNow()
    .filter((s) => {
      const all = flat([s.title, s.lead, ...s.steps, ...s.notes, ...s.limits, ...(s.keys ?? []).flat()].join('|'));
      return words.every((w) => all.includes(w));
    })
    .sort((a, b) => rank(a) - rank(b));
}
