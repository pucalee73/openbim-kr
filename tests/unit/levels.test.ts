// 레벨 명령: 만들기·편집·삭제·요소 기준 레벨 바꾸기
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import type { CommandResult } from '../../src/commands/types';
import { createEmptyModel } from '../../src/model/factory';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';

function setup() {
  const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
  const exec = new CommandExecutor(store, createDefaultCommands());
  return { store, exec, level1: store.query().levels()[0]!, q: () => store.query() };
}
function ok<R>(r: CommandResult<R>): R {
  if (!r.ok) throw new Error(`명령 실패: ${JSON.stringify(r)}`);
  return r.result;
}
const code = (r: CommandResult<unknown>) => (r.ok ? 'ok' : r.reason === 'rejected' ? r.code : r.reason);
const box = (levelId: GlobalId, baseOffset?: number) => ({
  command: 'extrusion.create',
  args: { levelId, profile: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]], height: 3000, ...(baseOffset ? { baseOffset } : {}) },
});

describe('레벨 명령', () => {
  it('만들기: 이름을 빼면 높이로 짓고(순번 없음), 같은 이름은 거부, 높이순 정렬', () => {
    const { exec, q } = setup();
    const { levelId } = ok(exec.execute<{ levelId: GlobalId }>({ command: 'level.create', args: { elevation: 3600.004 } }));
    expect(q().get(levelId, 'level')).toMatchObject({ name: '레벨 +3600', elevation: 3600 });
    ok(exec.execute({ command: 'level.create', args: { elevation: -3000 } }));
    expect(q().levels().map((l) => l.name)).toEqual(['레벨 -3000', '레벨 1', '레벨 +3600']);
    expect(code(exec.execute({ command: 'level.create', args: { elevation: 3600 } }))).toBe('level.nameTaken');
    expect(code(exec.execute({ command: 'level.create', args: { elevation: 7200, name: '레벨 1' } }))).toBe('level.nameTaken');
  });

  it('편집: 높이를 바꾸면 소속 요소가 따라 움직이고, 실행 취소 1단계', () => {
    const { exec, q, store, level1 } = setup();
    const { levelId } = ok(exec.execute<{ levelId: GlobalId }>({ command: 'level.create', args: { elevation: 3000, name: '2층' } }));
    const { elementId } = ok(exec.execute<{ elementId: GlobalId }>(box(levelId, 150)));
    const z = () => q().baseZ(q().get(elementId, 'element')!, store.registry);
    expect(z()).toBe(3150);
    ok(exec.execute({ command: 'level.edit', args: { levelId, elevation: 3600 } }));
    expect(z()).toBe(3750);
    store.undo();
    expect(z()).toBe(3150);
    expect(code(exec.execute({ command: 'level.edit', args: { levelId, name: level1.name } }))).toBe('level.nameTaken');
    ok(exec.execute({ command: 'level.edit', args: { levelId, name: ' 2F ' } }));
    expect(q().get(levelId, 'level')!.name).toBe('2F');
  });

  it('삭제: 요소가 있거나 마지막 레벨이면 거부, 비면 지움', () => {
    const { exec, q, level1 } = setup();
    expect(code(exec.execute({ command: 'level.delete', args: { levelId: level1.id } }))).toBe('level.last');
    const { levelId } = ok(exec.execute<{ levelId: GlobalId }>({ command: 'level.create', args: { elevation: 3000 } }));
    const { elementId } = ok(exec.execute<{ elementId: GlobalId }>(box(levelId)));
    expect(code(exec.execute({ command: 'level.delete', args: { levelId } }))).toBe('level.notEmpty');
    ok(exec.execute({ command: 'elements.delete', args: { ids: [elementId] } }));
    ok(exec.execute({ command: 'level.delete', args: { levelId } }));
    expect(q().levels()).toHaveLength(1);
    expect(q().all('relation').some((r) => r.relating === levelId || r.related === levelId)).toBe(false);
  });

  it('기준 레벨 바꾸기: 기본은 간격띄우기 유지(따라 움직임), keepElevation이면 제자리', () => {
    const { exec, q, store, level1 } = setup();
    const { levelId } = ok(exec.execute<{ levelId: GlobalId }>({ command: 'level.create', args: { elevation: 3000 } }));
    const a = ok(exec.execute<{ elementId: GlobalId }>(box(level1.id, 200))).elementId;
    const b = ok(exec.execute<{ elementId: GlobalId }>(box(level1.id))).elementId;
    const el = (id: GlobalId) => q().get(id, 'element')!;
    ok(exec.execute({ command: 'elements.setLevel', args: { ids: [a], levelId } }));
    expect(q().levelOf(a)!.id).toBe(levelId);
    expect(q().baseZ(el(a), store.registry)).toBe(3200);
    ok(exec.execute({ command: 'elements.setLevel', args: { ids: [b], levelId, keepElevation: true } }));
    expect(q().baseZ(el(b), store.registry)).toBe(0);
    expect(el(b).params.baseOffset).toBe(-3000);
    // 소속 관계는 늘 하나
    expect(q().all('relation').filter((r) => r.relType === 'contains' && r.related === a)).toHaveLength(1);
    // 제자리로 돌아오면 간격띄우기 0 → 저장하지 않음
    ok(exec.execute({ command: 'elements.setLevel', args: { ids: [b], levelId: level1.id, keepElevation: true } }));
    expect('baseOffset' in el(b).params).toBe(false);
  });
});
