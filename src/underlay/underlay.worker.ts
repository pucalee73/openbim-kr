import type { UnderlayFormat } from '../model/types';
import { readUnderlay } from './read';
import { UnderlayError, type UnderlayGeometry } from './types';

export interface ReadRequest {
  readonly id: number;
  readonly format: UnderlayFormat;
  readonly bytes: Uint8Array;
  readonly page: number;
  readonly name: string;
}
export type ReadResponse = { readonly id: number; readonly geometry: UnderlayGeometry } | { readonly id: number; readonly error: string; readonly code: UnderlayError['code'] };

const post = self as unknown as { postMessage(m: ReadResponse, t?: Transferable[]): void };
self.onmessage = async (ev: MessageEvent<ReadRequest>) => {
  const { id, format, bytes, page, name } = ev.data;
  try {
    const g = await readUnderlay(format, bytes, page, name);
    post.postMessage({ id, geometry: g }, [g.edges, g.arc, g.edgeLayer, g.edgeColor, g.edgeGroup, g.tris, g.triLayer, g.triColor, g.triOwner].map((a): Transferable => a.buffer as ArrayBuffer).concat(g.image ? [g.image.bitmap] : []));
  } catch (e) {
    post.postMessage({ id, error: e instanceof Error ? e.message : String(e), code: e instanceof UnderlayError ? e.code : 'damaged' });
  }
};
