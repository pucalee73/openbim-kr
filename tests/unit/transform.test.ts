import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { checkProfile, loopArea, profileArea, transformLoop, transformPoint, type LoopVertex } from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import { validateModel } from '../../src/model/validate';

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
    expect(after.recipe.profile.outer[0]).toEqual([1000, -500]);
    expect(after.recipe.profile.arcs![0]!.mid).toEqual([6500, 1000]);
    close(profileArea(after.recipe.profile), profileArea(before.recipe.profile), 1e-3);
    expect(store.query().derived(after, registry).volume).toBeCloseTo(store.query().derived(before, registry).volume, 3);
    expect(store.undoLabel).toBe('이동');
    store.undo();
    expect(store.query().get(d, 'element')!.recipe.profile.outer[0]).toEqual([0, 0]);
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
    expect(third.recipe.profile.outer[0]).toEqual([0, 15000]);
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
    expect(q.get(d, 'element')!.recipe.profile.outer[0]).toEqual([0, 0]);
    const m = q.get(r.result.elementIds[0]!, 'element')!;
    expect(profileArea(m.recipe.profile)).toBeGreaterThan(0);
    expect(checkProfile(m.recipe.profile)).toEqual([]);
    // 호가 x = -1000 − 1500 = -6000 쪽으로 볼록
    expect(m.recipe.profile.arcs![0]!.mid[0]).toBeCloseTo(-6500, 6);
    close(profileArea(m.recipe.profile), profileArea(q.get(d, 'element')!.recipe.profile), 1e-3);
  });

  it('대칭 이동(copy=false)은 원본을 바꾸고, 축의 두 점이 같으면 거부', () => {
    const { store, exec, rect } = setup();
    expect(exec.execute({ command: 'elements.mirror', args: { ids: [rect], axis: [[0, 0], [0, 0]] } })).toMatchObject({ ok: false, reason: 'rejected', code: 'mirror.axis' });
    const r = exec.execute({ command: 'elements.mirror', args: { ids: [rect], axis: [[0, 0], [0, 1]], copy: false } });
    expect(r.ok).toBe(true);
    expect(store.query().all('element')).toHaveLength(2);
    const xs = store.query().get(rect, 'element')!.recipe.profile.outer.map((p) => p[0]);
    expect(Math.min(...xs)).toBe(-8000);
  });

  it('없는 요소는 거부하고 모델은 그대로', () => {
    const { store, exec } = setup();
    const before = store.doc;
    expect(exec.execute({ command: 'elements.move', args: { ids: ['0123456789012345678901'], delta: [1, 1] } })).toMatchObject({ ok: false, code: 'element.notFound' });
    expect(store.doc).toBe(before);
  });
});
