// 이미지(PNG·JPG·WebP·BMP): 따올 선은 없고 보고 따라 그리기만 한다. 1 단위 = 1 픽셀
import { GeometryBuilder, UnderlayError, type UnderlayGeometry } from './types';

const MIME: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp' };
/** 그래픽 칩이 받는 크기를 넘지 않게 */
const MAX = 8192;

export async function parseImage(bytes: Uint8Array, name: string): Promise<UnderlayGeometry> {
  const blob = new Blob([bytes], { type: MIME[name.split('.').pop()!.toLowerCase()] ?? '' });
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new UnderlayError('damaged', '이미지를 읽을 수 없음');
  }
  const { width: w, height: h } = bitmap;
  const k = MAX / Math.max(w, h);
  if (k < 1) bitmap = await createImageBitmap(bitmap, { resizeWidth: Math.round(w * k), resizeHeight: Math.round(h * k), resizeQuality: 'high' });
  return { ...new GeometryBuilder().build(null), image: { bitmap, w, h } };
}
