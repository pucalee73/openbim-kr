// 다른 .obm의 모델을 쓰는 일: 링크해서 보이기, IFC에 넣기, 우리 요소로 가져오기 (결정사항 2026-12-30 (8)).
// 링크한 파일 안의 링크는 [부착]한 것만 따라온다. 파일은 안에 든 것까지 저마다 사본을 갖고 있어 끝없이 돌 수 없지만, 서로 부착하면 저장할 때마다 불어나므로 링크할 때 막는다.
import { transformed } from '../commands/builtin';
import { elementPart } from '../model/forms';
import { newLevel, newPlanView, relation } from '../model/factory';
import { derivedGlobalId, newGlobalId, type GlobalId } from '../model/globalId';
import type { ParameterRegistry } from '../model/parameters';
import { MAX_CUSTOM_PARTS } from '../model/parts';
import { ModelQuery } from '../model/query';
import type { Element, ElementType, Entity, Level, ModelDoc, Point3, Underlay } from '../model/types';
import { roundInput } from '../model/units';
import { packObm, unpackObmAll } from './obm';

/** 부착한 링크를 따라 들어가는 한도 */
const MAX_DEPTH = 8;

/** 놓는 자리: 파일의 원점이 놓이는 절대 좌표와 수직축 둘레 회전(도) */
export interface Place {
  readonly at: Point3;
  readonly angle: number;
}
export const placeOf = (u: Underlay, doc: ModelDoc): Place => {
  const l = doc.entities[u.levelId];
  return { at: [u.origin[0], u.origin[1], u.origin[2] + (l?.kind === 'level' ? l.elevation : 0)], angle: u.angle };
};

const KEEP: ReadonlySet<Entity['kind']> = new Set(['project', 'site', 'building', 'level', 'element', 'type', 'relation', 'material', 'finish', 'family', 'part']);
/** 뷰·치수·실·참조 평면·링크를 뺀 모델 */
const bare = (doc: ModelDoc): ModelDoc => ({ ...doc, entities: Object.fromEntries(Object.entries(doc.entities).filter(([, e]) => KEEP.has(e.kind) && !(e.kind === 'relation' && doc.entities[e.related]?.kind === 'room'))) });

/** 모델 전체를 옮기고 돌린다. 높이는 레벨을 옮긴다 */
export function placedModel(doc: ModelDoc, { at, angle }: Place): ModelDoc {
  const [x, y, z] = at;
  if (!x && !y && !z && !angle) return doc;
  const move = (e: Element): Element => {
    const turned = angle ? transformed(e, { kind: 'rotate', c: [0, 0], angle }) : e;
    return x || y ? transformed(turned, { kind: 'move', d: [x, y] }) : turned;
  };
  const place = (e: Entity): Entity => (e.kind === 'element' ? move(e) : e.kind === 'level' && z ? { ...e, elevation: roundInput(e.elevation + z) } : e);
  return { ...doc, entities: Object.fromEntries(Object.entries(doc.entities).map(([id, e]) => [id, place(e)])) };
}

/** 값 안의 id를 모두 바꾼다 */
function swapIds<T>(v: T, map: ReadonlyMap<string, string>): T {
  if (typeof v === 'string') return (map.get(v) ?? v) as T;
  if (Array.isArray(v)) return v.map((x) => swapIds(x, map)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swapIds(x, map)])) as T;
  return v;
}

/** 모든 객체의 id를 바꾼 모델 */
export function withIds(doc: ModelDoc, idOf: (id: GlobalId) => GlobalId): ModelDoc {
  const map = new Map(Object.keys(doc.entities).map((id) => [id, idOf(id as GlobalId)]));
  return { ...doc, projectId: map.get(doc.projectId) as GlobalId, entities: Object.fromEntries(Object.entries(doc.entities).map(([id, e]) => [map.get(id)!, swapIds(e, map)])) };
}

/** 파일의 모델과, 그 안에 부착한 .obm들의 모델(제자리에 놓은 것). 좌표는 이 파일의 좌표 */
export async function linkedModels(bytes: Uint8Array, depth = 0): Promise<ModelDoc[]> {
  const { doc, files } = await unpackObmAll(bytes);
  const out = [bare(doc)];
  if (depth >= MAX_DEPTH) return out;
  for (const u of attached(doc)) {
    const inner = files.get(u.fileId);
    if (!inner || u.hidden) continue;
    for (const d of await linkedModels(inner, depth + 1)) out.push(withIds(placedModel(d, placeOf(u, doc)), (id) => derivedGlobalId(u.id, id)));
  }
  return out;
}
const attached = (doc: ModelDoc): Underlay[] => Object.values(doc.entities).filter((e): e is Underlay => e.kind === 'underlay' && e.format === 'obm' && !!e.attach);

/** 링크로 간직할 내용: 따라오지 않는 링크와 그 파일은 뺀다 (다른 파일의 도면까지 담아 작업 파일이 불어나지 않게) */
export async function forLink(bytes: Uint8Array): Promise<{ readonly bytes: Uint8Array; readonly doc: ModelDoc; readonly dropped: number }> {
  const { doc, files } = await unpackObmAll(bytes);
  const keep = new Set<string>(attached(doc).map((u) => u.id));
  const all = Object.values(doc.entities).filter((e) => e.kind === 'underlay');
  if (all.length === keep.size) return { bytes, doc, dropped: 0 };
  const slim: ModelDoc = { ...doc, entities: Object.fromEntries(Object.entries(doc.entities).filter(([id, e]) => e.kind !== 'underlay' || keep.has(id))) };
  return { bytes: await packObm(slim, 'link', new Date(0), files), doc: slim, dropped: all.length - keep.size };
}

/** 이 파일을 링크하면 돌고 도는가: 자기 자신이거나, 부착을 따라가면 자기가 나온다. 이름까지 보는 것은 [다른 이름으로 저장]한 사본끼리는 링크할 수 있게 */
export async function linkLoop(bytes: Uint8Array, name: string, mine: { readonly projectId: string; readonly fileName: string | null }, depth = 0): Promise<boolean> {
  if (!mine.fileName || depth > MAX_DEPTH) return false;
  const { doc, files } = await unpackObmAll(bytes);
  if (doc.projectId === mine.projectId && name.normalize('NFC') === mine.fileName.normalize('NFC')) return true;
  for (const u of attached(doc)) {
    const inner = files.get(u.fileId);
    if (inner && (await linkLoop(inner, u.fileName, mine, depth + 1))) return true;
  }
  return false;
}

// ── IFC에 넣기 ──
/**
 * 링크한 모델들을 제자리로 옮긴 것과, 더할 레벨. 높이가 같은 레벨은 하나로 합친다.
 * 모델을 섞지 않고 저마다 계산하므로 벽과 바닥이 원본과 똑같이 맞물린다. id는 링크와 원래 id에서 정해져 다시 내보내도 같다
 */
export async function modelsForIfc(host: ModelDoc, links: readonly { readonly u: Underlay; readonly bytes: Uint8Array }[]): Promise<{ readonly docs: ModelDoc[]; readonly levels: { readonly id: GlobalId; readonly name: string; readonly elevation: number }[] }> {
  const docs: ModelDoc[] = [];
  const own = new ModelQuery(host).levels().map((l) => ({ id: l.id, name: l.name, elevation: l.elevation }));
  const levels = [...own];
  for (const { u, bytes } of links) {
    for (const m of await linkedModels(bytes)) {
      const d = placedModel(m, placeOf(u, host));
      const q = new ModelQuery(d);
      const ids = new Map<string, GlobalId>();
      for (const l of q.levels()) {
        const same = levels.find((x) => Math.abs(x.elevation - l.elevation) < 0.5);
        if (same) ids.set(l.id, same.id);
        else if (q.elementsOn(l.id).length) {
          const id = derivedGlobalId(u.id, l.id);
          levels.push({ id, name: `${l.name} (${u.name.replace(/\.obm$/i, '')})`, elevation: l.elevation });
          ids.set(l.id, id);
        }
      }
      docs.push(withIds(d, (id) => ids.get(id) ?? derivedGlobalId(u.id, id)));
    }
  }
  return { docs, levels: levels.slice(own.length) };
}

// ── 가져오기 ──
/** 견주기: id와 순서를 빼고 내용만 */
function content(v: unknown): string {
  const strip = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(strip);
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).filter(([k, y]) => k !== 'id' && k !== 'sourceId' && y !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, y]) => [k, strip(y)]));
    return x;
  };
  return JSON.stringify(strip(v));
}

/**
 * 다른 모델을 이 모델에 넣을 객체들. 높이가 같은 레벨, 이름이 같은 재료·마감색·구분은 이 모델의 것을 쓴다.
 * 유형과 패밀리는 이름과 내용이 모두 같을 때만 같은 것으로 보고, 이름만 같으면 이름 뒤에 label을 붙여 따로 넣는다(모양이 바뀌지 않게)
 */
export function mergeEntities(host: ModelDoc, src: ModelDoc, label: string, registry: ParameterRegistry, newId: () => GlobalId = newGlobalId): Entity[] {
  const q = new ModelQuery(host);
  const s = new ModelQuery(src);
  const ids = new Map<string, string>();
  const out: Entity[] = [];
  const free = (name: string, taken: ReadonlySet<string>): string => {
    if (!taken.has(name)) return name;
    const first = `${name} (${label})`;
    let k = first;
    for (let n = 2; taken.has(k); n++) k = `${first} ${n}`;
    return k;
  };
  ids.set(src.projectId, host.projectId);
  // 레벨
  const levelNames = new Set(q.levels().map((l) => l.name));
  const planNames = new Set(q.views().map((v) => v.name));
  const building = q.all('building')[0]!;
  for (const l of s.levels()) {
    const same = q.levels().find((x) => Math.abs(x.elevation - l.elevation) < 0.01);
    if (same) {
      ids.set(l.id, same.id);
      continue;
    }
    const name = free(l.name, levelNames);
    levelNames.add(name);
    const made = newLevel({ buildingId: building.id, name, elevation: l.elevation }, newId);
    const level = made.find((e): e is Level => e.kind === 'level')!;
    ids.set(l.id, level.id);
    out.push(...made);
    if (!planNames.has(name)) out.push(newPlanView(level, newId));
  }
  // 이름으로 맞추는 것
  const byName = <T extends Entity & { readonly name: string }>(mine: readonly T[], theirs: readonly T[], room = Infinity) => {
    const known = new Map(mine.map((e) => [e.name, e.id]));
    for (const e of theirs) {
      const have = known.get(e.name);
      if (have) ids.set(e.id, have);
      else if (room-- > 0) {
        const id = newId();
        ids.set(e.id, id);
        known.set(e.name, id);
        out.push({ ...e, id });
      } else ids.set(e.id, 'none');
    }
  };
  byName(q.materials(), s.materials());
  byName(q.finishes(), s.finishes());
  byName(q.all('part'), s.all('part'), MAX_CUSTOM_PARTS - q.all('part').length);
  // 재료를 정하지 않은 것은 프로젝트의 기본 재료를 쓴다. 기본이 다르면 적어 준다
  const own = (part: string): GlobalId | undefined => {
    const theirs = s.defaultMaterial(part as GlobalId);
    const id = theirs && (ids.get(theirs) as GlobalId);
    return id && id !== q.defaultMaterial(part as GlobalId) ? id : undefined;
  };
  // 패밀리와 유형
  const familyNames = new Set(q.families().map((f) => f.name));
  for (const f of s.families()) {
    const next = swapIds(f, ids);
    const same = q.families().find((x) => x.name === f.name && content(x) === content(next));
    if (same) {
      ids.set(f.id, same.id);
      continue;
    }
    const id = newId();
    const name = free(f.name, familyNames);
    familyNames.add(name);
    ids.set(f.id, id);
    out.push({ ...next, id, name });
  }
  const group = (x: ElementType) => `${x.ifcClass}|${x.family ?? ''}`;
  const typeNames = new Map<string, Set<string>>();
  for (const x of q.all('type')) typeNames.set(group(x), (typeNames.get(group(x)) ?? new Set()).add(x.name));
  for (const x of s.all('type')) {
    const moved = swapIds(x, ids);
    const next: ElementType = moved.layers ? { ...moved, layers: moved.layers.map((l, i) => { const m = l.material ? undefined : own(x.layers![i]!.part); return m ? { ...l, material: m } : l; }) } : moved;
    const same = q.all('type').find((y) => group(y) === group(next) && y.name === x.name && content(y) === content(next));
    if (same) {
      ids.set(x.id, same.id);
      continue;
    }
    // 쓰지 않는 유형은 가져오지 않는다
    if (!s.all('relation').some((r) => r.relType === 'definesByType' && r.relating === x.id)) continue;
    const id = newId();
    const names = typeNames.get(group(next)) ?? new Set();
    const name = free(x.name, names);
    typeNames.set(group(next), names.add(name));
    ids.set(x.id, id);
    out.push({ ...next, id, name });
  }
  // 요소와 관계
  const els = s.all('element');
  for (const e of els) ids.set(e.id, newId());
  for (const e of els) {
    const next = swapIds(e, ids);
    const m = (e.recipe.kind === 'extrusion' || e.recipe.kind === 'inPlace') && !e.params.material ? own(elementPart(e, registry)) : undefined;
    out.push(m ? { ...next, params: { ...next.params, material: m } } : next);
  }
  const alive = new Set<string>(els.map((e) => e.id));
  for (const r of s.all('relation')) {
    if (r.relType === 'aggregates' || !alive.has(r.related)) continue;
    out.push(relation(r.relType, ids.get(r.relating) as GlobalId, ids.get(r.related) as GlobalId, newId));
  }
  const usedFamilies = new Set(out.flatMap((e) => (e.kind === 'type' && e.family ? [e.family] : [])));
  return out.filter((e) => e.kind !== 'family' || usedFamilies.has(e.id));
}
