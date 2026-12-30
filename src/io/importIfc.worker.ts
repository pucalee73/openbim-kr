// IFC 가져오기 Worker: 읽고 알아보고 짓는 일을 화면 밖에서. 한 번 쓰고 닫는다.
import { readIfc } from '../ifc/readIfc';
import { createDefaultRegistry } from '../model/parameters';
import { UnderlayError } from '../underlay/types';
import { buildIfcModel, type IfcImport } from './importIfc';

export interface IfcRequest {
  readonly bytes: Uint8Array;
  /** 옮길 거리를 정해 둔 것 (링크에서 바꿀 때) */
  readonly shift?: readonly [number, number];
}
export type IfcResponse = { readonly result: IfcImport } | { readonly error: string; readonly code: UnderlayError['code'] };

const post = self as unknown as { postMessage(m: IfcResponse): void };
self.onmessage = async (ev: MessageEvent<IfcRequest>) => {
  try {
    const { bytes, shift } = ev.data;
    post.postMessage({ result: buildIfcModel(await readIfc(bytes), createDefaultRegistry(), shift ? { shift } : {}) });
  } catch (e) {
    post.postMessage({ error: e instanceof Error ? e.message : String(e), code: e instanceof UnderlayError ? e.code : 'damaged' });
  }
};
