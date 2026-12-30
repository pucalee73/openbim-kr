// IFC 가져오기를 Worker에 맡기고 기다린다
import { UnderlayError } from '../underlay/types';
import type { IfcImport } from './importIfc';
import type { IfcRequest, IfcResponse } from './importIfc.worker';

export function readIfcModel(bytes: Uint8Array, shift?: readonly [number, number]): Promise<IfcImport> {
  return new Promise((ok, no) => {
    const w = new Worker(new URL('./importIfc.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<IfcResponse>) => {
      w.terminate();
      if ('result' in ev.data) ok(ev.data.result);
      else no(new UnderlayError(ev.data.code, ev.data.error));
    };
    w.onerror = (e) => {
      e.preventDefault();
      w.terminate();
      no(new UnderlayError('damaged', e.message || 'Worker 오류'));
    };
    w.postMessage({ bytes, ...(shift ? { shift } : {}) } satisfies IfcRequest);
  });
}
