// 모델 인플레이스: 명령·검증·변환·스키마
import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import type { CommandResult } from '../../src/commands/types';
import { createEmptyModel } from '../../src/model/factory';
import { elementForms, needsKernel, isExtrusionForm, isExtrusionSolid } from '../../src/model/forms';
import type { GlobalId } from '../../src/model/globalId';
import schema from '../../src/model/model.schema.json';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import type { Element, InPlaceRecipe, Point2 } from '../../src/model/types';

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
function setup() {
  const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
  const exec = new CommandExecutor(store, createDefaultCommands());
  return { store, exec, level: store.query().levels()[0]!, q: () => store.query() };
}
function ok<R>(r: CommandResult<R>): R {
  if (!r.ok) throw new Error(`명령 실패: ${JSON.stringify(r)}`);
  return r.result;
}
const code = (r: CommandResult<unknown>) => (r.ok ? 'ok' : r.reason === 'rejected' ? r.code : r.reason);
const forms = (el: Element) => (el.recipe as InPlaceRecipe).forms.filter(isExtrusionForm);
const sample = (levelId: GlobalId) => ({
  command: 'inPlace.create',
  args: {
    levelId,
    baseOffset: 100.004,
    forms: [
      { profile: rect(0, 0, 4000, 2000), end: 1000 },
      { void: true, profile: rect(500, 500, 1500, 1500), start: -1, end: 1001 },
    ],
  },
});

describe('모델 인플레이스 명령', () => {
  it('만들기: 형상마다 id, 0.01 반올림, 시작 기본 0, 높이 파라미터 없음, 스키마 통과', () => {
    const { exec, q, store, level } = setup();
    const { elementId } = ok(exec.execute<{ elementId: GlobalId }>(sample(level.id)));
    const el = q().get(elementId, 'element')!;
    expect(el.recipe.kind).toBe('inPlace');
    expect(forms(el)).toHaveLength(2);
    expect(forms(el)[0]!.start).toBe(0);
    expect(forms(el)[1]!.void).toBe(true);
    expect(new Set(forms(el).map((f) => f.id)).size).toBe(2);
    expect(el.params).toEqual({ baseOffset: 100 });
    expect(q().derived(el, store.registry)).toBeNull(); // 체적은 커널이
    expect(needsKernel(el)).toBe(true);
    expect(elementForms(el, store.registry, store.query()).filter(isExtrusionSolid).map((f) => [f.void, f.z0, f.z1])).toEqual([[false, 0, 1000], [true, -1, 1001]]);
    const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate(store.doc)).toBe(true);
  });

  it('검증: 솔리드 없음·끝 ≤ 시작·잘못된 프로파일·높이 파라미터는 거부 (롤백)', () => {
    const { exec, q, level } = setup();
    const base = { command: 'inPlace.create', args: { levelId: level.id, forms: [{ void: true, profile: rect(0, 0, 1, 1), end: 1 }] } };
    expect(code(exec.execute(base))).toBe('invalidModel');
    expect(code(exec.execute({ ...base, args: { ...base.args, forms: [{ profile: rect(0, 0, 1000, 1000), start: 500, end: 500 }] } }))).toBe('invalidModel');
    expect(code(exec.execute({ ...base, args: { ...base.args, forms: [{ profile: [[0, 0], [1000, 1000], [1000, 0], [0, 1000]], end: 500 }] } }))).toBe('invalidModel');
    const { elementId } = ok(exec.execute<{ elementId: GlobalId }>(sample(level.id)));
    expect(code(exec.execute({ command: 'params.set', args: { id: elementId, params: { height: 2000 } } }))).not.toBe('ok');
    expect(q().all('element')).toHaveLength(1);
  });

  it('편집: 형상 목록을 통째로 바꾸고 id를 넣은 형상은 이어 가리킴, 일반 익스트루전 편집 명령은 거부', () => {
    const { exec, q, level } = setup();
    const { elementId } = ok(exec.execute<{ elementId: GlobalId }>(sample(level.id)));
    const before = forms(q().get(elementId, 'element')!);
    ok(exec.execute({ command: 'inPlace.edit', args: { elementId, forms: [{ id: before[0]!.id, profile: rect(0, 0, 5000, 2000), end: 2000 }] } }));
    const after = forms(q().get(elementId, 'element')!);
    expect(after).toHaveLength(1);
    expect(after[0]!.id).toBe(before[0]!.id);
    expect(after[0]!.end).toBe(2000);
    expect(code(exec.execute({ command: 'extrusion.edit', args: { elementId, height: 100 } }))).toBe('element.notExtrusion');
  });

  it('이동·대칭 복사·기준 레벨: 형상마다 프로파일이 바뀌고 대칭 뒤에도 반시계', () => {
    const { exec, q, level } = setup();
    const { elementId } = ok(exec.execute<{ elementId: GlobalId }>(sample(level.id)));
    ok(exec.execute({ command: 'elements.move', args: { ids: [elementId], delta: [1000, 0] } }));
    expect(forms(q().get(elementId, 'element')!)[1]!.profile.outer[0]).toEqual([1500, 500]);
    const { elementIds } = ok(exec.execute<{ elementIds: GlobalId[] }>({ command: 'elements.mirror', args: { ids: [elementId], axis: [[0, 0], [0, 1]] } }));
    const m = forms(q().get(elementIds[0]!, 'element')!);
    expect(m[0]!.profile.outer.every(([x]) => x <= -1000)).toBe(true);
    expect(m[1]!.void).toBe(true);
    const { levelId } = ok(exec.execute<{ levelId: GlobalId }>({ command: 'level.create', args: { elevation: 3000 } }));
    ok(exec.execute({ command: 'elements.setLevel', args: { ids: [elementId], levelId } }));
    expect(q().levelOf(elementId)!.id).toBe(levelId);
  });

  it('음수 시작·끝, 끝이 시작보다 아래(아래로 압출) 허용 — 형상은 아래·위로 정리, 시작 = 끝은 거부', () => {
    const { exec, q, store, level } = setup();
    const { elementId } = ok(
      exec.execute<{ elementId: GlobalId }>({
        command: 'inPlace.create',
        args: {
          levelId: level.id,
          forms: [
            { profile: rect(0, 0, 1000, 1000), start: 0, end: -1500 }, // 아래로
            { profile: rect(2000, 0, 3000, 1000), start: -300, end: -100 }, // 둘 다 음수
            { void: true, profile: rect(200, 200, 800, 800), start: -2000, end: -1000 },
          ],
        },
      }),
    );
    const el = q().get(elementId, 'element')!;
    expect(forms(el).map((f) => [f.start, f.end])).toEqual([[0, -1500], [-300, -100], [-2000, -1000]]); // 넣은 그대로 저장
    expect(elementForms(el, store.registry, store.query()).filter(isExtrusionSolid).map((f) => [f.z0, f.z1])).toEqual([[-1500, 0], [-300, -100], [-2000, -1000]]);
    expect(code(exec.execute({ command: 'inPlace.edit', args: { elementId, forms: [{ profile: rect(0, 0, 1, 1), start: -5, end: -5 }] } }))).toBe('invalidModel');
  });
});

