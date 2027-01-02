// 실 속성창: 만드는 중, 고른 실, 고른 실 구분선
import { shown, t, tf } from '../../i18n';
import type { GlobalId } from '../../model/globalId';
import type { ParameterRegistry } from '../../model/parameters';
import type { ModelQuery } from '../../model/query';
import { gap, Rooms } from '../../model/room';
import { ROOM_USES, type FloorAreaChoice, type Room, type RoomLine, type RoomUse } from '../../model/types';
import { h, nameValue } from '../dom';
import { checkbox, help, ro, row } from '../propsPanel';
import { areaRowOf } from '../../model/floorArea';
import { choiceSelect, reasonText } from './areaDialog';
import { areaText } from './roomDraw';
import type { RoomSettings } from './roomTool';

export interface RoomActions {
  settings(change: Partial<RoomSettings>): void;
  edit(id: GlobalId, change: { name?: string; number?: string | null; use?: RoomUse; habitable?: boolean }): void;
  /** 층 바닥면적에 넣을지 */
  count(id: GlobalId, choice: FloorAreaChoice | null): void;
  remove(id: GlobalId): void;
  /** 한 층을 한꺼번에 나누는 창 */
  split(): void;
  /** 층별 면적표 */
  areas(): void;
}

const button = (text: string, id: string, run: () => void, on = false) => {
  const b = h('button', { class: `lv-add${on ? ' on' : ''}`, 'data-testid': id, text });
  b.addEventListener('click', () => (b.blur(), run()));
  return b;
};
const text = (value: string, id: string, set: (el: HTMLInputElement) => void, placeholder = '') => {
  const x = h('input', { class: 'l', value, placeholder, 'data-testid': id });
  x.addEventListener('change', () => set(x));
  return x;
};
function useSelect(value: RoomUse, id: string, set: (u: RoomUse) => void): HTMLSelectElement {
  const el = h('select', { class: 'lsel', 'data-testid': id });
  for (const u of ROOM_USES) el.append(h('option', { value: u, text: t(`room.use.${u}`), selected: u === value }));
  el.addEventListener('change', () => (el.blur(), set(el.value as RoomUse)));
  return el;
}

export function roomToolProps(s: RoomSettings, act: RoomActions): HTMLElement[] {
  const line = s.mode === 'line';
  return [
    h('h3', { text: tf('props.op', { op: t('op.room') }) }),
    h('div', { class: 'sp-open' }, button(t('split.button'), 'room-split', act.split), button(t('area.button'), 'room-areas', act.areas)),
    row(t('room.mode'), h('div', { class: 'btnpair' }, button(t('room.mode.room'), 'room-mode-room', () => act.settings({ mode: 'room' }), !line), button(t('room.mode.line'), 'room-mode-line', () => act.settings({ mode: 'line' }), line))),
    ...(line
      ? [help(t('help.room.line'))]
      : [
          row(t('props.name'), text(s.name, 'opt-room-name', (x) => act.settings({ name: x.value.trim() }), t('room.defaultName'))),
          row(t('room.use'), useSelect(s.use, 'opt-room-use', (use) => act.settings({ use }))),
          checkbox(t('room.habitable'), s.habitable, (habitable) => act.settings({ habitable }), 'opt-room-habitable'),
          help(t('help.room.pick'), t('help.room.split')),
        ]),
  ];
}

export function roomProps(r: Room, q: ModelQuery, registry: ParameterRegistry, act: RoomActions): HTMLElement[] {
  const rooms = Rooms.of(q, registry);
  const level = q.levelOfRoom(r.id);
  const s = rooms.of(r);
  const count = areaRowOf(q, registry, r.id);
  const twin = s && level && q.roomsOn(level.id).find((x) => x.id !== r.id && rooms.of(x) === s);
  return [
    h('h3', { text: `${t('props.title')} — ${t('op.room')}` }),
    row(t('props.name'), text(shown(r.name), 'prop-room-name', (x) => (x.value.trim() ? act.edit(r.id, { name: nameValue(x) }) : (x.value = shown(r.name))))),
    row(t('room.number'), text(r.number ?? '', 'prop-room-number', (x) => act.edit(r.id, { number: x.value.trim() || null }))),
    row(t('room.use'), useSelect(r.use ?? 'room', 'prop-room-use', (use) => act.edit(r.id, { use }))),
    checkbox(t('room.habitable'), !!r.habitable, (habitable) => act.edit(r.id, { habitable }), 'prop-room-habitable'),
    row(t('status.level'), ro(shown(level?.name ?? '')), 'prop-room-level'),
    ...(s
      ? [
          row(t('room.net'), ro(areaText(s.net)), 'prop-room-net'),
          row(t('room.legal'), ro(areaText(s.legal)), 'prop-room-legal'),
          row(t('room.perimeter'), ro(`${Math.round(s.perimeter).toLocaleString('en-US')} mm`), 'prop-room-perimeter'),
          row(t('area.choice'), choiceSelect(r, 'prop-room-count', (choice) => act.count(r.id, choice))),
          ...(count ? [row('', ro(reasonText(count)), 'prop-room-why')] : []),
        ]
      : []),
    row('', button(t('area.button'), 'prop-room-areas', act.areas)),
    row('', button(t('room.delete'), 'prop-room-delete', () => act.remove(r.id))),
    help(...(s ? [] : [t('help.room.open')]), ...(twin ? [tf('help.room.twin', { name: shown(twin.name) })] : []), ...(s ? [t('help.room.net'), s.coreWalls.length ? tf('help.room.legalCore', { n: s.coreWalls.length }) : t('help.room.legal')] : []), t('help.room.selected')),
  ];
}

export function roomLineProps(l: RoomLine, q: ModelQuery, registry: ParameterRegistry, act: RoomActions): HTMLElement[] {
  const seg = Rooms.of(q, registry).lineOf(l);
  return [
    h('h3', { text: `${t('props.title')} — ${t('op.roomLine')}` }),
    row(t('status.level'), ro(shown(q.get(l.levelId, 'level')?.name ?? ''))),
    row(t('roomLine.held'), ro(tf('roomLine.held.value', { n: l.ends.filter((e) => 'wall' in e).length })), 'prop-room-line-held'),
    ...(seg ? [row(t('roomLine.length'), ro(`${Math.round(gap(...seg)).toLocaleString('en-US')} mm`))] : []),
    row('', button(t('roomLine.delete'), 'prop-room-line-delete', () => act.remove(l.id))),
    help(t('help.roomLine.selected')),
  ];
}
