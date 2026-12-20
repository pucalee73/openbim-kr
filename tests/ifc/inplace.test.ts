// 모델 인플레이스(솔리드 합치기 + 보이드 빼기)를 IFC로: IfcBooleanResult 트리('CSG'), 체적은 OCCT 결과.
// tests/ifc/out/inplace.ifc는 CI에서 scripts/validate_ifc.py가 검증한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OcctKernel } from 'occt-wasm';
import { describe, expect, it } from 'vitest';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { circleLoop } from '../../src/geometry/sketch2d';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { addEntities, createEmptyModel, newExtrusion, newInPlace } from '../../src/model/factory';
import { elementForms } from '../../src/model/forms';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { loopToProfile } from '../../src/model/profile';
import { ModelQuery } from '../../src/model/query';
import type { Point2 } from '../../src/model/types';
import { hasErrors, validateModel } from '../../src/model/validate';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');
const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

describe('인플레이스 IFC', () => {
  it('솔리드 둘 + 보이드 둘(관통 사각, 윗면에 맞닿은 원기둥) → CSG, 체적 = OCCT 값', async () => {
    const registry = createDefaultRegistry();
    let doc = createEmptyModel({ projectName: '인플레이스 샘플' });
    const level = new ModelQuery(doc).levels()[0]!;
    const c = loopToProfile(circleLoop([3000, 1000], 500));
    const inPlace = newInPlace({
      levelId: level.id,
      name: '계단참 매스',
      baseOffset: 300,
      forms: [
        { profile: rect(0, 0, 4000, 2000), end: 1000 }, // 아래 판
        { profile: rect(0, 0, 2000, 2000), start: 1000, end: 3000 }, // 위로 솟은 덩어리 (면이 맞닿음)
        { void: true, profile: rect(500, 500, 1500, 1500), start: 0, end: 3000 }, // 관통 사각 구멍 (위·아래 면 겹침)
        { void: true, profile: c.outer, arcs: c.arcs, start: 500, end: 1000 }, // 윗면에 맞닿은 원 홈
      ],
    });
    doc = addEntities(doc, [...inPlace, ...newExtrusion({ levelId: level.id, profile: rect(6000, 0, 8000, 2000), height: 1000, name: '비교용 상자' })]);
    expect(hasErrors(validateModel(doc, registry))).toBe(false);

    const k = await OcctKernel.init();
    const el = new ModelQuery(doc).get(inPlace[0]!.id, 'element')!;
    const r = buildSolid(k, { forms: elementForms(el, registry) });
    const exact = 4000 * 2000 * 1000 + 2000 * 2000 * 2000 - 1000 * 1000 * 3000 - Math.PI * 500 ** 2 * 500;
    expect(r.volume / exact).toBeCloseTo(1, 9);
    const volumes = new Map<GlobalId, number>([[el.id, r.volume]]);

    const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, registry, volumes), {
      projectName: '인플레이스 샘플',
      fileName: 'inplace.ifc',
      timestamp: '2026-01-01T00:00:00',
      levels: levelsFromModel(doc),
    });
    expect(ifc).toContain('DesignTransferView_V1.0');
    expect(ifc.match(/IFCBOOLEANRESULT\(\.UNION\./g)).toHaveLength(1);
    expect(ifc.match(/IFCBOOLEANRESULT\(\.DIFFERENCE\./g)).toHaveLength(2);
    expect(ifc).toContain("'Body','CSG'");
    expect(ifc).toContain("'Body','SweptSolid'"); // 일반 익스트루전은 그대로
    expect(ifc).toContain(`IFCQUANTITYVOLUME('Volume',$,$,${(exact / 1e9).toPrecision(12).replace(/0+$/, '')}`);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(resolve(outDir, 'inplace.ifc'), ifc);
  }, 60_000);
});
