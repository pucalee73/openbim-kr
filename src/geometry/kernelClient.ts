// 형상 커널 클라이언트: OCCT Worker를 처음 필요할 때 띄우고, 같은 레시피 결과는 캐시한다.
import { jobKey, type GeometryKernel, type SolidJob, type SolidResult } from './kernel';
import type { WarmRequest, WorkerRequest, WorkerResponse } from './occt/occt.worker';

const CACHE_LIMIT = 200;

export class OcctKernelClient implements GeometryKernel {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly waiting = new Map<number, { resolve: (r: SolidResult) => void; reject: (e: Error) => void }>();
  private readonly cache = new Map<string, Promise<SolidResult>>();
  /** 처음 계산이 끝났는가 (wasm 로딩 포함) */
  ready = false;

  /** 곧 쓸 것 같을 때 wasm(약 7 MB)을 미리 내려받게 한다 */
  warm(): void {
    if (this.worker) return;
    this.worker = this.spawn();
    this.worker.postMessage({ warm: true } satisfies WarmRequest);
  }

  build(job: SolidJob): Promise<SolidResult> {
    const key = jobKey(job);
    const hit = this.cache.get(key);
    if (hit) {
      // 최근에 쓴 것을 뒤로 (단순 LRU)
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const p = this.send(job);
    this.cache.set(key, p);
    p.catch(() => this.cache.delete(key));
    while (this.cache.size > CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value!);
    return p;
  }

  private send(job: SolidJob): Promise<SolidResult> {
    const w = (this.worker ??= this.spawn());
    const id = this.nextId++;
    const req: WorkerRequest = { id, job };
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      w.postMessage(req);
    });
  }

  private spawn(): Worker {
    const w = new Worker(new URL('./occt/occt.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const m = ev.data;
      const p = this.waiting.get(m.id);
      if (!p) return;
      this.waiting.delete(m.id);
      this.ready = true;
      if (m.ok) p.resolve(m.result);
      else p.reject(new Error(m.error));
    };
    w.onerror = (e) => {
      for (const p of this.waiting.values()) p.reject(new Error(e.message || 'OCCT Worker 오류'));
      this.waiting.clear();
      this.worker = null;
    };
    return w;
  }
}
