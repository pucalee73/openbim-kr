// 웹 문서로 나가는 파일들: 이름 → 내용. vite.config.ts(빌드)와 시험이 쓴다.
import en from '../i18n/terms.en.json';
import ko from '../i18n/terms.ko.json';
import manualEn from './manual.en.json';
import manual from './manual.json';
import { manualMarkdown, type MarkdownWords } from './markdown';
import { MANUAL_GROUPS, type ManualGroup, type ManualSection, type ManualText, type Update, type UpdateText } from './types';
import updatesEn from './updates.en.json';
import updates from './updates.json';

const words = (term: (key: string) => string): MarkdownWords => ({
  title: term('manual.doc.title'), lead: term('manual.doc.lead'), limits: term('manual.limits'), updates: term('manual.updates'),
  groups: Object.fromEntries(MANUAL_GROUPS.map((g) => [g, term(`manual.group.${g}`)])) as Record<ManualGroup, string>,
});

export function manualDocs(): Record<string, string> {
  const [s, u] = [manual as readonly ManualSection[], updates as readonly Update[]];
  return {
    'manual.md': manualMarkdown(s, u, words((k) => (ko as Record<string, { label: string }>)[k]!.label)),
    'manual.en.md': manualMarkdown(s.map((x) => ({ ...x, ...(manualEn as Record<string, ManualText>)[x.id] })), u.map((x) => ({ ...x, ...(updatesEn as Record<string, UpdateText>)[x.id] })), words((k) => (en as Record<string, string>)[k]!)),
    'llms.txt': '# BIMBLY\n\n> An open-source BIM authoring tool that runs in the browser: https://bimbly.org\n\n- [사용법 (Korean manual and update notes)](https://bimbly.org/manual.md)\n- [Manual and update notes in English](https://bimbly.org/manual.en.md)\n- [Source code](https://github.com/pucalee73/openbim-kr)\n',
  };
}
