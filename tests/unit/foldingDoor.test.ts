// 접이문 (결정사항 2026-12-28 (9))
import { beforeAll, describe, expect, it } from 'vitest';
import { OcctKernel } from 'occt-wasm';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { readModel } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { buildFamily, freeFrame } from '../../src/model/family';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import type { FamilyValues } from '../../src/model/types';

let kernel: OcctKernel;
beforeAll(async () => {
  kernel = await OcctKernel.init();
});
const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
const door = store.query().families('door').find((f) => f.name === '접이문')!;
const frame = freeFrame({ kind: 'family', at: [0, 0], free: { angle: 0, thickness: 200 } } as any);
const build = (type: FamilyValues, open: number, hand = false) => buildFamily(door, type, { values: { open }, ...(hand ? { handFlipped: true as const } : {}) }, frame);
const names = new Map(door.forms.map((f) => [f.id, f.name]));

describe('접이문', () => {
  it.each([[0, 1, {}], [30, 1, {}], [75, 1, {}], [90, 1, {}], [75, 2, { leaves: 5, left: 2 }], [60, 2, { leaves: 8, left: 4, W: 6000, out: true }], [80, 3, { leaves: 2, left: 0, W: 1500 }]] as const)('%s도, 속 %s: 문짝끼리도 틀과도 겹치지 않는다', (open, kind, values) => {
    for (const hand of [false, true]) {
      const s = build({ ...values, kind }, open, hand);
      const one = (list: typeof s.solids) => buildSolid(kernel, { forms: list.map((x) => x.solid) } as any);
      const main = s.solids.filter((x) => /문짝|문틀|문턱/.test(names.get(x.id)!));
      const all = one(main);
      expect(all.valid).toBe(true);
      expect(main.reduce((v, x) => v + one([x]).volume, 0) / all.volume).toBeCloseTo(1, 5);
    }
  });

  it('접으면 문짝들이 양옆으로 모이고, 가운데가 비고, 접는 쪽으로 나온다', () => {
    const xy = (open: number, out = false) => build({ leaves: 4, left: 2, W: 4000, kind: 2, out }, open).solids.filter((x) => names.get(x.id) === '문짝 판').map((x) => (x.solid as any).profile.outer as number[][]);
    const wide = (open: number) => { const pts = xy(open).slice(0, 2).flat(); const d = [0, 1].map((k) => Math.max(...pts.map((p) => p[k]!)) - Math.min(...pts.map((p) => p[k]!))); return d.sort((a, b) => a - b); };
    expect(wide(0)[0]).toBeCloseTo(50, 1);
    expect(wide(0)[1]).toBeCloseTo(1950, 1);
    expect(wide(90)[0]).toBeCloseTo(100, 1); // 두 짝의 두께
    expect(wide(90)[1]).toBeCloseTo(975, 1);
  });

  it('닫아 두면 평면에 열린 모습을 그리고, 접어 두면 그리지 않는다', () => {
    expect(build({ leaves: 8, left: 4 }, 0).symbol).toHaveLength(8);
    expect(build({ leaves: 8, left: 4 }, 60).symbol).toHaveLength(0);
  });

  it('예전 문서에는 접이문이 더해진다', () => {
    const old = JSON.parse(JSON.stringify(store.doc));
    for (const [id, e] of Object.entries<any>(old.entities)) if (id === door.id || e.family === door.id) delete old.entities[id];
    const up = readModel({ ...old, version: 26 });
    expect(Object.values(up.entities).filter((e) => e.kind === 'family' && e.category === 'door').map((e: any) => e.name).sort()).toEqual(['외여닫이문', '접이문']);
  });
});
