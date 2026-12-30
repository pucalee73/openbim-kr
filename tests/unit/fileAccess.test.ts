// 열기·저장 창에 넘기는 파일 종류: 널리 쓰는 이름이면 크롬이 그 종류의 다른 확장자(.zip, .json)를 덧붙인다
import { afterEach, expect, it, vi } from 'vitest';
import { FileAccess } from '../../src/ui/fileAccess';

afterEach(() => vi.unstubAllGlobals());

it.each([
  [undefined, 'application/x-bimbly-obm', '.obm'],
  [{ ext: '.obf', mime: 'application/json', testId: 'x' }, 'application/x-bimbly-obf', '.obf'],
])('우리 확장자만 넘긴다 %#', async (kind, type, ext) => {
  const asked: any[] = [];
  const cancel = async (o: any) => {
    asked.push(o.types);
    throw new DOMException('취소', 'AbortError');
  };
  vi.stubGlobal('window', { showOpenFilePicker: cancel, showSaveFilePicker: cancel });
  const f = new FileAccess(kind);
  expect(await f.open()).toBeNull();
  expect(await f.save(`a${ext}`, true, async () => new Uint8Array())).toBeNull();
  const types = [{ description: 'BIMBLY', accept: { [type]: [ext] } }];
  expect(asked).toEqual([types, types]);
});
