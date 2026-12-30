// DWG·SKP 내보내기 대화상자: 파일 이름, 버전, 저장.
import { t, tf } from '../../i18n';
import { DWG_FORMATS, dwgExt, type DwgFormat } from '../../io/dwg';
import { h } from '../dom';
import { safeName } from '../ifcDialog';

export const EXPORT_FORMATS = [...DWG_FORMATS, 'skp'] as const;
export type ExportFormat = DwgFormat | 'skp';
export interface ExportHost {
  toast(msg: string): void;
  /** 이 형식으로 내보낼 수 없는 까닭. 되면 null */
  refuse(format: ExportFormat): string | null;
  /** 파일 내용과 안내에 쓸 개수 */
  make(format: ExportFormat): Promise<{ readonly bytes: Uint8Array; readonly count: number }>;
}

export class ExportDialog {
  readonly el: HTMLElement;
  private readonly name = h('input', { 'data-testid': 'export-name' });
  private readonly format: HTMLSelectElement;
  private readonly note = h('p', { class: 'note', 'data-testid': 'export-note' });
  private readonly save: HTMLButtonElement;
  private names: { readonly dwg: string; readonly skp: string } = { dwg: '', skp: '' };
  private busy = false;

  constructor(private readonly host: ExportHost) {
    this.format = h('select', { 'data-testid': 'export-format' }, ...EXPORT_FORMATS.map((f) => h('option', { value: f, text: t(`export.format.${f}`) })));
    this.save = h('button', { class: 'pbtn primary', text: t('ifc.download'), 'data-testid': 'export-save' });
    const close = h('button', { class: 'pbtn', text: t('ifc.close'), 'data-testid': 'export-close' });
    this.el = h('div', { class: 'dlg', 'data-testid': 'export-dialog' }, h('div', { class: 'box small' }, h('header', { text: t('export.title') }), h('div', { class: 'row' }, h('span', { text: t('ifc.fileName') }), this.name), h('div', { class: 'row' }, h('span', { text: t('export.format') }), this.format), this.note, h('footer', {}, this.save, close)));
    this.format.addEventListener('change', () => this.show());
    close.addEventListener('click', () => this.close());
    this.save.addEventListener('click', () => void this.run());
  }

  get isOpen(): boolean {
    return this.el.classList.contains('show');
  }

  private get kind(): 'dwg' | 'skp' {
    return this.format.value === 'skp' ? 'skp' : 'dwg';
  }

  /** 도면 뷰에서는 DWG, 3D에서는 SKP부터. 이름은 형식마다 (도면은 뷰의 이름까지) */
  open(format: ExportFormat, names: ExportDialog['names']): void {
    this.names = names;
    this.format.value = format;
    this.show();
    this.el.classList.add('show');
  }

  private show(): void {
    // 이름을 직접 고쳤으면 그대로 둔다
    if (['', ...Object.values(this.names).map(safeName)].includes(this.name.value) || !this.isOpen) this.name.value = safeName(this.names[this.kind]);
    const no = this.host.refuse(this.format.value as ExportFormat);
    this.note.textContent = no ?? t(`export.${this.kind}.note`);
    this.save.disabled = !!no;
  }

  close(): void {
    this.el.classList.remove('show');
  }

  private async run(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.save.disabled = true;
    this.save.textContent = t('export.working');
    const format = this.format.value as ExportFormat;
    try {
      await new Promise((ok) => setTimeout(ok, 30)); // 단추의 글자가 먼저 바뀌게
      const { bytes, count } = await this.host.make(format);
      const ext = format === 'skp' ? '.skp' : dwgExt(format);
      const file = `${safeName(this.name.value.replace(/\.(dwg|dxf|skp)$/i, ''))}${ext}`;
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      const a = h('a', { href: url, download: file });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      this.host.toast(tf(`export.${this.kind}.done`, { file, n: count }));
      this.close();
    } catch (e) {
      console.warn('내보내기 실패', e);
      this.host.toast(t('export.failed'));
    } finally {
      this.busy = false;
      this.save.disabled = false;
      this.save.textContent = t('ifc.download');
    }
  }
}
