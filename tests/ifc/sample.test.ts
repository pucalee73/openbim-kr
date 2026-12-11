// 샘플 IFC를 만들어 tests/ifc/out/에 쓴다. CI에서 scripts/validate_ifc.py가 이 파일을 검증한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exportExtrusionsIfc, polygonArea } from '../../src/ifc/exportExtrusions';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');

describe('샘플 IFC', () => {
  it('익스트루전 두 개를 IFC4로 쓴다', () => {
    const ifc = exportExtrusionsIfc(
      [
        { name: '익스트루전 상자', profile: [[0, 0], [6000, 0], [6000, 4000], [0, 4000]], baseElevation: 0, height: 3000 },
        {
          name: 'L자 매스',
          profile: [[8000, 0], [12000, 0], [12000, 1500.25], [9500, 1500.25], [9500, 5000], [8000, 5000]],
          baseElevation: 0,
          height: 2400.5,
        },
      ],
      { projectName: '샘플 프로젝트', fileName: 'sample.ifc', timestamp: '2026-01-01T00:00:00' },
    );
    expect(ifc.startsWith('ISO-10303-21;')).toBe(true);
    expect(ifc).toContain("FILE_SCHEMA(('IFC4'))");
    expect(ifc.match(/IFCBUILDINGELEMENTPROXY\(/g)).toHaveLength(2);
    expect(ifc).not.toMatch(/[^\x00-\x7f]/); // 한글은 모두 인코딩되어야 한다
    expect(polygonArea([[0, 0], [6000, 0], [6000, 4000], [0, 4000]])).toBe(24_000_000);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(resolve(outDir, 'sample.ifc'), ifc);
  });
});
