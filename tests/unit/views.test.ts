// 뷰: 문서에 저장(3D 뷰 + 레벨 평면도), 명령으로 편집·실행 취소, IFC로는 안 나감
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { MODEL_VERSION } from '../../src/model/types';
import { CommandExecutor } from '../../src/commands/executor';
import type { CommandResult } from '../../src/commands/types';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { cameraTheta, cutSegments, elevationFrame, lookAngle, sectionFrame } from '../../src/geometry/viewPlane';
import { readModel } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import { hasErrors, validateModel } from '../../src/model/validate';

function setup() {
  const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
  const exec = new CommandExecutor(store, createDefaultCommands());
  return { store, exec, q: () => store.query() };
}
function ok<R>(r: CommandResult<R>): R {
  if (!r.ok) throw new Error(`명령 실패: ${JSON.stringify(r)}`);
  return r.result;
}
const SIDES = ['정면도', '배면도', '좌측면도', '우측면도'];
const code = (r: CommandResult<unknown>) => (r.ok ? 'ok' : r.reason === 'rejected' ? r.code : r.reason);

describe('뷰', () => {
  it('새 프로젝트: 3D 뷰 + 레벨 1 평면도(절단면 1200, 뷰 깊이 0), 검증 통과', () => {
    const { q, store } = setup();
    const views = q().views();
    expect(views.map((v) => [v.viewType, v.name])).toEqual([['3d', '3D 뷰'], ['plan', '레벨 1'], ['elevation', '정면도'], ['elevation', '배면도'], ['elevation', '좌측면도'], ['elevation', '우측면도']]);
    expect(views[1]).toMatchObject({ cutHeight: 1200, viewDepth: 0, levelId: q().levels()[0]!.id });
    expect(hasErrors(validateModel(store.doc, store.registry))).toBe(false);
  });

  it('레벨을 만들면 평면도, 이름을 바꾸면 평면도 이름도, 지우면 평면도도', () => {
    const { exec, q } = setup();
    const { levelId } = ok(exec.execute<{ levelId: GlobalId }>({ command: 'level.create', args: { elevation: 3600, name: '2층' } }));
    expect(q().views().map((v) => v.name)).toEqual(['3D 뷰', '레벨 1', '2층', ...SIDES]);
    ok(exec.execute({ command: 'level.edit', args: { levelId, name: '2F' } }));
    expect(q().views().map((v) => v.name)).toEqual(['3D 뷰', '레벨 1', '2F', ...SIDES]);
    ok(exec.execute({ command: 'level.delete', args: { levelId } }));
    expect(q().views().map((v) => v.name)).toEqual(['3D 뷰', '레벨 1', ...SIDES]);
  });

  it('view.edit: 절단면·뷰 깊이(절단면보다 낮게), 3D 단면 상자 켜고 끄기, 실행 취소, 종류에 맞지 않는 값 거부', () => {
    const { exec, q, store } = setup();
    const [v3d, plan] = q().views();
    ok(exec.execute({ command: 'view.edit', args: { viewId: plan!.id, cutHeight: 1500.004, viewDepth: -600 } }));
    expect(q().get(plan!.id, 'view')).toMatchObject({ cutHeight: 1500, viewDepth: -600 });
    expect(code(exec.execute({ command: 'view.edit', args: { viewId: plan!.id, viewDepth: 2000 } }))).toBe('invalidModel');
    expect(code(exec.execute({ command: 'view.edit', args: { viewId: plan!.id, sectionBox: null } }))).toBe('view.notThreeD');
    ok(exec.execute({ command: 'view.edit', args: { viewId: v3d!.id, sectionBox: { min: [0, 0, 0], max: [1000, 1000, 1000] } } }));
    expect(q().get(v3d!.id, 'view')).toMatchObject({ sectionBox: { min: [0, 0, 0], max: [1000, 1000, 1000] } });
    expect(code(exec.execute({ command: 'view.edit', args: { viewId: v3d!.id, sectionBox: { min: [0, 0, 0], max: [0, 1, 1] } } }))).toBe('invalidModel');
    ok(exec.execute({ command: 'view.edit', args: { viewId: v3d!.id, sectionBox: null } }));
    expect('sectionBox' in q().get(v3d!.id, 'view')!).toBe(false);
    store.undo();
    expect(q().get(v3d!.id, 'view')).toHaveProperty('sectionBox');
    expect(code(exec.execute({ command: 'view.edit', args: { viewId: v3d!.id, cutHeight: 1 } }))).toBe('view.notPlan');
    expect(code(exec.execute({ command: 'view.edit', args: { viewId: plan!.id, name: '레벨 1' } }))).toBe('ok');
  });

  it('IFC에는 뷰가 나가지 않는다', () => {
    const { store } = setup();
    const ifc = exportExtrusionsIfc(extrusionInputsFromModel(store.doc, store.registry), { projectName: 'x', fileName: 'x.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(store.doc) });
    for (const v of store.query().views()) expect(ifc).not.toContain(v.id);
  });
});

describe('단면도 · 입면도', () => {
  it('단면선의 왼쪽을 바라보고, 이름은 자리로 짓는다. 겹치면 GlobalId 앞부분', () => {
    const { exec, q, store } = setup();
    const make = (args: object) => ok(exec.execute<{ viewId: GlobalId }>({ command: 'view.create', args: args as any })).viewId;
    const made = (id: GlobalId) => q().get(id, 'view')!;
    const a = make({ viewType: 'section', line: [[0, 1500], [5000, 1500]], depth: 4000 });
    expect(q().get(a, 'view')).toMatchObject({ name: '단면 Y 1500', depth: 4000 });
    expect(made(make({ viewType: 'section', line: [[2000, 0], [2000, 900]] }))).toMatchObject({ name: '단면 X 2000', depth: 10000 });
    expect(made(make({ viewType: 'section', line: [[0, 0], [1000, 1000]] })).name).toBe('단면 45° (500, 500)');
    expect(made(make({ viewType: 'section', line: [[5000, 1500], [0, 1500]] })).name).toMatch(/^단면 Y 1500 · .{4}$/);
    expect(made(make({ viewType: 'elevation', angle: 390 }))).toMatchObject({ name: '입면도 30°', angle: 30 });
    expect(q().views().map((v) => v.viewType)).toEqual(['3d', 'plan', 'elevation', 'elevation', 'elevation', 'elevation', 'elevation', 'section', 'section', 'section', 'section']);
    // 뒤집기, 종류에 맞지 않는 값, 너무 짧은 선
    ok(exec.execute({ command: 'view.edit', args: { viewId: a, line: [[5000, 1500], [0, 1500]] } }));
    expect(code(exec.execute({ command: 'view.edit', args: { viewId: a, angle: 3 } }))).toBe('view.wrongType');
    expect(code(exec.execute({ command: 'view.edit', args: { viewId: a, cutHeight: 3 } }))).toBe('view.notPlan');
    expect(code(exec.execute({ command: 'view.edit', args: { viewId: a, depth: 0 } }))).toBe('invalidModel');
    expect(code(exec.execute({ command: 'view.create', args: { viewType: 'section', line: [[0, 0], [0, 0]] } }))).toBe('invalidModel');
    expect(code(exec.execute({ command: 'view.create', args: { viewType: 'section', angle: 0 } }))).toBe('view.wrongType');
    // 지우기: 단면도·입면도만
    ok(exec.execute({ command: 'view.delete', args: { viewId: a } }));
    expect(q().get(a, 'view')).toBeUndefined();
    expect(store.undoLabel).toBe('뷰 삭제');
    expect(code(exec.execute({ command: 'view.delete', args: { viewId: q().views()[0]!.id } }))).toBe('view.cannotDelete');
  });

  it('면의 방향: 정면도는 +Y를 보고 화면 오른쪽이 +X', () => {
    expect(elevationFrame(90)).toEqual({ look: [0, 1], u: [1, 0] });
    expect(sectionFrame([[0, 0], [10, 0]])).toEqual({ u: [1, 0], look: [0, 1] });
    expect(cameraTheta(elevationFrame(90))).toBeCloseTo(-Math.PI / 2, 9); // 뷰큐브 "앞"
    expect(cameraTheta(elevationFrame(180))).toBeCloseTo(0, 9); // "우측"
    for (const a of [0, 30, 90, 200]) {
      const f = elevationFrame(a);
      expect(lookAngle([[0, 0], [f.u[0], f.u[1]]])).toBeCloseTo(a, 6);
    }
  });

  it('절단면의 외곽선: 상자를 자르면 둘레 길이, 면에 딱 놓이면 한쪽만', () => {
    // 상자 2×3×4 (삼각형 12개)
    const v = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? 2 : 0, i & 2 ? 3 : 0, i & 4 ? 4 : 0]).flat();
    const idx = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
    const total = (c: number, n: [number, number, number] = [0, 1, 0]) => {
      const s = cutSegments(v, idx, [10, 0, 0], n, c);
      let L = 0;
      for (let i = 0; i < s.length; i += 6) L += Math.hypot(s[i + 3]! - s[i]!, s[i + 4]! - s[i + 1]!, s[i + 5]! - s[i + 2]!);
      return L;
    };
    expect(total(-1)).toBeCloseTo(12, 9);
    expect(total(-3)).toBeCloseTo(12, 9); // 뒷면이 단면에 놓임
    expect(total(0)).toBe(0);
    expect(total(-5)).toBe(0);
  });

  it('모서리 선 숨기기: 켜면 남고 끄면 사라지고, 다른 속성을 고쳐도 그대로', () => {
    const { store, exec } = setup();
    const id = store.query().views()[0]!.id;
    const edit = (args: object) => ok(exec.execute({ command: 'view.edit', args: { viewId: id, ...args } }));
    const now = () => store.query().get(id, 'view')!;
    edit({ wireframe: true });
    expect(now().wireframe).toBe(true);
    edit({ hideEdges: true });
    expect(now().wireframe).toBe(true);
    edit({ wireframe: false });
    expect('wireframe' in now()).toBe(false);
    edit({ colored: false });
    expect(now().hideEdges).toBe(true);
    edit({ hideEdges: false });
    expect('hideEdges' in now()).toBe(false);
  });

  it('버전 1 문서를 열면 기본 입면도 넷이 생긴다', () => {
    const { store } = setup();
    const old: any = { ...store.doc, version: 1, entities: Object.fromEntries(Object.entries(store.doc.entities).filter(([, e]) => !(e.kind === 'view' && e.viewType === 'elevation'))) };
    const doc = readModel(old);
    expect(doc.version).toBe(MODEL_VERSION);
    expect(Object.values(doc.entities).flatMap((e) => (e.kind === 'view' && e.viewType === 'elevation' ? [e.name] : []))).toEqual(SIDES);
  });
});
