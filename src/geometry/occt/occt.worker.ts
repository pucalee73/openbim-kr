// OCCT Web Worker: 화면이 멈추지 않게 솔리드 계산을 따로 돌린다. wasm은 처음 일을 받거나 미리 준비하라는 말(warm)을 들을 때 내려받는다.
import { OcctKernel } from 'occt-wasm';
import wasmUrl from 'occt-wasm/dist/occt-wasm.wasm?url';
import type { SolidJob } from '../kernel';
import { buildSolid, meshOnly } from './buildSolid';

export interface WorkerRequest {
  readonly id: number;
  readonly job: SolidJob;
}
/** 일 없이 wasm만 내려받아 준비한다. 답은 없다 */
export interface WarmRequest {
  readonly warm: true;
}
export type WorkerResponse =
  | { readonly id: number; readonly ok: true; readonly result: import('../kernel').SolidResult }
  | { readonly id: number; readonly ok: false; readonly error: string };

let kernel: Promise<OcctKernel> | null = null;
/** 내려받지 못했으면 다음 일에서 다시 해 본다 */
const load = (): Promise<OcctKernel> =>
  (kernel ??= OcctKernel.init({ wasm: wasmUrl }).catch((e: unknown) => {
    kernel = null;
    throw e;
  }));

self.onmessage = async (ev: MessageEvent<WorkerRequest | WarmRequest>) => {
  if ('warm' in ev.data) return void load().catch(() => {}); // 못 받은 까닭은 진짜 일을 맡길 때 알린다
  const { id, job } = ev.data;
  try {
    const r = meshOnly(job) ?? buildSolid(await load(), job);
    const msg: WorkerResponse = { id, ok: true, result: r };
    (self as unknown as Worker).postMessage(msg, [r.positions.buffer, r.normals.buffer, r.indices.buffer, r.edges.buffer]);
  } catch (e) {
    const msg: WorkerResponse = { id, ok: false, error: e instanceof Error ? e.message : String(e) };
    (self as unknown as Worker).postMessage(msg);
  }
};
