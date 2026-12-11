import { describe, expect, it } from 'vitest';
import { stepLength, stepReal, stepString } from '../../src/ifc/step';
import { bytesToGlobalId, isGlobalId, newGlobalId } from '../../src/model/globalId';
import { allTerms, t, tWithIfc } from '../../src/i18n';

describe('stepString', () => {
  it('ASCII는 그대로, 작은따옴표와 역슬래시는 이스케이프', () => {
    expect(stepString("It's")).toBe("'It''s'");
    expect(stepString('a\\b')).toBe("'a\\\\b'");
  });
  it('한글은 \\X2\\ UTF-16 인코딩', () => {
    expect(stepString('벽')).toBe("'\\X2\\BCBD\\X0\\'");
    expect(stepString('1층 벽')).toBe("'1\\X2\\CE35\\X0\\ \\X2\\BCBD\\X0\\'");
  });
});

describe('stepLength', () => {
  it('0.01 mm 반올림과 STEP REAL 표기', () => {
    expect(stepLength(3000)).toBe('3000.');
    expect(stepLength(1234.5678)).toBe('1234.57');
    expect(stepLength(-0.001)).toBe('0.');
  });
});

describe('stepReal', () => {
  it('지수 표기는 STEP 형식', () => {
    expect(stepReal(1e-7)).toBe('1.E-7');
    expect(stepReal(2.5)).toBe('2.5');
    expect(stepReal(12)).toBe('12.');
  });
});

describe('GlobalId', () => {
  it('22자 IFC 64진수', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => newGlobalId()));
    expect(ids.size).toBe(1000);
    for (const id of ids) expect(isGlobalId(id)).toBe(true);
  });
  it('알려진 값 변환', () => {
    expect(bytesToGlobalId(new Uint8Array(16))).toBe('0000000000000000000000');
    expect(bytesToGlobalId(new Uint8Array(16).fill(255))).toBe('3$$$$$$$$$$$$$$$$$$$$$');
  });
});

describe('용어 사전', () => {
  it('모든 항목에 label이 있다', () => {
    for (const [key, term] of Object.entries(allTerms())) {
      expect(term.label, key).toBeTruthy();
    }
  });
  it('IFC 이름을 함께 보여 줄 수 있다', () => {
    expect(t('spatial.level')).toBe('레벨');
    expect(tWithIfc('spatial.level')).toBe('레벨 (IfcBuildingStorey)');
  });
});
