// 벽·바닥 유형 편집 창: 바깥 → 안(바닥은 위 → 아래) 순서의 레이어 표 (레빗 "조합 편집"). [확인] 때 명령 1회.
import { t, tf, storedf } from '../i18n';
import { allParts, partName } from '../model/parts';
import type { ElementType, PartRole, WallLayer } from '../model/types';
import { wallWidth } from '../model/wall';
import type { GlobalId } from '../model/globalId';
import type { ModelQuery } from '../model/query';
import { h, nameValue, setNameValue } from './dom';
import { finishSelect, materialSelect } from './propsPanel';
import { fmtS } from './format';

export interface WallTypeHost {
  readonly type: ElementType;
  /** 바닥 유형 (레이어가 위 → 아래) */
  readonly floor?: boolean;
  /** 천장 유형 (위 → 아래, 플레넘이 있을 수 있다) */
  readonly ceiling?: boolean;
  /** 이미 쓰는 이름 (자기 이름 빼고) */
  readonly names: readonly string[];
  /** 이 유형의 벽 수 */
  readonly used: number;
  /** 되면 true (안 되면 창을 열어 둔다) */
  save(name: string, layers: WallLayer[], asNew: boolean): boolean;
  remove(): boolean;
  query(): ModelQuery;
  /** 재료 창 열기 */
  materials(done: () => void): void;
}

interface Draft {
  /** null = 자동 (구분의 기본 재료) */
  material: GlobalId | null;
  /** null = 재료의 기본색 */
  finish: GlobalId | null;
  thickness: number;
  part: PartRole;
  fill: 'solid' | 'air' | 'gap';
  /** 바닥: 경사를 이 레이어의 두께로. 천장: 플레넘 (맨 위, 비움) */
  variable: boolean;
  afterWalls: boolean;
}

export function openWallTypeDialog(root: HTMLElement, host: WallTypeHost): void {
  const rows: Draft[] = host.type.layers!.map((l) => ({ material: l.material ?? null, finish: l.finish ?? null, thickness: l.thickness, part: l.part, fill: l.gap ? 'gap' : l.air ? 'air' : 'solid', variable: !!l.variable, afterWalls: !!l.afterWalls }));
  const pre = host.ceiling ? 'ceilingType' : host.floor ? 'floorType' : 'wallType';
  const width = () => wallWidth(rows.filter((r) => !(host.ceiling && r.variable)));
  let asNew = false;
  const name = h('input', { value: host.type.name, 'data-testid': 'wt-name' });
  const list = h('div', { class: 'wt-list' });
  const info = h('span', { class: 'info', 'data-testid': 'wt-info' });
  const close = () => {
    window.removeEventListener('keydown', key, true);
    el.remove();
  };
  /** 재료 창이 위에 열려 있으면 키는 그 창의 것 */
  let covered = false;
  const key = (e: KeyboardEvent) => {
    if (covered) return;
    e.stopPropagation(); // 뒤의 편집기 단축키가 먹지 않게
    if (e.key === 'Escape') close();
  };
  const problem = (): string | null => {
    const n = nameValue(name).trim();
    if (!n) return t('wallType.err.name');
    if ((asNew ? [...host.names, host.type.name] : host.names).includes(n)) return t('wallType.err.taken');
    if (!rows.length || rows.every((r) => r.fill !== 'solid')) return t('wallType.err.empty');
    if (rows.some((r) => !(r.thickness > 0))) return t('wallType.err.layer');
    return null;
  };
  /** 플레넘은 하나만 */
  const addPlenum = () => (rows.unshift({ material: null, finish: null, thickness: 300, part: 'interior', fill: 'gap', variable: true, afterWalls: false }), draw());
  const status = () => {
    const bad = problem();
    info.textContent = bad ?? tf(asNew ? 'wallType.infoNew' : `${pre}.info`, { w: fmtS(width()), n: host.used });
    ok.disabled = !!bad;
  };
  const ibtn = (text: string, title: string, id: string, run: () => void, disabled = false) => {
    const b = h('button', { class: 'ibtn', text, title, 'data-testid': id, disabled });
    b.addEventListener('click', () => (run(), draw()));
    return b;
  };
  const draw = () => {
    // 순서나 구분을 바꿔 구조 아래로 간 표시는 지운다
    const core = rows.findIndex((r) => r.part === 'structure');
    if (core >= 0) for (const r of rows.slice(core)) r.afterWalls = false;
    list.replaceChildren(
      h('div', { class: 'wt-row head' }, ...(host.floor ? (['part', 'material', 'finish', 'thickness', 'fill', 'variable', 'afterWalls'] as const) : (['part', 'material', 'finish', 'thickness', 'fill'] as const)).map((k) => h('span', { text: t(`wallType.col.${k}`) }))),
      h('div', { class: 'wt-side', text: t(`${pre}.outside`) }),
      ...rows.map((r, i) => {
        const q = host.query();
        const mt = materialSelect(q, r.material, q.defaultMaterial(r.part), (m) => ((r.material = m), (r.finish = null), draw()), `wt-material-${i}`);
        const fn = finishSelect(q, r.finish, (f) => (r.finish = f), `wt-finish-${i}`);
        fn.disabled = r.fill !== 'solid';
        if (host.ceiling && r.variable)
          return h('div', { class: 'wt-row', 'data-testid': 'wt-plenum' }, h('span', { text: t('ceiling.plenum') }), h('span', {}), h('span', {}), h('span', { class: 'muted', text: t('ceiling.plenum.auto') }), h('span', { text: t('wallType.fill.gap') }), h('span', {}), h('span', {}), ibtn('×', t('wallType.removeLayer'), `wt-remove-${i}`, () => rows.splice(i, 1), rows.length === 1));
        const th = h('input', { type: 'number', step: '0.01', value: String(r.thickness), 'data-testid': `wt-thickness-${i}` });
        th.addEventListener('input', () => ((r.thickness = parseFloat(th.value)), status()));
        const pt = h('select', { 'data-testid': `wt-part-${i}` });
        for (const p of allParts(host.query())) pt.append(h('option', { value: p, text: partName(host.query(), p), selected: p === r.part }));
        pt.addEventListener('change', () => ((r.part = pt.value as PartRole), draw())); // 자동 재료가 따라 바뀐다
        const gp = h('select', { title: t('wallType.fill.title'), 'data-testid': `wt-fill-${i}` });
        for (const f of ['solid', 'air', 'gap'] as const) gp.append(h('option', { value: f, text: t(`wallType.fill.${f}`), selected: f === r.fill }));
        gp.addEventListener('change', () => ((r.fill = gp.value as Draft['fill']), r.fill !== 'solid' && ((r.variable = false), (r.finish = null)), draw()));
        const vr = h('input', { type: 'checkbox', title: t('floorType.variable.title'), 'data-testid': `wt-variable-${i}`, disabled: r.fill !== 'solid' });
        vr.checked = r.variable;
        vr.addEventListener('change', () => (rows.forEach((x) => (x.variable = x === r && vr.checked)), draw())); // 하나만
        const aw = h('input', { type: 'checkbox', title: t('floorType.afterWalls.title'), 'data-testid': `wt-after-${i}`, disabled: rows.slice(0, i + 1).some((x) => x.part === 'structure') });
        aw.checked = r.afterWalls;
        aw.addEventListener('change', () => (rows.forEach((x) => (x.afterWalls = x === r && aw.checked)), draw())); // 하나만
        const swap = (k: number) => () => void ([rows[i], rows[k]] = [rows[k]!, rows[i]!]);
        return h('div', { class: 'wt-row' }, pt, mt, fn, th, gp, ...(host.floor ? [vr, aw] : []),
          ibtn('↑', t(`${pre}.up`), `wt-up-${i}`, swap(i - 1), i === 0 || (!!host.ceiling && rows[i - 1]!.variable)),
          ibtn('↓', t(`${pre}.down`), `wt-down-${i}`, swap(i + 1), i === rows.length - 1),
          ibtn('×', t('wallType.removeLayer'), `wt-remove-${i}`, () => rows.splice(i, 1), rows.length === 1));
      }),
      h('div', { class: 'wt-side', text: t(`${pre}.inside`) }),
    );
    status();
    plenum.disabled = rows.some((r) => r.variable);
  };
  const pbtn = (text: string, id: string, run: () => void, cls = 'pbtn') => {
    const b = h('button', { class: cls, text, 'data-testid': id });
    b.addEventListener('click', run);
    return b;
  };
  const add = pbtn(t('wallType.addLayer'), 'wt-add', () => (rows.push({ material: null, finish: null, thickness: 10, part: rows.at(-1)?.part ?? 'interior', fill: 'solid', variable: false, afterWalls: false }), draw()));
  const plenum = pbtn(t('ceiling.plenum.add'), 'wt-plenum-add', addPlenum);
  const mats = pbtn(t('wallType.materials'), 'wt-materials', () => {
    covered = true;
    host.materials(() => {
      covered = false;
      for (const r of rows) if (r.material && !host.query().get(r.material, 'material')) r.material = null;
      for (const r of rows) if (r.finish && !host.query().get(r.finish, 'finish')) r.finish = null;
      draw();
    });
  });
  const dup = pbtn(t('wallType.duplicate'), 'wt-duplicate', () => {
    asNew = true;
    let n = storedf('wallType.copyName', { name: host.type.name });
    while (host.names.includes(n)) n = storedf('wallType.copyName', { name: n });
    setNameValue(name, n);
    dup.disabled = del.disabled = true;
    status();
    name.select();
  });
  const del = pbtn(t('wallType.remove'), 'wt-delete', () => host.remove() && close());
  del.disabled = host.used > 0;
  del.title = host.used ? tf(`${pre}.inUse`, { n: host.used }) : '';
  const ok = pbtn(t('wallType.ok'), 'wt-ok', () => {
    if (problem()) return;
    const layers = rows.map((r): WallLayer => ({ ...(r.material ? { material: r.material } : {}), ...(r.finish ? { finish: r.finish } : {}), thickness: r.thickness, part: r.part, ...(r.fill === 'solid' ? {} : { [r.fill]: true }), ...(r.variable ? { variable: true } : {}), ...(r.afterWalls ? { afterWalls: true } : {}) }));
    if (host.save(nameValue(name).trim(), layers, asNew)) close();
  }, 'pbtn primary');
  name.addEventListener('input', status);
  const el = h('div', { class: 'dlg show', 'data-testid': 'wall-type-dialog' },
    h('div', { class: host.floor ? 'box wt floor' : 'box wt' },
      h('header', { text: t(`${pre}.title`) }),
      h('div', { class: 'row' }, h('label', { text: t('props.name') }), name),
      list,
      h('div', { class: 'row wt-tools' }, add, ...(host.ceiling ? [plenum] : []), mats, dup, del),
      h('footer', {}, info, ok, pbtn(t('wallType.cancel'), 'wt-cancel', close))));
  draw();
  window.addEventListener('keydown', key, true);
  root.append(el);
}
