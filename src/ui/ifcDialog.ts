// IFC 내보내기 대화상자: 파일 이름, 미리보기, 복사, 다운로드.
import { t, tf } from '../i18n';
import { exportExtrusionsIfc } from '../ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../ifc/fromModel';
import type { ModelStore } from '../model/store';
import { h } from './dom';

const safeName = (s: string) => s.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'model';

export class IfcDialog {
  readonly el: HTMLElement;
  private readonly name: HTMLInputElement;
  private readonly text: HTMLTextAreaElement;
  private readonly info: HTMLElement;
  private readonly download: HTMLAnchorElement;
  private url: string | null = null;

  constructor(
    private readonly store: ModelStore,
    private readonly toast: (msg: string) => void,
  ) {
    this.name = h('input', { 'data-testid': 'ifc-name' });
    this.text = h('textarea', { readonly: true, 'data-testid': 'ifc-text' });
    this.info = h('span', { class: 'info', 'data-testid': 'ifc-info' });
    this.download = h('a', { class: 'pbtn primary', href: '#', 'data-testid': 'ifc-download', text: t('ifc.download') });
    const copy = h('button', { class: 'pbtn', text: t('ifc.copy') });
    const closeBtn = h('button', { class: 'pbtn', text: t('ifc.close'), 'data-testid': 'ifc-close' });
    this.el = h(
      'div',
      { class: 'dlg', 'data-testid': 'ifc-dialog' },
      h(
        'div',
        { class: 'box' },
        h('header', { text: t('ifc.title') }),
        h('div', { class: 'row' }, h('span', { text: t('ifc.fileName') }), this.name),
        this.text,
        h('footer', {}, this.info, copy, this.download, closeBtn),
      ),
    );
    this.name.addEventListener('input', () => this.build());
    closeBtn.addEventListener('click', () => this.close());
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(this.text.value);
      } catch {
        this.text.select();
        document.execCommand('copy');
      }
      this.toast(t('ifc.copied'));
    });
  }

  get isOpen(): boolean {
    return this.el.classList.contains('show');
  }

  open(): void {
    const q = this.store.query();
    if (!q.all('element').length) {
      this.toast(t('ifc.empty'));
      return;
    }
    this.name.value = safeName(q.project().name);
    this.build();
    this.el.classList.add('show');
  }

  close(): void {
    this.el.classList.remove('show');
  }

  private build(): void {
    const q = this.store.query();
    const fileName = `${safeName(this.name.value.replace(/\.ifc$/i, ''))}.ifc`;
    const txt = exportExtrusionsIfc(extrusionInputsFromModel(this.store.doc, this.store.registry), {
      projectName: q.project().name,
      fileName,
      levels: levelsFromModel(this.store.doc),
    });
    this.text.value = txt;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(new Blob([txt], { type: 'application/x-step' }));
    this.download.href = this.url;
    this.download.download = fileName;
    this.info.textContent = tf('ifc.info', {
      n: q.all('element').length,
      e: txt.split('\n').filter((l) => l.startsWith('#')).length,
      kb: (txt.length / 1024).toFixed(1),
    });
  }
}
