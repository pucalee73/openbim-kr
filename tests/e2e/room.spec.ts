import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// 실: 방을 클릭해 만들기, 나눌 자리의 후보 받아들이기, 구분선 긋고 옮기기, 이름과 면적
const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
const press = async (page: Page, keys: string) => { for (const k of keys) await page.keyboard.press(k); };
const labels = (page: Page) => page.getByTestId('room-label').evaluateAll((l) => l.map((g) => [...g.querySelectorAll('text')].map((t) => t.textContent)));
const at = (page: Page, p: number[]) => app(page, (o, p) => { const s = o.viewport.toScreen(...p); const r = o.viewport.canvas.getBoundingClientRect(); return { x: s.x + r.left, y: s.y + r.top }; }, [...p, 0]);
const click = async (page: Page, p: number[]) => { const s = await at(page, p); await page.mouse.move(s.x, s.y); await page.mouse.click(s.x, s.y); };
const look = (page: Page, target: number[], half: number) => app(page, (o, a) => { const v = o.viewport; v.view.target.set(a[0][0], a[0][1], 0); v.view.halfHeight = a[1]; v.updateCamera(); }, [target, half]);
const drag = async (page: Page, a: number[], b: number[]) => {
  const [p, q] = [await at(page, a), await at(page, b)];
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(q.x, q.y, { steps: 6 });
  await page.mouse.up();
};

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

/** 안쪽 10 × 6 m 외벽 상자. 왼쪽 위는 막힌 침실, 나머지는 트인 거실과 주방. 현관 바닥만 석재 */
const house = (page: Page) => app(page, (o) => {
  const q = () => o.store.query();
  const run = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
  const levelId = q().levels()[0].id;
  const wall = (n: string, pts: number[][]) => run('wall.create', { levelId, typeId: q().all('type').find((t: any) => t.ifcClass === 'IfcWallType' && t.name.startsWith(n)).id, lines: pts.slice(1).map((b, i) => ({ a: pts[i], b })) }).elementIds;
  const outer = wall('외벽', [[-150, -150], [-150, 6150], [10150, 6150], [10150, -150], [-150, -150]]);
  const [side] = wall('내벽', [[4000, 6150], [4000, 2500], [-150, 2500]]);
  wall('칸막이', [[6500, -150], [6500, 2000]]);
  wall('칸막이', [[6500, 6150], [6500, 4200]]);
  const mat = (n: string) => q().materials().find((m: any) => m.name === n).id;
  const floor = (n: string, x0: number, y0: number, x1: number, y1: number) => run('floor.create', { levelId, typeId: run('floorType.create', { name: n, layers: [{ material: mat(n), thickness: 20, part: 'interior' }] }).typeId, profiles: [{ profile: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] }] });
  floor('일반석재', 0, 0, 1800, 2400);
  const wood = run('floorType.create', { name: '지정마루', layers: [{ material: mat('지정마루'), thickness: 20, part: 'interior' }] }).typeId;
  run('floor.create', { levelId, typeId: wood, profiles: [{ profile: [[1800, 0], [10000, 0], [10000, 6000], [0, 6000], [0, 2400], [1800, 2400]] }] });
  const door = q().families('door')[0];
  run('opening.place', { hostId: side, typeId: q().familyTypes(door.id)[0].id, at: [4000, 4000] });
  return { outer, side };
});

test('방을 클릭해 실을 만들고, 권하는 선으로 나누고, 벽을 옮기면 면적이 따라간다', async ({ page }) => {
  const { side } = await house(page);
  await press(page, 'rm');
  await expect(page.getByTestId('toast')).toContainText('평면도');
  await page.getByTestId('browser-view-레벨 1').click();
  await look(page, [5000, 3000], 4300);
  await page.getByTestId('rb-room').click();
  // 막힌 침실: 후보 없이 바로
  const p = await at(page, [2000, 4500]);
  await page.mouse.move(p.x, p.y);
  await expect(page.getByTestId('room-note')).toContainText('법정');
  await expect(page.getByTestId('room-candidate')).toHaveCount(0);
  await page.getByTestId('opt-room-name').fill('침실');
  await page.getByTestId('opt-room-name').press('Enter');
  await page.getByTestId('opt-room-habitable').check();
  await click(page, [2000, 4500]);
  await expect.poll(() => labels(page)).toEqual([['침실', '법정 15.15 m²']]);
  await click(page, [2000, 3500]);
  await expect(page.getByTestId('error-bar').or(page.getByTestId('toast'))).toContainText('이미');

  // 트인 자리: 재료가 다른 현관을 먼저 권한다
  const c = await at(page, [5200, 1200]);
  await page.mouse.move(c.x, c.y);
  await expect(page.locator('[data-testid=room-candidate][data-recommended]')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/room-candidates.png' });
  const line = await at(page, [1800, 1200]);
  await page.mouse.move(line.x, line.y);
  await expect(page.getByTestId('room-note')).toContainText('바닥 재료가 다름');
  await click(page, [1800, 1200]);
  await expect(page.getByTestId('room-line')).toHaveCount(1);
  await page.getByTestId('opt-room-name').fill('현관');
  await page.getByTestId('opt-room-name').press('Enter');
  await click(page, [900, 1200]);
  // 숫자 키로도 받아들인다: 칸막이 끝과 끝 사이
  await page.mouse.move(c.x, c.y);
  const neck = await app(page, (o) => o.app.op.candidates().find((x: any) => x.reasons.includes('neck')).no);
  await page.keyboard.press(String(neck));
  await expect(page.getByTestId('room-line')).toHaveCount(2);
  await page.getByTestId('opt-room-name').fill('거실');
  await page.getByTestId('opt-room-name').press('Enter');
  await click(page, [5200, 1200]);
  await page.getByTestId('opt-room-name').fill('주방 및 식당');
  await page.getByTestId('opt-room-name').press('Enter');
  await click(page, [8500, 3000]);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await labels(page)).map((l) => l[0])).toEqual(['거실', '주방 및 식당', '침실', '현관']);
  await page.screenshot({ path: 'test-results/room-plan.png' });
  // 네 실의 법정 면적을 더하면 외벽 구조 중심선 안 전체 (10.3 × 6.3)
  const sum = await app(page, (o) => o.store.query().all('room').reduce((n: number, r: any) => { const t = [...document.querySelectorAll(`[data-room="${r.id}"] text`)].at(-1)!.textContent!; return n + Number(t.replace(/[^\d.]/g, '').replace(/\.$/, '')); }, 0));
  expect(Math.abs(sum - 10.3 * 6.3)).toBeLessThan(0.03);

  await app(page, (o, id) => o.executor.execute({ command: 'elements.move', args: { ids: [id], delta: [1000, 0] } }), side);
  await expect.poll(async () => (await labels(page)).find((l) => l[0] === '침실')![1]).toBe('법정 18.80 m²');
});

test('구분선을 긋고, 고르고, 끌어 옮기고, 이름을 바꾸고, 지운다', async ({ page }) => {
  await house(page);
  await page.getByTestId('browser-view-레벨 1').click();
  await look(page, [5000, 3000], 4300);
  await press(page, 'rm');
  await page.getByTestId('room-mode-line').click();
  await click(page, [8000, 20]);
  await click(page, [8030, 5980]);
  await expect(page.getByTestId('room-line')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await click(page, [9000, 3000]);
  await page.keyboard.press('Escape');
  await expect.poll(() => labels(page)).toEqual([['실', '법정 13.55 m²']]);
  // 선을 밀면 두 끝이 벽에 닿은 채로 간다
  await drag(page, [8000, 1500], [7000, 1700]);
  await expect.poll(async () => (await labels(page))[0]![1]).toMatch(/법정 19\.[89]/);
  await expect(page.getByTestId('prop-room-line-held')).toContainText('2개 가운데 2개');
  await page.screenshot({ path: 'test-results/room-line.png' });
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('room-line')).toHaveCount(0);
  await page.keyboard.press('Control+z');

  await page.getByTestId('room-label').locator('text').first().click({ force: true });
  await expect(page.getByTestId('prop-room-net')).toContainText('m²');
  await page.getByTestId('prop-room-use').selectOption('stair');
  await page.getByTestId('prop-room-number').fill('201');
  await page.getByTestId('prop-room-number').press('Enter');
  await expect.poll(async () => (await labels(page))[0]![0]).toBe('201 실');
  await page.screenshot({ path: 'test-results/room-props.png' });
  await page.getByTestId('room-label').locator('text').first().dblclick({ force: true });
  await page.keyboard.type('계단실');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await labels(page))[0]![0]).toBe('201 계단실');
  // DXF에도 이름표와 구분선이 나간다
  await page.getByTestId('rb-export').click();
  await page.getByTestId('export-format').selectOption('dxf2010');
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-save').click()]);
  const dxf = readFileSync((await file.path())!, 'utf8');
  for (const x of ['201 계단실', '법정 19.85 m²', '실구분선']) expect(dxf).toContain(x);
  await page.keyboard.press('Escape');
  await page.getByTestId('room-label').locator('text').first().click({ force: true });
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('room-label')).toHaveCount(0);
  await page.getByTestId('browser-view-3D 뷰').click();
  await expect(page.getByTestId('room-line')).toHaveCount(0);
});

test('이 층 실 나누기: 규칙으로 바로 나누거나 클로드에게 부탁한다', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await house(page);
  await page.getByTestId('browser-view-레벨 1').click();
  await look(page, [5000, 3000], 4300);
  await page.getByTestId('rb-room').click();
  await page.getByTestId('room-split').click();
  await expect(page.getByTestId('split-dialog')).toContainText('레벨 1 실 나누기');
  await expect(page.getByTestId('split-off')).toContainText('클로드를 연결하면 AI의 도움을 받아');
  await page.screenshot({ path: 'test-results/split-dialog.png' });
  await page.getByTestId('split-connect').click();
  await expect(page.getByTestId('link-dialog')).toBeVisible();
  await page.getByTestId('link-close').click();

  await page.getByTestId('room-split').click();
  await page.getByTestId('split-rule').click();
  await expect(page.getByTestId('split-dialog')).toBeHidden();
  await expect(page.getByTestId('room-proposal')).toHaveCount(2);
  await expect(page.getByTestId('proposal-by').first()).toHaveText('레벨 1 · 프로그램');
  await expect(page.getByTestId('proposal-title').first()).toHaveText('재료가 달라지는 곳에서 나누기');
  await expect(page.getByTestId('proposal').first().getByTestId('proposal-option')).toHaveCount(3);
  await page.screenshot({ path: 'test-results/split-rule.png' });
  await page.getByTestId('proposal-accept-all').click();
  await expect(page.getByTestId('room-label')).toHaveCount(3);
  // 모두 실이 되었으면 새로 나눌 자리가 없다
  await press(page, 'rm');
  await page.getByTestId('room-split').click();
  await page.getByTestId('split-rule').click();
  await expect(page.getByTestId('toast')).toContainText('새로 나눌 자리가 없');
});

test('층별 면적표: 넣고 빼기, 실 없는 자리로 가기, 복사', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByTestId('browser-areas').click();
  await expect(page.getByTestId('area-empty')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('area-dialog')).toBeHidden();
  await house(page);
  await page.getByTestId('browser-view-레벨 1').click();
  await look(page, [5000, 3000], 5000);
  // 첫 자리에만 승강로를 만든다
  const made = await app(page, (o) => {
    const q = o.store.query();
    return o.executor.execute({ command: 'room.create', args: { levelId: q.levels()[0].id, at: [1000, 5000], name: '승강로', use: 'elevator' } }).ok;
  });
  expect(made).toBe(true);
  await press(page, 'rm');
  await page.getByTestId('room-areas').click();
  await expect(page.getByTestId('area-row')).toHaveCount(1);
  await expect(page.getByTestId('area-row')).toContainText('장애인용인지 정하세요');
  await expect(page.getByTestId('area-checks')).toHaveText(`확인할 것 ${1 + (await page.getByTestId('area-unassigned').count())}개`);
  const total = page.getByTestId('area-total');
  await expect(total).not.toHaveText('0.00 m²');
  await page.screenshot({ path: 'test-results/area-table.png' });
  await page.getByTestId('area-row').locator('select').selectOption('out');
  await expect(total).toHaveText('0.00 m²');
  await expect(page.getByTestId('area-row')).toContainText('직접 정함');
  await page.getByTestId('area-copy').click();
  await expect(page.getByTestId('area-info')).toHaveText(/복사했습니다/);
  expect((await page.evaluate(() => navigator.clipboard.readText())).split('\n')[1]).toContain('승강로');
  // 실 없는 자리를 누르면 [실] 도구가 켜진다
  await page.getByTestId('area-go-place').first().click();
  await expect(page.getByTestId('area-dialog')).toBeHidden();
  await expect(page.getByTestId('room-mode-room')).toBeVisible();
  await page.keyboard.press('Escape');
  // 실 이름을 누르면 그 실을 고른다
  await page.getByTestId('browser-areas').click();
  await page.locator('[data-testid^="area-go-"]').first().click();
  await expect(page.getByTestId('prop-room-count')).toHaveValue('out');
  await page.screenshot({ path: 'test-results/area-props.png' });
  await page.getByTestId('prop-room-count').selectOption('');
  await expect(page.getByTestId('prop-room-why')).toContainText('장애인용인지');
});
