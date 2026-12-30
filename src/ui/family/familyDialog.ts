// 패밀리 목록 창: 편집, 본떠 새로 만들기, 파일로 저장·불러오기, 삭제
import { t, tf } from '../../i18n';
import type { GlobalId } from '../../model/globalId';
import type { ModelQuery } from '../../model/query';
import { FAMILY_CATEGORIES, FLOOR_CATEGORIES, type FamilyCategory, type FloorCategory } from '../../model/types';
import { h } from '../dom';

export interface FamilyDialogHost {
  query(): ModelQuery;
  edit(familyId: GlobalId): void;
  /** 이 패밀리를 본떠 새로 (편집기가 열린다) */
  copy(familyId: GlobalId): void;
  /** 바닥 위에 놓는 패밀리를 처음부터 (편집기가 열린다) */
  create(category: FloorCategory): void;
  save(familyId: GlobalId): void;
  load(): Promise<boolean>;
  /** 파일을 프로젝트에 넣지 않고 편집기에서 열기 */
  openFile(): void;
  remove(familyId: GlobalId): boolean;
}

export function openFamilyDialog(root: HTMLElement, host: FamilyDialogHost): void {
  const body = h('div', { class: 'mt-body' });
  const close = () => {
    window.removeEventListener('keydown', key, true);
    el.remove();
  };
  const key = (e: KeyboardEvent) => {
    e.stopPropagation(); // 뒤의 편집기 단축키가 먹지 않게
    if (e.key === 'Escape') close();
  };
  const btn = (text: string, id: string, run: () => void, attrs: Record<string, string | boolean> = {}) => {
    const b = h('button', { class: 'lv-add', text, 'data-testid': id, ...attrs });
    b.addEventListener('click', run);
    return b;
  };
  const group = (c: FamilyCategory) => {
    const q = host.query();
    if (!q.families(c).length) return [];
    return [
      h('div', { class: 'mt-head', text: t(`element.${c}`) }),
      ...q.families(c).map((f) => {
        const types = q.familyTypes(f.id);
        const n = types.reduce((k, x) => k + q.instancesOf(x.id).length, 0);
        return h('div', { class: 'fam-row' }, h('div', { class: 'what' }, h('b', { text: f.name }), h('span', { text: tf('family.list.info', { types: types.length, n }) })),
          btn(t('family.list.edit'), `fam-edit-${f.name}`, () => (close(), host.edit(f.id))),
          btn(t('family.list.copy'), `fam-copy-${f.name}`, () => (close(), host.copy(f.id)), { title: t('family.list.copy.title') }),
          btn(t('family.list.save'), `fam-save-${f.name}`, () => host.save(f.id)),
          btn(t('family.list.delete'), `fam-delete-${f.name}`, () => host.remove(f.id) && draw(), { disabled: n > 0, ...(n ? { title: tf('family.list.inUse', { n }) } : {}) }));
      }),
    ];
  };
  const draw = () => body.replaceChildren(...FAMILY_CATEGORIES.flatMap(group), h('p', { class: 'mt-note', text: t('family.list.note') }));
  const load = h('button', { class: 'pbtn', text: t('family.list.load'), 'data-testid': 'fam-load' });
  load.addEventListener('click', () => void host.load().then((ok) => ok && el.isConnected && draw()));
  const edit = btn(t('family.list.openFile'), 'fam-open', () => (close(), host.openFile()), { title: t('family.list.openFile.title') });
  const kind = h('select', { 'data-testid': 'fam-new-category' }, ...FLOOR_CATEGORIES.map((c) => h('option', { value: c, text: t(`element.${c}`) })));
  const make = btn(t('family.list.new'), 'fam-new', () => (close(), host.create(kind.value as FloorCategory)), { title: t('family.list.new.title') });
  const ok = h('button', { class: 'pbtn primary', text: t('material.close'), 'data-testid': 'fam-close' });
  ok.addEventListener('click', close);
  const el = h('div', { class: 'dlg show', 'data-testid': 'family-dialog' }, h('div', { class: 'box fam' }, h('header', { text: t('family.list.title') }), body, h('footer', {}, load, edit, kind, make, h('span', { class: 'info' }), ok)));
  draw();
  window.addEventListener('keydown', key, true);
  root.append(el);
}
