// 링크 파일의 내용(첨부)과 읽은 형상. 내용은 SHA-256으로 가리키고, 형상은 Worker에서 읽어 한 번만 만든다.
import type { GeometryKernel } from '../../geometry/kernel';
import type { UnderlayFormat } from '../../model/types';
import { UnderlayError, type UnderlayGeometry } from '../../underlay/types';
import type { ReadRequest, ReadResponse } from '../../underlay/underlay.worker';

export async function fileIdOf(bytes: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class UnderlayFiles {
  /** fileId → 내용 */
  readonly bytes = new Map<string, Uint8Array>();
  private readonly geometry = new Map<string, Promise<UnderlayGeometry>>();
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly waiting = new Map<number, { ok: (g: UnderlayGeometry) => void; no: (e: Error) => void }>();

  /** kernel: 링크한 .obm의 형상 계산 */
  constructor(private readonly kernel: GeometryKernel) {}

  async add(bytes: Uint8Array): Promise<string> {
    const id = await fileIdOf(bytes);
    this.bytes.set(id, bytes);
    return id;
  }

  /** 형상 읽기. 내용이 없으면 null */
  read(fileId: string, format: UnderlayFormat, page = 1, name = ''): Promise<UnderlayGeometry> | null {
    const key = `${format}:${fileId}:${page}`;
    const hit = this.geometry.get(key);
    if (hit) return hit;
    const bytes = this.bytes.get(fileId);
    if (!bytes) return null;
    const p = format === 'obm' ? import('./obmGeometry').then((m) => m.obmGeometry(bytes, this.kernel)) : this.send(format, bytes, page, name);
    this.geometry.set(key, p);
    p.catch(() => this.geometry.delete(key));
    return p;
  }

  private send(format: UnderlayFormat, bytes: Uint8Array, page: number, name: string): Promise<UnderlayGeometry> {
    this.worker ??= this.spawn();
    const id = this.nextId++;
    return new Promise((ok, no) => {
      this.waiting.set(id, { ok, no });
      this.worker!.postMessage({ id, format, bytes, page, name } satisfies ReadRequest);
    });
  }

  private spawn(): Worker {
    const w = new Worker(new URL('../../underlay/underlay.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<ReadResponse>) => {
      const m = ev.data;
      const p = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if ('geometry' in m) p?.ok(m.geometry);
      else p?.no(new UnderlayError(m.code, m.error));
    };
    // 읽다가 Worker가 통째로 죽으면(메모리 부족 등) 다음 파일은 새 Worker로
    w.onerror = (e) => {
      e.preventDefault();
      for (const p of this.waiting.values()) p.no(new UnderlayError('damaged', e.message || 'Worker 오류'));
      this.waiting.clear();
      w.terminate();
      this.worker = null;
    };
    return w;
  }
}
