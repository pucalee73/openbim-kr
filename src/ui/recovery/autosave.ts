// 자동 저장 일정: 바뀐 뒤 잠깐 쉬면 저장하고, 계속 바뀌어도 5초마다 저장한다.
// 탭이 가려지면(닫히기 직전 포함) 바로 저장한다.
import type { Draft, DraftBox } from '../../io/drafts';

export type DraftContent<E> = Omit<Draft<E>, 'id' | 'editVersion' | 'savedAt'>;

export interface AutosaveHost<E> {
  /** 지금 상태를 가리키는 값들. 하나라도 달라지면(===) 새로 저장한다 */
  stamp(): readonly unknown[];
  /** 저장할 내용. 잃을 것이 없으면 null → 초안을 지운다 */
  content(): DraftContent<E> | null;
  /** 문서가 가리키는 링크 파일의 내용 */
  files?(c: DraftContent<E>): Iterable<readonly [string, Uint8Array]>;
  /** 저장했으면 시각, 지웠으면 null */
  saved(at: number | null): void;
  failed(e: unknown): void;
}

const IDLE_MS = 700;
const MAX_MS = 5000;

export class Autosave<E> {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private since = 0;
  private last: readonly unknown[] | null = null;
  private stored = false;
  private running: Promise<void> | null = null;
  private again = false;
  /** 시작할 때 복구를 묻는 동안에는 저장하지 않는다 */
  paused = true;

  constructor(
    private readonly box: DraftBox<E>,
    private readonly host: AutosaveHost<E>,
  ) {
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void this.flush());
    window.addEventListener('pagehide', () => void this.flush());
  }

  /** 뭔가 바뀌었을 수 있다 */
  touch(): void {
    const now = Date.now();
    if (this.timer === undefined) this.since = now;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), Math.max(0, Math.min(IDLE_MS, this.since + MAX_MS - now)));
  }

  /** 되살린 초안을 이어 쓴다 (지울 것이 이미 있음) */
  adopt(): void {
    this.stored = true;
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.paused) return;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    const stamp = this.host.stamp();
    if (this.last?.length === stamp.length && stamp.every((v, i) => Object.is(v, this.last![i]))) return;
    this.last = stamp;
    this.running = this.write();
    await this.running;
    this.running = null;
    if (this.again) {
      this.again = false;
      await this.flush();
    }
  }

  private async write(): Promise<void> {
    try {
      const content = this.host.content();
      if (content) {
        const savedAt = Date.now();
        const files = [...(this.host.files?.(content) ?? [])];
        if (files.length) await this.box.putFiles(files);
        await this.box.put({ ...content, savedAt });
        this.stored = true;
        this.host.saved(savedAt);
      } else {
        if (this.stored) await this.box.remove();
        this.stored = false;
        this.host.saved(null);
      }
    } catch (e) {
      this.last = null; // 다음에 바뀌면 다시 시도
      this.host.failed(e);
    }
  }
}
