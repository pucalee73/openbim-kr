// 명령 레지스트리: 명령 정의를 이름으로 등록하고, 인자 스키마 검사기를 미리 만들어 둔다.
import Ajv2020, { type ValidateFunction } from 'ajv/dist/2020';
import type { CommandDef, JsonSchema } from './types';

const NAME = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/;

// 명령마다 인자·결과 타입이 달라 레지스트리 안에서는 any로 보관한다.
interface Entry {
  readonly def: CommandDef<any, any>;
  readonly validate: ValidateFunction;
}

/** 외부(MCP·명령줄 도움말)에 보여 줄 명령 설명 */
export interface CommandInfo {
  readonly name: string;
  readonly description: string;
  readonly argsSchema: JsonSchema;
  /** 화면만 쓰는 명령 */
  readonly internal?: true;
}

export class CommandRegistry {
  private readonly ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  private readonly entries = new Map<string, Entry>();

  constructor(defs: readonly CommandDef<any, any>[] = []) {
    for (const d of defs) this.register(d);
  }

  register<A, R>(def: CommandDef<A, R>): void {
    if (!NAME.test(def.name)) throw new Error(`명령 이름 형식이 잘못됨: ${def.name}`);
    if (this.entries.has(def.name)) throw new Error(`이미 등록된 명령: ${def.name}`);
    if (def.argsSchema.type !== 'object') throw new Error(`명령 인자 스키마의 최상위는 object여야 함: ${def.name}`);
    this.entries.set(def.name, { def, validate: this.ajv.compile(def.argsSchema) });
  }

  get(name: string): Entry | undefined {
    return this.entries.get(name);
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  list(): CommandInfo[] {
    return [...this.entries.values()].map(({ def }) => ({
      name: def.name,
      description: def.description,
      argsSchema: def.argsSchema,
      ...(def.internal ? { internal: true as const } : {}),
    }));
  }
}
