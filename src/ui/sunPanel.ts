// 태양과 그림자 설정 (뷰 조절 막대의 작은 창). 위쪽은 이 뷰의 설정, 아래쪽은 프로젝트의 위치와 진북.
// 끄는 동안은 미리 보기만 하고, 놓을 때 명령을 한 번 실행한다.
import { DEFAULT_SUN, PLACES, daysIn, solarSite, sunOf, sunPosition, sunriseSunset } from '../geometry/sun';
import { t, tf, type TermKey } from '../i18n';
import type { Site, SunTime, View } from '../model/types';
import { calc } from './calc';
import { readAngle, readPair } from './coords';
import { h } from './dom';
import { fmtS } from './format';

export type SunChoice = SunTime | 'left' | 'right';
export interface SunActions {
  change(c: { shade?: 'none' | 'sun' | 'shadow'; sun?: SunChoice }): void;
  /** 끄는 동안의 해. null이면 저장된 것으로 */
  preview(sun: SunTime | null): void;
  site(c: { latitude?: number; longitude?: number; utcOffset?: number; trueNorth?: number; ground?: number | null }): void;
  opened(on: boolean): void;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const clock = (minute: number): string => {
  const m = Math.round(minute) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};
/** 14:30, 1430, 14 → 분. 읽을 수 없으면 null */
export function readClock(s: string): number | null {
  const m = /^\s*(\d{1,2})\s*(?::?\s*(\d{2}))?\s*$/.exec(s);
  if (!m || Number(m[1]) > 23 || Number(m[2] ?? 0) > 59) return null;
  return Number(m[1]) * 60 + Number(m[2] ?? 0);
}
/** 6/21, 6.21, 6-21, 6월 21일 → 월과 일. 없는 날짜면 null */
export function readDay(s: string): { month: number; day: number } | null {
  const m = /^\s*(\d{1,2})\s*[/.\-월 ]\s*(\d{1,2})\s*[일.]?\s*$/.exec(s);
  if (!m) return null;
  const [month, day] = [Number(m[1]), Number(m[2])];
  return month >= 1 && month <= 12 && day >= 1 && day <= daysIn(month) ? { month, day } : null;
}
const START = Array.from({ length: 13 }, (_, i) => Array.from({ length: i }, (_, k) => daysIn(k + 1)).reduce((a, b) => a + b, 0));
export const toYearDay = (d: { month: number; day: number }): number => START[d.month - 1]! + d.day;
export const fromYearDay = (n: number): { month: number; day: number } => {
  const month = START.findIndex((s) => n <= s);
  return { month, day: n - START[month - 1]! };
};

export class SunPanel {
  private readonly text = (id: string) => h('input', { type: 'text', autocomplete: 'off', 'data-testid': id });
  private readonly slider = (id: string, min: number, max: number, step: number) => h('input', { type: 'range', min, max, step, 'data-testid': id });
  private readonly day = this.text('sun-day');
  private readonly daySlide = this.slider('sun-day-slide', 1, 365, 1);
  private readonly time = this.text('sun-time');
  private readonly timeSlide = this.slider('sun-time-slide', 240, 1200, 5);
  private readonly info = h('div', { class: 'sun-info', 'data-testid': 'sun-info' });
  private readonly place = h('select', { 'data-testid': 'sun-place' }, ...PLACES.map((p) => h('option', { value: p.key, text: t(`place.${p.key}` as TermKey) })), h('option', { value: '', text: t('place.other') }));
  private readonly lat = this.text('sun-lat');
  private readonly lon = this.text('sun-lon');
  private readonly utc = this.text('sun-utc');
  private readonly north = this.text('sun-north');
  private readonly ground = this.text('sun-ground');
  private readonly shades: readonly (readonly ['none' | 'sun' | 'shadow', HTMLButtonElement])[];
  private readonly lights: readonly (readonly ['time' | 'left' | 'right', HTMLButtonElement])[];
  private readonly lightRow: HTMLElement;
  private readonly timeRows: HTMLElement;
  private view: View | undefined;
  private site: Site | undefined;
  /** 도면의 빛으로 바꿨다가 돌아올 때 쓸 해 */
  private last: SunTime = DEFAULT_SUN;
  private now: SunTime = DEFAULT_SUN;
  readonly el: HTMLElement;

  constructor(private readonly act: SunActions) {
    const chip = (text: TermKey, id: string, f: () => void) => {
      const b = h('button', { class: 'part-chip', text: t(text), 'data-testid': id });
      b.addEventListener('click', () => (b.blur(), f()));
      return b;
    };
    this.shades = (['none', 'sun', 'shadow'] as const).map((s) => [s, chip(`sun.shade.${s}`, `sun-shade-${s}`, () => act.change({ shade: s }))] as const);
    this.lights = (['time', 'left', 'right'] as const).map((s) => [s, chip(`sun.light.${s}`, `sun-light-${s}`, () => act.change({ ...this.on(), sun: s === 'time' ? this.last : s }))] as const);
    const days = ([['equinox', 3, 21], ['summer', 6, 21], ['winter', 12, 22]] as const).map(([k, month, day]) => chip(`sun.day.${k}`, `sun-${k}`, () => this.commit({ ...this.now, month, day })));
    const row = (k: TermKey, ...x: HTMLElement[]) => h('label', {}, h('span', { text: t(k) }), ...x);
    this.lightRow = h('div', { class: 'sun-chips' }, ...this.lights.map(([, b]) => b));
    this.timeRows = h('div', {}, row('sun.day', this.daySlide, this.day), h('div', { class: 'vb-presets' }, ...days), row('sun.time', this.timeSlide, this.time), this.info);
    this.el = h('div', { class: 'vb-pop sun-pop', 'data-testid': 'sun-pop', hidden: true },
      h('div', { class: 'sun-chips' }, ...this.shades.map(([, b]) => b)), this.lightRow, this.timeRows,
      h('div', { class: 'sun-head', text: t('sun.site') }),
      row('sun.place', this.place), row('sun.latLon', this.lat, this.lon), row('sun.utc', this.utc), row('sun.north', this.north), row('sun.ground', this.ground),
      h('p', { class: 'sun-note', text: t('sun.north.help') }));

    const slide = (el: HTMLInputElement, read: () => SunTime) => {
      el.addEventListener('input', () => {
        this.now = read();
        this.write();
        if (this.view?.shade) act.preview(this.now);
      });
      el.addEventListener('change', () => (el.blur(), this.commit(read())));
    };
    slide(this.daySlide, () => ({ ...this.now, ...fromYearDay(Number(this.daySlide.value)) }));
    slide(this.timeSlide, () => ({ ...this.now, minute: Number(this.timeSlide.value) }));
    this.day.addEventListener('change', () => {
      const d = readDay(this.day.value);
      d ? this.commit({ ...this.now, ...d }) : this.write();
    });
    this.time.addEventListener('change', () => {
      const m = readClock(this.time.value);
      m === null ? this.write() : this.commit({ ...this.now, minute: m });
    });
    this.place.addEventListener('change', () => {
      const p = PLACES.find((x) => x.key === this.place.value);
      this.place.blur();
      p ? act.site({ latitude: p.latitude, longitude: p.longitude, utcOffset: 9 }) : this.lat.focus();
    });
    const num = (el: HTMLInputElement, lo: number, hi: number, run: (v: number) => void) =>
      el.addEventListener('change', () => {
        const v = calc(el.value);
        v >= lo && v <= hi ? run(v) : this.writeSite();
      });
    for (const [el, axis] of [[this.lat, 'lat'], [this.lon, 'lon']] as const)
      el.addEventListener('change', () => {
        const at = solarSite(this.site);
        const v = readAngle(el.value, axis);
        const both = readPair(el.value) ?? (v === null ? null : axis === 'lat' ? { latitude: v, longitude: at.longitude } : { latitude: at.latitude, longitude: v });
        both ? act.site({ ...both }) : this.writeSite();
      });
    num(this.utc, -12, 14, (utcOffset) => act.site({ utcOffset }));
    num(this.north, -360, 360, (trueNorth) => act.site({ trueNorth }));
    this.ground.addEventListener('change', () => {
      if (!this.ground.value.trim()) return act.site({ ground: null });
      const v = calc(this.ground.value);
      v >= -1e6 && v <= 1e6 ? act.site({ ground: v }) : this.writeSite();
    });
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') (document.activeElement as HTMLElement | null)?.blur();
      if (e.key === 'Escape') this.open(false), (document.activeElement as HTMLElement | null)?.blur();
      e.stopPropagation();
    });
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  open(on: boolean): void {
    if (this.isOpen === on) return;
    this.el.hidden = !on;
    this.act.opened(on);
  }

  /** 꺼진 채로 해를 고치면 켠다 */
  private on(): { shade?: 'shadow' } {
    return this.view?.shade ? {} : { shade: 'shadow' };
  }

  private commit(sun: SunTime): void {
    this.now = sun;
    this.act.change({ ...this.on(), sun });
    this.act.preview(null);
  }

  update(v: View | undefined, site: Site | undefined): void {
    this.view = v;
    this.site = site;
    const sun = v ? sunOf(v) : DEFAULT_SUN;
    if (typeof sun === 'object') this.last = sun;
    this.now = this.last;
    for (const [k, b] of this.shades) b.classList.toggle('on', k === (v?.shade ?? 'none'));
    for (const [k, b] of this.lights) b.classList.toggle('on', k === (typeof sun === 'string' ? sun : 'time'));
    this.lightRow.style.display = v?.viewType === '3d' ? 'none' : '';
    this.timeRows.style.display = typeof sun === 'string' ? 'none' : '';
    this.write();
    this.writeSite();
  }

  private write(): void {
    const { now } = this;
    const put = (el: HTMLInputElement, v: string) => document.activeElement !== el && (el.value = v);
    put(this.day, `${now.month}/${now.day}`);
    put(this.time, clock(now.minute));
    this.daySlide.value = String(toYearDay(now));
    this.timeSlide.value = String(now.minute);
    const s = solarSite(this.site);
    const p = sunPosition(s, now);
    const rs = sunriseSunset(s, now);
    this.info.textContent = [
      p.altitude > 0 ? tf('sun.info', { alt: p.altitude.toFixed(1), az: p.azimuth.toFixed(1) }) : t('sun.down'),
      ...(rs ? [tf('sun.riseSet', { rise: clock(rs.rise), set: clock(rs.set) })] : []),
    ].join(' · ');
  }

  private writeSite(): void {
    const s = solarSite(this.site);
    this.place.value = PLACES.find((p) => p.latitude === s.latitude && p.longitude === s.longitude)?.key ?? '';
    for (const [el, v] of [[this.lat, s.latitude], [this.lon, s.longitude], [this.utc, s.utcOffset], [this.north, s.trueNorth]] as const) el.value = String(v);
    this.ground.placeholder = t('sun.ground.auto');
    this.ground.value = this.site?.ground === undefined ? '' : fmtS(this.site.ground);
  }
}
