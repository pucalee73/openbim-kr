// 링크의 원본 지켜보기 (결정사항 2026-12-30 (3)): 원본 파일이 바뀌면 알아채고, 다시 로드는 사용자가 정한다.
//
// 원본을 찾는 길은 둘이다.
// - 프로젝트 폴더 + 링크에 저장된 상대 경로(path). 사무소 서버의 같은 폴더를 쓰면 컴퓨터마다 폴더만 한 번 정하면 된다
// - 이 컴퓨터에서 고를 때 받은 파일 손잡이. 폴더 밖의 파일이나 폴더를 정하지 않았을 때
// 손잡이는 모델에 넣을 수 없어 이 브라우저의 보관함(IndexedDB)에 프로젝트마다 둔다.
import type { GlobalId } from '../../model/globalId';
import type { Underlay } from '../../model/types';
import { fileIdOf } from './files';

export interface SourceFile {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
}
export interface SourceFolder {
  readonly kind: 'directory';
  readonly name: string;
  getDirectoryHandle(name: string): Promise<SourceFolder>;
  getFileHandle(name: string): Promise<SourceFile>;
  resolve(h: SourceFile): Promise<string[] | null>;
  values(): AsyncIterable<SourceFile | SourceFolder>;
}
interface Permits {
  queryPermission?(o: { mode: 'read' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'read' }): Promise<PermissionState>;
}
interface PickerWindow {
  showDirectoryPicker?(o: object): Promise<SourceFolder>;
}

/** none = 원본을 모름(내용만 있음), locked = 접근을 다시 허락해야 함, noFolder = 경로는 있는데 이 컴퓨터에서 폴더를 정하지 않음 */
export type SourceState = 'none' | 'noFolder' | 'locked' | 'checking' | 'same' | 'changed' | 'missing';
export interface SourceInfo {
  readonly state: SourceState;
  /** 원본을 마지막으로 저장한 때 */
  readonly at?: number;
}

const DB = 'openbim-kr-links';
const STORE = 'sources';
interface Saved {
  folder?: SourceFolder;
  files: Record<string, SourceFile>;
}

const done = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => ((r.onsuccess = () => ok(r.result)), (r.onerror = () => no(r.error))));

/** 프로젝트마다의 손잡이 보관함 */
class SourceBox {
  private db: Promise<IDBDatabase> | null = null;
  private store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    if (!this.db) {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      this.db = done(r);
      this.db.catch(() => (this.db = null));
    }
    return this.db.then((d) => d.transaction(STORE, mode).objectStore(STORE));
  }
  async get(project: string): Promise<Saved | undefined> {
    return (await done((await this.store('readonly')).get(project))) as Saved | undefined;
  }
  async put(project: string, s: Saved): Promise<void> {
    await done((await this.store('readwrite')).put(s, project));
  }
}

class TooSlow extends Error {}
/** 기다리다 말면 TooSlow */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => (timer = setTimeout(() => no(new TooSlow()), ms)))]).finally(() => clearTimeout(timer));
}

const isName = (e: unknown, ...names: string[]) => e instanceof DOMException && names.includes(e.name);
const allowed = async (h: Permits) => !h.queryPermission || (await h.queryPermission({ mode: 'read' })) === 'granted';
const ask = async (h: Permits) => (await allowed(h)) || (!!h.requestPermission && (await h.requestPermission({ mode: 'read' })) === 'granted');

/** 지켜보는 원본 하나 */
interface Watched {
  /** 지난번에 본 저장 시각과 크기 */
  stamp?: string;
  /** 내용을 확인한 stamp */
  hashed?: string;
  /** 원본의 지금 내용 (SHA-256) */
  fileId?: string;
  at?: number;
  misses: number;
  /** 확인하는 원본이 바뀌었는지 (경로나 손잡이) */
  from?: string;
  locked?: boolean;
}

export interface LinkSourcesHost {
  links(): readonly Underlay[];
  changed(): void;
}

/** 확인하는 간격 */
const EVERY_MS = 3000;
/** 응답이 없는 원본(끊긴 서버)을 기다리는 한도. 하나 때문에 다른 링크까지 멈추지 않게 */
const WAIT_MS = 8000;
/** 폴더에서 이름으로 찾을 때 훑는 한도 */
const SCAN = { depth: 5, entries: 5000 };

export class LinkSources {
  private readonly box = new SourceBox();
  private project = '';
  private folder: SourceFolder | null = null;
  private files: Record<string, SourceFile> = {};
  private readonly watched = new Map<GlobalId, Watched>();
  private running: Promise<void> | null = null;
  private seen = '';

  constructor(private readonly host: LinkSourcesHost) {
    setInterval(() => document.visibilityState === 'visible' && void this.check(), EVERY_MS);
    // 다른 프로그램에서 고치고 돌아온 때
    window.addEventListener('focus', () => void this.check());
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void this.check());
  }

  /** 이 브라우저가 폴더를 지켜볼 수 있는가 (크롬·엣지) */
  static get supported(): boolean {
    return !!(window as unknown as PickerWindow).showDirectoryPicker;
  }
  /** 파일 창을 열 자리 */
  get startIn(): unknown {
    return this.folder ? this.folder : undefined;
  }
  get folderName(): string | null {
    return this.folder?.name ?? null;
  }

  /** 다른 문서를 열었다 */
  async open(project: string): Promise<void> {
    this.project = project;
    this.folder = null;
    this.files = {};
    this.watched.clear();
    this.tell();
    try {
      const s = await this.box.get(project);
      if (!s || this.project !== project) return;
      this.folder ??= s.folder ?? null;
      this.files = { ...s.files, ...this.files };
    } catch (e) {
      console.warn('링크 원본 보관함을 쓸 수 없음', e);
    }
    await this.check();
  }

  private async keep(): Promise<void> {
    try {
      await this.box.put(this.project, { ...(this.folder ? { folder: this.folder } : {}), files: this.files });
    } catch (e) {
      console.warn('링크 원본을 기억하지 못함', e);
    }
  }

  // ── 원본 정하기 ──
  /** 폴더를 고른다. 취소하면 false. 클릭 직후에만 부를 수 있다 */
  async chooseFolder(): Promise<boolean> {
    let f: SourceFolder;
    try {
      f = await (window as unknown as PickerWindow).showDirectoryPicker!({ id: 'bimbly-project', mode: 'read' });
    } catch (e) {
      if (isName(e, 'AbortError')) return false;
      throw e;
    }
    this.folder = f;
    this.watched.clear();
    await this.keep();
    return true;
  }

  /** 폴더 안의 파일이면 그 폴더에서의 경로 */
  async pathOf(file: SourceFile | null): Promise<string | null> {
    if (!file || !this.folder) return null;
    try {
      return (await this.folder.resolve(file))?.join('/') ?? null;
    } catch {
      return null;
    }
  }

  /** 링크의 원본을 이 손잡이로 (null = 모름) */
  async setFile(id: GlobalId, file: SourceFile | null): Promise<void> {
    if (file) this.files = { ...this.files, [id]: file };
    else {
      const { [id]: _, ...rest } = this.files;
      this.files = rest;
    }
    this.watched.delete(id);
    await this.keep();
    void this.check();
  }

  /**
   * 폴더에서 원본을 찾아 경로를 정한다: 손잡이가 폴더 안에 있거나, 같은 이름의 파일이 하나뿐일 때.
   * 이미 있는 경로가 맞으면 그대로 둔다
   */
  async findPaths(): Promise<{ readonly underlayId: GlobalId; readonly path: string }[]> {
    const folder = this.folder;
    if (!folder) return [];
    const out: { underlayId: GlobalId; path: string }[] = [];
    const lost: Underlay[] = [];
    for (const u of this.host.links()) {
      if (u.path && (await fileAt(folder, u.path).catch(() => null))) continue;
      const path = await this.pathOf(this.files[u.id] ?? null);
      if (path) out.push({ underlayId: u.id, path });
      else lost.push(u);
    }
    if (!lost.length) return out;
    const names = new Map<string, string[]>(lost.map((u) => [u.fileName.normalize('NFC'), []]));
    await scan(folder, names);
    for (const u of lost) {
      const at = names.get(u.fileName.normalize('NFC'))!;
      if (at.length === 1) out.push({ underlayId: u.id, path: at[0]! });
    }
    return out;
  }

  /** 접근을 다시 허락받는다. 클릭 직후에만 부를 수 있다 */
  async unlock(): Promise<void> {
    if (this.folder && this.host.links().some((u) => u.path)) await ask(this.folder as Permits).catch(() => false);
    for (const u of this.host.links()) {
      const f = this.files[u.id];
      if (f && !(u.path && this.folder)) await ask(f as Permits).catch(() => false);
    }
    await this.check();
  }

  // ── 지켜보기 ──
  info(u: Underlay): SourceInfo {
    const w = this.watched.get(u.id);
    if (u.path ? !this.folder && !this.files[u.id] : !this.files[u.id]) return { state: u.path ? 'noFolder' : 'none' };
    const at = w?.at ? { at: w.at } : {};
    if (w?.locked) return { state: 'locked' };
    if (w && w.misses > 1) return { state: 'missing' };
    if (!w?.fileId) return { state: 'checking' };
    return { state: w.fileId === u.fileId ? 'same' : 'changed', ...at };
  }
  /** 원본의 지금 내용 (알림을 미룬 뒤 또 바뀌었는지 알려고) */
  sourceId(id: GlobalId): string | undefined {
    return this.watched.get(id)?.fileId;
  }

  private async handleOf(u: Underlay): Promise<{ handle: SourceFile; from: string } | 'locked' | 'missing' | null> {
    if (u.path && this.folder) {
      if (!(await allowed(this.folder as Permits))) return 'locked';
      try {
        return { handle: await fileAt(this.folder, u.path), from: `${this.folder.name}/${u.path}` };
      } catch (e) {
        if (isName(e, 'NotAllowedError')) return 'locked';
        return 'missing';
      }
    }
    const f = this.files[u.id];
    if (!f) return null;
    return (await allowed(f as Permits)) ? { handle: f, from: f.name } : 'locked';
  }

  /** 원본을 읽는다. 못 읽으면 null */
  async read(u: Underlay): Promise<{ name: string; bytes: Uint8Array } | null> {
    try {
      const h = await this.handleOf(u);
      if (!h || typeof h === 'string') return null;
      const f = await h.handle.getFile();
      return { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
    } catch {
      return null;
    }
  }

  check(): Promise<void> {
    this.running ??= this.pass().finally(() => (this.running = null));
    return this.running;
  }

  private async pass(): Promise<void> {
    const links = this.host.links();
    const ids = new Set(links.map((u) => u.id));
    for (const id of this.watched.keys()) if (!ids.has(id)) this.watched.delete(id);
    const { project } = this;
    for (const u of links) {
      let h: Awaited<ReturnType<LinkSources['handleOf']>>;
      try {
        h = await within(this.handleOf(u), WAIT_MS);
      } catch {
        continue; // 다음에 다시
      }
      if (this.project !== project) return;
      if (!h) continue;
      let w = this.watched.get(u.id);
      if (!w) this.watched.set(u.id, (w = { misses: 0 }));
      w.locked = h === 'locked';
      if (h === 'locked') continue;
      if (h === 'missing') {
        w.misses++;
        continue;
      }
      if (w.from !== h.from) Object.assign(w, { from: h.from, stamp: undefined, hashed: undefined, fileId: undefined });
      try {
        const f = await within(h.handle.getFile(), WAIT_MS);
        const stamp = `${f.lastModified}:${f.size}`;
        const first = w.stamp === undefined;
        // 다른 프로그램이 쓰는 중일 수 있다: 두 번 내리 같을 때만 내용을 본다
        const settled = first || w.stamp === stamp;
        w.stamp = stamp;
        w.misses = 0;
        if (!settled || w.hashed === stamp) continue;
        const fileId = await fileIdOf(new Uint8Array(await within(f.arrayBuffer(), 10 * WAIT_MS)));
        Object.assign(w, { fileId, hashed: stamp, at: f.lastModified });
      } catch (e) {
        if (isName(e, 'NotAllowedError')) w.locked = true;
        else if (isName(e, 'NotFoundError')) w.misses++; // 저장하며 잠깐 없어지는 프로그램이 있어 두 번 내리 없을 때만 알린다
        // 그 밖(쓰는 중이라 잠긴 파일)은 다음에 다시
      }
    }
    this.tell();
  }

  /** 상태가 달라졌을 때만 화면을 새로 */
  private tell(): void {
    const now = JSON.stringify([this.project, this.folder?.name, this.host.links().map((u) => [u.id, this.info(u), this.sourceId(u.id)])]);
    if (now === this.seen) return;
    this.seen = now;
    this.host.changed();
  }
}

async function fileAt(folder: SourceFolder, path: string): Promise<SourceFile> {
  const names = path.split('/');
  let d = folder;
  for (const n of names.slice(0, -1)) d = await d.getDirectoryHandle(n);
  return d.getFileHandle(names.at(-1)!);
}

/** 폴더를 훑어 이름이 같은 파일의 경로를 모은다 */
async function scan(folder: SourceFolder, names: ReadonlyMap<string, string[]>): Promise<void> {
  let left = SCAN.entries;
  let level: { dir: SourceFolder; path: string }[] = [{ dir: folder, path: '' }];
  for (let depth = 0; depth < SCAN.depth && level.length; depth++) {
    const next: typeof level = [];
    for (const { dir, path } of level) {
      try {
        for await (const e of dir.values()) {
          if (--left < 0) return;
          if (e.kind === 'directory') next.push({ dir: e, path: `${path}${e.name}/` });
          else names.get(e.name.normalize('NFC'))?.push(path + e.name);
        }
      } catch {
        // 들어갈 수 없는 폴더는 지나친다
      }
    }
    level = next;
  }
}
