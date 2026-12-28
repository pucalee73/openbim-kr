// IFC 내보내기 대화상자: 파일 이름, 미리보기, 복사, 다운로드.
import type { GeometryKernel } from '../geometry/kernel';
import { t, tf, shown } from '../i18n';
import { localNames } from '../ifc/localNames';
import { exportExtrusionsIfc } from '../ifc/exportExtrusions';
import { extrusionInputsFromModel, joinsFromModel, levelsFromModel } from '../ifc/fromModel';
import { needsMesh, solidsOf, type ElementSolids } from '../ifc/kernelSolids';
import { elementForms } from '../model/forms';
import type { GlobalId } from '../model/globalId';
import type { ModelStore } from '../model/store';
import { h } from './dom';

export const safeName = (s: string) => s.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'model';

export class IfcDialog {
  readonly el: HTMLElement;
  private readonly name: HTMLInputElement;
  private readonly text: HTMLTextAreaElement;
  private readonly info: HTMLElement;
  private readonly download: HTMLAnchorElement;
  private url: string | null = null;
  /** 모델 인플레이스의 커널 결과 (체적·높이 범위·스윕 메시) */
  private solids = new Map<GlobalId, ElementSolids>();
  private buildSeq = 0;

  constructor(
    private readonly store: ModelStore,
    private readonly toast: (msg: string) => void,
    private readonly kernel: GeometryKernel,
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
    this.name.value = safeName(shown(q.project().name));
    this.solids = new Map();
    this.build();
    void this.refreshSolids();
    this.el.classList.add('show');
  }

  close(): void {
    this.el.classList.remove('show');
  }

  /** 인플레이스의 커널 결과를 받은 뒤 다시 쓴다 (스윕이 없으면 체적 없이 바로 보여 줌) */
  private async refreshSolids(): Promise<void> {
    const seq = ++this.buildSeq;
    const els = this.store.query().all('element').filter((el) => el.recipe.kind === 'inPlace' || (el.recipe.kind === 'family' && needsMesh(elementForms(el, this.store.registry, this.store.query()))));
    if (!els.length) return;
    const pairs = await Promise.all(
      els.map(async (el) => {
        try {
          return [el.id, await solidsOf(this.kernel, el, this.store.registry, this.store.query())] as const;
        } catch (e) {
          console.warn('형상 커널 실패', e);
          return null;
        }
      }),
    );
    if (seq !== this.buildSeq) return;
    this.solids = new Map(pairs.filter((p) => !!p));
    this.build();
    if (!this.ready()) this.info.textContent = t('ifc.failed');
  }

  /** 스윕은 커널 메시가 있어야 쓸 수 있다 */
  private ready(): boolean {
    return this.store.query().all('element').every((el) => !needsMesh(elementForms(el, this.store.registry, this.store.query())) || this.solids.has(el.id));
  }

  private build(): void {
    const ready = this.ready();
    this.download.classList.toggle('disabled', !ready);
    if (!ready) {
      this.text.value = '';
      this.info.textContent = t('ifc.computing');
      this.download.removeAttribute('href');
      return;
    }
    const q = this.store.query();
    const fileName = `${safeName(this.name.value.replace(/\.ifc$/i, ''))}.ifc`;
    const doc = localNames(this.store.doc);
    const txt = exportExtrusionsIfc(extrusionInputsFromModel(doc, this.store.registry, this.solids), {
      projectName: shown(q.project().name),
      fileName,
      levels: levelsFromModel(doc),
      joins: joinsFromModel(doc, this.store.registry),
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
