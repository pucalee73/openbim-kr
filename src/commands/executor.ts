// 명령 실행기: 앱에서 모델을 바꾸는 유일한 경로
//
// 1) 명령 찾기 → 2) 인자가 순수 JSON 데이터인지 확인 → 3) 스키마 검사
// 4) 트랜잭션 안에서 실행 → 5) validateModel (store.transact가 수행) → 커밋 또는 롤백
// 커밋된 변경(Change)에는 명령 이름·인자·새로 만든 GlobalId가 남아 같은 모델에 다시 재생할 수 있다.
import { stored as t } from '../i18n';
import { newGlobalId, type GlobalId } from '../model/globalId';
import { syncDimensions } from '../model/dimension';
import { syncFloorJoins } from '../model/floorJoin';
import { syncRooms } from '../model/room';
import { syncWallJoins } from '../model/wallJoin';
import type { CommandRecord, ModelStore } from '../model/store';
import type { CommandRegistry } from './registry';
import { CommandError, type ArgError, type CommandCall, type CommandResult } from './types';

export class CommandExecutor {
  constructor(
    readonly store: ModelStore,
    readonly commands: CommandRegistry,
  ) {}

  execute<R = unknown>(call: CommandCall): CommandResult<R> {
    return this.run<R>(call, undefined);
  }

  /** 기록된 명령을 다시 실행한다. 기록된 GlobalId를 그대로 쓴다. */
  replay<R = unknown>(record: CommandRecord): CommandResult<R> {
    return this.run<R>({ command: record.name, args: record.args }, record.ids);
  }

  private run<R>(call: CommandCall, replayIds: readonly GlobalId[] | undefined): CommandResult<R> {
    const entry = this.commands.get(call.command);
    if (!entry) return { ok: false, reason: 'unknownCommand', message: `등록되지 않은 명령: ${call.command}` };

    const bad = findNonJson(call.args, '');
    if (bad) return { ok: false, reason: 'invalidArgs', message: '인자에 JSON 데이터가 아닌 값이 있음', errors: [bad] };
    const args = deepFreeze(structuredClone(call.args));

    if (!entry.validate(args)) {
      const errors: ArgError[] = (entry.validate.errors ?? []).map((e) => ({
        path: e.instancePath || '/',
        message: e.message ?? e.keyword,
      }));
      return { ok: false, reason: 'invalidArgs', message: `${call.command}: 인자가 형식에 맞지 않음`, errors };
    }

    const created: GlobalId[] = [];
    const newId = (): GlobalId => {
      let id: GlobalId;
      if (replayIds) {
        const recorded = replayIds[created.length];
        if (!recorded) throw new CommandError('replay.ids', '재생 중 기록보다 많은 GlobalId를 요청함');
        id = recorded;
      } else {
        id = newGlobalId();
      }
      created.push(id);
      return id;
    };

    let result: R | undefined;
    try {
      const commit = this.store.transact(
        t(entry.def.termKey),
        (tx) => {
          result = entry.def.run(args, { tx, registry: this.store.registry, newId }) as R;
          syncWallJoins(tx, this.store.registry, newId); // 벽이 바뀌었으면 접합 관계를 맞춘다
          syncFloorJoins(tx, this.store.registry, newId);
          syncDimensions(tx); // 지운 것에 붙은 치수를 정리한다
          syncRooms(tx, this.store.registry); // 지운 벽에 붙은 실 구분선, 통째로 옮긴 실
          if (replayIds && created.length !== replayIds.length) {
            throw new CommandError('replay.ids', '재생 중 기록과 다른 수의 GlobalId를 사용함');
          }
        },
        { command: () => ({ name: call.command, args, ids: [...created] }) },
      );
      if (!commit.ok) {
        return { ok: false, reason: 'invalidModel', message: `${call.command}: 결과 모델이 검증을 통과하지 못함`, issues: commit.issues };
      }
      return { ok: true, change: commit.change, result: result as R };
    } catch (e) {
      if (e instanceof CommandError) return { ok: false, reason: 'rejected', code: e.code, message: e.message };
      throw e;
    }
  }
}

/** JSON으로 그대로 옮길 수 없는 값의 위치를 찾는다. 없으면 undefined */
function findNonJson(value: unknown, path: string): ArgError | undefined {
  const here = path || '/';
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return undefined;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? undefined : { path: here, message: '유한한 숫자가 아님' };
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (!(i in value)) return { path: `${path}/${i}`, message: '배열에 빈 칸이 있음' };
      const bad = findNonJson(value[i], `${path}/${i}`);
      if (bad) return bad;
    }
    return undefined;
  }
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return { path: here, message: '일반 객체가 아님' };
    for (const [k, v] of Object.entries(value)) {
      const bad = findNonJson(v, `${path}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`);
      if (bad) return bad;
    }
    return undefined;
  }
  return { path: here, message: `JSON 값이 아님 (${typeof value})` };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}
