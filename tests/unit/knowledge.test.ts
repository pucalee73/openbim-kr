import { describe, expect, it } from 'vitest';
import { findNotes, NOTE_CATEGORIES, NOTES } from '../../src/knowledge';

describe('지식 노트', () => {
  it('노트마다 분류와 근거가 있고, 법령과 연구에는 주소와 확인한 날이 있다', () => {
    expect(new Set(NOTES.map((n) => n.id)).size).toBe(NOTES.length);
    for (const n of NOTES) {
      expect(NOTE_CATEGORIES).toContain(n.category);
      expect([n.title, n.rule, n.why, n.inApp, n.basis.text].every(Boolean), n.id).toBe(true);
      if (n.basis.kind === 'law' || n.basis.kind === 'study') expect([n.basis.url, n.basis.checked].every(Boolean), n.id).toBe(true);
    }
    expect(NOTE_CATEGORIES.every((c) => findNotes('', c).length > 0)).toBe(true);
  });
  it('낱말이 모두 든 것을 띄어쓰기와 상관없이 찾는다', () => {
    expect(findNotes('창틀 단열선').map((n) => n.id)).toContain('window-place');
    expect(findNotes('천장속').map((n) => n.id)).toContain('ceiling-height');
    expect(findNotes('난간', 'window')).toEqual([]);
    expect(findNotes('없는낱말')).toEqual([]);
  });
});
