import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import type { GlobalId } from '../../src/model/globalId';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { checkProfile, loopArea, profileArea, transformLoop, transformPoint, type LoopVertex } from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import { validateModel } from '../../src/model/validate';
import { profileOf } from './recipeHelpers';

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

function setup() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const exec = new CommandExecutor(store, createDefaultCommands());
  const q = store.query();
  const level = q.levels()[0]!;
  const type = q.all('type')[0]!;
  // D자형 (호 하나) + 직사각형
  const mk = (args: object) => {
    const r = exec.execute<{ elementId: string }>({ command: 'extrusion.create', args: { levelId: level.id, typeId: type.id, height: 3000, ...args } });
    if (!r.ok) throw new Error(r.message);
    return r.result.elementId;
  };
  const d = mk({ profile: [[0, 0], [4000, 0], [4000, 3000], [0, 3000]], arcs: [{ edge: 1, mid: [5500, 1500] }], name: 'D' });
  const rect = mk({ profile: [[6000, 0], [8000, 0], [8000, 1000], [6000, 1000]] });
  return { store, exec, registry, level, type, d, rect };
}

describe('평면 변환', () => {
  it('대칭: 축에 대해 점을 뒤집고, 루프는 벌지 부호가 바뀌어 면적이 보존된다', () => {
    expect(transformPoint([3, 1], { kind: 'mirror', a: [0, 0], b: [0, 10] })).toEqual([-3, 1]);
    const p = transformPoint([2, 0], { kind: 'mirror', a: [0, 0], b: [1, 1] });
    close(p[0], 0);
    close(p[1], 2);
    const D: LoopVertex[] = [[0, 0], [4000, 0, 0.5], [4000, 3000], [0, 3000]];
    const m = transformLoop(D, { kind: 'mirror', a: [0, 0], b: [0, 1] });
    close(loopArea(m), -loopArea(D), 1e-3); // 방향만 뒤집힘
    expect(m[1]![2]).toBe(-0.5);
  });
});

describe('이동 · 복사 · 대칭 명령', () => {
  it('이동: ID 유지, 호 중간점도 함께, 면적 그대로, 실행 취소 1단계', () => {
    const { store, exec, d, registry } = setup();
    const before = store.query().get(d, 'element')!;
    const r = exec.execute({ command: 'elements.move', args: { ids: [d], delta: [1000, -500] } });
    expect(r.ok).toBe(true);
    const after = store.query().get(d, 'element')!;
    expect(profileOf(after).outer[0]).toEqual([1000, -500]);
    expect(profileOf(after).arcs![0]!.mid).toEqual([6500, 1000]);
    close(profileArea(profileOf(after)), profileArea(profileOf(before)), 1e-3);
    expect(store.query().derived(after, registry)!.volume).toBeCloseTo(store.query().derived(before, registry)!.volume, 3);
    expect(store.undoLabel).toBe('이동');
    store.undo();
    expect(profileOf(store.query().get(d, 'element')!).outer[0]).toEqual([0, 0]);
  });

  it('복사 ×3: 새 GlobalId, 같은 레벨·유형·이름, 간격대로', () => {
    const { store, exec, d, rect, level, type } = setup();
    const r = exec.execute<{ elementIds: string[] }>({ command: 'elements.copy', args: { ids: [d, rect], delta: [0, 5000], count: 3 } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const q = store.query();
    expect(r.result.elementIds).toHaveLength(6);
    expect(new Set(r.result.elementIds).size).toBe(6);
    expect(q.all('element')).toHaveLength(8);
    for (const id of r.result.elementIds) {
      expect(q.levelOf(id as never)!.id).toBe(level.id);
      expect(q.typeOf(id as never)!.id).toBe(type.id);
    }
    const third = q.get(r.result.elementIds[4]!, 'element')!; // k=3의 D
    expect(third.name).toBe('D');
    expect(profileOf(third).outer[0]).toEqual([0, 15000]);
    expect(validateModel(store.doc, store.registry).filter((i) => i.severity === 'error')).toEqual([]);
    store.undo();
    expect(store.query().all('element')).toHaveLength(2);
  });

  it('대칭 복사(기본): 원본 그대로, 대칭본은 반시계·호 유지·검증 통과', () => {
    const { store, exec, d } = setup();
    const r = exec.execute<{ elementIds: string[] }>({ command: 'elements.mirror', args: { ids: [d], axis: [[-500, 0], [-500, 100]] } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const q = store.query();
    expect(profileOf(q.get(d, 'element')!).outer[0]).toEqual([0, 0]);
    const m = q.get(r.result.elementIds[0]!, 'element')!;
    expect(profileArea(profileOf(m))).toBeGreaterThan(0);
    expect(checkProfile(profileOf(m))).toEqual([]);
    // 호가 x = -1000 − 1500 = -6000 쪽으로 볼록
    expect(profileOf(m).arcs![0]!.mid[0]).toBeCloseTo(-6500, 6);
    close(profileArea(profileOf(m)), profileArea(profileOf(q.get(d, 'element')!)), 1e-3);
  });

  it('대칭 이동(copy=false)은 원본을 바꾸고, 축의 두 점이 같으면 거부', () => {
    const { store, exec, rect } = setup();
    expect(exec.execute({ command: 'elements.mirror', args: { ids: [rect], axis: [[0, 0], [0, 0]] } })).toMatchObject({ ok: false, reason: 'rejected', code: 'mirror.axis' });
    const r = exec.execute({ command: 'elements.mirror', args: { ids: [rect], axis: [[0, 0], [0, 1]], copy: false } });
    expect(r.ok).toBe(true);
    expect(store.query().all('element')).toHaveLength(2);
    const xs = profileOf(store.query().get(rect, 'element')!).outer.map((p) => p[0]);
    expect(Math.min(...xs)).toBe(-8000);
  });

  it('없는 요소는 거부하고 모델은 그대로', () => {
    const { store, exec } = setup();
    const before = store.doc;
    expect(exec.execute({ command: 'elements.move', args: { ids: ['0123456789012345678901'], delta: [1, 1] } })).toMatchObject({ ok: false, code: 'element.notFound' });
    expect(store.doc).toBe(before);
  });
});

describe('높이까지 이동·복사', () => {
  it('dz는 기준 간격띄우기에 더하고 레벨은 그대로, 복사는 간격마다 쌓인다', () => {
    const { store, exec, registry, level, rect } = setup();
    const get = (id: string) => store.query().get(id as GlobalId, 'element')!;
    const off = (id: string) => Number(registry.valueOf(get(id).params, 'baseOffset'));
    expect(exec.execute({ command: 'elements.move', args: { ids: [rect], delta: [100, 0, -250.5] } }).ok).toBe(true);
    expect(off(rect)).toBe(-250.5);
    expect(store.query().levelOf(rect as GlobalId)!.id).toBe(level.id);
    expect(profileOf(get(rect)).outer[0]).toEqual([6100, 0]);
    const r = exec.execute<{ elementIds: string[] }>({ command: 'elements.copy', args: { ids: [rect], delta: [0, 0, 3000], count: 2 } });
    expect(r.ok && r.result.elementIds.map(off)).toEqual([2749.5, 5749.5]);
    expect(validateModel(store.doc, registry)).toEqual([]);
    store.undo();
    store.undo();
    expect(off(rect)).toBe(0);
    expect(exec.execute({ command: 'elements.move', args: { ids: [rect], delta: [1, 2, 3, 4] } }).ok).toBe(false);
  });
});

describe('회전 명령', () => {
  it('제자리: ID·면적 유지, 실행 취소 1단계. 복사: 새 요소. 0°는 거부', () => {
    const { store, exec, d, rect } = setup();
    const get = (id: string) => store.query().get(id, 'element')!;
    const area = profileArea(profileOf(get(d)));
    expect(exec.execute({ command: 'elements.rotate', args: { ids: [d], center: [0, 0], angle: 30 } }).ok).toBe(true);
    expect(profileOf(get(d)).outer).toContainEqual([3464.1, 2000]);
    close(profileArea(profileOf(get(d))), area, 60); // 꼭짓점을 0.01로 반올림
    expect(store.undoLabel).toBe('회전');
    store.undo();
    expect(profileOf(get(d)).outer).toContainEqual([4000, 0]);
    const r = exec.execute<{ elementIds: string[] }>({ command: 'elements.rotate', args: { ids: [rect], center: [6000, 0], angle: 90, copy: true } });
    if (!r.ok) throw new Error(r.message);
    expect(r.result.elementIds[0]).not.toBe(rect);
    expect(profileOf(get(r.result.elementIds[0]!)).outer).toContainEqual([5000, 2000]);
    expect(profileOf(get(rect)).outer).toContainEqual([8000, 1000]);
    expect(exec.execute({ command: 'elements.rotate', args: { ids: [rect], center: [0, 0], angle: 360 } })).toMatchObject({ ok: false, code: 'rotate.angle' });
  });
});
