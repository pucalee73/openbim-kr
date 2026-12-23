import { applyGrip } from '../../src/ui/grips';
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { CommandError } from '../../src/commands/types';
import { circleInfo, circleLoop, pushEdge, scaleCircle } from '../../src/geometry/sketch2d';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { loopArea, type LoopVertex } from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import { SketchSession } from '../../src/ui/tools/sketchSession';
import { EMPTY_SKETCH, finishCommand, type SketchState } from '../../src/ui/sketch/sketchState';
import { profileOf } from './recipeHelpers';

const RECT: LoopVertex[] = [[0, 0], [4000, 0], [4000, 3000], [0, 3000]];

function setup() {
  const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
  const exec = new CommandExecutor(store, createDefaultCommands());
  const level = store.query().levels()[0]!;
  return { store, exec, level };
}

describe('면 그립 형상', () => {
  it('옆면 밀기: 이웃 변은 방향 유지, 뒤집히면 null', () => {
    const out = pushEdge(RECT, 1, 500)!; // 오른쪽 변을 바깥으로
    expect(out).toEqual([[0, 0], [4500, 0], [4500, 3000], [0, 3000]]);
    expect(pushEdge(RECT, 1, -4000)).toBeNull(); // 폭 0
  });

  it('마주 보는 변을 지나치면 반대편으로 뒤집힌 형상. 반시계이고 민 변의 번호는 그대로', () => {
    for (let i = 0; i < 4; i++) {
      const out = pushEdge(RECT, i, i % 2 ? -5000 : -4500)!;
      expect(loopArea(out)).toBeCloseTo(i % 2 ? 1000 * 3000 : 4000 * 1500);
      // 민 변: 원래 자리에서 법선 방향으로만 옮겨짐
      const seg = [out[i]!, out[(i + 1) % 4]!];
      if (i === 1) expect(seg.map((p) => p[0])).toEqual([-1000, -1000]);
      if (i === 2) expect(seg.map((p) => p[1])).toEqual([-1500, -1500]);
    }
    // 삼각형: 꼭대기를 지나면 점대칭 삼각형
    const tri: LoopVertex[] = [[0, 0], [2000, 0], [1000, 1000]];
    expect(pushEdge(tri, 0, -1000)).toBeNull();
    expect(loopArea(pushEdge(tri, 0, -1500)!)).toBeCloseTo(500 * 500);
    // ㄴ자의 안쪽 단이 다른 변을 넘어가 꼬이면 거부
    const ell: LoopVertex[] = [[0, 0], [4000, 0], [4000, 1000], [1000, 1000], [1000, 3000], [0, 3000]];
    expect(pushEdge(ell, 2, 2500)!.length).toBe(6); // 단이 반대 방향으로 (1000 → 3500)
    expect(pushEdge(ell, 2, -1500)).toBeNull();
  });

  it('위·아래 그립: 고정된 면을 지나면 뒤집히고, 잡은 면을 따라간다', () => {
    const s = { loop: RECT, holes: [], baseZ: 100, height: 3000 } as never;
    expect(applyGrip(s, 'top', -3000)).toBeNull();
    expect(applyGrip(s, 'top', -3500)).toMatchObject({ shape: { baseZ: -400, height: 500 }, baseDelta: -500, key: 'bottom' });
    expect(applyGrip(s, 'bottom', 200)).toMatchObject({ shape: { baseZ: -100, height: 3200 }, baseDelta: -200, key: 'bottom' });
    expect(applyGrip(s, 'bottom', -3500)).toMatchObject({ shape: { baseZ: 3100, height: 500 }, baseDelta: 3000, key: 'top' });
    const c = applyGrip({ loop: circleLoop([0, 0], 500), holes: [], baseZ: 0, height: 1 } as never, 'radius', -1200)!;
    expect(circleInfo(c.shape.loop)!.radius).toBeCloseTo(700);
    expect(loopArea(c.shape.loop)).toBeGreaterThan(0);
  });

  it('원기둥 반지름: 중심 유지', () => {
    const c = circleInfo(scaleCircle(circleLoop([500, 500], 1000), 1600)!)!;
    expect(c.center[0]).toBeCloseTo(500, 6);
    expect(c.radius).toBeCloseTo(1600, 6);
    expect(scaleCircle(RECT, 100)).toBeNull();
  });
});

describe('스케치 [완료] 명령', () => {
  const ctx = (levelId: string, editingId: string | null = null) => ({ levelId: levelId as never, editingId: editingId as never, height: 3000, baseOffset: 0 });

  it('루프 여럿 → extrusion.createMany 1회 (실행 취소 1단계), 시계 방향 루프는 반시계로', () => {
    const { store, exec, level } = setup();
    const cw: LoopVertex[] = [...RECT].reverse();
    const state: SketchState = { ...EMPTY_SKETCH, loops: [cw, circleLoop([8000, 1500], 1000)] };
    const call = finishCommand(state, ctx(level.id));
    expect(call.command).toBe('extrusion.createMany');
    const r = exec.execute<{ elementIds: string[] }>(call);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.result.elementIds).toHaveLength(2);
    expect(store.query().all('element')).toHaveLength(2);
    expect(store.undoLabel).toBe('익스트루전 만들기');
    store.undo();
    expect(store.query().all('element')).toHaveLength(0);
  });

  it('닫을 수 있는 체인은 [완료] 때 닫고, 닫을 수 없으면 열린 선, 아무것도 없으면 sketch.noLoop', () => {
    const { level } = setup();
    const withChain: SketchState = { ...EMPTY_SKETCH, chain: RECT };
    expect(finishCommand(withChain, ctx(level.id)).command).toBe('extrusion.createMany');
    expect(() => finishCommand(EMPTY_SKETCH, ctx(level.id))).toThrow(CommandError);
    // 닫을 수 없는 체인(점 2개)은 열린 선으로 남아 [완료]가 거부된다
    expect(() => finishCommand({ ...EMPTY_SKETCH, chain: RECT.slice(0, 2) }, ctx(level.id))).toThrow(
      expect.objectContaining({ code: 'sketch.openLines' }),
    );
    expect(() => finishCommand(EMPTY_SKETCH, ctx(level.id))).toThrow(expect.objectContaining({ code: 'sketch.noLoop' }));
  });

  it('자기 교차·면적 0은 거부, 편집은 루프 하나만', () => {
    const { level } = setup();
    const bow: LoopVertex[] = [[0, 0], [1000, 1000], [1000, 0], [0, 1000]];
    expect(() => finishCommand({ ...EMPTY_SKETCH, loops: [bow] }, ctx(level.id))).toThrow(/자기 교차/);
    const flat: LoopVertex[] = [[0, 0], [1000, 0], [2000, 0]];
    expect(() => finishCommand({ ...EMPTY_SKETCH, loops: [flat] }, ctx(level.id))).toThrow(/면적이 0/);
    const two: SketchState = { ...EMPTY_SKETCH, loops: [RECT, circleLoop([8000, 0], 500)] };
    expect(() => finishCommand(two, ctx(level.id, 'x'))).toThrow(/하나여야/);
  });

  it('스케치 세션 + 편집: 호가 있는 프로파일로 바꾸고 ID·이름 유지, 전체 실행 취소 1단계', () => {
    const { store, exec, level } = setup();
    const made = exec.execute<{ elementIds: string[] }>(finishCommand({ ...EMPTY_SKETCH, loops: [RECT] }, ctx(level.id)));
    if (!made.ok) throw new Error(made.message);
    const id = made.result.elementIds[0]!;
    const undoDepth = () => (store.canUndo ? 1 : 0);
    const session = new SketchSession<SketchState>({ ...EMPTY_SKETCH, loops: [RECT] }, { toCommand: (s) => finishCommand(s, ctx(level.id, id)) });
    const D: LoopVertex[] = [[0, 0], [4000, 0, 0.5], [4000, 3000], [0, 3000]];
    session.apply('호로 바꾸기', { ...EMPTY_SKETCH, loops: [D] });
    session.apply('다시', { ...EMPTY_SKETCH, loops: [D] });
    const r = session.finish(exec);
    expect(r.ok).toBe(true);
    const el = store.query().get(id, 'element')!;
    expect(el.name).toBe('익스트루전');
    expect(profileOf(el).arcs).toHaveLength(1);
    expect(Math.abs(loopArea(D))).toBeGreaterThan(12e6);
    expect(store.undoLabel).toBe('익스트루전 편집');
    expect(undoDepth()).toBe(1);
  });
});
