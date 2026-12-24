// 링크할 수 있는 파일 형식과 파일 고르기
import type { UnderlayFormat } from '../../model/types';

const EXT: Readonly<Record<string, UnderlayFormat>> = { dxf: 'dxf', dwg: 'dwg', '3dm': '3dm', ifc: 'ifc', step: 'step', stp: 'step', pdf: 'pdf', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', bmp: 'image', obj: 'mesh', stl: 'mesh', fbx: 'mesh', glb: 'mesh', gltf: 'mesh', skp: 'skp' };

/** 확장자로 형식을 안다. 모르면 null */
export const underlayFormat = (name: string): UnderlayFormat | null => EXT[name.split('.').pop()!.toLowerCase()] ?? null;

export function pickUnderlayFile(): Promise<{ name: string; bytes: Uint8Array } | null> {
  return new Promise((ok) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = Object.keys(EXT).map((e) => `.${e}`).join(',');
    input.dataset.testid = 'link-file';
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      ok(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null);
    });
    input.addEventListener('cancel', () => ok(null));
    input.click();
  });
}
