// 명령 계층 — 타입
//
// 모델을 바꾸는 유일한 입구. 리본·단축키·속성창·명령줄·클로드(MCP)가 모두 같은 명령을 부른다.
// 명령 = 이름 + 인자 JSON 스키마 + 실행 함수. 명령 1회 = 트랜잭션 1건 = 실행 취소 1단계.
// (결정사항 2026-12-17)
import type { TermKey } from '../i18n';
import type { GlobalId } from '../model/globalId';
import type { ParameterRegistry } from '../model/parameters';
import type { Change, Transaction } from '../model/store';
import type { Issue } from '../model/validate';

/** JSON 스키마 (2020-12). 형식 검사는 Ajv가 한다. */
export type JsonSchema = Readonly<Record<string, unknown>>;

/** 명령 호출: 이름 + JSON 인자. 저장·전송·재생할 수 있는 순수 데이터 */
export interface CommandCall {
  readonly command: string;
  readonly args: unknown;
}

/** 실행 함수가 받는 창구 */
export interface CommandContext {
  readonly tx: Transaction;
  readonly registry: ParameterRegistry;
  /** 새 객체의 GlobalId는 반드시 여기서 받는다. 재생 때 같은 id가 다시 나온다. */
  newId(): GlobalId;
}

export interface CommandDef<A = unknown, R = unknown> {
  /** `영역.동작` 형식의 영문 이름. 예: extrusion.create */
  readonly name: string;
  /** 실행 취소 목록에 보일 이름 (용어 사전 키) */
  readonly termKey: TermKey;
  /** 명령 설명 (개발 문서·MCP 도구 설명용) */
  readonly description: string;
  /** 화면만 쓰는 명령: 클로드의 도구로 내놓지 않는다 */
  readonly internal?: true;
  /** 인자 JSON 스키마. 최상위는 object */
  readonly argsSchema: JsonSchema;
  /** 스키마 검사를 통과한 인자로 실행. 결과도 JSON 데이터로 돌려준다. */
  run(args: A, ctx: CommandContext): R;
}

/** 실행 함수가 "이 요청은 받을 수 없음"을 알릴 때 던진다. 버그성 예외와 구분된다. */
export class CommandError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'CommandError';
  }
}

export interface ArgError {
  /** 인자 안 위치 (JSON Pointer) */
  readonly path: string;
  readonly message: string;
}

export type CommandResult<R = unknown> =
  | { readonly ok: true; readonly change: Change | null; readonly result: R }
  | { readonly ok: false; readonly reason: 'unknownCommand'; readonly message: string }
  | { readonly ok: false; readonly reason: 'invalidArgs'; readonly message: string; readonly errors: readonly ArgError[] }
  | { readonly ok: false; readonly reason: 'rejected'; readonly code: string; readonly message: string }
  | { readonly ok: false; readonly reason: 'invalidModel'; readonly message: string; readonly issues: readonly Issue[] };

/** 타입 추론용 도우미 */
export function defineCommand<A, R>(def: CommandDef<A, R>): CommandDef<A, R> {
  return def;
}
