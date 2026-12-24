// 파일 내용 → 밑그림 형상 (Worker 안에서 실행)
import type { UnderlayFormat } from '../model/types';
import { flattenCad } from './cad';
import { isBinaryDxf, parseDxf } from './dxf';
import { UnderlayError, type UnderlayGeometry } from './types';

export async function readUnderlay(format: UnderlayFormat, bytes: Uint8Array): Promise<UnderlayGeometry> {
  let g: UnderlayGeometry;
  if (format === 'dxf' && !isBinaryDxf(bytes)) g = flattenCad(parseDxf(bytes));
  else if (format === '3dm') g = await (await import('./rhino')).parse3dm(bytes);
  else if (format === 'ifc') g = await (await import('./ifc')).parseIfc(bytes);
  else if (format === 'step') {
    const [{ parseStep }, { occtKernel }] = await Promise.all([import('./step'), import('./occtKernel')]);
    g = parseStep(await occtKernel(), bytes);
  } else {
    const { parseDwg } = await import('./dwg');
    g = flattenCad(await parseDwg(bytes, format === 'dxf'));
  }
  if (!g.arc.length && !g.triLayer.length && !g.texts.length) throw new UnderlayError('empty', '그릴 것이 없음');
  return g;
}
