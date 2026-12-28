// 기본 계단 셋 (결정사항 2026-12-28 (7))
import { beforeAll, describe, expect, it } from 'vitest';
import { OcctKernel } from 'occt-wasm';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { packFamily, unpackFamily } from '../../src/io/familyFile';
import { packObm, readModel, unpackObm } from '../../src/io/obm';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { createEmptyModel } from '../../src/model/factory';
import { buildFamily, floorFrame, type FamilySolid } from '../../src/model/family';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import type { Family, FamilyValues } from '../../src/model/types';

let kernel: OcctKernel;
beforeAll(async () => {
  kernel = await OcctKernel.init();
});

const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
const family = (n: string): Family => store.query().families('stair').find((f) => f.name === n)!;
const build = (n: string, values: FamilyValues, type: FamilyValues = {}, levelH = 3000, hand = false) => buildFamily(family(n), type, { values, ...(hand ? { handFlipped: true } : {}) }, floorFrame([0, 0], 0, levelH));
/** 합친 체적과 각각의 체적의 합: 같으면 겹치지 않는다 */
const volumes = (solids: readonly FamilySolid[]) => {
  const one = (list: readonly FamilySolid[]) => buildSolid(kernel, { forms: list.map((s) => s.solid) } as any);
  return { sum: solids.reduce((v, s) => v + one([s]).volume, 0), all: one(solids) };
};

/** 디딤판 윗면의 높이들 */
const tops = (f: Family, solids: readonly FamilySolid[]) => {
  const names = new Map(f.forms.map((x) => [x.id, x.name]));
  return [...new Set(solids.filter((s) => names.get(s.id)!.includes('디딤판')).map((s) => Math.round((s.solid as any).z1 * 10) / 10))].sort((a, b) => a - b);
};

const CASES: readonly [string, string, FamilyValues][] = [
  ['곧은 계단', '기본', {}],
  ['ㄱ자 계단', '참', {}],
  ['ㄱ자 계단', '돌음단 2', { turn: 2, before: 12, T: 260 }],
  ['ㄱ자 계단', '돌음단 3', { turn: 3, before: 3, W: 900 }],
  ['ㄷ자 계단', '참', {}],
  ['ㄷ자 계단', '깊은 참, 틈 없음', { landing: 1250, gap: 0, W: 700 }],
  ['ㄷ자 계단', '돌음단 2', { turn: 2 }],
  ['ㄷ자 계단', '돌음단 3과 사이의 단', { turn: 3, gap: 600, mid: 2 }],
  ['ㄷ자 계단', '참 둘과 사이의 단', { turn: 1, gap: 810, mid: 3 }],
];

describe('기본 계단', () => {
  it.each(CASES)('%s %s: 단이 고르게 오르고, 부재끼리 겹치지 않고, 한 덩어리로 이어진다', (name, _label, values) => {
    for (const type of [{}, { ft: 0, fr: 0 }] as FamilyValues[]) {
      const s = build(name, values, type);
      const n = Number(s.get('n'));
      const R = 3000 / n;
      expect(R).toBeLessThanOrEqual(180.01);
      if (!('ft' in type)) expect(tops(family(name), s.own)).toEqual(Array.from({ length: n - 1 }, (_, k) => Math.round((k + 1) * R * 10) / 10));
      const v = volumes(s.own);
      expect(v.all.valid).toBe(true);
      expect(v.sum / v.all.volume).toBeCloseTo(1, 5);
      expect(v.all.solids).toBe(1);
      const box = v.all.zRange!;
      expect(box[0]).toBeCloseTo(0, 1);
    }
  });

  it.each(CASES)('%s %s: 난간이 디딤판에 서거나 옆면에 붙고, 살 사이가 100을 넘지 않는다', (name, _label, values) => {
    for (const hang of [false, true]) {
      if (hang && values.gap === 0) continue; // 틈이 없으면 옆면에 붙일 자리가 없다
      const s = build(name, { ...values, railL: true, railR: true }, { hang });
      expect(s.nested.length).toBeGreaterThan(1);
      const v = volumes(s.solids);
      expect(v.all.valid).toBe(true);
      expect(v.all.solids).toBe(1); // 뜬 것이 없다
      // 평평한 참에서는 난간이 계단이나 서로와 겹치지 않는다 (돌음단에서는 엄지기둥이 다음 단에 묻힌다)
      if (!values.turn || values.turn === 1) expect(v.sum / v.all.volume).toBeLessThan(1.0005);
      for (const n of s.nested) expect(Number(n.shape.get('D')) / Number(n.shape.get('per')) - 15).toBeLessThanOrEqual(100.2);
    }
    expect(build(name, { ...values, railL: false }).nested).toEqual([]);
  });

  it('단수: 저절로는 한도를 넘지 않는 가장 적은 수, 직접 주면 그대로. 오르는 높이는 층 높이나 준 값', () => {
    const n = (v: FamilyValues, h = 3000) => Number(build('곧은 계단', v, {}, h).get('n'));
    expect([n({}), n({}, 2880), n({}, 2900), n({ steps: 20 }), n({ up: 1500 })]).toEqual([17, 16, 17, 20, 9]);
    expect(Number(build('곧은 계단', { up: 2660, steps: 16 }).get('R'))).toBeCloseTo(166.25, 6);
  });

  it('원더풀 우만의 세 계단 치수로 만들 수 있다', () => {
    // 2 → 3층: 꺾이는 자리가 갈라진 두 단. 3 → 4층: 가파른 단높이를 단수로 준다
    const b = build('ㄱ자 계단', { up: 2900, steps: 17, T: 260, W: 800, turn: 2, before: 12 });
    expect([b.get('R'), b.get('a'), b.get('b')]).toEqual([2900 / 17, 12, 2]);
    const c = build('ㄱ자 계단', { up: 4000 * 10 / 18, steps: 10, T: 220, W: 700, turn: 2, before: 3 });
    expect([Math.round(Number(c.get('R')) * 10) / 10, c.get('b')]).toEqual([222.2, 4]);
    expect(volumes(c.own).all.solids).toBe(1);
  });

  it.each(CASES)('%s %s: 계단판의 밑면이 위 슬라브의 밑면까지 이어진다', (name, _label, values) => {
    for (const [topS, topF] of [[150, 120], [200, 0], [120, 30]] as const) {
      for (const type of [{}, { ft: 0, fr: 0 }] as FamilyValues[]) {
        const s = build(name, { ...values, topS, topF }, type);
        const names = new Map(family(name).forms.map((x) => [x.id, x.name]));
        const joint = s.own.filter((x) => names.get(x.id)!.includes('위 바닥 밑 이음'));
        expect(joint).toHaveLength(1);
        const j = buildSolid(kernel, { forms: [joint[0]!.solid] } as any);
        expect(j.zRange![1]).toBeCloseTo(3000 - topS - topF, 1); // 슬라브 밑면에서 끝난다
        const v = volumes(s.own);
        expect(v.all.solids).toBe(1);
        expect(v.sum / v.all.volume).toBeCloseTo(1, 5);
      }
    }
    expect(build(name, { ...values, topS: 0 }).own.length).toBe(build(name, values).own.length - 1);
  });

  it.each(CASES)('%s %s: 바닥 끝에서 시작하면 계단판이 아래 슬라브의 밑면까지 내려간다', (name, _label, values) => {
    const plain = build(name, values);
    for (const [botS, botF] of [[150, 50], [200, 0], [400, 100]] as const) {
      const s = build(name, { ...values, botS, botF });
      expect(s.own.length).toBe(plain.own.length + 1);
      const v = volumes(s.own);
      expect(v.sum / v.all.volume).toBeCloseTo(1, 5);
      const z = buildSolid(kernel, { forms: s.own.map((x) => x.solid) } as any).zRange![0];
      expect(z).toBeGreaterThanOrEqual(-botS - botF - 0.01);
      expect(z).toBeLessThan(-150);
      // 시작하는 자리의 슬라브와 겹치지 않고 한 덩어리가 된다
      const slab = { void: false, profile: { outer: [[-600, -1000], [600, -1000], [600, 0], [-600, 0]] }, z0: -botF - botS, z1: -botF };
      const own = buildSolid(kernel, { forms: s.own.map((x) => x.solid) } as any);
      const all = buildSolid(kernel, { forms: [...s.own.map((x) => x.solid), slab] } as any);
      expect(all.solids).toBe(1);
      expect(Math.abs(all.volume - own.volume - 1200 * 1000 * botS)).toBeLessThan(1000);
    }
  });

  it('위 슬라브까지 한 덩어리: 슬라브 밑에 계단판의 기울기로 이어진 면만 남는다', () => {
    // 원더풀 우만 1→2층: 단높이 166.25, 슬라브 200, 마감 없음
    const s = build('곧은 계단', { up: 2660, steps: 16, T: 270, W: 1220, topS: 200, topF: 0 }, { ft: 0, fr: 0 });
    const end = 15 * 270;
    const slab = { void: false, profile: { outer: [[-610, end], [610, end], [610, end + 2000], [-610, end + 2000]] }, z0: 2460, z1: 2660 };
    const one = (list: any[]) => buildSolid(kernel, { forms: list } as any);
    const all = one([...s.own.map((x) => x.solid), slab]);
    expect(all.solids).toBe(1);
    expect(all.volume).toBeCloseTo(one(s.own.map((x) => x.solid)).volume + 1220 * 2000 * 200, -1);
    // 밑면이 꺾이는 선: 슬라브 끝에서 231 mm
    const V = 150 * Math.hypot(1, 166.25 / 270);
    const at = end + (270 * (2460 - (15 * 166.25 - V))) / 166.25;
    expect(at - end).toBeCloseTo(231.4, 0);
    const ys = new Set<number>();
    for (let i = 0; i < all.edges.length; i += 6) if (Math.abs(all.edges[i + 2]! - 2460) < 0.1 && Math.abs(all.edges[i + 5]! - 2460) < 0.1 && Math.abs(all.edges[i + 1]! - all.edges[i + 4]!) < 0.1) ys.add(Math.round(all.edges[i + 1]!));
    expect([...ys]).toContain(Math.round(at));
    expect([...ys]).not.toContain(end); // 끝난 자리에 남은 턱이 없다
  });

  it('뒤집으면 오른쪽으로 꺾인다', () => {
    const xs = (hand: boolean) => build('ㄱ자 계단', {}, {}, 3000, hand).own.filter((s) => s.solid.kind === undefined).flatMap((s) => (s.solid as any).profile.outer.map((p: number[]) => p[0]!)) as number[];
    expect([Math.min(...xs(false)) < -1000, Math.max(...xs(false))]).toEqual([true, 600]);
    expect([Math.min(...xs(true)), Math.max(...xs(true)) > 1000]).toEqual([-600, true]);
  });

  it('단수가 모자라면 까닭을 알린다. 되풀이하는 점은 저장·패밀리 파일에 남는다', async () => {
    expect(Number(build('ㄷ자 계단', { up: 300, turn: 3 }).get('n'))).toBe(7); // 돌음단 여섯에 챌판 일곱
    const back = await unpackObm(await packObm(store.doc, 'x', new Date(0)));
    expect(back.entities[family('곧은 계단').id]).toEqual(family('곧은 계단'));
    const file = packFamily(store.query(), family('ㄷ자 계단').id);
    expect(JSON.parse(file).version).toBe(4);
    const other = new ModelStore(createEmptyModel(), createDefaultRegistry());
    const { args } = unpackFamily(file, other.query(), (n) => `${n} 2`);
    const r = new CommandExecutor(other, createDefaultCommands()).execute({ command: 'family.save', args });
    expect(r.ok).toBe(true);
    // 예전 문서에는 계단이 더해진다
    const old = JSON.parse(JSON.stringify(store.doc));
    for (const [id, e] of Object.entries<any>(old.entities)) if ((e.kind === 'family' && e.category === 'stair') || e.ifcClass === 'IfcStairType') delete old.entities[id];
    for (const [id, e] of Object.entries<any>(old.entities)) if (e.name === '계단 난간' || (e.ifcClass === 'IfcRailingType' && !old.entities[e.family])) delete old.entities[id];
    const up = readModel({ ...old, version: 24 });
    expect(Object.values(up.entities).filter((e) => e.kind === 'family' && e.category === 'railing').map((e: any) => e.name).sort()).toEqual(['계단 난간', '난간']);
    expect(Object.values(up.entities).filter((e) => e.kind === 'family' && e.category === 'stair').map((e: any) => e.name)).toEqual(['곧은 계단', 'ㄱ자 계단', 'ㄷ자 계단']);
  });
});
