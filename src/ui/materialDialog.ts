// 재료 창: 이름, 기본색, 잘린 선 굵기, 투명도, 마감색 목록, 요소 구분의 기본 재료. 바꿀 때마다 명령 1회 (실행 취소도 하나씩).
import { t, tf, stored, storedf } from '../i18n';
import type { CommandResult } from '../commands/types';
import type { GlobalId } from '../model/globalId';
import { finishUse, materialUse } from '../model/materials';
import type { ModelQuery } from '../model/query';
import type { BuiltinPart, Material, SurfacePattern } from '../model/types';
import type { CutHatch, HatchPattern } from '../model/types';
import { HATCH_PATTERNS, hatchOf, hatchTile } from '../geometry/hatch';
import { BRICK_SURFACE } from '../model/factory';
import { h, nameValue } from './dom';

export interface MaterialHost {
  query(): ModelQuery;
  run(command: string, args: object): CommandResult<{ materialId?: GlobalId; finishId?: GlobalId }>;
  closed?(): void;
}

const DEFAULT_ROLES: readonly BuiltinPart[] = ['structure', 'interior', 'exterior'];

/** 색을 정하지 않은 재료의 회색 */
const NO_COLOR = '#d6d6d6';
function colorInput(value: string, testid: string, set: (color: string) => void): HTMLInputElement {
  const el = h('input', { type: 'color', value, 'data-testid': testid });
  el.addEventListener('change', () => set(el.value));
  return el;
}

/** 고르기만 하면 되는 무늬 */
const SURFACES = {
  running: BRICK_SURFACE,
  stack: { ...BRICK_SURFACE, shift: 0 },
  beds: { width: 0, height: 150, joint: 5, shift: 0 },
  heads: { width: 150, height: 0, joint: 5, shift: 0 },
} as const satisfies Record<string, SurfacePattern>;
type SurfaceKind = keyof typeof SURFACES;
const kindOf = (s: SurfacePattern | undefined): SurfaceKind | 'none' | 'custom' => (!s ? 'none' : !s.width ? 'beds' : !s.height ? 'heads' : s.shift === 0 ? 'stack' : s.shift === 0.5 ? 'running' : 'custom');

/** 표면 무늬 고르기와, 골랐으면 재료 줄 아래의 치수 */
function surfaceRow(m: Material, set: (s: SurfacePattern | null) => void): { select: HTMLElement; sizes: HTMLElement | null } {
  const s = m.surface;
  const kind = kindOf(s);
  const sel = h('select', { 'data-testid': `mt-surface-${m.name}` });
  for (const k of ['none', 'running', 'stack', 'beds', 'heads', 'custom'] as const) sel.append(h('option', { value: k, text: t(`surface.${k}`), selected: k === kind }));
  sel.addEventListener('change', () => {
    const k = sel.value as SurfaceKind | 'none' | 'custom';
    if (k === 'none') return set(null);
    // 치수를 고쳐 둔 것은 남긴다
    const base = s ?? BRICK_SURFACE;
    set(k === 'custom' ? { ...base, width: base.width || BRICK_SURFACE.width, height: base.height || BRICK_SURFACE.height, shift: base.shift === 0.5 || base.shift === 0 ? 0.3333 : base.shift } : k === 'beds' || k === 'heads' || !base.width || !base.height ? { ...SURFACES[k], ...(s?.fit ? { fit: s.fit } : {}), ...(s?.color ? { color: s.color } : {}) } : { ...base, shift: SURFACES[k].shift });
  });
  if (!s) return { select: sel, sizes: null };
  const row = h('div', { class: 'mt-surface' });
  const num = (key: 'width' | 'height' | 'joint' | 'shift', k = 1) => {
    const i = h('input', { type: 'number', min: '0', step: key === 'shift' ? '5' : '1', value: String(Math.round(s[key] * k * 100) / 100), title: t('surface.note'), 'data-testid': `mt-surface-${key}-${m.name}` });
    i.addEventListener('change', () => {
      const v = parseFloat(i.value) / k;
      set(v >= 0 ? { ...s, [key]: key === 'shift' ? v % 1 : v } : s);
    });
    return h('label', {}, h('span', { text: t(`surface.${key}`) }), i);
  };
  const fit = h('select', { title: t('surface.fit.title'), 'data-testid': `mt-surface-fit-${m.name}` });
  for (const k of ['off', ...(s.width ? ['width'] : []), ...(s.height ? ['height'] : []), ...(s.width && s.height ? ['both'] : [])] as ('off' | 'width' | 'height' | 'both')[]) fit.append(h('option', { value: k, text: t(`surface.fit.${k}`), selected: k === (s.fit ?? 'off') }));
  fit.addEventListener('change', () => {
    const { fit: _old, ...rest } = s;
    set(fit.value === 'off' ? rest : { ...rest, fit: fit.value as 'width' | 'height' | 'both' });
  });
  row.append(num('width'), num('height'), num('joint'), num('shift', 100), h('label', {}, h('span', { text: t('surface.fit') }), fit), h('label', {}, h('span', { text: t('surface.color') }), colorInput(s.color ?? '#6b5a52', `mt-surface-color-${m.name}`, (color) => set({ ...s, color }))));
  if (s.color) {
    const { color: _old, ...auto } = s;
    const b = h('button', { class: 'ibtn', text: '×', title: t('surface.autoColor'), 'data-testid': `mt-surface-auto-${m.name}` });
    b.addEventListener('click', () => set(auto));
    row.append(b);
  }
  return { select: sel, sizes: row };
}

/** 해치의 견본: 종이에서 보이는 것의 세 배로 */
function hatchSwatch(h0: CutHatch | undefined): HTMLCanvasElement {
  const el = document.createElement('canvas');
  const [w, hh, k] = [44, 22, window.devicePixelRatio || 1];
  Object.assign(el, { width: w * k, height: hh * k, className: 'mt-swatch' });
  const g = el.getContext('2d')!;
  const t0 = h0 && hatchTile(h0);
  g.fillStyle = !h0 ? '#8d969e' : h0.pattern === 'solid' ? h0.color : '#ffffff';
  g.fillRect(0, 0, el.width, el.height);
  if (!h0 || !t0) return el;
  const mm = 11.3 * k; // 1 mm = 11.3 px
  g.strokeStyle = g.fillStyle = h0.color;
  g.lineWidth = k * 0.9;
  for (let x = 0; x * mm < el.width; x += t0.w) {
    for (let y = 0; y * mm < el.height; y += t0.h) {
      for (let i = 0; i < t0.segs.length; i += 4) {
        const [a, b, c, d] = [0, 1, 2, 3].map((e) => (t0.segs[i + e]! + (e % 2 ? y : x)) * mm) as [number, number, number, number];
        if (a === c && b === d) g.fillRect(a - k * 0.7, el.height - b - k * 0.7, k * 1.4, k * 1.4);
        else g.beginPath(), g.moveTo(a, el.height - b), g.lineTo(c, el.height - d), g.stroke();
      }
    }
  }
  return el;
}
/** 잘린 면의 해치: 견본, 무늬, 간격, 색 */
function hatchRow(m: Material, set: (x: CutHatch | null) => void): HTMLElement {
  const now = m.hatch;
  const sel = h('select', { title: t('hatch.title'), 'data-testid': `mt-hatch-${m.name}` });
  for (const k of ['none', ...HATCH_PATTERNS] as const) sel.append(h('option', { value: k, text: t(`hatch.${k}`), selected: k === (now?.pattern ?? 'none') }));
  sel.addEventListener('change', () => set(sel.value === 'none' ? null : hatchOf(sel.value as HatchPattern)));
  const row = h('div', { class: 'mt-surface' }, h('label', {}, h('span', { text: t('material.hatch') }), hatchSwatch(now), sel));
  if (!now || now.pattern === 'empty') return row;
  if (now.pattern !== 'solid') {
    const i = h('input', { type: 'number', min: '0.05', max: '50', step: '0.05', value: String(now.size), title: t('hatch.size.title'), 'data-testid': `mt-hatch-size-${m.name}` });
    i.addEventListener('change', () => set(parseFloat(i.value) >= 0.05 && parseFloat(i.value) <= 50 ? { ...now, size: parseFloat(i.value) } : now));
    row.append(h('label', {}, h('span', { text: t('hatch.size') }), i));
  }
  row.append(h('label', {}, h('span', { text: t('hatch.color') }), colorInput(now.color, `mt-hatch-color-${m.name}`, (color) => set({ ...now, color }))));
  return row;
}

export function openMaterialDialog(root: HTMLElement, host: MaterialHost): void {
  const body = h('div', { class: 'mt-body' });
  const close = () => {
    (document.activeElement as HTMLElement | null)?.blur(); // 고치던 칸까지 넣고 닫는다
    window.removeEventListener('keydown', key, true);
    el.remove();
    host.closed?.();
  };
  const key = (e: KeyboardEvent) => {
    e.stopPropagation(); // 뒤의 편집기 단축키가 먹지 않게
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
  };
  const run = (command: string, args: object) => {
    const r = host.run(command, args);
    draw();
    return r;
  };
  const draw = () => {
    const q = host.query();
    const mats = q.materials();
    const defaults = q.project().defaultMaterials ?? {};
    body.replaceChildren(
      h('div', { class: 'mt-row head' }, h('span', { text: t('material.col.name') }), h('span', { text: t('material.col.color') }), h('span', { text: t('material.col.weight') }), h('span', { text: t('material.col.transparency') }), h('span', { text: t('material.surface') })),
      h('div', { class: 'mt-list' }, ...mats.map((m) => {
        const name = h('input', { value: m.name, 'data-testid': `mt-name-${m.name}` });
        name.addEventListener('change', () => (nameValue(name).trim() ? run('material.edit', { materialId: m.id, name: nameValue(name) }) : draw()));
        const c = colorInput(m.color ?? NO_COLOR, `mt-color-${m.name}`, (color) => run('material.edit', { materialId: m.id, color }));
        const w = h('input', { type: 'number', step: '0.01', min: '0.01', max: '5', value: String(m.cutWeight), 'data-testid': `mt-weight-${m.name}` });
        w.addEventListener('change', () => (parseFloat(w.value) > 0 ? run('material.edit', { materialId: m.id, cutWeight: parseFloat(w.value) }) : draw()));
        const tr = h('input', { type: 'number', step: '5', min: '0', max: '100', value: String(m.transparency ?? 0), title: t('material.transparency.title'), 'data-testid': `mt-transparency-${m.name}` });
        tr.addEventListener('change', () => {
          const v = parseFloat(tr.value);
          if (v >= 0 && v <= 100) run('material.edit', { materialId: m.id, transparency: v });
          else draw();
        });
        const used = materialUse(q, m.id);
        const del = h('button', { class: 'ibtn', text: '×', disabled: used.length > 0, title: used.length ? tf('material.inUse', { where: used.slice(0, 3).join(', ') }) : t('material.delete'), 'data-testid': `mt-delete-${m.name}` });
        del.addEventListener('click', () => run('material.delete', { materialId: m.id }));
        const { select, sizes } = surfaceRow(m, (surface) => void run('material.edit', { materialId: m.id, surface }));
        return h('div', { class: 'mt-item' }, h('div', { class: 'mt-row' }, name, c, w, tr, select, del), hatchRow(m, (hatch) => void run('material.edit', { materialId: m.id, hatch })), ...(sizes ? [sizes] : []));
      })),
      add,
      h('div', { class: 'mt-head', text: t('finish.title') }),
      h('div', { class: 'mt-list finish' }, ...q.finishes().map((f) => {
        const name = h('input', { value: f.name, 'data-testid': `mt-finish-${f.name}` });
        name.addEventListener('change', () => (nameValue(name).trim() ? run('finish.edit', { finishId: f.id, name: nameValue(name) }) : draw()));
        const c = colorInput(f.color, `mt-finish-color-${f.name}`, (color) => run('finish.edit', { finishId: f.id, color }));
        const used = finishUse(q, f.id);
        const del = h('button', { class: 'ibtn', text: '×', disabled: used.length > 0, title: used.length ? tf('material.inUse', { where: used.slice(0, 3).join(', ') }) : t('finish.delete'), 'data-testid': `mt-finish-delete-${f.name}` });
        del.addEventListener('click', () => run('finish.delete', { finishId: f.id }));
        return h('div', { class: 'mt-row finish' }, name, c, del);
      }), ...(q.finishes().length ? [] : [h('p', { class: 'mt-note', text: t('finish.empty') })])),
      addFinish,
      h('p', { class: 'mt-note', text: t('finish.note') }),
      h('div', { class: 'mt-head', text: t('material.defaults') }),
      ...DEFAULT_ROLES.map((part) => {
        const sel = h('select', { 'data-testid': `mt-default-${part}` });
        sel.append(h('option', { value: '', text: t('material.none'), selected: !defaults[part] }));
        for (const m of mats) sel.append(h('option', { value: m.id, text: m.name, selected: defaults[part] === m.id }));
        sel.addEventListener('change', () => run('project.setDefaultMaterial', { part, materialId: sel.value || null }));
        return h('label', { class: 'mt-default' }, h('span', { text: t(`part.${part}`) }), sel);
      }),
      h('p', { class: 'mt-note', text: t('material.note') }),
    );
  };
  const add = h('button', { class: 'pbtn', text: t('material.add'), 'data-testid': 'mt-add' });
  const create = (list: readonly { readonly name: string }[], base: string, id: string, make: (name: string) => CommandResult<unknown>) => {
    const names = new Set(list.map((m) => m.name));
    let name = base;
    while (names.has(name)) name = storedf('wallType.copyName', { name });
    if (!make(name).ok) return;
    const input = body.querySelector<HTMLInputElement>(`[data-testid="${id}-${name}"]`);
    input?.focus();
    input?.select();
  };
  add.addEventListener('click', () => create(host.query().materials(), stored('material.new'), 'mt-name', (name) => run('material.create', { name, cutWeight: 0.1 })));
  const addFinish = h('button', { class: 'pbtn', text: t('finish.add'), 'data-testid': 'mt-finish-add' });
  addFinish.addEventListener('click', () => create(host.query().finishes(), stored('finish.new'), 'mt-finish', (name) => run('finish.create', { name, color: '#f5f5f2' })));
  const ok = h('button', { class: 'pbtn primary', text: t('material.close'), 'data-testid': 'mt-close' });
  ok.addEventListener('click', close);
  const el = h('div', { class: 'dlg show', 'data-testid': 'material-dialog' }, h('div', { class: 'box mt' }, h('header', { text: t('material.title') }), body, h('footer', {}, ok)));
  draw();
  window.addEventListener('keydown', key, true);
  root.append(el);
}
