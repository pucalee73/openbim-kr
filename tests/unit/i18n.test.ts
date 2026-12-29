import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { allTerms, errorText, setLang, shown, t, tf, type TermKey } from '../../src/i18n';
import english from '../../src/i18n/terms.en.json';
import errors from '../../src/i18n/errors.en.json';
import noteEnglish from '../../src/knowledge/notes.en.json';
import { findNotes, NOTES } from '../../src/knowledge';
import { localNames } from '../../src/ifc/localNames';
import { createEmptyModel } from '../../src/model/factory';

// 영어 화면 (결정사항 2026-12-28 (5))
const HANGUL = /[가-힣]/;
const en = english as Record<string, string>;
afterEach(() => setLang('ko'));

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : []; });

describe('영어 화면', () => {
  it('모든 문구에 영어가 있고, 자리 표시자가 같고, 한글이 남아 있지 않다', () => {
    const terms = allTerms();
    expect(Object.keys(en).sort()).toEqual(Object.keys(terms).sort());
    const vars = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();
    for (const [k, v] of Object.entries(terms)) {
      expect(vars(en[k]!), k).toEqual(vars(v.label));
      expect(en[k], k).not.toMatch(HANGUL);
    }
  });
  it('새 프로젝트에 든 이름은 모두 영어로 보이고, 모델에는 한국어 그대로', () => {
    const ko = createEmptyModel();
    setLang('en');
    const doc = createEmptyModel();
    const names = (d: typeof doc) => Object.values(d.entities).flatMap((e: any) => [e.name, ...(e.params?.map?.((p: any) => p.name) ?? []), ...(e.forms?.map?.((f: any) => f.name) ?? []), ...(e.nested?.map?.((n: any) => n.name) ?? [])]).filter(Boolean) as string[];
    expect(names(doc)).toEqual(names(ko));
    expect(names(doc).filter((n) => HANGUL.test(shown(n)))).toEqual([]);
    expect(names(localNames(doc)).filter((n) => HANGUL.test(n))).toEqual([]);
  });
  it('프로그램이 지은 이름의 틀은 옮기고, 사용자가 붙인 이름은 그대로', () => {
    expect(shown('레벨 2')).toBe('레벨 2');
    setLang('en');
    expect(['레벨 +3300', '단면 Y 1200', '투시 - 레벨 1', '콘크리트 복사 복사', '참조 평면 경사 30°', '고정창 구멍', '구조 - 콘크리트 200', '벽 3'].map(shown)).toEqual([
      'Level +3300', 'Section Y 1200', 'Camera - Level 1', 'Concrete copy copy', 'Reference Plane tilted 30°', 'Fixed Window opening', 'Structure - Concrete 200', 'Wall 3',
    ]);
    expect(shown('안방 붙박이장')).toBe('안방 붙박이장');
    expect(shown('레벨 옥탑')).toBe('레벨 옥탑');
    expect(tf('msg.levelActive', { name: '레벨 1' })).toBe('Work level: Level 1');
  });
  it('코드가 내는 오류 부호마다 영어 문구가 있다', () => {
    const codes = new Set<string>();
    for (const f of [...files('src/commands'), ...files('src/model')]) for (const m of readFileSync(f, 'utf8').matchAll(/(?:CommandError\(\s*|\berr\()'([a-zA-Z]+\.[A-Za-z]+)'/g)) codes.add(m[1]!);
    expect(codes.size).toBeGreaterThan(100);
    expect([...codes].filter((c) => !(c in errors))).toEqual([]);
    setLang('en');
    expect(errorText('같은 이름의 재료가 있음: 돌', 'material.nameTaken')).toBe('A material with this name already exists');
    expect(errorText('고정창 - 틀 폭: 없는 파라미터: X', 'family.build')).toBe('Fixed Window - Frame Width: Unknown parameter: X');
    expect(errorText('모르는 말')).not.toMatch(HANGUL);
  });
  it('지식 노트', () => {
    expect(Object.keys(noteEnglish).sort()).toEqual(NOTES.map((n) => n.id).sort());
    setLang('en');
    expect(findNotes('thermal bridge').map((n) => n.id)).toContain('window-gap');
    expect(findNotes().flatMap((n) => [n.title, n.rule, n.why, n.inApp, n.caution ?? '']).filter((s) => HANGUL.test(s))).toEqual([]);
    expect(findNotes().map((n) => n.basis.url)).toEqual(NOTES.map((n) => n.basis.url));
    // 노트가 가리키는 [단추] 이름은 화면의 말과 같아야 한다
    const labels = new Set((Object.keys(allTerms()) as TermKey[]).map(t));
    for (const s of ['After Drywall', 'Control Exposed Edge', 'Edit Boundary of the Rest…', 'Set Scale', 'Structure', 'Air', 'Void', 'Materials']) expect(labels.has(s), s).toBe(true);
  });
});
