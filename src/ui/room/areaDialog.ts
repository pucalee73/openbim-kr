// 층별 면적표 창 (결정사항 2027-01-02 (3)). 숫자는 늘 모델에서 계산하고, 여기서 바꾸는 것은 넣을지 뺄지뿐이다.
import { shown, t, tf } from '../../i18n';
import { areaRule, areaTable, type AreaRow, type LevelAreas } from '../../model/floorArea';
import type { GlobalId } from '../../model/globalId';
import type { ParameterRegistry } from '../../model/parameters';
import type { ModelQuery } from '../../model/query';
import { FLOOR_AREA_CHOICES, type FloorAreaChoice, type Point2, type Room } from '../../model/types';
import { h } from '../dom';

export interface AreaDialogHost {
  query(): ModelQuery;
  readonly registry: ParameterRegistry;
  choose(roomId: GlobalId, choice: FloorAreaChoice | null): void;
  /** 그 실을 평면도에서 고른다 */
  showRoom(roomId: GlobalId, levelId: GlobalId): void;
  /** 그 층의 면적선을 평면도에서 본다 */
  showLines(levelId: GlobalId): void;
  /** 실이 없는 자리로 간다 */
  showPlace(at: Point2, levelId: GlobalId): void;
}

const number = (mm2: number): string => (mm2 / 1e6).toFixed(2);
const pretty = (mm2: number): string => number(mm2).replace(/\B(?=(\d{3})+\.)/g, ',');

/** 넣을지 뺄지 고르는 칸. 승강로는 장애인용인지로 묻는다 */
export function choiceSelect(room: Room, id: string, set: (c: FloorAreaChoice | null) => void): HTMLSelectElement {
  const lift = areaRule(room.use ?? 'room').count === 'ask';
  const el = h('select', { class: 'lsel', 'data-testid': id, 'aria-label': t('area.choice') });
  for (const c of [null, ...FLOOR_AREA_CHOICES]) el.append(h('option', { value: c ?? '', text: t(c ? (lift ? `area.choice.lift.${c}` : `area.choice.${c}`) : lift ? 'area.choice.lift.ask' : 'area.choice.auto'), selected: (room.floorArea ?? null) === c }));
  el.addEventListener('change', () => (el.blur(), set((el.value || null) as FloorAreaChoice | null)));
  return el;
}
/** 왜 넣거나 뺐는지 */
export const reasonText = (r: AreaRow): string => (r.check ? t(`area.check.${r.check}`) : r.reason === 'use' ? t(`area.reason.use.${r.room.use ?? 'room'}`) : t(`area.reason.${r.reason}`));

/** 면적선을 고친 실: 자동으로 잰 면적을 함께 */
const lineText = (r: AreaRow): string => (r.auto === undefined ? '' : ` · ${tf('area.line.auto', { area: number(r.auto) })}`);

/** 스프레드시트에 붙여 넣을 글 (탭으로 나눔) */
export function areaText(q: ModelQuery, registry: ParameterRegistry): string {
  const table = areaTable(q, registry);
  // 이름이 수식이나 여러 칸으로 읽히지 않게
  const cell = (s: string) => ((x) => (/^[=+\-@]/.test(x) ? `'${x}` : x))(s.replace(/[\t\r\n]+/g, ' ').replace(/^"/, '”'));
  const line = (...c: string[]) => c.join('\t');
  return [
    line(t('area.col.level'), t('room.number'), t('area.col.name'), t('room.use'), t('area.col.area'), t('area.col.counted'), t('area.col.reason')),
    ...table.levels.flatMap((l) => {
      const level = cell(shown(l.level.name));
      return [
        ...l.rows.map((r) => line(level, cell(r.room.number ?? ''), cell(shown(r.room.name)), t(`room.use.${r.room.use ?? 'room'}`), number(r.area), number(r.counted ? r.area : 0), `${reasonText(r)}${lineText(r)}`)),
        ...l.unassigned.map((u) => line(level, '', t('area.unassigned'), '', number(u.area), number(0), t('area.check.unassigned'))),
        line(level, '', t('area.subtotal'), '', number(l.counted + l.excluded), number(l.counted), ''),
      ];
    }),
    line(t('area.total'), '', '', '', number(table.counted + table.excluded), number(table.counted), ''),
  ].join('\n');
}

export class AreaDialog {
  readonly el = h('div', { class: 'dlg', 'data-testid': 'area-dialog' });
  private readonly body = h('div', { class: 'ar-body' });
  /** 알림: 화면 아래의 알림은 이 창에 가리므로 창 안에 보인다 */
  private readonly info = h('span', { class: 'info', role: 'status', 'data-testid': 'area-info' });
  private readonly sums = h('div', { class: 'ar-sum' });

  constructor(private readonly host: AreaDialogHost) {
    const button = (key: 'area.copy' | 'area.close', id: string, run: () => void, main = false) => {
      const b = h('button', { class: `pbtn${main ? ' primary' : ''}`, text: t(key), 'data-testid': id });
      b.addEventListener('click', run);
      return b;
    };
    this.el.append(h('div', { class: 'box area' }, h('header', { text: t('area.title') }), this.sums, this.body, h('p', { class: 'ar-note', text: t('area.note') }), h('footer', {}, this.info, button('area.copy', 'area-copy', () => void this.copy()), button('area.close', 'area-close', () => this.show(false), true))));
    this.el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.show(false);
    });
  }
  get isOpen(): boolean {
    return this.el.classList.contains('show');
  }
  show(on: boolean): void {
    if (on) this.render();
    this.el.classList.toggle('show', on);
    if (on) this.el.querySelector<HTMLElement>('[data-testid="area-close"]')?.focus();
  }

  say(text: string): void {
    this.info.textContent = text;
  }

  private async copy(): Promise<void> {
    const text = areaText(this.host.query(), this.host.registry);
    try {
      await navigator.clipboard.writeText(text);
      this.say(t('area.copied'));
    } catch {
      this.say(t('area.copyFailed'));
    }
  }

  render(): void {
    const table = areaTable(this.host.query(), this.host.registry);
    this.say('');
    const top = this.body.scrollTop;
    const focus = this.body.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.testid : undefined;
    this.sums.replaceChildren(
      h('span', {}, t('area.total'), ' ', h('b', { text: `${pretty(table.counted)} m²`, 'data-testid': 'area-total' })),
      ...(table.checks ? [h('span', { class: 'ar-warn', text: tf('area.checks', { n: table.checks }), 'data-testid': 'area-checks' })] : []),
    );
    this.body.replaceChildren(
      table.levels.length
        ? h('table', { class: 'ar-table' },
            h('thead', {}, h('tr', {}, ...(['room.number', 'area.col.name', 'room.use'] as const).map((k) => h('th', { text: t(k) })), h('th', { class: 'n', text: t('area.col.area') }), h('th', { text: t('area.choice') }), h('th', { class: 'n', text: t('area.col.counted') }), h('th', { text: t('area.col.reason') }))),
            ...table.levels.map((l) => this.level(l)))
        : h('p', { class: 'ar-empty', text: t('area.empty'), 'data-testid': 'area-empty' }),
    );
    this.body.scrollTop = top;
    if (focus) this.body.querySelector<HTMLElement>(`[data-testid="${focus}"]`)?.focus();
  }

  private level(l: LevelAreas): HTMLElement {
    const go = (text: string, id: string, run: () => void) => {
      const b = h('button', { class: 'ar-go', text, title: t('area.go'), 'data-testid': id });
      b.addEventListener('click', () => (this.show(false), run()));
      return b;
    };
    const row = (r: AreaRow) => {
      const use = r.room.use ?? 'room';
      return h('tr', { class: [r.counted ? '' : 'out', r.check ? 'warn' : ''].join(' ').trim(), 'data-testid': 'area-row' },
        h('td', { text: r.room.number ?? '' }),
        h('td', {}, go(shown(r.room.name), `area-go-${r.room.id}`, () => this.host.showRoom(r.room.id, l.level.id))),
        h('td', { text: t(`room.use.${use}`) }),
        h('td', { class: 'n', text: pretty(r.area) }),
        h('td', {}, choiceSelect(r.room, `area-choice-${r.room.id}`, (c) => this.host.choose(r.room.id, c))),
        h('td', { class: 'n', text: r.counted ? pretty(r.area) : '—' }),
        h('td', { class: 'why', text: `${reasonText(r)}${lineText(r)}`, title: areaRule(use).basis }));
    };
    const lines = go(t('area.line.show'), 'area-lines', () => this.host.showLines(l.level.id));
    return h('tbody', { 'data-testid': `area-level-${l.level.name}` },
      h('tr', { class: 'lv' }, h('th', { text: shown(l.level.name) }), h('th', {}), h('th', {}), h('th', {}), h('th', { text: t('area.subtotal') }), h('th', { class: 'n', text: pretty(l.counted), 'data-testid': 'area-subtotal' }), h('th', { class: l.line === 'stale' || l.loose ? 'stale' : '' }, lines, ...(l.line ? [` ${l.loose ? tf('area.line.loose', { area: number(l.loose) }) : t(`area.line.${l.line}`)}`] : []))),
      ...l.rows.map(row),
      ...l.unassigned.map((u) => h('tr', { class: 'out warn', 'data-testid': 'area-unassigned' }, h('td', {}), h('td', {}, go(t('area.unassigned'), 'area-go-place', () => this.host.showPlace(u.at, l.level.id))), h('td', {}), h('td', { class: 'n', text: pretty(u.area) }), h('td', {}), h('td', { class: 'n', text: '—' }), h('td', { class: 'why', text: t('area.check.unassigned') }))));
  }
}
