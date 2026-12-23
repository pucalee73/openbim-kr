import { expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';

it('조회 색인: 같은 문서면 다시 쓰고, 편집·실행 취소·다시 실행·새 문서 뒤에는 새것', () => {
  const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
  const exec = new CommandExecutor(store, createDefaultCommands());
  const n = () => store.query().levels().length;
  const q = store.query();
  expect(store.query()).toBe(q);
  expect(exec.execute({ command: 'level.create', args: { elevation: 3000 } }).ok).toBe(true);
  expect(store.query()).not.toBe(q);
  expect(n()).toBe(2);
  store.undo();
  expect(n()).toBe(1);
  store.redo();
  expect(n()).toBe(2);
  store.reset(createEmptyModel());
  expect(n()).toBe(1);
});
