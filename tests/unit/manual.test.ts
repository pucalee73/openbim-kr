import { afterEach, describe, expect, it } from 'vitest';
import { allTerms, setLang, t, type TermKey } from '../../src/i18n';
import { findManual, MANUAL, manualNow } from '../../src/manual';
import names from '../../src/i18n/names.en.json';
import { manualDocs } from '../../src/manual/docs';
import manualEnglish from '../../src/manual/manual.en.json';
import { MANUAL_GROUPS, type ManualText } from '../../src/manual/types';
import { takeForClaude, UPDATES, updatesNow } from '../../src/manual/updates';
import updatesEnglish from '../../src/manual/updates.en.json';
import { KEY_COMMANDS } from '../../src/ui/keyCommands';

const HANGUL = /[가-힣]/;
const texts = (s: ManualText) => [s.title, s.lead, ...s.steps, ...s.notes, ...s.limits];
afterEach(() => setLang('ko'));

describe('사용법', () => {
  it('묶음마다 내용이 있고, 영어가 빠짐없이 같은 수로 있다', () => {
    expect(new Set(MANUAL.map((s) => s.id)).size).toBe(MANUAL.length);
    for (const g of MANUAL_GROUPS) expect(MANUAL.some((s) => s.group === g), g).toBe(true);
    const en = manualEnglish as Record<string, ManualText>;
    expect(Object.keys(en).sort()).toEqual(MANUAL.map((s) => s.id).sort());
    for (const s of MANUAL) {
      const e = en[s.id]!;
      expect([e.steps.length, e.notes.length, e.limits.length], s.id).toEqual([s.steps.length, s.notes.length, s.limits.length]);
      expect([...texts(e), ...(e.keys ?? []).flat()].filter((x) => HANGUL.test(x)), s.id).toEqual([]);
    }
  });
  it.each(['ko', 'en'] as const)('[단추] 이름은 화면의 말과 같고, 두 글자 단축키는 있는 것이다 (%s)', (l) => {
    setLang(l);
    const own = l === 'ko' ? Object.keys(names) : Object.values(names as Record<string, string>); // 기본 패밀리의 파라미터
    const labels = new Set([...(Object.keys(allTerms()) as TermKey[]).map(t), ...own.filter((x) => typeof x === 'string')].map((x) => x.replace(/\s/g, '')));
    const all = [...manualNow().flatMap(texts), ...updatesNow().flatMap((u) => u.items)];
    expect(all.flatMap((x) => [...x.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]!)).filter((x) => !labels.has(x.replace(/\s/g, '')))).toEqual([]);
    expect(all.flatMap((x) => [...x.matchAll(/`([A-Z]{2})`/g)].map((m) => m[1]!)).filter((k) => !KEY_COMMANDS[k])).toEqual([]);
  });
  it('단축키 표에 모든 단축키가 있고, 없는 것은 없다', () => {
    const keys = MANUAL.find((s) => s.id === 'shortcuts')!.keys!.map((k) => k[0]!);
    expect(keys.filter((k) => /^[A-Z]{2}$/.test(k)).sort()).toEqual(Object.keys(KEY_COMMANDS).sort());
    expect(manualEnglish.shortcuts.keys.map((k) => k[0])).toEqual(keys);
  });
  it('찾기: 제목에 든 것이 먼저, 단축키로도', () => {
    expect(findManual('난간')[0]!.title).toContain('난간');
    expect(findManual('WA').map((s) => s.id)).toContain('wall');
    expect(findManual('없는낱말')).toEqual([]);
    expect(MANUAL[0]!.id).toBe('about');
    expect(findManual('빔블리')[0]!.id).toBe('about');
    expect(findManual('일조시간').at(-1)!.id).toBe('about'); // 소개가 쓰는 법을 밀어내지 않는다
    setLang('en');
    expect(findManual('mirror').map((s) => s.id)).toContain('move');
  });
});

describe('업데이트', () => {
  it('최신부터이고, 영어가 있고, 가리키는 사용법이 있다', () => {
    const ids = UPDATES.map((u) => u.id);
    expect(ids).toEqual([...new Set(ids)].sort().reverse());
    for (const u of UPDATES) {
      expect(u.id).toMatch(/^\d{4}-\d{2}-\d{2}-\d{2}$/);
      const e = (updatesEnglish as Record<string, { title: string; items: string[] }>)[u.id];
      expect(e?.items.length, u.id).toBe(u.items.length);
      expect([e!.title, ...e!.items].filter((x) => HANGUL.test(x))).toEqual([]);
      expect(u.see.filter((id) => !MANUAL.some((s) => s.id === id)), u.id).toEqual([]);
    }
    expect(Object.keys(updatesEnglish)).toHaveLength(UPDATES.length);
  });
  it('처음 온 사람에게는 지난 업데이트를 알리지 않는다', () => expect(takeForClaude()).toEqual([]));
});

it('웹 문서: 사용법과 업데이트가 모두 들어간다', () => {
  const d = manualDocs();
  for (const s of MANUAL) expect(d['manual.md']).toContain(`### ${s.title}`);
  expect(d['manual.md']).toContain(UPDATES[0]!.title);
  expect(d['manual.en.md']).not.toMatch(HANGUL);
  expect(d['llms.txt']).toContain('/manual.md');
});
