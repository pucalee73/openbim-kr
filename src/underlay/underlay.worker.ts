import type { UnderlayFormat } from '../model/types';
import { readUnderlay } from './read';
import { UnderlayError, type UnderlayGeometry } from './types';

export interface ReadRequest {
  readonly id: number;
  readonly format: UnderlayFormat;
  readonly bytes: Uint8Array;
}
export type ReadResponse = { readonly id: number; readonly geometry: UnderlayGeometry } | { readonly id: number; readonly error: string; readonly code: UnderlayError['code'] };

const post = self as unknown as { postMessage(m: ReadResponse, t?: Transferable[]): void };
self.onmessage = async (ev: MessageEvent<ReadRequest>) => {
  const { id, format, bytes } = ev.data;
  try {
    const g = await readUnderlay(format, bytes);
    post.postMessage({ id, geometry: g }, [g.edges, g.arc, g.edgeLayer, g.edgeColor, g.edgeGroup, g.tris, g.triLayer, g.triColor, g.triOwner].map((a) => a.buffer as ArrayBuffer));
  } catch (e) {
    post.postMessage({ id, error: e instanceof Error ? e.message : String(e), code: e instanceof UnderlayError ? e.code : 'damaged' });
  }
};
