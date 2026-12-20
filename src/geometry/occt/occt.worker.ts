// OCCT Web Worker: 화면이 멈추지 않게 솔리드 계산을 따로 돌린다. wasm은 처음 일을 받을 때 내려받는다.
import { OcctKernel } from 'occt-wasm';
import wasmUrl from 'occt-wasm/dist/occt-wasm.wasm?url';
import type { SolidJob } from '../kernel';
import { buildSolid } from './buildSolid';

export interface WorkerRequest {
  readonly id: number;
  readonly job: SolidJob;
}
export type WorkerResponse =
  | { readonly id: number; readonly ok: true; readonly result: import('../kernel').SolidResult }
  | { readonly id: number; readonly ok: false; readonly error: string };

let kernel: Promise<OcctKernel> | null = null;

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const { id, job } = ev.data;
  try {
    kernel ??= OcctKernel.init({ wasm: wasmUrl });
    const r = buildSolid(await kernel, job);
    const msg: WorkerResponse = { id, ok: true, result: r };
    (self as unknown as Worker).postMessage(msg, [r.positions.buffer, r.normals.buffer, r.indices.buffer, r.edges.buffer]);
  } catch (e) {
    const msg: WorkerResponse = { id, ok: false, error: e instanceof Error ? e.message : String(e) };
    (self as unknown as Worker).postMessage(msg);
  }
};
