import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { planDxf } from '../fixtures/planDxf';

// 파일 링크: DXF·DWG를 밑그림으로 — 스냅·선 선택, 자리·단위·도면층, 저장·복구

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const at = (page: Page, x: number, y: number, z = 0) =>
  page.evaluate(([x, y, z]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z] as const);
const click = async (page: Page, x: number, y: number, z = 0) => {
  const q = await at(page, x, y, z);
  await page.mouse.move(q.x - 2, q.y);
  await page.mouse.move(q.x, q.y);
  await page.mouse.click(q.x, q.y);
};
const link = async (page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), rb(page, 'link')]);
  await chooser.setFiles(file);
  await expect(page.getByTestId('link-edges')).toBeVisible({ timeout: 30_000 });
};
const dxf = (o?: Parameters<typeof planDxf>[0], name = '평면도.dxf') => ({ name, mimeType: 'application/dxf', buffer: Buffer.from(planDxf(o)) });
const links = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().underlays().map(({ id, fileId, levelId, kind, ...u }: any) => u));
const sketch = (page: Page) => page.evaluate(() => { const s = (window as any).__openbim.app.sketch.session.state; return JSON.parse(JSON.stringify({ loops: s.loops, opens: s.opens, chain: s.chain })); });
const look = (page: Page, x: number, y: number, z: number, h: number) => page.evaluate(([x, y, z, h]) => { const v = (window as any).__openbim.viewport; v.view.target.set(x, y, z); v.view.halfHeight = h; v.updateCamera(); }, [x, y, z, h] as const);
const r2 = (v: any): any => (Array.isArray(v) ? v.map(r2) : typeof v === 'number' ? Math.round(v * 100) / 100 || 0 : v);

test.beforeEach(async ({ page }) => {
  page.on('filechooser', () => {}); // 파일 창 가로채기를 처음부터 켜 둔다 (기다리기 시작할 때 켜면 단축키가 먼저 눌려 놓칠 때가 있다)
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.addInitScript(() => { delete (window as any).showOpenFilePicker; delete (window as any).showDirectoryPicker; }); // 파일 창을 시험이 받을 수 있는 방식으로
  await page.goto('/');
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('평면도에 DXF를 걸고 선 선택·스냅으로 따라 그린다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('browser-view-레벨 1').click();
  await link(page, dxf());
  expect(await links(page)).toEqual([{ name: '평면도.dxf', format: 'dxf', fileName: '평면도.dxf', unit: 1, base: [0, 0, 0], origin: [0, 0, 0], angle: 0, hiddenLayers: ['중심선'] }]);
  await expect(page.getByTestId('link-skipped')).toContainText('RAY 1');
  await expect(page.getByTestId('link-layer-중심선')).not.toBeChecked();
  await page.getByTestId('link-colored').check();
  await page.screenshot({ path: 'test-results/link-plan.png' });
  // 스케치: 선 선택으로 안쪽 벽선(호 포함)을 하나씩
  await look(page, 3000, 2000, 0, 3000);
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await rb(page, 'tool-pick');
  await click(page, 3500, 200);
  await click(page, 6545.58, 2000);
  await click(page, 3500, 3800);
  await click(page, 200, 1500);
  let s = await sketch(page);
  expect(s.opens).toEqual([]);
  expect(s.loops).toHaveLength(1);
  const loop = r2(s.loops[0]);
  expect(loop.map((p: number[]) => p.slice(0, 2))).toEqual(expect.arrayContaining([[200, 200], [5800, 200], [5800, 3800], [200, 3800]]));
  expect(loop.filter((p: number[]) => p[2]).map((p: number[]) => Math.abs(p[2]!))).toEqual([0.41]); // 호는 호로
  // 원은 한 번에 전체
  await click(page, 3000 + 300 * Math.cos(1), 2000 + 300 * Math.sin(1));
  s = await sketch(page);
  expect(s.loops).toHaveLength(2);
  // 꺼진 도면층은 안 잡힌다
  await click(page, 1500, 2000);
  expect((await sketch(page)).opens).toEqual([]);
  await page.screenshot({ path: 'test-results/link-pick.png' });
  // 선 그리기: 문짝 끝(1000, 1100)에 끝점 스냅, 호 중심(1000, 200)
  await rb(page, 'tool-line');
  const q = await at(page, 1000, 1100);
  await page.mouse.move(q.x + 40, q.y + 40);
  await page.mouse.move(q.x + 5, q.y + 4);
  await page.mouse.click(q.x + 5, q.y + 4);
  expect(r2((await sketch(page)).chain)).toEqual([[1000, 1100]]);
  await page.keyboard.press('Escape');
  await rb(page, 'finish');
  await expect(page.getByTestId('prop-ip-volume')).not.toContainText('—', { timeout: 60_000 });
  await rb(page, 'ip-finish');
  expect(await page.evaluate(() => (window as any).__openbim.app.inPlace)).toBeNull();
});

test('자리·단위·회전·도면층·숨기기, 이동 도구로 맞추기, 다시 로드, 지우기', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('browser-view-레벨 1').click();
  await link(page, dxf({ units: 0 }));
  await expect(page.getByTestId('toast')).toContainText('단위가 적혀 있지 않아');
  // 이동: 도면의 모서리(6000, 0)를 (0, 0)으로. 기준점도 끝점에 붙는다
  await look(page, 1000, 1000, 0, 5000);
  await page.getByTestId('link-move').click();
  await expect(page.getByTestId('status-hint')).toContainText('기준점');
  const p = await at(page, 6000, 0);
  await page.mouse.move(p.x + 20, p.y);
  await page.mouse.move(p.x + 4, p.y + 3);
  await page.mouse.click(p.x + 4, p.y + 3);
  const o = await at(page, 0, 0);
  await page.mouse.move(o.x + 60, o.y - 5);
  await page.screenshot({ path: 'test-results/link-move.png' });
  await page.mouse.move(o.x + 3, o.y - 3);
  await page.mouse.click(o.x + 3, o.y - 3);
  expect((await links(page))[0].origin).toEqual([-6000, 0, 0]);
  // 회전은 원점(도면 기준점) 둘레로 숫자
  await page.keyboard.press('r');
  await page.keyboard.press('o');
  await page.keyboard.press('Enter'); // 중심점 = 링크의 원점
  await page.keyboard.type('90');
  await page.keyboard.press('Enter');
  expect((await links(page))[0]).toMatchObject({ angle: 90, origin: [-6000, 0, 0] });
  await page.keyboard.press('Control+z');
  expect((await links(page))[0].angle).toBe(0);
  // 단위 m → 1000배
  await page.getByTestId('link-unit').selectOption('1000');
  expect((await links(page))[0].unit).toBe(1000);
  await page.keyboard.press('Control+z');
  // 도면층
  await page.getByTestId('link-layers-none').click();
  expect(await page.evaluate(() => (window as any).__openbim.app.under.bounds().isEmpty())).toBe(true);
  await page.getByTestId('link-layer-A-벽').check();
  expect((await links(page))[0].hiddenLayers).toEqual(['0', 'A-문', '글자', '중심선']);
  // 숨기기 → 탐색기에서 다시 고르기
  await page.getByTestId('link-show').uncheck();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('link-name')).toHaveCount(0);
  await page.getByTestId('browser-link-평면도.dxf').click();
  await page.getByTestId('link-show').check();
  // 다시 로드: 넓어진 도면, 자리·도면층은 그대로
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('link-reload').click()]);
  await chooser.setFiles(dxf({ units: 0, room: 8000 }, '평면도 v2.dxf'));
  await expect(page.getByTestId('toast')).toContainText('다시 로드');
  expect((await links(page))[0]).toMatchObject({ name: '평면도.dxf', fileName: '평면도 v2.dxf', origin: [-6000, 0, 0], hiddenLayers: ['0', 'A-문', '글자', '중심선'] });
  await expect.poll(() => page.evaluate(() => (window as any).__openbim.app.under.bounds().max.x)).toBeGreaterThan(1990);
  // 지우기
  await page.keyboard.press('Delete');
  expect(await links(page)).toEqual([]);
  await page.keyboard.press('Control+z');
  expect(await links(page)).toHaveLength(1);
});

test('세운 도면은 입면도와 3D 뷰에, 평면도에는 안 보인다. 입면에서 참조 평면을 도면 끝점에', async ({ page }) => {
  test.setTimeout(90_000);
  await link(page, dxf());
  await page.getByTestId('link-upright').check();
  await page.getByTestId('link-fit').click();
  await page.screenshot({ path: 'test-results/link-upright.png' });
  const shown = () => page.evaluate(() => !(window as any).__openbim.app.under.bounds().isEmpty());
  expect(await shown()).toBe(true);
  await page.getByTestId('browser-view-레벨 1').click();
  expect(await shown()).toBe(false);
  await page.getByTestId('browser-view-우측면도').click();
  expect(await shown()).toBe(false);
  await page.getByTestId('browser-view-정면도').click();
  expect(await shown()).toBe(true);
  await look(page, 3000, 0, 2000, 3500);
  await rb(page, 'refPlane');
  for (const [x, z] of [[0, 4000], [6000, 4000]] as const) {
    const q = await at(page, x, 0, z);
    await page.mouse.move(q.x + 20, q.y + 20);
    await page.mouse.move(q.x + 4, q.y + 4);
    await page.mouse.click(q.x + 4, q.y + 4);
  }
  await expect(page.getByTestId('num-input')).toBeVisible();
  await page.keyboard.press('Enter');
  const line = await page.evaluate(() => (window as any).__openbim.store.query().refPlanes()[0].line);
  expect(line.map((p: number[]) => [p[0], p[2]])).toEqual([[0, 4000], [6000, 4000]]);
  await page.screenshot({ path: 'test-results/link-elevation.png' });
});

test('실제 DWG, 저장했다 열기, 자동 저장 복구, 없는 파일', async ({ page, context }) => {
  test.setTimeout(120_000);
  await link(page, resolve('tests/fixtures/libredwg/example_2018.dwg'));
  await expect(page.getByTestId('link-edges')).toContainText('4,');
  await page.getByTestId('link-colored').check();
  await page.getByTestId('browser-view-레벨 1').click();
  await page.getByTestId('browser-link-example_2018.dwg').click();
  await page.getByTestId('link-fit').click();
  await page.screenshot({ path: 'test-results/link-dwg.png' });
  // 저장 → 새 탭에서 열기
  const saved = await page.evaluate(async () => {
    const o = (window as any).__openbim;
    let bytes: Uint8Array | null = null;
    o.app.files.save = async (name: string, _as: boolean, make: () => Promise<Uint8Array>) => ((bytes = await make()), name);
    await o.app.saveFile();
    return Array.from(bytes!);
  });
  expect(saved.length).toBeGreaterThan(50_000);
  const p2 = await context.newPage();
  await p2.goto('/');
  await p2.evaluate(async (b) => { const a = (window as any).__openbim.app; await a.openFile(async () => ({ name: 't.obm', bytes: new Uint8Array(b).buffer, handle: null })); await a.whenDrawn(30_000); }, saved);
  expect(await p2.evaluate(() => { const o = (window as any).__openbim; return o.app.underlayStatus(o.store.query().underlays()[0].id); })).toBe('ready');
  // 고치고 닫으면 복구가 파일 내용까지 되살린다
  await p2.getByTestId('browser-link-example_2018.dwg').click();
  await p2.getByTestId('link-x').fill('500');
  await p2.keyboard.press('Enter');
  await p2.evaluate(() => (window as any).__openbim.app.autosave.flush());
  await p2.close();
  const p3 = await context.newPage();
  await p3.goto('/');
  await p3.locator('[data-testid="recover-0"]').click();
  await expect(p3.getByTestId('browser-link-example_2018.dwg')).toBeVisible();
  await p3.evaluate(() => (window as any).__openbim.app.whenDrawn(30_000));
  expect(await p3.evaluate(() => { const o = (window as any).__openbim; const u = o.store.query().underlays()[0]; return [u.origin[0], o.app.underlayStatus(u.id)]; })).toEqual([500, 'ready']);
  // 내용이 없는 링크는 알려 준다
  await p3.evaluate(() => { const o = (window as any).__openbim; o.app.run({ command: 'underlay.create', args: { format: 'dwg', fileName: '없음.dwg', fileId: 'ab'.repeat(32), levelId: o.store.query().levels()[0].id } }); });
  await p3.getByTestId('browser-link-없음.dwg').click();
  await expect(p3.getByTestId('link-status')).toContainText('다시 로드');
  await expect(p3.getByTestId('browser-link-없음.dwg')).toContainText('⚠');
  await p3.close();
});
