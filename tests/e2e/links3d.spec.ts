import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { rhinoModel } from '../fixtures/rhinoModel';

// 3D 파일 링크: 3DM·IFC·STEP — 선 선택, 면을 작업면으로

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const at = (page: Page, x: number, y: number, z = 0) =>
  page.evaluate(([x, y, z]) => {
    const { viewport: v } = (window as any).__openbim;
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
  await expect(page.getByTestId('link-edges')).toBeVisible({ timeout: 60_000 });
};
const sketch = (page: Page) => page.evaluate(() => { const s = (window as any).__openbim.app.sketch.session.state; return JSON.parse(JSON.stringify({ loops: s.loops, opens: s.opens })); });
const look = (page: Page, theta: number, phi: number) => page.evaluate(([t, p]) => { const v = (window as any).__openbim.viewport; v.view.theta = t; v.view.phi = p; v.fit(); }, [theta, phi] as const);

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

test('라이노 3DM(m 단위): 평면도에서 폴리선·원을 따온다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('browser-view-레벨 1').click();
  await link(page, { name: '매스.3dm', mimeType: 'model/vnd.3dm', buffer: Buffer.from(await rhinoModel()) });
  await expect(page.getByTestId('link-scale')).toHaveValue('1000.00');
  await expect(page.getByTestId('link-layer-숨은 층')).not.toBeChecked();
  await page.screenshot({ path: 'test-results/link3d-3dm.png' });
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await rb(page, 'tool-pick');
  for (const [x, y] of [[3000, 0], [4000, 1000], [3000, 3000], [0, 1000]] as const) await click(page, x, y);
  await click(page, 2000 + 500 * Math.cos(1), 1500 + 500 * Math.sin(1));
  const s = await sketch(page);
  expect(s.opens).toEqual([]);
  expect(s.loops).toHaveLength(2);
  expect(s.loops[0].map((p: number[]) => p.slice(0, 2))).toEqual(expect.arrayContaining([[0, 0], [4000, 0], [4000, 3000], [0, 3000]]));
});

test('STEP: 윗면을 작업면으로 골라 그 위에 그리고, 보이는 모서리를 따온다', async ({ page }) => {
  test.setTimeout(120_000);
  await link(page, resolve('tests/fixtures/links3d/box-cylinder.step'));
  await look(page, -Math.PI / 4, 0.7);
  await rb(page, 'inPlace');
  await rb(page, 'ip-plane');
  const p = await at(page, 700, 1200, 300);
  await page.mouse.move(p.x, p.y);
  await page.screenshot({ path: 'test-results/link3d-step.png' });
  await page.mouse.click(p.x, p.y);
  await expect(page.getByTestId('prop-ip-plane')).toContainText('수평면');
  await rb(page, 'ip-solid');
  await rb(page, 'tool-pick');
  await click(page, 1000, 1000, 300);
  await click(page, 500, 2000, 300);
  const s = await sketch(page);
  expect(s.opens).toHaveLength(1);
  expect(s.opens[0].map((q: number[]) => q.slice(0, 2))).toEqual(expect.arrayContaining([[1000, 0], [1000, 2000], [0, 2000]]));
  expect(await page.evaluate(() => (window as any).__openbim.app.sketch.z)).toBeCloseTo(300, 1);
});

test('IFC: 클래스별 도면층, 단면도에서 잘리고 다른 레벨에서 걸어도 원점 높이 그대로', async ({ page }) => {
  test.setTimeout(90_000);
  await page.evaluate(() => { const { app } = (window as any).__openbim; const r = app.run({ command: 'level.create', args: { elevation: 3000, name: '2층' } }); app.setActiveLevel(r.result.levelId); });
  await link(page, resolve('tests/fixtures/links3d/sample.ifc'));
  await expect(page.getByTestId('link-layers')).toContainText('일반 모델 (IfcBuildingElementProxy)');
  const z = await page.evaluate(() => { const b = (window as any).__openbim.app.under.bounds(); return [b.min.z, b.max.z]; });
  expect(z[0]).toBeCloseTo(0, 1);
  expect(z[1]).toBeCloseTo(5750, 1);
  await page.screenshot({ path: 'test-results/link3d-ifc.png' });
  await page.getByTestId('browser-view-정면도').click();
  await page.screenshot({ path: 'test-results/link3d-ifc-front.png' });
});
