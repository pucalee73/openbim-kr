// 링크할 수 있는 파일 형식과 파일 고르기
import { t } from '../../i18n';
import type { UnderlayFormat } from '../../model/types';
import { pickFile } from '../pickFile';
import type { SourceFile } from './linkSources';

const EXT: Readonly<Record<string, UnderlayFormat>> = { dxf: 'dxf', dwg: 'dwg', '3dm': '3dm', ifc: 'ifc', step: 'step', stp: 'step', pdf: 'pdf', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', bmp: 'image', obj: 'mesh', stl: 'mesh', fbx: 'mesh', glb: 'mesh', gltf: 'mesh', skp: 'skp', obm: 'obm' };

/** 확장자로 형식을 안다. 모르면 null */
export const underlayFormat = (name: string): UnderlayFormat | null => EXT[name.split('.').pop()!.toLowerCase()] ?? null;

export interface PickedFile {
  readonly name: string;
  readonly bytes: Uint8Array;
  /** 원본의 손잡이 (지켜볼 수 있는 브라우저에서만) */
  readonly handle?: SourceFile | null;
}
const read = async (f: File, handle: SourceFile | null): Promise<PickedFile> => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), handle });

/** 끌어다 놓은 파일. 손잡이는 놓는 순간에만 얻을 수 있어 바로 부른다 */
export function droppedFile(d: DataTransfer | null): (() => Promise<PickedFile>) | null {
  const f = d?.files[0];
  if (!f) return null;
  const item = d.items[0] as (DataTransferItem & { getAsFileSystemHandle?(): Promise<SourceFile | null> }) | undefined;
  const handle = item?.getAsFileSystemHandle?.().catch(() => null) ?? Promise.resolve(null);
  return async () => read(f, await handle.then((h) => (h?.kind === 'file' ? h : null)));
}

/** @param startIn 창을 처음 열 폴더 */
export async function pickUnderlayFile(startIn?: unknown, exts: readonly string[] = Object.keys(EXT)): Promise<PickedFile | null> {
  const pick = (window as unknown as { showOpenFilePicker?(o: object): Promise<SourceFile[]> }).showOpenFilePicker;
  if (pick) {
    try {
      const [h] = await pick.call(window, { types: [{ description: t('browser.links'), accept: { 'application/octet-stream': exts.map((e) => `.${e}`) } }], ...(startIn ? { startIn } : { id: 'bimbly-link' }) });
      return h ? read(await h.getFile(), h) : null;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return null;
      throw e;
    }
  }
  const f = await pickFile(exts.map((e) => `.${e}`).join(','), 'link-file');
  return f && read(f, null);
}
