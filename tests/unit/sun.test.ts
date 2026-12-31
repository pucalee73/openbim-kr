// 태양의 자리와 위치·진북 (결정사항 2026-12-31 (3)). 기준값은 파이썬 astral 라이브러리로 계산한 것
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { drawingLight, solarSite, sunOf, sunPosition, sunriseSunset, sunVector } from '../../src/geometry/sun';
import { compoundAngle, exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import { clock, fromYearDay, readClock, readDay, toYearDay } from '../../src/ui/sunPanel';

const seoul = solarSite(undefined);

describe('태양의 자리', () => {
  it('고도와 방위가 기준값과 0.1° 안에서 같다', () => {
    for (const [latitude, longitude, utcOffset, month, day, minute, alt, az] of [
      [37.5665, 126.978, 9, 3, 21, 870, 44.79, 220.88],
      [37.5665, 126.978, 9, 6, 21, 540, 42.5, 91.39],
      [37.5665, 126.978, 9, 12, 22, 720, 28.58, 172.04],
      [33.5, 126.53, 9, 9, 23, 1020, 17.79, 257.58],
      [-33.87, 151.21, 10, 1, 15, 600, 59.79, 73.21],
      [51.5, -0.12, 0, 11, 3, 840, 17.05, 214.37],
    ] as const) {
      const p = sunPosition({ latitude, longitude, utcOffset }, { month, day, minute });
      expect(Math.abs(p.altitude - alt)).toBeLessThan(0.1);
      expect(Math.abs(p.azimuth - az)).toBeLessThan(0.1);
    }
  });
  it('해가 뜨고 지는 시각이 1분 안에서 같다. 백야에는 없다', () => {
    for (const [month, day, rise, set] of [[3, 21, 395.1, 1124.2], [6, 21, 311.2, 1196.4], [12, 22, 463.7, 1037.3]] as const) {
      const r = sunriseSunset(seoul, { month, day, minute: 0 })!;
      expect(Math.abs(r.rise - rise)).toBeLessThan(1);
      expect(Math.abs(r.set - set)).toBeLessThan(1);
    }
    expect(sunriseSunset({ ...seoul, latitude: 75 }, { month: 6, day: 21, minute: 0 })).toBeNull();
    expect(sunriseSunset({ ...seoul, latitude: 75 }, { month: 12, day: 22, minute: 0 })).toBeNull();
  });
  it('진북이 시계 방향으로 돌면 해도 같이 돈다. 도면의 빛은 보는 사람의 왼쪽 위에서', () => {
    const v = (az: number, n: number) => sunVector({ azimuth: az, altitude: 0 }, n).map((x) => Math.round(x * 1000) / 1000 + 0);
    expect(v(180, 0)).toEqual([0, -1, 0]);
    expect(v(90, 0)).toEqual([1, 0, 0]);
    expect(v(0, 90)).toEqual([1, 0, 0]);
    const d = drawingLight('left', { right: [1, 0, 0], up: [0, 0, 1], back: [0, -1, 0] });
    expect(d.map((x) => Math.round(x * 100) / 100)).toEqual([-0.58, -0.58, 0.58]);
  });
});

describe('입력', () => {
  it('날짜와 시각을 읽는다', () => {
    expect([readClock('14:30'), readClock('0905'), readClock('9'), readClock('25:00'), readClock('오후')]).toEqual([870, 545, 540, null, null]);
    expect([readDay('6/21'), readDay('12월 22일'), readDay('2/30'), readDay('13/1')]).toEqual([{ month: 6, day: 21 }, { month: 12, day: 22 }, null, null]);
    for (const n of [1, 31, 32, 59, 60, 172, 365]) expect(toYearDay(fromYearDay(n))).toBe(n);
    expect(fromYearDay(172)).toEqual({ month: 6, day: 21 });
    expect(clock(395.1)).toBe('06:35');
  });
});

describe('명령', () => {
  const setup = () => {
    const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
    const ex = new CommandExecutor(store, createDefaultCommands());
    return { store, run: (command: string, args: object) => ex.execute({ command, args } as never) };
  };
  it('뷰의 태양빛: 켜고 끄고, 해를 정하고, 이름만 고쳐도 남는다', () => {
    const { store, run } = setup();
    const views = store.query().views();
    const v3 = views.find((v) => v.viewType === '3d')!;
    const el = views.find((v) => v.viewType === 'elevation')!;
    const now = (id: string) => store.query().get(id as never, 'view')!;
    expect(sunOf(v3)).toEqual({ month: 3, day: 21, minute: 870 });
    expect(sunOf(el)).toBe('left');
    expect(run('view.edit', { viewId: v3.id, shade: 'shadow', sun: { month: 6, day: 21, minute: 600 } }).ok).toBe(true);
    run('view.edit', { viewId: v3.id, name: '조감' });
    expect(now(v3.id)).toMatchObject({ shade: 'shadow', sun: { month: 6, day: 21, minute: 600 } });
    run('view.edit', { viewId: v3.id, shade: 'none', sun: null });
    expect(now(v3.id)).not.toHaveProperty('shade');
    expect(now(v3.id)).not.toHaveProperty('sun');
    expect(run('view.edit', { viewId: v3.id, sun: 'left' })).toMatchObject({ ok: false });
    expect(run('view.edit', { viewId: el.id, sun: 'right' }).ok).toBe(true);
    expect(run('view.edit', { viewId: v3.id, sun: { month: 2, day: 30, minute: 0 } })).toMatchObject({ ok: false });
  });
  it('위치와 진북: 각도를 정리하고, 정한 것만 IFC로 나간다', () => {
    const { store, run } = setup();
    const ifc = () => exportExtrusionsIfc([], { projectName: 'x', fileName: 'x.ifc', site: store.query().all('site')[0] });
    expect(ifc()).toContain(".ELEMENT.,$,$,$,$,$)");
    expect(run('project.setLocation', { latitude: 35 })).toMatchObject({ ok: false });
    expect(run('project.setLocation', { latitude: 37.5665, longitude: 126.978, trueNorth: 350 }).ok).toBe(true);
    expect(store.query().all('site')[0]).toMatchObject({ latitude: 37.5665, longitude: 126.978, trueNorth: -10 });
    expect(ifc()).toContain('(37,33,59,400000),(126,58,40,800000)');
    expect(ifc()).toMatch(/IFCDIRECTION\(\(-0\.17364\d*,0\.98480\d*\)\)/);
    run('project.setLocation', { latitude: null, longitude: null, trueNorth: 180 });
    expect(store.query().all('site')[0]).not.toHaveProperty('latitude');
    expect(store.query().all('site')[0]!.trueNorth).toBe(180);
    expect(compoundAngle(-33.87)).toBe('(-33,-52,-12,0)');
  });
});
