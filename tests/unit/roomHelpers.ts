// 실과 면적선 시험의 도우미
import { expect } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { createEmptyModel } from '../../src/model/factory';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { Rooms, type Space } from '../../src/model/room';
import { splitCandidates } from '../../src/model/roomSplit';
import { ModelStore } from '../../src/model/store';

export function setup() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const raw = (command: string, args: object): any => ex.execute<any>({ command, args });
  const run = (command: string, args: object): any => {
    const r = raw(command, args);
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = () => store.query();
  const levelId = q().levels()[0]!.id;
  const typeOf = (cls: string, n: string) => q().all('type').find((t) => t.ifcClass === cls && t.name.startsWith(n))!.id;
  const walls = (n: string, pts: number[][], more: object = {}): GlobalId[] => run('wall.create', { levelId, typeId: typeOf('IfcWallType', n), lines: pts.slice(1).map((b, i) => ({ a: pts[i], b })), ...more }).elementIds;
  const rooms = () => Rooms.of(q(), registry);
  const at = (x: number, y: number) => rooms().at(levelId, [x, y]);
  const m2 = (s: Space | null) => s && [s.net, s.legal].map((v) => Math.round(v / 1e4) / 100);
  const split = (x: number, y: number) => splitCandidates(rooms(), registry, at(x, y)!);
  return { registry, store, raw, run, q, levelId, walls, typeOf, rooms, at, m2, split };
}
export type S = ReturnType<typeof setup>;
/** 안쪽이 w × h인 외벽 상자 (왼쪽 아래 안쪽 모서리가 원점). 구조 중심선은 마감면에서 150 밖 */
export const box = (s: S, w: number, h: number) => s.walls('외벽', [[-150, -150], [-150, h + 150], [w + 150, h + 150], [w + 150, -150], [-150, -150]]);
