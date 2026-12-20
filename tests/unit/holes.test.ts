// 구멍 뚫린 프로파일: 저장·검사·면적·변환, 스케치 루프 묶기, 명령
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { circleLoop } from '../../src/geometry/sketch2d';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import {
  checkProfile,
  loopArea,
  loopToProfile,
  normalizeProfile,
  profileArea,
  profileToLoop,
  reverseRing,
  transformProfile,
  type LoopVertex,
} from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import type { Element, Point2 } from '../../src/model/types';
import { finishCommand, nestLoops } from '../../src/ui/sketch/sketchState';
import { EMPTY_SKETCH } from '../../src/ui/sketch/sketchState';
import { profileOf } from './recipeHelpers';

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const codes = (p: Parameters<typeof checkProfile>[0]) => checkProfile(p).map((x) => x[0]);

describe('구멍 프로파일', () => {
  it('구멍은 반시계로 정리하고, 면적은 바깥 − 구멍', () => {
    const p = normalizeProfile(rect(0, 0, 4000, 3000), [], [{ profile: rect(500, 500, 1500, 1500).reverse() }]);
    expect(p.holes).toHaveLength(1);
    expect(loopArea(profileToLoop(p.holes![0]!))).toBeGreaterThan(0); // 시계로 넣어도 반시계로
    expect(profileArea(p)).toBeCloseTo(12e6 - 1e6, 6);
    expect(codes(p)).toEqual([]);
    // 구멍 없으면 holes를 두지 않음
    expect('holes' in normalizeProfile(rect(0, 0, 1, 1))).toBe(false);
  });

  it('원 구멍(호) 면적은 정확값', () => {
    const c = loopToProfile(circleLoop([2000, 1500], 500));
    const p = normalizeProfile(rect(0, 0, 4000, 3000), [], [{ profile: c.outer, arcs: c.arcs }]);
    expect(profileArea(p)).toBeCloseTo(12e6 - Math.PI * 500 * 500, 4);
  });

  it('검사: 바깥으로 나간 구멍, 경계에 닿은 구멍, 겹친 구멍, 구멍 안의 구멍', () => {
    const outer = rect(0, 0, 4000, 3000);
    expect(codes(normalizeProfile(outer, [], [{ profile: rect(3500, 500, 4500, 1500) }]))).toEqual(['profile.holeOutside']);
    expect(codes(normalizeProfile(outer, [], [{ profile: rect(0, 500, 1000, 1500) }]))).toEqual(['profile.holeOutside']);
    expect(codes(normalizeProfile(outer, [], [{ profile: rect(5000, 500, 6000, 1500) }]))).toEqual(['profile.holeOutside']);
    expect(codes(normalizeProfile(outer, [], [{ profile: rect(500, 500, 1500, 1500) }, { profile: rect(1000, 1000, 2000, 2000) }]))).toEqual(['profile.holeOverlap']);
    expect(codes(normalizeProfile(outer, [], [{ profile: rect(500, 500, 2500, 2500) }, { profile: rect(1000, 1000, 2000, 2000) }]))).toEqual(['profile.holeOverlap']);
    expect(codes({ outer, holes: [] })).toEqual(['profile.holes']);
  });

  it('reverseRing은 호 중간점을 그대로 두고 같은 곡선을 반대로 돈다', () => {
    const r = loopToProfile(circleLoop([0, 0], 1000));
    const back = reverseRing(r);
    expect(back.arcs!.map((a) => a.mid).sort()).toEqual(r.arcs!.map((a) => a.mid).sort());
    expect(reverseRing(back)).toEqual(r);
  });

  it('이동·대칭은 구멍도 함께 옮기고, 대칭 뒤에도 반시계', () => {
    const p = normalizeProfile(rect(0, 0, 4000, 3000), [], [{ profile: rect(500, 500, 1500, 1500) }]);
    const m = transformProfile(p, { kind: 'mirror', a: [0, 0], b: [0, 1] });
    expect(codes(m)).toEqual([]);
    expect(m.holes![0]!.outer.every(([x]) => x <= -500 && x >= -1500)).toBe(true);
    const mv = transformProfile(p, { kind: 'move', d: [100, 0] });
    expect(mv.holes![0]!.outer[0]![0]).toBe(600);
  });
});

describe('스케치 루프 묶기 (nestLoops)', () => {
  const L = (pts: Point2[]): LoopVertex[] => pts;
  it('루프 안의 루프는 구멍, 구멍 안의 루프(섬)는 따로', () => {
    const g = nestLoops([L(rect(0, 0, 10000, 10000)), L(rect(1000, 1000, 9000, 9000)), L(rect(2000, 2000, 3000, 3000)), L(rect(20000, 0, 21000, 1000))]);
    expect(g).toHaveLength(3);
    expect(g[0]!.holes).toHaveLength(1);
    expect(g[1]!.holes).toHaveLength(0); // 섬
    expect(g[1]!.outer).toEqual(rect(2000, 2000, 3000, 3000));
  });
  it('구멍 둘', () => {
    const g = nestLoops([L(rect(1000, 1000, 2000, 2000)), L(rect(0, 0, 10000, 10000)), L(rect(5000, 5000, 6000, 6000))]);
    expect(g).toHaveLength(1);
    expect(g[0]!.holes).toHaveLength(2);
  });
  it('닿거나 겹친 루프는 거부', () => {
    expect(() => nestLoops([L(rect(0, 0, 2000, 2000)), L(rect(1000, 1000, 3000, 3000))])).toThrow(expect.objectContaining({ code: 'sketch.loopsTouch' }));
    expect(() => nestLoops([L(rect(0, 0, 2000, 2000)), L(rect(0, 500, 1000, 1500))])).toThrow(expect.objectContaining({ code: 'sketch.loopsTouch' }));
  });
});

describe('구멍 명령', () => {
  function setup() {
    const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
    const exec = new CommandExecutor(store, createDefaultCommands());
    return { store, exec, level: store.query().levels()[0]! };
  }
  const ctx = (levelId: string, editingId: string | null = null) => ({ levelId, editingId, height: 3000, baseOffset: 0 }) as Parameters<typeof finishCommand>[1];

  it('[완료]: 구멍 있는 스케치 → 요소 하나, 면 그립(holes 없이 편집)은 구멍 유지, 스케치 편집은 구멍 바꿈', () => {
    const { store, exec, level } = setup();
    const state = { ...EMPTY_SKETCH, loops: [rect(0, 0, 4000, 3000), rect(500, 500, 1500, 1500)] };
    const call = finishCommand(state, ctx(level.id));
    const r = exec.execute(call);
    expect(r.ok).toBe(true);
    const els = store.query().all('element') as Element[];
    expect(els).toHaveLength(1);
    const el = els[0]!;
    expect(profileOf(el).holes).toHaveLength(1);
    // 면 그립처럼 바깥만 바꾸면 구멍은 그대로
    expect(exec.execute({ command: 'extrusion.edit', args: { elementId: el.id, profile: rect(0, 0, 5000, 3000) } }).ok).toBe(true);
    expect(profileOf(store.query().get(el.id, 'element')!).holes).toHaveLength(1);
    // 바깥을 줄여 구멍이 밖으로 나가면 검증 실패 → 롤백
    const bad = exec.execute({ command: 'extrusion.edit', args: { elementId: el.id, profile: rect(1000, 0, 5000, 3000) } });
    expect(bad.ok).toBe(false);
    expect(profileToLoop(profileOf(store.query().get(el.id, 'element')!))[1]).toEqual([5000, 0]);
    // 스케치 편집에서 안쪽 루프를 지우면 구멍도 없어짐
    const edit = finishCommand({ ...EMPTY_SKETCH, loops: [rect(0, 0, 4000, 3000)] }, ctx(level.id, el.id));
    expect(exec.execute(edit).ok).toBe(true);
    expect(profileOf(store.query().get(el.id, 'element')!).holes).toBeUndefined();
  });

  it('편집 중 바깥 경계가 둘이면 거부 (구멍은 세지 않음)', () => {
    const { level } = setup();
    const two = { ...EMPTY_SKETCH, loops: [rect(0, 0, 4000, 3000), rect(500, 500, 1500, 1500), rect(9000, 0, 10000, 1000)] };
    expect(() => finishCommand(two, ctx(level.id, 'x'))).toThrow(expect.objectContaining({ code: 'sketch.editLoops' }));
  });
});
