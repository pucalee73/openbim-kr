// 지식 노트: 대부분의 건축 설계에 통하는 내용만 (결정사항 2026-12-27 (12)). 사무소나 제품의 상세는 패밀리 파일에 넣는다.
import { lang } from '../i18n';
import english from './notes.en.json';
import notes from './notes.json';

export const NOTE_CATEGORIES = ['wall', 'floor', 'window', 'ceiling', 'stair', 'railing', 'site', 'area', 'quantity', 'drawing'] as const;
export type NoteCategory = (typeof NOTE_CATEGORIES)[number];
/** law = 법령, study = 연구, project = 이 프로그램을 만들며 건축사와 정한 것, general = 출처를 붙이지 못한 것 */
export type BasisKind = 'law' | 'study' | 'project' | 'general';

export interface KnowledgeNote {
  readonly id: string;
  readonly category: NoteCategory;
  readonly title: string;
  readonly rule: string;
  readonly why: string;
  /** 이 프로그램에서는 */
  readonly inApp: string;
  readonly caution?: string;
  readonly basis: { readonly kind: BasisKind; readonly text: string; readonly url?: string; /** 출처를 확인한 날 */ readonly checked?: string };
}

export const NOTES = notes as readonly KnowledgeNote[];

/** 화면 언어로 옮긴 노트. 근거의 종류와 주소, 확인한 날은 원래 것 그대로 */
export function notesNow(): readonly KnowledgeNote[] {
  if (lang() === 'ko') return NOTES;
  return NOTES.map((n) => {
    const e = (english as Record<string, { title: string; rule: string; why: string; inApp: string; caution?: string; basis: string } | undefined>)[n.id];
    return e ? { ...n, ...e, basis: { ...n.basis, text: e.basis } } : n;
  });
}

/** 낱말이 모두 들어 있는 노트. 띄어쓰기는 무시한다 */
export function findNotes(query = '', category: NoteCategory | null = null): KnowledgeNote[] {
  const flat = (s: string) => s.toLowerCase().replace(/\s/g, '');
  const words = query.split(/\s+/).filter(Boolean).map(flat);
  return notesNow().filter((n) => {
    if (category && n.category !== category) return false;
    const all = flat([n.title, n.rule, n.why, n.inApp, n.caution ?? '', n.basis.text].join('|'));
    return words.every((w) => all.includes(w));
  });
}
