// 파일 내용 → 밑그림 형상 (Worker 안에서 실행)
import type { UnderlayFormat } from '../model/types';
import { flattenCad } from './cad';
import { isBinaryDxf, parseDxf } from './dxf';
import { UnderlayError, type UnderlayGeometry } from './types';

export async function readUnderlay(format: UnderlayFormat, bytes: Uint8Array, page = 1, name = ''): Promise<UnderlayGeometry> {
  let g: UnderlayGeometry;
  if (format === 'dxf' && !isBinaryDxf(bytes)) g = flattenCad(parseDxf(bytes));
  else if (format === 'pdf') g = await (await import('./pdf')).parsePdf(bytes, page);
  else if (format === 'image') g = await (await import('./image')).parseImage(bytes, name);
  else if (format === 'mesh') g = await (await import('./mesh')).parseMesh(bytes, name);
  else if (format === 'skp') g = await (await import('./skp')).parseSkpFile(bytes);
  else if (format === '3dm') g = await (await import('./rhino')).parse3dm(bytes);
  else if (format === 'ifc') g = await (await import('./ifc')).parseIfc(bytes);
  else if (format === 'step') {
    const [{ parseStep }, { occtKernel }] = await Promise.all([import('./step'), import('./occtKernel')]);
    g = parseStep(await occtKernel(), bytes);
  } else {
    const { parseDwg } = await import('./dwg');
    g = flattenCad(await parseDwg(bytes, format === 'dxf'));
  }
  if (!g.arc.length && !g.triLayer.length && !g.texts.length && !g.image) throw new UnderlayError('empty', '그릴 것이 없음');
  return g;
}
