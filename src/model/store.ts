// 모델 저장소와 트랜잭션
//
// - 모든 편집은 store.transact(이름, tx => { ... }) 안에서 한다. 단, 앱 코드는 transact를 직접 부르지 않고
//   명령 실행기(src/commands)를 거친다. transact를 부르는 곳은 명령 실행기와 테스트뿐이다.
// - 트랜잭션은 바뀐 객체의 전후 값(EntityPatch)만 기록한다. 모델 전체를 복사해 두지 않는다.
// - 확정 전에 검증한다. 이 트랜잭션이 새로 만든 오류가 있으면 통째로 되돌리고 모델은 그대로 둔다.
//   (불러온 파일에 원래 있던 오류 때문에 모든 편집이 막히지 않도록 "새로 생긴 오류"만 본다)
// - 확정된 트랜잭션 하나가 실행 취소 1단계다.
// - 확정·실행 취소·다시 실행마다 형상을 다시 계산할 요소 목록을 알린다.
import { deepEqual } from './deepEqual';
import { affectedElements, type AffectedSet, type EntityPatch } from './dependencies';
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import { ModelQuery } from './query';
import type { Entity, EntityKind, ModelDoc } from './types';
import { hasErrors, validateModel, type Issue } from './validate';

/** 이 변경을 만든 명령. 같은 모델에 다시 실행(재생)하면 같은 결과가 나온다. */
export interface CommandRecord {
  readonly name: string;
  /** 검증을 통과한 인자 (JSON 데이터) */
  readonly args: unknown;
  /** 명령이 새로 만든 GlobalId, 만든 순서대로. 재생 때 같은 id를 다시 쓴다. */
  readonly ids: readonly GlobalId[];
}

export interface Change {
  /** 실행 취소 목록에 보일 이름 (호출하는 쪽이 용어 사전에서 가져온 문구) */
  readonly label: string;
  readonly patches: readonly EntityPatch[];
  /** 명령으로 만든 변경이면 그 명령 */
  readonly command?: CommandRecord;
}

export interface TransactOptions {
  /** fn 실행 뒤에 불러 변경에 붙일 명령 기록을 받는다 */
  readonly command?: () => CommandRecord;
}

export type CommitResult =
  | { readonly ok: true; readonly change: Change | null }
  | { readonly ok: false; readonly issues: readonly Issue[] };

export type StoreEventKind = 'commit' | 'undo' | 'redo' | 'reset';

export interface StoreEvent {
  readonly kind: StoreEventKind;
  readonly change: Change | null;
  readonly affected: AffectedSet;
}

export type StoreListener = (event: StoreEvent) => void;

const issueKey = (i: Issue) => `${i.code}|${i.entityId ?? ''}|${i.message}`;

/** 트랜잭션 안에서 모델을 읽고 고치는 창구 */
export class Transaction {
  private readonly working: Record<string, Entity>;
  /** id → 트랜잭션 시작 시점 값 (처음 건드릴 때 기록) */
  private readonly original = new Map<string, Entity | undefined>();

  constructor(private readonly base: ModelDoc) {
    this.working = { ...base.entities };
  }

  get<K extends EntityKind>(id: string, kind: K): Extract<Entity, { kind: K }> | undefined {
    const e = this.working[id];
    return e && e.kind === kind ? (e as Extract<Entity, { kind: K }>) : undefined;
  }

  /** 종류와 관계없이 id로 찾기 */
  entity(id: string): Entity | undefined {
    return Object.hasOwn(this.working, id) ? this.working[id] : undefined;
  }

  /** 지금까지의 변경이 반영된 조회 색인 (호출할 때마다 새로 만든다) */
  query(): ModelQuery {
    return new ModelQuery(this.doc());
  }

  /** 새 객체 추가. 같은 id가 있으면 오류 */
  add(...entities: Entity[]): void {
    for (const e of entities) {
      if (Object.hasOwn(this.working, e.id)) throw new Error(`이미 있는 GlobalId: ${e.id}`);
      this.touch(e.id);
      this.working[e.id] = e;
    }
  }

  /** 기존 객체 교체. id는 바꿀 수 없다 */
  put(entity: Entity): void {
    const current = this.working[entity.id];
    if (!current) throw new Error(`없는 객체: ${entity.id}`);
    if (current.kind !== entity.kind) throw new Error(`객체 종류는 바꿀 수 없음: ${current.kind} → ${entity.kind}`);
    this.touch(entity.id);
    this.working[entity.id] = entity;
  }

  /** 기존 객체를 함수로 고친다 */
  update<K extends EntityKind>(id: string, kind: K, fn: (e: Extract<Entity, { kind: K }>) => Extract<Entity, { kind: K }>): void {
    const e = this.get(id, kind);
    if (!e) throw new Error(`없는 ${kind}: ${id}`);
    this.put(fn(e));
  }

  /** 객체 삭제. withRelations면 그 객체를 가리키는 관계도 함께 지운다 */
  remove(id: string, options: { withRelations?: boolean } = {}): void {
    if (!Object.hasOwn(this.working, id)) throw new Error(`없는 객체: ${id}`);
    if (options.withRelations) {
      for (const e of Object.values(this.working)) {
        if (e.kind === 'relation' && (e.relating === id || e.related === id)) this.deleteRaw(e.id);
      }
    }
    this.deleteRaw(id);
  }

  private deleteRaw(id: string) {
    this.touch(id);
    delete this.working[id];
  }

  private touch(id: string) {
    if (!this.original.has(id)) this.original.set(id, this.base.entities[id]);
  }

  doc(): ModelDoc {
    return { ...this.base, entities: this.working };
  }

  /** 실제로 값이 달라진 것만 패치로 */
  patches(): EntityPatch[] {
    const out: EntityPatch[] = [];
    for (const [id, before] of this.original) {
      const after = this.working[id];
      if (!deepEqual(before, after)) out.push({ id, before, after });
    }
    return out;
  }
}

export interface ModelStoreOptions {
  /** 실행 취소 단계 수 (기본 200) */
  undoLimit?: number;
}

export class ModelStore {
  private current: ModelDoc;
  private currentIssues: Issue[];
  private readonly undoStack: Change[] = [];
  private readonly redoStack: Change[] = [];
  private readonly listeners = new Set<StoreListener>();
  private readonly undoLimit: number;
  private busy = false;

  constructor(
    doc: ModelDoc,
    readonly registry: ParameterRegistry,
    options: ModelStoreOptions = {},
  ) {
    this.current = doc;
    this.currentIssues = validateModel(doc, registry);
    this.undoLimit = options.undoLimit ?? 200;
  }

  get doc(): ModelDoc {
    return this.current;
  }

  /** 현재 모델의 검증 결과 (경고 포함) */
  get issues(): readonly Issue[] {
    return this.currentIssues;
  }

  /** 지금 문서의 조회 색인 */
  private index: ModelQuery | null = null;

  query(): ModelQuery {
    // 문서는 바뀌지 않는 값이라 같은 문서면 색인을 다시 쓴다
    if (this.index?.doc !== this.current) this.index = new ModelQuery(this.current);
    return this.index;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
  get undoLabel(): string | undefined {
    return this.undoStack.at(-1)?.label;
  }
  get redoLabel(): string | undefined {
    return this.redoStack.at(-1)?.label;
  }

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * 편집 한 번. fn 안에서 예외가 나면 되돌리고 예외를 다시 던진다.
   * 검증에서 새 오류가 나오면 되돌리고 { ok: false, issues }를 돌려준다.
   */
  transact(label: string, fn: (tx: Transaction) => void, options: TransactOptions = {}): CommitResult {
    if (this.busy) throw new Error('트랜잭션 안에서 다른 트랜잭션을 열 수 없습니다');
    this.busy = true;
    try {
      const tx = new Transaction(this.current);
      fn(tx);
      const patches = tx.patches();
      if (patches.length === 0) return { ok: true, change: null };

      const next = tx.doc();
      const issues = validateModel(next, this.registry);
      const known = new Set(this.currentIssues.map(issueKey));
      const introduced = issues.filter((i) => i.severity === 'error' && !known.has(issueKey(i)));
      if (introduced.length > 0) return { ok: false, issues: introduced };

      const change: Change = options.command ? { label, patches, command: options.command() } : { label, patches };
      const before = this.current;
      this.current = next;
      this.currentIssues = issues;
      this.undoStack.push(change);
      if (this.undoStack.length > this.undoLimit) this.undoStack.shift();
      this.redoStack.length = 0;
      this.emit('commit', change, before);
      return { ok: true, change };
    } finally {
      this.busy = false;
    }
  }

  undo(): boolean {
    const change = this.undoStack.pop();
    if (!change) return false;
    const before = this.current;
    this.current = applyPatches(this.current, change.patches, 'before');
    this.currentIssues = validateModel(this.current, this.registry);
    this.redoStack.push(change);
    this.emit('undo', change, before);
    return true;
  }

  redo(): boolean {
    const change = this.redoStack.pop();
    if (!change) return false;
    const before = this.current;
    this.current = applyPatches(this.current, change.patches, 'after');
    this.currentIssues = validateModel(this.current, this.registry);
    this.undoStack.push(change);
    this.emit('redo', change, before);
    return true;
  }

  /** 파일 열기 등으로 모델 전체를 바꾼다. 실행 취소 기록은 비운다 */
  reset(doc: ModelDoc): void {
    const before = this.current;
    this.current = doc;
    this.currentIssues = validateModel(doc, this.registry);
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    const all = (d: ModelDoc) =>
      new Set(Object.values(d.entities).filter((e) => e.kind === 'element').map((e) => e.id as GlobalId));
    const after = all(doc);
    const removed = new Set([...all(before)].filter((id) => !after.has(id)));
    this.dispatch({ kind: 'reset', change: null, affected: { regenerate: after, removed } });
  }

  private emit(kind: StoreEventKind, change: Change, beforeDoc: ModelDoc) {
    this.dispatch({ kind, change, affected: affectedElements(beforeDoc, this.current, change.patches) });
  }

  private dispatch(event: StoreEvent) {
    for (const l of this.listeners) l(event);
  }
}

/** 패치를 적용한 새 모델. side = 'before'면 되돌리기, 'after'면 다시 하기 */
export function applyPatches(doc: ModelDoc, patches: readonly EntityPatch[], side: 'before' | 'after'): ModelDoc {
  const entities: Record<string, Entity> = { ...doc.entities };
  for (const p of patches) {
    const value = p[side];
    if (value) entities[p.id] = value;
    else delete entities[p.id];
  }
  return { ...doc, entities };
}
