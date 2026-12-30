// 패밀리 파일 .obf (JSON): 패밀리 하나와 그 유형들, 쓰는 재료. 프로젝트(.obm)에는 복사본이 들어가고 저절로 갱신되지 않는다 (결정사항 2026-12-24).
import type { FamilySaveArgs } from '../commands/families';
import { CLASS_OF, familyFinishes, familyMaterials, keepValues } from '../model/family';
import type { GlobalId } from '../model/globalId';
import type { ModelQuery } from '../model/query';
import type { ElementType, Family, FamilyDef, Finish, Material } from '../model/types';

export const OBF_FORMAT = 'openbim-kr/family';
/** 2: 안에 든 패밀리와 따로 세기. 3: 벽의 겉 마감을 쓰는 형상과 깊이에 따른 보이드. 그런 것이 없으면 낮은 번호로 적어 예전 버전에서도 열린다 */
const usesSkin = (f: FamilyDef): boolean => f.forms.some((x) => x.skin) || !!f.voids?.some((v) => v.deep) || !!f.nested?.some((n) => usesSkin(n.family));
export const OBF_VERSION = 4;
export const OBF_EXT = '.obf';

export class ObfError extends Error {
  constructor(readonly code: 'notObf' | 'tooNew') {
    super(code);
  }
}

const plain = ({ id, name, cutWeight, transparency, color }: Material) => ({ id, name, cutWeight, ...(transparency ? { transparency } : {}), ...(color ? { color } : {}) });
const plainFinish = ({ id, name, color }: Finish) => ({ id, name, color });

/** 패밀리와 유형이 쓰는 재료들 */
export const usedMaterials = (q: ModelQuery, f: Family, types: readonly ElementType[]): NonNullable<FamilySaveArgs['materials']> => {
  const ids = new Set([...familyMaterials(f), ...types.flatMap((x) => familyMaterials(f, x.values))]);
  return q.materials().filter((m) => ids.has(m.id)).map(plain);
};

/** 패밀리와 유형이 쓰는 마감색들 */
const usedFinishes = (q: ModelQuery, f: Family, types: readonly ElementType[]): NonNullable<FamilySaveArgs['finishes']> => {
  const ids = new Set([...familyFinishes(f), ...types.flatMap((x) => familyFinishes(f, x.values))]);
  return q.finishes().filter((x) => ids.has(x.id)).map(plainFinish);
};

const bare = ({ kind: _k, ...f }: Family) => ({ ...f, params: [...f.params], forms: [...f.forms], ...(f.voids ? { voids: [...f.voids] } : {}), ...(f.symbol ? { symbol: [...f.symbol] } : {}) });

/** 되풀이하는 점(버전 4)을 쓰는가. 안에 든 것까지 */
const repeatsPoints = (f: FamilyDef): boolean => f.forms.some((x) => [x.outer, ...(x.holes ?? [])].some((r) => 'points' in r && r.points.some((p) => 'repeat' in p))) || (f.nested ?? []).some((n) => repeatsPoints(n.family));

export function packFamily(q: ModelQuery, familyId: GlobalId): string {
  const f = q.get(familyId, 'family')!;
  const types = q.familyTypes(f.id);
  const { id, sourceId, ...family } = bare(f);
  return JSON.stringify({ format: OBF_FORMAT, version: repeatsPoints(f) ? 4 : usesSkin(f) ? 3 : f.nested || f.shared ? 2 : 1, family: { ...family, id: sourceId ?? id }, types: types.map((x) => ({ name: x.name, values: x.values ?? {} })), materials: usedMaterials(q, f, types), finishes: usedFinishes(q, f, types) }, null, 1);
}

/**
 * 파일 내용 → family.save 인자. 전에 이 파일에서 온 패밀리가 있으면 그것을 바꾼다(유형은 이름으로 맞추고, 쓰고 있는 유형은 남긴다).
 * 다른 패밀리가 같은 이름을 쓰면 freeName으로 새 이름을 짓는다
 */
export function unpackFamily(text: string, q: ModelQuery, freeName: (name: string) => string): { args: FamilySaveArgs; replaced: boolean } {
  let raw: { format?: unknown; version?: unknown; family?: Family; types?: FamilySaveArgs['types']; materials?: FamilySaveArgs['materials']; finishes?: FamilySaveArgs['finishes'] };
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ObfError('notObf');
  }
  if (raw?.format !== OBF_FORMAT || typeof raw.family !== 'object' || !raw.family || !Array.isArray(raw.types)) throw new ObfError('notObf');
  if (typeof raw.version !== 'number' || raw.version > OBF_VERSION) throw new ObfError('tooNew');
  const { id: sourceId, ...family } = raw.family;
  const old = q.families().find((f) => (f.id === sourceId || f.sourceId === sourceId) && f.category === family.category);
  const mine = old ? q.familyTypes(old.id) : [];
  const types = raw.types.map((x) => {
    const same = mine.find((m) => m.name === x.name);
    return { name: x.name, ...(x.values ? { values: x.values } : {}), ...(same ? { id: same.id } : {}) };
  });
  for (const m of mine) if (!types.some((x) => x.id === m.id) && q.instancesOf(m.id).length) types.push({ id: m.id, name: m.name, values: keepValues(family, m.values, 'type') });
  const taken = (n: string) => q.families().some((f) => f.id !== old?.id && f.category === family.category && f.name === n);
  let name = family.name;
  while (taken(name)) name = freeName(name);
  const { sourceId: _s, ...rest } = family;
  return {
    args: { family: { ...bare(rest as Family), name, ...(old ? { id: old.id } : {}), ...(sourceId && sourceId !== old?.id ? { sourceId } : {}) } as FamilySaveArgs['family'], types, ...(raw.materials ? { materials: raw.materials } : {}), ...(raw.finishes ? { finishes: raw.finishes } : {}) },
    replaced: !!old,
  };
}

/**
 * 고치거나 새로 만든 패밀리를 다른 문서에 넣는 family.save 인자. 그 문서에 없는 패밀리·유형은 id를 빼서 새로 만들게 한다.
 * filed = 편집기에서 파일로도 저장했다: 나중에 그 파일을 불러오면 같은 패밀리로 알아보게 파일에 적힌 id를 남긴다
 */
export function familySaveArgs(from: ModelQuery, familyId: GlobalId, to: ModelQuery, filed = false): FamilySaveArgs {
  const f = from.get(familyId, 'family')!;
  const types = from.familyTypes(f.id);
  const { id, ...rest } = bare(f);
  const known = !!to.get(id, 'family');
  // 쓰는 재료, 그리고 편집기에서 고친 재료
  const used = usedMaterials(from, f, types);
  const edited = from.materials().filter((m) => {
    const was = to.get(m.id, 'material');
    return was && (was.name !== m.name || was.cutWeight !== m.cutWeight || was.transparency !== m.transparency || was.color !== m.color) && !used.some((x) => x.id === m.id);
  });
  const colors = usedFinishes(from, f, types);
  const recolored = from.finishes().filter((x) => {
    const was = to.get(x.id, 'finish');
    return was && (was.name !== x.name || was.color !== x.color) && !colors.some((c) => c.id === x.id);
  });
  return {
    family: { ...rest, ...(known ? { id } : filed && !rest.sourceId ? { sourceId: id } : {}) },
    types: types.map((x) => ({ name: x.name, values: x.values ?? {}, ...(known && to.get(x.id, 'type')?.ifcClass === `${CLASS_OF[f.category]}Type` ? { id: x.id } : {}) })),
    materials: [...used, ...edited.map(plain)],
    finishes: [...colors, ...recolored.map(plainFinish)],
    updateMaterials: true,
  };
}
