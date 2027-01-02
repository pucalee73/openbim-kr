// 작업 파일 .obm = zip (결정사항 2026-12-11, 2026-12-22 (2))
//   manifest.json  파일 형식 이름·버전, 저장한 앱과 시각
//   model.json     모델 문서 전체 (src/model/model.schema.json). 형상은 저장하지 않는다
//   links/<sha256> 링크 파일(밑그림)의 원본
// 모르는 파일이 있어도 열 수는 있다.
import { hatchByName } from '../geometry/hatch';
import Ajv2020 from 'ajv/dist/2020';
import JSZip from 'jszip';
import schema from '../model/model.schema.json';
import { defaultDimensionType, defaultElevations, defaultLibrary, newMaterial } from '../model/factory';
import { onFloor, presetFamilies } from '../model/family';
import { createDefaultRegistry } from '../model/parameters';
import { newGlobalId, type GlobalId } from '../model/globalId';
import { FLOOR_CATEGORIES, MODEL_VERSION, PART_ROLES, type ElementType, type Entity, type FamilyCategory, type Material, type ModelDoc } from '../model/types';
import { MATERIAL_PRESETS, PRESET_COLORS, PRESET_TRANSPARENCY, type MaterialPreset } from '../model/wall';
import { withWallJoins } from '../model/wallJoin';

export const OBM_FORMAT = 'openbim-kr/obm';
/** 묶음(zip) 형식의 버전. 모델 문서의 버전(MODEL_VERSION)과 따로 센다 */
export const OBM_VERSION = 1;
export const OBM_EXT = '.obm';

export interface ObmManifest {
  readonly format: typeof OBM_FORMAT;
  readonly version: number;
  readonly app: string;
  readonly savedAt: string;
}

export type ObmErrorCode = 'notObm' | 'tooNew' | 'damaged';

export class ObmError extends Error {
  constructor(
    readonly code: ObmErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** 문서가 가리키는 링크 파일들 */
export const linkedFiles = (doc: ModelDoc): string[] => [...new Set(Object.values(doc.entities).flatMap((e) => (e.kind === 'underlay' ? [e.fileId] : [])))];

/** files: 링크 파일의 내용 (fileId → 바이트). 문서가 가리키는 것만 담는다 */
export async function packObm(doc: ModelDoc, app: string, savedAt = new Date(), files: ReadonlyMap<string, Uint8Array> = new Map()): Promise<Uint8Array> {
  const manifest: ObmManifest = { format: OBM_FORMAT, version: OBM_VERSION, app, savedAt: savedAt.toISOString() };
  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('model.json', JSON.stringify(doc, null, 1));
  for (const id of linkedFiles(doc)) {
    const f = files.get(id);
    if (f) zip.file(`links/${id}`, f, { binary: true });
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

type RawDoc = { version?: unknown } & Record<string, unknown>;
/** 그 종류의 유형이 하나도 없으면 처음 들어 있는 유형과 그 재료를 더한다 (같은 이름의 재료가 있으면 그것을 쓴다) */
function withPresetTypes(doc: RawDoc, ifcClass: 'IfcSlabType' | 'IfcCoveringType'): RawDoc {
  const entities = doc.entities as Record<string, Record<string, unknown>>;
  if (Object.values(entities).some((e) => e?.ifcClass === ifcClass)) return doc;
  const lib = defaultLibrary().entities;
  const mine = new Map(Object.values(entities).filter((e) => e?.kind === 'material').map((e) => [e.name, e.id as GlobalId]));
  const types = lib.filter((e): e is ElementType => e.kind === 'type' && e.ifcClass === ifcClass);
  const used = new Set(types.flatMap((x) => x.layers!.map((l) => l.material)));
  const materials = lib.filter((e): e is Material => e.kind === 'material' && used.has(e.id));
  const swap = new Map(materials.flatMap((m) => (mine.has(m.name) ? [[m.id, mine.get(m.name)!] as const] : [])));
  const added = [...materials.filter((m) => !swap.has(m.id)), ...types.map((x) => ({ ...x, layers: x.layers!.map((l) => ({ ...l, material: swap.get(l.material!) ?? l.material })) }))];
  return { ...doc, entities: { ...entities, ...Object.fromEntries(added.map((e) => [e.id, e])) } };
}

/** 기본 패밀리와 그 재료를 더한다 (같은 이름의 재료가 있으면 그것을 쓴다) */
function withPresetFamilies(doc: Record<string, unknown>, only?: readonly FamilyCategory[], names?: readonly string[]): Record<string, unknown> {
  const entities = doc.entities as Record<string, Entity>;
  const mine = new Map(Object.values(entities).flatMap((e) => (e?.kind === 'material' ? [[e.name, e.id] as const] : [])));
  const added: Entity[] = [];
  const materialOf = (name: string): GlobalId => {
    if (!mine.has(name)) {
      const m = newMaterial({ name, cutWeight: MATERIAL_PRESETS[name as MaterialPreset], transparency: PRESET_TRANSPARENCY[name as MaterialPreset], color: PRESET_COLORS[name as MaterialPreset] });
      added.push(m);
      mine.set(name, m.id);
    }
    return mine.get(name)!;
  };
  // 같은 이름을 이미 쓰고 있으면 그 패밀리는 더하지 않는다
  const taken = new Set(Object.values(entities).flatMap((e) => (e?.kind === 'family' ? [e.name] : [])));
  const fresh = presetFamilies(materialOf, newGlobalId, only);
  const skip = new Set(fresh.flatMap((e) => (e.kind === 'family' && (taken.has(e.name) || (names && !names.includes(e.name))) ? [e.id] : [])));
  added.push(...fresh.filter((e) => !skip.has(e.id) && !(e.kind === 'type' && e.family && skip.has(e.family))));
  return { ...doc, entities: { ...entities, ...Object.fromEntries(added.map((e) => [e.id, e])) } };
}

/** 옛 모델 문서를 한 버전씩 올린다: MIGRATIONS[n] = 버전 n → n + 1. MODEL_VERSION을 올릴 때 함께 넣는다 */
const MIGRATIONS: Readonly<Record<number, (doc: RawDoc) => RawDoc>> = {
  // 47: 재료의 해치. 있던 재료는 이름으로 짐작해 넣는다
  46: (doc) => ({
    ...doc,
    entities: Object.fromEntries(Object.entries(doc.entities as Record<string, Entity>).map(([id, e]) => {
      const hatch = e?.kind === 'material' && !e.hatch ? hatchByName(String(e.name)) : undefined;
      return [id, hatch ? { ...e, hatch } : e];
    })),
  }),
  // 46: 면적선을 고친 것 (없으면 자동이라 고칠 것이 없다)
  45: (doc) => doc,
  // 45: 실을 층 바닥면적에 넣을지 (선택이라 고칠 것이 없다)
  44: (doc) => doc,
  // 44: 실과 실 구분선 (선택이라 고칠 것이 없다)
  43: (doc) => doc,
  // 43: 표면 무늬의 등분 (선택이라 고칠 것이 없다)
  42: (doc) => doc,
  // 42: 재료의 표면 무늬와 요소마다 맞춘 자리 (선택이라 고칠 것이 없다)
  41: (doc) => doc,
  // 41: 뷰의 와이어프레임 (선택이라 고칠 것이 없다)
  40: (doc) => doc,
  // 40: 대지경계선과 정북 방향 높이 제한 (선택이라 고칠 것이 없다)
  39: (doc) => doc,
  // 39: 대지의 위치와 진북, 뷰의 태양빛 (선택이라 고칠 것이 없다)
  38: (doc) => doc,
  // 38: 골라 숨긴 모서리 (선택이라 고칠 것이 없다)
  37: (doc) => doc,
  // 37: 뷰의 모서리 선 숨기기 (선택이라 고칠 것이 없다)
  36: (doc) => doc,
  // 36: `.obm` 링크와 부착 (선택이라 고칠 것이 없다)
  35: (doc) => doc,
  // 35: 링크 원본의 상대 경로 (선택이라 고칠 것이 없다)
  34: (doc) => doc,
  // 34: 개구부의 옆면 막기, 바닥의 옆면 막기 (둘 다 없으면 끈 것이라 고칠 것이 없다)
  33: (doc) => doc,
  // 33: 벽 프로파일 (선택이라 고칠 것이 없다)
  32: (doc) => doc,
  // 32: 스윕의 끝 단면 (선택이라 고칠 것이 없다)
  31: (doc) => doc,
  // 31: 보이드가 자르지 않는 솔리드 (선택이라 고칠 것이 없다)
  30: (doc) => doc,
  // 2: 단면도·입면도가 생김 → 기본 입면도 넷을 더한다
  1: (doc) => ({ ...doc, entities: { ...(doc.entities as object), ...Object.fromEntries(defaultElevations().map((v) => [v.id, v])) } }),
  // 3: 경사 작업면, 작업면 익스트루전, 참조 평면이 생김 (예전 문서는 그대로 유효)
  2: (doc) => doc,
  // 4: 링크 파일이 생김
  3: (doc) => doc,
  // 5: 구성 속성과 뷰의 구성 필터가 생김 (없으면 구분없음·모두 보기)
  4: (doc) => doc,
  // 6: 벽과 재료가 생김 → 기본 재료와 벽 유형을 더한다
  5: (doc) => {
    const entities = doc.entities as Record<string, Record<string, unknown>>;
    if (Object.values(entities).some((e) => e?.kind === 'material')) return doc;
    const lib = defaultLibrary();
    const project = entities[doc.projectId as string];
    return { ...doc, entities: { ...entities, ...(project ? { [doc.projectId as string]: { ...project, defaultMaterials: lib.defaults } } : {}), ...Object.fromEntries(lib.entities.map((e) => [e.id, e])) } };
  },
  // 7: 벽 접합 관계가 생김 → 만나 있는 벽들을 잇는다
  6: (doc) => {
    try {
      return withWallJoins(doc as unknown as ModelDoc, createDefaultRegistry()) as unknown as RawDoc;
    } catch {
      return doc; // 깨진 문서는 뒤의 구조 검사가 알린다
    }
  },
  // 12: 문·창 패밀리가 생김 → 기본 패밀리와 그 재료를 더한다 (같은 이름의 재료가 있으면 그것을 쓴다)
  11: (doc) => (Object.values(doc.entities as Record<string, Entity>).some((e) => e?.kind === 'family') ? doc : withPresetFamilies(doc)),
  // 24: 벽의 겉 마감이 감아 들어오는 문·창 (선택이라 고칠 것이 없다)
  23: (doc) => doc,
  // 25: 되풀이하는 점과 기본 계단이 생김 → 계단 패밀리가 없으면 더한다
  24: (doc) => (Object.values(doc.entities as Record<string, Entity>).some((e) => e?.kind === 'family' && e.category === 'stair') ? doc : withPresetFamilies(doc, ['stair'])),
  // 26: 계단에 끼우는 난간이 생김 → 계단 난간을 더한다. 이미 있는 계단은 고치지 않는다 (사용자가 고쳤을 수 있다)
  25: (doc) => withPresetFamilies(doc, ['railing'], ['계단 난간']),
  // 27: 접이문이 생김
  26: (doc) => withPresetFamilies(doc, ['door'], ['접이문']),
  // 28: 인플레이스 단면의 스플라인이 생김 (선택이라 고칠 것이 없다)
  27: (doc) => doc,
  // 29: 벽 윗면 마감(capTop)이 생김 (선택이라 고칠 것이 없다)
  28: (doc) => doc,
  // 30: 치수가 생김 → 기본 치수 유형을 더한다
  29: (doc) => (Object.values(doc.entities as Record<string, Entity>).some((e) => e?.kind === 'dimensionType') ? doc : ((d) => ({ ...doc, entities: { ...(doc.entities as object), [d.id]: d } }))(defaultDimensionType())),
  // 23: 건식벽이 서는 면이 생김 → 몰탈이나 기포가 든 바닥 유형은 그 가운데 가장 아래 레이어부터 건식벽 뒤에 까는 것으로
  22: (doc) => {
    const entities = doc.entities as Record<string, Entity>;
    const wet = (id: GlobalId | undefined) => /몰탈|모르타르|기포/.test((id && (entities[id] as Material | undefined)?.name) || '');
    const mark = (e: Entity): Entity => {
      if (e?.kind !== 'type' || e.ifcClass !== 'IfcSlabType' || !e.layers) return e;
      const core = e.layers.findIndex((l) => l.part === 'structure');
      const k = e.layers.map((l, i) => (core < 0 || i < core) && wet(l.material)).lastIndexOf(true);
      return k < 0 ? e : { ...e, layers: e.layers.map((l, i) => (i === k ? { ...l, afterWalls: true as const } : l)) };
    };
    return { ...doc, entities: Object.fromEntries(Object.entries(entities).map(([id, e]) => [id, mark(e)])) };
  },
  // 22: 바닥 위에 놓는 패밀리가 생김 → 책장과 난간을 더한다
  21: (doc) => (Object.values(doc.entities as Record<string, Entity>).some((e) => e?.kind === 'family' && onFloor(e.category)) ? doc : withPresetFamilies(doc, FLOOR_CATEGORIES)),
  // 21: 패밀리 안의 패밀리, 문·창의 두께 방향 옮기기와 뚫지 않기가 생김 (선택이라 고칠 것이 없다)
  20: (doc) => doc,
  // 20: 사용자가 만든 요소 구분이 생김 (선택이라 고칠 것이 없다)
  19: (doc) => doc,
  // 19: 링크 파일과 도면층의 요소 구분, 뷰에서 숨긴 요소가 생김 (선택이라 고칠 것이 없다)
  18: (doc) => doc,
  // 18: 창호·가구·사이트·안투라지 구분이 생김. 문·창의 틀과 유리가 구분없음에서 창호로 바뀌므로, 구분없음을 보던 뷰는 창호도 본다
  17: (doc) => ({
    ...doc,
    entities: Object.fromEntries(Object.entries(doc.entities as Record<string, Entity>).map(([id, e]) => [id, e?.kind === 'view' && e.showParts?.includes('none') ? { ...e, showParts: PART_ROLES.filter((p) => p === 'fenestration' || e.showParts!.includes(p)) } : e])),
  }),
  // 17: 구멍만 있는 개구부가 생김 → 기본 개구부 패밀리를 더한다
  16: (doc) => {
    const entities = doc.entities as Record<string, Entity>;
    if (Object.values(entities).some((e) => e?.kind === 'family' && e.category === 'opening')) return doc;
    const added: Entity[] = presetFamilies(() => '' as GlobalId, newGlobalId, ['opening']);
    return { ...doc, entities: { ...entities, ...Object.fromEntries(added.map((e) => [e.id, e])) } };
  },
  // 16: 문·창의 보이드 셋과 벽 없이 놓은 문·창이 생김 (선택이라 고칠 것이 없다)
  15: (doc) => doc,
  // 15: 공기로 채운 레이어와 천장이 생김 → 벽의 빈 자리(공기층·각상)는 공기로 채우고, 천장 유형과 그 재료를 더한다
  14: (doc) => {
    const entities = Object.fromEntries(
      Object.entries(doc.entities as Record<string, Entity>).map(([id, e]) => {
        if (e?.kind !== 'type' || e.ifcClass !== 'IfcWallType' || !e.layers?.some((l) => l.gap)) return [id, e];
        return [id, { ...e, layers: e.layers.map(({ gap, ...l }) => (gap ? { ...l, air: true as const } : l)) }];
      }),
    );
    return withPresetTypes({ ...doc, entities }, 'IfcCoveringType');
  },
  // 14: 투시 뷰가 생김 (선택이라 고칠 것이 없다)
  13: (doc) => doc,
  // 13: 재료의 색과 마감색이 생김 → 처음부터 있던 이름의 재료에 기본색을 준다
  12: (doc) => {
    const color = (e: Entity) => (e?.kind === 'material' && !e.color ? PRESET_COLORS[e.name as MaterialPreset] : undefined);
    return { ...doc, entities: Object.fromEntries(Object.entries(doc.entities as Record<string, Entity>).map(([id, e]) => [id, color(e) ? { ...e, color: color(e) } : e])) };
  },
  // 11: 익스플로드한 벽 조각의 위치선 간격 (선택이라 고칠 것이 없다)
  10: (doc) => doc,
  // 10: 링크 파일의 고정 (선택이라 고칠 것이 없다)
  9: (doc) => doc,
  // 9: 바닥의 경사 화살표와 높이 점, 두께가 변하는 레이어 (모두 선택이라 고칠 것이 없다)
  8: (doc) => doc,
  // 8: 바닥이 생김 → 바닥 유형과 그 재료를 더한다 (같은 이름의 재료가 있으면 그것을 쓴다)
  7: (doc) => withPresetTypes(doc, 'IfcSlabType'),
};

export function migrateModel(doc: RawDoc, migrations = MIGRATIONS, target = MODEL_VERSION): RawDoc {
  const v = doc.version;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new ObmError('damaged', '모델 문서에 버전이 없음');
  if (v > target) throw new ObmError('tooNew', `더 새 버전의 모델 문서: ${v} > ${target}`);
  let out = doc;
  for (let k = v; k < target; k++) {
    const up = migrations[k];
    if (!up) throw new ObmError('damaged', `모델 문서 버전 ${k}를 올릴 방법이 없음`);
    out = { ...up(out), version: k + 1 };
  }
  return out;
}

let checkStructure: ReturnType<Ajv2020['compile']> | null = null;

/** 열기. 구조가 틀리면 ObmError. 뜻의 검사(참조·형상)는 저장소가 연 뒤에 한다 */
export async function unpackObm(bytes: Uint8Array | ArrayBuffer): Promise<ModelDoc> {
  return (await unpackObmAll(bytes)).doc;
}

/** 모델과 링크 파일의 내용. 빠진 링크 파일이 있어도 연다 */
export async function unpackObmAll(bytes: Uint8Array | ArrayBuffer): Promise<{ doc: ModelDoc; files: Map<string, Uint8Array> }> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new ObmError('notObm', 'zip이 아님');
  }
  const json = async (name: string, missing: ObmErrorCode): Promise<RawDoc> => {
    const f = zip.file(name);
    if (!f) throw new ObmError(missing, `${name}이 없음`);
    let v: unknown;
    try {
      v = JSON.parse(await f.async('string'));
    } catch {
      throw new ObmError('damaged', `${name}을 읽을 수 없음`);
    }
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new ObmError('damaged', `${name}이 객체가 아님`);
    return v as RawDoc;
  };
  const manifest = await json('manifest.json', 'notObm');
  if (manifest.format !== OBM_FORMAT) throw new ObmError('notObm', `형식 이름이 다름: ${String(manifest.format)}`);
  if (typeof manifest.version !== 'number') throw new ObmError('damaged', '형식 버전이 없음');
  if (manifest.version > OBM_VERSION) throw new ObmError('tooNew', `더 새 버전의 파일: ${manifest.version} > ${OBM_VERSION}`);
  const doc = readModel(await json('model.json', 'damaged'));
  const files = new Map<string, Uint8Array>();
  for (const id of linkedFiles(doc)) {
    const f = zip.file(`links/${id}`);
    if (f) files.set(id, await f.async('uint8array'));
  }
  return { doc, files };
}

/** 저장된 모델 문서를 지금 버전으로 올리고 구조를 확인한다 (.obm, 자동 저장) */
export function readModel(raw: unknown): ModelDoc {
  const doc = migrateModel(raw as RawDoc);
  checkStructure ??= new Ajv2020({ strict: false }).compile(schema);
  if (!checkStructure(doc)) {
    const e = checkStructure.errors?.[0];
    throw new ObmError('damaged', `모델 문서 구조가 틀림: ${e?.instancePath ?? ''} ${e?.message ?? ''}`);
  }
  return doc as unknown as ModelDoc;
}
