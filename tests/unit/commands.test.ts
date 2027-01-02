import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CommandError,
  CommandExecutor,
  CommandRegistry,
  createDefaultCommands,
  defineCommand,
  type CommandResult,
} from '../../src/commands';
import { createEmptyModel } from '../../src/model/factory';
import { signedArea } from '../../src/model/geometry2d';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore, type CommandRecord } from '../../src/model/store';
import type { Element, ModelDoc, Point2 } from '../../src/model/types';
import { SketchSession } from '../../src/ui/tools/sketchSession';
import { profileOf } from './recipeHelpers';

const SQUARE: Point2[] = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]];

function setup(doc: ModelDoc = createEmptyModel()) {
  const store = new ModelStore(doc, createDefaultRegistry());
  const exec = new CommandExecutor(store, createDefaultCommands());
  const q = store.query();
  return { store, exec, level: q.levels()[0]!, type: q.all('type')[0]! };
}

function ok<R>(r: CommandResult<R>): R {
  if (!r.ok) throw new Error(`명령 실패: ${JSON.stringify(r)}`);
  return r.result;
}

function createBox(exec: CommandExecutor, levelId: string, extra: Record<string, unknown> = {}) {
  return ok(exec.execute<{ elementId: GlobalId }>({
    command: 'extrusion.create',
    args: { levelId, profile: SQUARE, height: 3000, ...extra },
  })).elementId;
}

describe('명령 레지스트리', () => {
  it('기본 명령이 등록되고 목록·스키마를 내준다', () => {
    const names = createDefaultCommands().list().map((c) => c.name);
    expect(names).toEqual(['extrusion.create', 'extrusion.createMany', 'extrusion.edit', 'elements.move', 'elements.copy', 'elements.mirror', 'elements.rotate', 'elements.scale', 'elements.explode', 'params.set',
      'elements.setPart', 'entity.rename', 'elements.delete', 'inPlace.create', 'inPlace.edit', 'level.create', 'level.edit', 'level.delete', 'elements.setLevel', 'view.create', 'view.edit', 'view.hideLines', 'surface.align', 'view.delete', 'refPlane.create', 'refPlane.edit', 'refPlane.delete', 'dimension.create', 'dimension.edit', 'dimension.delete', 'dimensionType.create', 'dimensionType.edit', 'dimensionType.delete', 'room.create', 'room.arrange', 'room.edit', 'room.setFloorArea', 'room.delete', 'roomLine.create', 'roomLine.edit', 'roomLine.delete', 'areaLine.shift', 'areaLine.setOutline', 'areaLine.reset', 'areaLine.confirm', 'underlay.create', 'underlay.edit', 'underlay.copy', 'underlay.setPaths', 'model.import', 'underlay.delete', 'wall.create', 'wall.edit', 'wall.setProfile', 'wall.flip', 'wall.setType', 'wallType.create', 'wallType.edit', 'wallType.delete', 'material.create', 'material.edit', 'material.delete', 'finish.create', 'finish.edit', 'finish.delete', 'elements.setFinish', 'part.create', 'part.rename', 'part.delete', 'project.setDefaultMaterial', 'project.setLocation', 'site.setBoundary', 'site.setSides', 'site.setSetback', 'elements.setMaterial', 'floor.create', 'floor.edit', 'floor.setType', 'floor.setSlope', 'floor.setPoints', 'floor.detachSides', 'plate.setFace', 'floorType.create', 'floorType.edit', 'floorType.delete', 'ceiling.create', 'ceiling.createInRoom', 'ceiling.edit', 'ceiling.setType', 'ceilingType.create', 'ceilingType.edit', 'ceilingType.delete',
      'family.save', 'family.delete', 'familyType.create', 'familyType.edit', 'familyType.delete', 'opening.place', 'opening.edit', 'opening.setType', 'component.place', 'component.edit']);
  });

  it('이름 형식이 틀리거나 중복이면 등록 거부', () => {
    const reg = new CommandRegistry();
    const def = defineCommand({
      name: 'test.noop', termKey: 'app.title', description: '', argsSchema: { type: 'object' }, run: () => null,
    });
    reg.register(def);
    expect(() => reg.register(def)).toThrow(/이미 등록/);
    expect(() => reg.register({ ...def, name: 'NoDot' })).toThrow(/형식/);
    expect(() => reg.register({ ...def, name: 'test.array', argsSchema: { type: 'array' } })).toThrow(/object/);
  });
});

describe('명령 실행기', () => {
  it('익스트루전 만들기: 트랜잭션 1건, 실행 취소 이름은 용어 사전, 명령 기록이 남는다', () => {
    const { store, exec, level, type } = setup();
    const r = exec.execute<{ elementId: GlobalId }>({
      command: 'extrusion.create',
      args: { levelId: level.id, typeId: type.id, profile: [[0, 0], [0, 1000.004], [1000, 1000], [1000, 0]], height: 2999.996 },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const el = store.doc.entities[r.result.elementId] as Element;
    expect(el.params.height).toBe(3000);
    expect(profileOf(el).outer).toContainEqual([0, 1000]); // 0.01 mm 반올림
    expect(signedArea(profileOf(el).outer)).toBeGreaterThan(0); // 반시계로 맞춤
    expect(store.query().typeOf(el.id)?.id).toBe(type.id);
    expect(store.undoLabel).toBe('익스트루전 만들기');

    const cmd = r.change!.command!;
    expect(cmd.name).toBe('extrusion.create');
    expect(cmd.args).toMatchObject({ levelId: level.id, height: 2999.996 });
    expect(cmd.ids).toHaveLength(3); // 요소 + 포함 관계 + 유형 지정 관계
    expect(cmd.ids[0]).toBe(el.id);

    expect(store.undo()).toBe(true);
    expect(store.doc.entities[el.id]).toBeUndefined();
  });

  it('없는 명령', () => {
    const { exec } = setup();
    const r = exec.execute({ command: 'stair.create', args: {} });
    expect(r).toMatchObject({ ok: false, reason: 'unknownCommand' });
  });

  it('스키마에 맞지 않는 인자는 모델을 건드리지 않는다', () => {
    const { store, exec, level } = setup();
    const before = store.doc;
    const cases: unknown[] = [
      { levelId: level.id, profile: SQUARE }, // 높이 없음
      { levelId: level.id, profile: SQUARE, height: 0 }, // 0 이하
      { levelId: level.id, profile: SQUARE.slice(0, 2), height: 3000 }, // 점 2개
      { levelId: level.id, profile: [[0, 0, 0], [1, 0, 0], [1, 1, 0]], height: 3000 }, // 3차원 점
      { levelId: 'abc', profile: SQUARE, height: 3000 }, // GlobalId 형식
      { levelId: level.id, profile: SQUARE, height: 3000, color: 'red' }, // 모르는 인자
      { levelId: level.id, profile: SQUARE, height: '3000' }, // 문자열 숫자
    ];
    for (const args of cases) {
      const r = exec.execute({ command: 'extrusion.create', args });
      expect(r.ok, JSON.stringify(args)).toBe(false);
      if (!r.ok) expect(r.reason).toBe('invalidArgs');
    }
    expect(store.doc).toBe(before);
    expect(store.canUndo).toBe(false);
  });

  it('JSON 데이터가 아닌 인자는 거부 (NaN, Infinity, 함수, Map, Date, undefined)', () => {
    const { exec, level } = setup();
    const base = { levelId: level.id, profile: SQUARE };
    const bad: unknown[] = [
      { ...base, height: NaN },
      { ...base, height: Infinity },
      { ...base, height: 3000, name: () => 'x' },
      { ...base, height: 3000, name: new Map() },
      { ...base, height: 3000, name: new Date() },
      { ...base, height: 3000, name: undefined },
      undefined,
    ];
    for (const args of bad) {
      const r = exec.execute({ command: 'extrusion.create', args });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe('invalidArgs');
    }
  });

  it('호출한 쪽이 인자를 나중에 바꿔도 기록은 그대로', () => {
    const { exec, level } = setup();
    const args = { levelId: level.id, profile: SQUARE.map((p) => [...p]), height: 3000 };
    const r = exec.execute({ command: 'extrusion.create', args });
    args.height = 1;
    args.profile[0]![0] = 999;
    if (!r.ok) throw new Error();
    expect(r.change!.command!.args).toMatchObject({ height: 3000, profile: SQUARE });
    expect(Object.isFrozen(r.change!.command!.args)).toBe(true);
  });

  it('실행 함수가 거부하면 rejected, 모델 그대로', () => {
    const { store, exec } = setup();
    const missing = '0000000000000000000000';
    const r = exec.execute({ command: 'extrusion.create', args: { levelId: missing, profile: SQUARE, height: 3000 } });
    expect(r).toMatchObject({ ok: false, reason: 'rejected', code: 'level.notFound' });
    expect(store.canUndo).toBe(false);
  });

  it('검증에 걸리는 결과는 invalidModel로 롤백', () => {
    const { store, exec, level } = setup();
    const bowtie: Point2[] = [[0, 0], [1000, 1000], [1000, 0], [0, 1000]];
    const r = exec.execute({ command: 'extrusion.create', args: { levelId: level.id, profile: bowtie, height: 3000 } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('invalidModel');
    if (r.reason === 'invalidModel') expect(r.issues.map((i) => i.code)).toContain('profile.selfIntersect');
    expect(Object.values(store.doc.entities).some((e) => e.kind === 'element')).toBe(false);
  });

  it('버그성 예외는 삼키지 않고 다시 던진다 (모델은 그대로)', () => {
    const reg = new CommandRegistry([
      defineCommand({
        name: 'test.boom', termKey: 'app.title', description: '', argsSchema: { type: 'object' },
        run: () => { throw new TypeError('버그'); },
      }),
    ]);
    const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
    const exec = new CommandExecutor(store, reg);
    const before = store.doc;
    expect(() => exec.execute({ command: 'test.boom', args: {} })).toThrow(TypeError);
    expect(store.doc).toBe(before);
  });
});

describe('기본 명령', () => {
  it('익스트루전 편집: id·이름 유지, 바꾼 항목만 반영, 기준 간격띄우기 0은 저장 안 함', () => {
    const { store, exec, level } = setup();
    const id = createBox(exec, level.id, { baseOffset: 500, name: '상자' });
    ok(exec.execute({ command: 'extrusion.edit', args: { elementId: id, height: 1234.567 } }));
    let el = store.doc.entities[id] as Element;
    expect(el.name).toBe('상자');
    expect(el.params).toEqual({ height: 1234.57, baseOffset: 500 });

    ok(exec.execute({
      command: 'extrusion.edit',
      args: { elementId: id, profile: [[0, 0], [0, 2000], [2000, 2000], [2000, 0]], baseOffset: 0 },
    }));
    el = store.doc.entities[id] as Element;
    expect(el.params).toEqual({ height: 1234.57 });
    expect(profileOf(el).outer).toEqual([[2000, 0], [2000, 2000], [0, 2000], [0, 0]]); // 뒤집어 반시계로
    expect(store.undoLabel).toBe('익스트루전 편집');

    const none = exec.execute({ command: 'extrusion.edit', args: { elementId: id } });
    expect(none).toMatchObject({ ok: false, reason: 'invalidArgs' });
  });

  it('속성 변경: 길이 반올림, null은 기본값으로, 파생값·미등록은 거부, 범위는 검증이 막음', () => {
    const { store, exec, level, type } = setup();
    const id = createBox(exec, level.id);
    ok(exec.execute({ command: 'params.set', args: { id, params: { baseOffset: 100.006, mark: 'A-1' } } }));
    expect((store.doc.entities[id] as Element).params).toMatchObject({ baseOffset: 100.01, mark: 'A-1' });

    ok(exec.execute({ command: 'params.set', args: { id, params: { mark: null } } }));
    expect((store.doc.entities[id] as Element).params).not.toHaveProperty('mark');

    expect(exec.execute({ command: 'params.set', args: { id, params: { volume: 1 } } }))
      .toMatchObject({ ok: false, reason: 'rejected', code: 'param.derived' });
    expect(exec.execute({ command: 'params.set', args: { id, params: { fireRating: '1h' } } }))
      .toMatchObject({ ok: false, reason: 'rejected', code: 'param.unknown' });
    expect(exec.execute({ command: 'params.set', args: { id, params: { height: -5 } } }))
      .toMatchObject({ ok: false, reason: 'invalidModel' });
    // 유형 파라미터를 요소에 넣으면 검증이 막는다
    expect(exec.execute({ command: 'params.set', args: { id, params: { typeComments: 'x' } } }))
      .toMatchObject({ ok: false, reason: 'invalidModel' });
    // 유형에는 된다
    ok(exec.execute({ command: 'params.set', args: { id: type.id, params: { typeComments: '메모' } } }));
    expect(store.undoLabel).toBe('속성 변경');
  });

  it('이름 바꾸기: 공백 이름 거부, 앞뒤 공백 정리, 관계는 거부', () => {
    const { store, exec, level } = setup();
    ok(exec.execute({ command: 'entity.rename', args: { id: level.id, name: '  1층 ' } }));
    expect(store.query().get(level.id, 'level')!.name).toBe('1층');
    expect(exec.execute({ command: 'entity.rename', args: { id: level.id, name: '   ' } }))
      .toMatchObject({ ok: false, reason: 'invalidArgs' });
    const rel = Object.values(store.doc.entities).find((e) => e.kind === 'relation')!;
    expect(exec.execute({ command: 'entity.rename', args: { id: rel.id, name: 'x' } }))
      .toMatchObject({ ok: false, reason: 'rejected' });
  });

  it('요소 삭제: 관계까지 지우고 실행 취소 1단계', () => {
    const { store, exec, level } = setup();
    const a = createBox(exec, level.id);
    const b = createBox(exec, level.id);
    const count = Object.keys(store.doc.entities).length;
    ok(exec.execute({ command: 'elements.delete', args: { ids: [a, b] } }));
    expect(Object.keys(store.doc.entities).length).toBe(count - 4);
    expect(store.undoLabel).toBe('삭제');
    store.undo();
    expect(Object.keys(store.doc.entities).length).toBe(count);
    expect(exec.execute({ command: 'elements.delete', args: { ids: [level.id] } }))
      .toMatchObject({ ok: false, reason: 'rejected', code: 'element.notFound' });
  });
});

describe('명령 재생', () => {
  it('같은 시작 모델에 기록을 재생하면 같은 모델이 된다 (GlobalId 포함)', () => {
    const initial = createEmptyModel();
    const { store, exec, level, type } = setup(initial);
    const records: CommandRecord[] = [];
    store.subscribe((e) => {
      if (e.kind === 'commit' && e.change?.command) records.push(e.change.command);
    });
    const a = createBox(exec, level.id, { typeId: type.id });
    createBox(exec, level.id, { baseOffset: 3000 });
    ok(exec.execute({ command: 'extrusion.edit', args: { elementId: a, height: 4500 } }));
    ok(exec.execute({ command: 'params.set', args: { id: a, params: { comments: '재생 시험' } } }));
    ok(exec.execute({ command: 'entity.rename', args: { id: level.id, name: '지상 1층' } }));
    expect(records).toHaveLength(5);

    const replayed = setup(initial);
    for (const rec of records) ok(replayed.exec.replay(rec));
    expect(replayed.store.doc).toEqual(store.doc);
  });

  it('기록과 다른 수의 GlobalId를 쓰면 재생 거부', () => {
    const { exec, level } = setup();
    const r = exec.execute({ command: 'extrusion.create', args: { levelId: level.id, profile: SQUARE, height: 3000 } });
    if (!r.ok) throw new Error();
    const rec = r.change!.command!;
    const other = setup();
    const short = { ...rec, args: { ...(rec.args as object), levelId: other.level.id }, ids: rec.ids.slice(0, 1) };
    expect(other.exec.replay(short)).toMatchObject({ ok: false, reason: 'rejected', code: 'replay.ids' });
    expect(other.store.canUndo).toBe(false);
  });
});

describe('스케치 세션', () => {
  type Sketch = { readonly points: readonly Point2[] };
  const add = (s: Sketch, p: Point2): Sketch => ({ points: [...s.points, p] });

  function open(exec: CommandExecutor, levelId: string) {
    return new SketchSession<Sketch>({ points: [] }, {
      toCommand: (s) => {
        if (s.points.length < 3) throw new CommandError('sketch.notClosed', '닫힌 루프가 없음');
        return { command: 'extrusion.create', args: { levelId, profile: s.points, height: 3000 } };
      },
    });
  }

  it('세션 안 단계별 실행 취소, 완료하면 전체 실행 취소에는 1단계만', () => {
    const { store, exec, level } = setup();
    const s = open(exec, level.id);
    for (const p of SQUARE) s.apply('점 추가', add(s.state, p));
    s.apply('점 추가', add(s.state, [500, 1500]));
    expect(s.state.points).toHaveLength(5);
    expect(s.undo()).toBe(true);
    expect(s.state.points).toHaveLength(4);
    expect(s.redo()).toBe(true);
    expect(s.undo()).toBe(true);
    expect(store.canUndo).toBe(false); // 아직 모델은 그대로

    const r = s.finish(exec);
    expect(r.ok).toBe(true);
    expect(s.status).toBe('finished');
    expect(store.undoLabel).toBe('익스트루전 만들기');
    store.undo();
    expect(store.canUndo).toBe(false);
    expect(() => s.apply('점 추가', { points: [] })).toThrow(/끝난/);
  });

  it('완료 실패면 세션이 열린 채로 남는다', () => {
    const { store, exec, level } = setup();
    const s = open(exec, level.id);
    s.apply('점 추가', add(s.state, [0, 0]));
    expect(s.finish(exec)).toMatchObject({ ok: false, reason: 'rejected', code: 'sketch.notClosed' });
    for (const p of [[1000, 1000], [1000, 0], [0, 1000]] as Point2[]) s.apply('점 추가', add(s.state, p)); // 나비 모양
    expect(s.finish(exec)).toMatchObject({ ok: false, reason: 'invalidModel' });
    expect(s.status).toBe('open');
    expect(store.canUndo).toBe(false);
  });

  it('취소하면 모델은 그대로', () => {
    const { store, exec, level } = setup();
    const s = open(exec, level.id);
    for (const p of SQUARE) s.apply('점 추가', add(s.state, p));
    s.cancel();
    expect(s.status).toBe('cancelled');
    expect(store.canUndo).toBe(false);
  });
});

describe('규칙: 앱 코드는 transact를 직접 부르지 않는다', () => {
  it('src에서 transact 호출은 명령 실행기에만 있다', () => {
    const root = join(__dirname, '../../src');
    const allowed = new Set(['commands/executor.ts', 'model/store.ts']);
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.ts$/.test(name)) {
          const rel = relative(root, p).replace(/\\/g, '/');
          if (!allowed.has(rel) && /\.transact\(/.test(readFileSync(p, 'utf8'))) offenders.push(rel);
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
