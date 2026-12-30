// 패밀리 편집기의 임시 문서: 패밀리 하나와 유형들, 프로젝트의 재료와 벽 유형. 프로젝트와 같은 저장소·명령을 쓴다.
import { createDefaultCommands } from '../../commands/builtin';
import { CommandExecutor } from '../../commands/executor';
import type { FamilySaveArgs } from '../../commands/families';
import type { CommandResult } from '../../commands/types';
import { addEntities, createEmptyModel, newLevel, newWall, relation } from '../../model/factory';
import { CLASS_OF, DEFAULT_SILL, onFloor, seedFamily } from '../../model/family';
import { newGlobalId, type GlobalId } from '../../model/globalId';
import type { ParameterRegistry } from '../../model/parameters';
import type { ModelQuery } from '../../model/query';
import { ModelStore } from '../../model/store';
import type { ElementType, Entity, Family, FloorCategory, ModelDoc } from '../../model/types';
import { stored } from '../../i18n';

/** 처음 들어 있는 재료·유형·패밀리를 빼고 프로젝트의 재료와 벽 유형을 넣은 빈 문서 */
function blank(q: ModelQuery): ModelDoc {
  const doc = createEmptyModel();
  const keep = Object.values(doc.entities).filter((e) => e.kind !== 'material' && e.kind !== 'finish' && e.kind !== 'type' && e.kind !== 'family');
  const base: ModelDoc = { ...doc, entities: Object.fromEntries(keep.map((e): [string, Entity] => [e.id, e.kind === 'project' ? { ...e, defaultMaterials: q.project().defaultMaterials } : e])) };
  return addEntities(base, [...q.materials(), ...q.finishes(), ...q.all('type').filter((x) => x.ifcClass === 'IfcWallType')]);
}

/** 있는 패밀리 고치기, 또는 있는 패밀리를 본떠 새로 만들기(copyName) */
export function familyDoc(q: ModelQuery, familyId: GlobalId, copyName?: string): { doc: ModelDoc; familyId: GlobalId } {
  const f = q.get(familyId, 'family')!;
  const types = q.familyTypes(f.id);
  if (!copyName) return { doc: addEntities(blank(q), [f, ...types]), familyId };
  const { sourceId: _s, ...rest } = f;
  const id = newGlobalId();
  return { doc: addEntities(blank(q), [{ ...rest, id, name: copyName, forms: f.forms.map((x) => ({ ...x, id: newGlobalId() })), ...(f.nested ? { nested: f.nested.map((x) => ({ ...x, id: newGlobalId() })) } : {}) }, ...types.map((x): ElementType => ({ ...x, id: newGlobalId(), family: id }))]), familyId: id };
}

/** 패밀리 파일의 내용(unpackFamily의 결과)으로. 프로젝트에 같은 파일에서 온 패밀리가 있으면 그 id를 이어 쓴다. 쓸 수 없는 내용이면 명령의 결과를 그대로 */
export function fileDoc(q: ModelQuery, args: FamilySaveArgs, registry: ParameterRegistry): { doc: ModelDoc; familyId: GlobalId } | Extract<CommandResult<unknown>, { ok: false }> {
  const store = new ModelStore(args.family.id ? familyDoc(q, args.family.id).doc : blank(q), registry);
  const r = new CommandExecutor(store, createDefaultCommands()).execute<{ familyId: GlobalId }>({ command: 'family.save', args });
  return r.ok ? { doc: store.doc, familyId: r.result.familyId } : r;
}

/** 바닥 위에 놓는 패밀리를 새로: 상자 하나로 시작한다 */
export function newFamilyDoc(q: ModelQuery, category: FloorCategory, name: string): { doc: ModelDoc; familyId: GlobalId } {
  const mats = q.materials();
  const [family, type] = seedFamily(category, name, (mats.find((m) => m.name === '목재') ?? mats[0])?.id ?? null, newGlobalId);
  return { doc: addEntities(blank(q), [family, type]), familyId: family.id };
}

/** 미리보기 문서: 고른 유형을 견본 벽 가운데에. 벽은 문·창보다 넉넉하게 */
export function previewDoc(q: ModelQuery, typeId: GlobalId, wallTypeId: GlobalId, size: { width: number; height: number }, levelH = 3000): { doc: ModelDoc; elementId: GlobalId } {
  const type = q.get(typeId, 'type')!;
  const family = q.get(type.family!, 'family') as Family;
  const levelId = q.levels()[0]!.id;
  if (onFloor(family.category)) {
    const el: Entity = { kind: 'element', ifcClass: CLASS_OF[family.category], id: newGlobalId(), name: family.name, recipe: { kind: 'family', at: [0, 0] }, params: {} };
    const up = newLevel({ buildingId: q.all('building')[0]!.id, name: 'up', elevation: (q.levels()[0]?.elevation ?? 0) + levelH });
    return { doc: addEntities(q.doc, [...up, el, relation('contains', levelId, el.id), relation('definesByType', typeId, el.id)]), elementId: el.id };
  }
  const L = Math.max(1600, Math.ceil(size.width / 100) * 100 + 1200);
  const sill = DEFAULT_SILL[family.category];
  // 벽은 오른쪽에서 왼쪽으로: 처음 보는 쪽(−Y)이 실외
  const wall = newWall({ levelId, typeId: wallTypeId, line: { a: [L / 2, 0], b: [-L / 2, 0] }, height: Math.ceil((sill + size.height) / 100) * 100 + 500 });
  const el: Entity = { kind: 'element', ifcClass: CLASS_OF[family.category], id: newGlobalId(), name: stored(`element.${family.category}`), recipe: { kind: 'family', at: [0, 0] }, params: sill ? { baseOffset: sill } : {} };
  return { doc: addEntities(q.doc, [...wall, el, relation('contains', levelId, el.id), relation('definesByType', typeId, el.id), relation('hosts', wall[0]!.id, el.id)]), elementId: el.id };
}

/** 지금 상태 그대로의 family.save 인자 (편집기 안에서 고칠 때) */
export const draftArgs = (q: ModelQuery, familyId: GlobalId): FamilySaveArgs => {
  const { kind: _k, ...f } = q.get(familyId, 'family')!;
  return { family: { ...f, params: [...f.params], forms: [...f.forms], ...(f.voids ? { voids: [...f.voids] } : {}), ...(f.symbol ? { symbol: [...f.symbol] } : {}) }, types: q.familyTypes(familyId).map((x) => ({ id: x.id, name: x.name, values: x.values ?? {} })) };
};
