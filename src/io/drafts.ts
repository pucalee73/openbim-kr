// 자동 저장 보관함 (결정사항 2026-12-23 (6)): 이 브라우저의 IndexedDB에 탭마다 하나씩.
//
// 탭이 살아 있는 동안 그 초안의 잠금(Web Locks)을 쥔다. 탭이 죽거나 닫히면 잠금이 저절로 풀리므로,
// 다음에 열린 탭은 "잠금이 없는 초안 = 주인을 잃은 작업"으로 알아본다. 다른 탭에서 작업 중인 초안은 건드리지 않는다.
import type { ModelDoc } from '../model/types';
import { linkedFiles } from './obm';

/** 편집 상태(edit)의 형식 버전. 다르면 모델만 되살린다 */
export const DRAFT_EDIT_VERSION = 1;
/** 이보다 오래된 초안은 지운다 */
const KEEP_MS = 30 * 24 * 3600 * 1000;

export interface Draft<E = unknown> {
  readonly id: string;
  readonly savedAt: number;
  readonly fileName: string | null;
  /** 모델 자체에 저장 안 한 변경이 있었나 (false면 편집 세션에만) */
  readonly dirty: boolean;
  readonly doc: ModelDoc;
  /** 덮어쓸 파일 (브라우저가 보관할 수 있을 때만) */
  readonly handle?: unknown;
  readonly editVersion: number;
  /** 진행 중이던 편집 */
  readonly edit: E | null;
}

const DB = 'openbim-kr';
const STORE = 'drafts';
/** 링크 파일의 내용 (fileId → 바이트). 초안마다 다시 쓰지 않게 따로 둔다 */
const FILES = 'files';
const lockName = (id: string) => `openbim-kr/draft/${id}`;

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });

export class DraftBox<E = unknown> {
  private db: Promise<IDBDatabase> | null = null;
  private release: (() => void) | null = null;
  /** 이 탭의 초안 */
  id: string = crypto.randomUUID();

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      const r = indexedDB.open(DB, 2);
      r.onupgradeneeded = (e) => {
        if (e.oldVersion < 1) r.result.createObjectStore(STORE, { keyPath: 'id' });
        r.result.createObjectStore(FILES);
      };
      this.db = new Promise<IDBDatabase>((ok, no) => {
        r.onsuccess = () => {
          // 새 버전의 앱이 다른 탭에서 보관함을 고치려 하면 비켜 준다 (다음 저장 때 다시 연다)
          r.result.onversionchange = () => {
            r.result.close();
            this.db = null;
          };
          ok(r.result);
        };
        r.onerror = () => no(r.error);
        // 옛 버전의 앱이 열린 탭이 있으면 그 탭이 닫힐 때까지 쓸 수 없다. 기다리지 않고 다음에 다시 시도한다
        r.onblocked = () => no(new Error('다른 탭의 옛 버전이 보관함을 쓰는 중'));
      });
      this.db.catch(() => (this.db = null));
    }
    return this.db;
  }

  private async run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>, store = STORE): Promise<T> {
    const tx = (await this.open()).transaction(store, mode, { durability: 'strict' });
    const finished = new Promise<void>((ok, no) => {
      tx.oncomplete = () => ok();
      tx.onabort = tx.onerror = () => no(tx.error);
    });
    const [v] = await Promise.all([done(f(tx.objectStore(store))), finished]);
    return v;
  }

  /** 초안의 주인이 된다. 다른 탭이 쥐고 있으면 false */
  async own(id = this.id): Promise<boolean> {
    if (navigator.locks) {
      const got = await new Promise<boolean>((ok) => {
        void navigator.locks.request(lockName(id), { ifAvailable: true }, (lock) => {
          ok(!!lock);
          if (!lock) return;
          return new Promise<void>((free) => {
            this.release?.();
            this.release = free;
          });
        });
      });
      if (!got) return false;
    }
    this.id = id;
    return true;
  }

  async put(d: Omit<Draft<E>, 'id' | 'editVersion'>): Promise<void> {
    const full = { ...d, id: this.id, editVersion: DRAFT_EDIT_VERSION };
    try {
      await this.run('readwrite', (s) => s.put(full));
    } catch (e) {
      // 파일 손잡이를 보관할 수 없는 브라우저면 빼고
      if (!(e instanceof DOMException && e.name === 'DataCloneError' && full.handle)) throw e;
      const { handle: _, ...rest } = full;
      await this.run('readwrite', (s) => s.put(rest));
    }
  }

  /** 링크 파일의 내용을 보관한다 (이미 있으면 그대로) */
  async putFiles(files: Iterable<readonly [string, Uint8Array]>): Promise<void> {
    const have = new Set(await this.run('readonly', (s) => s.getAllKeys(), FILES));
    for (const [id, b] of files) if (!have.has(id)) await this.run('readwrite', (s) => s.put(b, id), FILES);
  }
  async getFile(id: string): Promise<Uint8Array | undefined> {
    return (await this.run('readonly', (s) => s.get(id), FILES)) as Uint8Array | undefined;
  }
  /** 어느 초안도 가리키지 않는 파일을 지운다 */
  private async sweepFiles(drafts: readonly Draft<E>[]): Promise<void> {
    const used = new Set(drafts.flatMap((d) => linkedFiles(d.doc)));
    for (const k of await this.run('readonly', (s) => s.getAllKeys(), FILES)) if (!used.has(String(k))) await this.run('readwrite', (s) => s.delete(k), FILES);
  }

  async remove(id = this.id): Promise<void> {
    await this.run('readwrite', (s) => s.delete(id));
  }

  /** 주인을 잃은 초안들 (새것부터). 오래된 것은 지운다 */
  async orphans(now = Date.now()): Promise<Draft<E>[]> {
    const all = (await this.run('readonly', (s) => s.getAll())) as Draft<E>[];
    const held = new Set(navigator.locks ? ((await navigator.locks.query()).held ?? []).map((l) => l.name) : []);
    const free = all.filter((d) => d.id !== this.id && !held.has(lockName(d.id)));
    for (const d of free) if (now - d.savedAt > KEEP_MS) await this.remove(d.id);
    await this.sweepFiles(all).catch((e: unknown) => console.warn('보관한 링크 파일 정리 실패', e));
    return free.filter((d) => now - d.savedAt <= KEEP_MS).sort((a, b) => b.savedAt - a.savedAt);
  }
}
