// 사용법과 업데이트 → 웹 문서 manual.md, manual.en.md. 연결하지 않은 클로드나 다른 도구가 주소로 읽는다 (vite.config.ts가 빌드할 때 만든다).
import { MANUAL_GROUPS, updateDate, type ManualGroup, type ManualSection, type Update } from './types';

export interface MarkdownWords {
  readonly title: string;
  readonly lead: string;
  readonly limits: string;
  readonly updates: string;
  readonly groups: Readonly<Record<ManualGroup, string>>;
}

export function manualMarkdown(sections: readonly ManualSection[], updates: readonly Update[], w: MarkdownWords): string {
  const out = [`# ${w.title}`, w.lead];
  for (const g of MANUAL_GROUPS) {
    out.push(`## ${w.groups[g]}`);
    for (const s of sections.filter((x) => x.group === g)) {
      out.push(`### ${s.title}`, s.lead);
      if (s.steps.length) out.push(s.steps.map((x, i) => `${i + 1}. ${x}`).join('\n'));
      if (s.notes.length) out.push(s.notes.map((x) => `- ${x}`).join('\n'));
      if (s.limits.length) out.push(`${w.limits}: ${s.limits.join(' ')}`);
      if (s.keys) out.push(s.keys.map(([k, v]) => `- \`${k}\` ${v}`).join('\n'));
    }
  }
  out.push(`## ${w.updates}`);
  for (const u of updates) out.push(`### ${updateDate(u)} — ${u.title}`, u.items.map((x) => `- ${x}`).join('\n'));
  return `${out.join('\n\n')}\n`;
}
