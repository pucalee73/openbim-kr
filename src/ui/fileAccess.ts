// 브라우저의 파일 저장·열기.
// 크롬·엣지는 고른 파일에 바로 덮어쓰고(File System Access API), 없는 브라우저는 내려받기·파일 선택 창으로 대신한다.
import { pickFile } from './pickFile';
import { OBM_EXT } from '../io/obm';

interface Writable {
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
}
export interface Handle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<Writable>;
}
interface PickerWindow {
  showSaveFilePicker?(o: object): Promise<Handle>;
  showOpenFilePicker?(o: object): Promise<Handle[]>;
}

export interface OpenedFile {
  readonly name: string;
  readonly bytes: ArrayBuffer;
  /** 덮어쓸 수 있는 파일이면 있음 */
  readonly handle: Handle | null;
}

/** 다루는 파일의 종류 */
export interface FileKind {
  readonly ext: string;
  /** 내려받을 때 적는 종류 (파일 창에는 쓰지 않음) */
  readonly mime: string;
  readonly testId: string;
}
const OBM: FileKind = { ext: OBM_EXT, mime: 'application/zip', testId: 'open-file' };
const win = () => window as unknown as PickerWindow;
const aborted = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

export class FileAccess {
  /** 지금 열린 파일 (저장하면 여기에 덮어씀) */
  private handle: Handle | null = null;
  private readonly types: readonly object[];

  constructor(private readonly kind: FileKind = OBM) {
    // 창에는 우리만의 종류 이름을 쓴다: zip이나 JSON이라고 적으면 크롬이 .zip, .json도 목록에 덧붙인다
    this.types = [{ description: 'BIMBLY', accept: { [`application/x-bimbly-${kind.ext.slice(1)}`]: [kind.ext] } }];
  }

  adopt(handle: Handle | null): void {
    this.handle = handle;
  }
  /** 지금 파일의 손잡이 (자동 저장이 함께 보관 — 되살린 뒤에도 같은 파일에 저장) */
  get current(): Handle | null {
    return this.handle;
  }

  /**
   * 저장. as거나 아직 파일이 없으면 어디에 저장할지 묻는다. 저장한 파일 이름, 사용자가 취소하면 null.
   * 창은 클릭 직후에만 열 수 있어서 내용(make)은 파일을 고른 뒤에 만든다
   */
  async save(suggested: string, as: boolean, make: () => Promise<Uint8Array>): Promise<string | null> {
    const pick = win().showSaveFilePicker;
    if (!pick) {
      const url = URL.createObjectURL(new Blob([await make()], { type: this.kind.mime }));
      const a = document.createElement('a');
      a.href = url;
      a.download = suggested;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return suggested;
    }
    let h = as ? null : this.handle;
    if (!h) {
      try {
        h = await pick.call(window, { suggestedName: suggested, types: this.types });
      } catch (e) {
        if (aborted(e)) return null;
        throw e;
      }
    }
    // createWritable은 임시 파일에 쓰고 close에서 바꿔치기한다 — 쓰다 실패해도 원래 파일은 그대로
    const w = await h.createWritable();
    await w.write(await make());
    await w.close();
    this.handle = h;
    return h.name;
  }

  /** 열 파일 고르기. 취소하면 null */
  async open(): Promise<OpenedFile | null> {
    const pick = win().showOpenFilePicker;
    if (pick) {
      try {
        const [h] = await pick.call(window, { types: this.types });
        return h ? { name: h.name, bytes: await (await h.getFile()).arrayBuffer(), handle: h } : null;
      } catch (e) {
        if (aborted(e)) return null;
        throw e;
      }
    }
    const file = await pickFile(this.kind.ext, this.kind.testId);
    return file ? { name: file.name, bytes: await file.arrayBuffer(), handle: null } : null;
  }
}
