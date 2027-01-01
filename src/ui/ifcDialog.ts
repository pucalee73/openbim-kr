// IFC 내보내기 대화상자: 파일 이름, 미리보기, 복사, 다운로드.
import type { GeometryKernel } from '../geometry/kernel';
import { t, tf, shown } from '../i18n';
import { localNames } from '../ifc/localNames';
import { exportExtrusionsIfc } from '../ifc/exportExtrusions';
import { extrusionInputsFromModel, joinsFromModel, levelsFromModel, spacesFromModel } from '../ifc/fromModel';
import { needsMesh, solidsOf, type ElementSolids } from '../ifc/kernelSolids';
import { elementForms } from '../model/forms';
import type { GlobalId } from '../model/globalId';
import type { ModelStore } from '../model/store';
import { h } from './dom';
import { modelsForIfc } from '../io/otherModel';
import { ModelQuery } from '../model/query';
import type { ModelDoc, Underlay } from '../model/types';
import type { ExportLevel } from '../ifc/exportExtrusions';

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
  /** 링크한 .obm을 넣을까 (처음에는 뺀다, 결정사항 2026-12-30 (8)) */
  private readonly links = h('input', { type: 'checkbox', 'data-testid': 'ifc-links' });
  private readonly linksText = h('span');
  private readonly linksRow = h('label', { class: 'row links' }, this.links, this.linksText);
  /** 넣을 링크 모델들: 놓인 자리로 옮기고 레벨을 맞춘 것 */
  private extra: { readonly docs: readonly ModelDoc[]; readonly levels: readonly ExportLevel[] } = { docs: [], levels: [] };

  constructor(
    private readonly store: ModelStore,
    private readonly toast: (msg: string) => void,
    private readonly kernel: GeometryKernel,
    /** 링크 파일의 내용 */
    private readonly fileOf: (fileId: string) => Uint8Array | undefined,
  ) {
    this.links.addEventListener('change', () => void this.useLinks());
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
        this.linksRow,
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
    const links = this.linked();
    if (!q.all('element').length && !links.length) {
      this.toast(t('ifc.empty'));
      return;
    }
    this.name.value = safeName(shown(q.project().name));
    this.links.checked = false;
    this.extra = { docs: [], levels: [] };
    this.linksRow.hidden = !links.length;
    this.linksText.textContent = tf('ifc.links', { n: links.length });
    this.solids = new Map();
    this.build();
    void this.refreshSolids();
    this.el.classList.add('show');
  }

  /** 숨기지 않은 .obm 링크 */
  private linked(): { u: Underlay; bytes: Uint8Array }[] {
    return this.store.query().underlays().flatMap((u) => {
      const bytes = u.format === 'obm' && !u.hidden ? this.fileOf(u.fileId) : undefined;
      return bytes ? [{ u, bytes }] : [];
    });
  }

  /** 링크 넣기를 켜고 끈다 */
  private async useLinks(): Promise<void> {
    const seq = ++this.buildSeq;
    const host = this.store.doc;
    let extra: IfcDialog['extra'] = { docs: [], levels: [] };
    if (this.links.checked) {
      this.wait();
      try {
        extra = await modelsForIfc(host, this.linked());
      } catch (e) {
        console.warn('링크한 모델을 넣지 못함', e);
        this.links.checked = false;
        this.toast(t('ifc.linksFailed'));
      }
      if (seq !== this.buildSeq) return;
    }
    this.extra = extra;
    this.solids = new Map();
    this.build();
    void this.refreshSolids();
  }

  /** 내보낼 모델들 */
  private get models(): ModelDoc[] {
    return [this.store.doc, ...this.extra.docs];
  }

  close(): void {
    this.el.classList.remove('show');
  }

  /** 인플레이스의 커널 결과를 받은 뒤 다시 쓴다 (스윕이 없으면 체적 없이 바로 보여 줌) */
  private async refreshSolids(): Promise<void> {
    const seq = ++this.buildSeq;
    const els = this.models.flatMap((d) => {
      const q = ModelQuery.of(d);
      return q.all('element').flatMap((el) => (el.recipe.kind === 'inPlace' || (el.recipe.kind === 'family' && needsMesh(elementForms(el, this.store.registry, q))) ? [{ el, q }] : []));
    });
    if (!els.length) return;
    const pairs = await Promise.all(
      els.map(async ({ el, q }) => {
        try {
          return [el.id, await solidsOf(this.kernel, el, this.store.registry, q)] as const;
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
    return this.models.every((d) => {
      const q = ModelQuery.of(d);
      return q.all('element').every((el) => !needsMesh(elementForms(el, this.store.registry, q)) || this.solids.has(el.id));
    });
  }

  private wait(): void {
    this.text.value = '';
    this.info.textContent = t('ifc.computing');
    this.download.classList.add('disabled');
    this.download.removeAttribute('href');
  }

  private build(): void {
    const ready = this.ready();
    this.download.classList.toggle('disabled', !ready);
    if (!ready) return this.wait();
    const q = this.store.query();
    const fileName = `${safeName(this.name.value.replace(/\.ifc$/i, ''))}.ifc`;
    const docs = this.models.map(localNames);
    const inputs = docs.flatMap((d) => extrusionInputsFromModel(d, this.store.registry, this.solids));
    const txt = exportExtrusionsIfc(inputs, {
      projectName: shown(q.project().name),
      fileName,
      site: q.all('site')[0],
      levels: [...levelsFromModel(docs[0]!), ...this.extra.levels],
      joins: docs.flatMap((d) => joinsFromModel(d, this.store.registry)),
      spaces: spacesFromModel(docs[0]!, this.store.registry),
    });
    this.text.value = txt;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(new Blob([txt], { type: 'application/x-step' }));
    this.download.href = this.url;
    this.download.download = fileName;
    this.info.textContent = tf('ifc.info', {
      n: inputs.length,
      e: txt.split('\n').filter((l) => l.startsWith('#')).length,
      kb: (txt.length / 1024).toFixed(1),
    });
  }
}
