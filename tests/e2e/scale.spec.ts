import { expect, test, type Page } from '@playwright/test';
import { planDxf } from '../fixtures/planDxf';

// 스케일(RE): 3D 요소 · 인플레이스 형상 · 스케치 선 · 링크, 그리고 링크의 복사와 회전 복사 (결정사항 2026-12-30 (6))

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const type = async (page: Page, ...texts: string[]) => {
  for (const x of texts) {
    await page.keyboard.type(x);
    await page.keyboard.press('Enter');
  }
};
const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
const move = async (page: Page, x: number, y: number, z = 0) => {
  const q = await app(page, (o, [x, y, z]) => { const v = o.viewport; const r = v.canvas.getBoundingClientRect(); const q = v.toScreen(x, y, z); return { x: r.left + q.x, y: r.top + q.y }; }, [x, y, z]);
  await page.mouse.move(q.x - 2, q.y);
  await page.mouse.move(q.x, q.y);
  return q;
};
const click = async (page: Page, x: number, y: number, z = 0) => {
  const q = await move(page, x, y, z);
  await page.mouse.click(q.x, q.y);
};
const TOP = Math.PI / 2 - 1e-4;
const look = (page: Page, phi: number, half = 4000) =>
  app(page, (o, [phi, half]) => {
    const v = o.viewport;
    v.view.theta = -Math.PI / 2;
    v.view.phi = phi;
    v.view.halfHeight = half;
    v.view.target.set(1000, 500, 0);
    v.updateCamera();
    o.app.sketch?.redraw();
  }, [phi, half]);
const first = (page: Page) => app(page, (o) => { const e = o.store.query().all('element')[0]; return { outer: e.recipe.profile?.outer, height: e.params.height, offset: e.params.baseOffset ?? 0 }; });
const sort = (l: number[][]) => [...l].sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
const box = (w: number, d: number, x = 0, y = 0) => sort([[x, y], [x + w, y], [x + w, y + d], [x, y + d]]);

test.beforeEach(async ({ page }) => {
  page.on('filechooser', () => {});
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.addInitScript(() => { delete (window as any).showOpenFilePicker; delete (window as any).showDirectoryPicker; });
  await page.goto('/');
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('3D 요소: 배율 숫자, 기준 길이로, 꼭짓점의 높이를 제자리로', async ({ page }) => {
  await app(page, (o) => { const r = o.app.run({ command: 'extrusion.create', args: { levelId: o.store.query().levels()[0].id, profile: [[0, 0], [2000, 0], [2000, 1000], [0, 1000]], height: 1000 } }); o.app.select(r.result.elementId); });
  await look(page, TOP);
  // 단축키 → 가운데 → 배율. 밑면이 제자리
  await page.keyboard.type('RE');
  await expect(page.getByTestId('guide')).toContainText('스케일 1/3');
  await type(page, '2');
  await expect(page.getByTestId('toast')).toContainText('기준점을 먼저');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('guide')).toContainText('스케일 2/3');
  await type(page, '1');
  await expect(page.getByTestId('toast')).toContainText('배율이 1');
  await type(page, '1.5');
  let e = await first(page);
  expect(sort(e.outer)).toEqual(box(3000, 1500, -500, -250));
  expect([e.height, e.offset]).toEqual([1500, 0]);
  await page.keyboard.press('Control+z');
  // 꼭짓점 (0,0)에서 기준 길이 2000 → 마우스로 3000
  await rb(page, 'op-scale');
  await click(page, 0, 0);
  await click(page, 2000, 0);
  await expect(page.getByTestId('guide')).toContainText('스케일 3/3');
  await app(page, (o) => { if (o.app.ortho) o.app.ortho = false; });
  await move(page, 3000, 0);
  await expect(page.locator('.lbl', { hasText: '배 ·' })).toBeVisible();
  await page.screenshot({ path: 'test-results/scale.png' });
  // 숫자는 새 길이
  await type(page, '2500');
  e = await first(page);
  expect(sort(e.outer)).toEqual(box(2500, 1250));
  expect([e.height, e.offset]).toEqual([1250, 0]);
  await page.keyboard.press('Control+z');
  // 비스듬한 3D에서 윗면 꼭짓점을 찍으면 윗면이 제자리
  await look(page, 0.6);
  await rb(page, 'op-scale');
  await click(page, 0, 0, 1000);
  await type(page, '0.5');
  e = await first(page);
  expect(sort(e.outer)).toEqual(box(1000, 500));
  expect([e.height, e.offset]).toEqual([500, 500]);
});

test('벽은 까닭을 알리고 그대로 둔다', async ({ page }) => {
  await app(page, (o) => { const r = o.app.run({ command: 'wall.create', args: { levelId: o.store.query().levels()[0].id, typeId: o.store.query().all('type').find((t: any) => t.ifcClass === 'IfcWallType').id, lines: [{ a: [0, 0], b: [4000, 0] }] } }); o.app.select(r.result.elementIds[0]); });
  await rb(page, 'op-scale');
  await expect(page.getByTestId('toast')).toContainText('유형에서');
  expect(await app(page, (o) => o.app.op)).toBeNull();
});

test('인플레이스 형상과 스케치 선', async ({ page }) => {
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await type(page, '0,0', '2000,1000');
  await look(page, TOP);
  await page.keyboard.press('Escape');
  await move(page, 1000, 0);
  await page.keyboard.press('Tab');
  await click(page, 1000, 0);
  await rb(page, 'sk-op-scale');
  await click(page, 0, 0);
  await type(page, '0.5');
  expect(sort(await app(page, (o) => o.app.sketch.session.state.loops[0].map((v: any) => [v[0], v[1]])))).toEqual(box(1000, 500));
  await rb(page, 'finish');
  const form = () => app(page, (o) => { const f = o.app.inPlace.forms[0]; return { outer: f.profile.outer, h: f.end - f.start, start: f.start }; });
  const before = await form();
  await app(page, (o) => { const ip = o.app.inPlace; ip.select(ip.forms[0].id); o.app.refresh(); });
  await rb(page, 'ip-op-scale');
  await type(page, '0,0', '3');
  const f = await form();
  expect(sort(f.outer)).toEqual(box(3000, 1500));
  expect(f).toMatchObject({ h: before.h * 3, start: before.start });
  await page.keyboard.press('Control+z');
  expect(await form()).toEqual(before);
});

test('링크: 복사, 여러 번 복사, 회전 복사, 스케일. 고정한 것도 복사된다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('browser-view-레벨 1').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), rb(page, 'link')]);
  await chooser.setFiles({ name: '평면도.dxf', mimeType: 'application/dxf', buffer: Buffer.from(planDxf()) });
  await expect(page.getByTestId('link-edges')).toBeVisible({ timeout: 30_000 });
  const links = () => app(page, (o) => o.store.query().underlays().map((u: any) => ({ origin: u.origin, angle: u.angle, unit: u.unit, pinned: !!u.pinned })));
  await look(page, TOP, 12000);
  await page.keyboard.type('PN');
  expect((await links())[0]!.pinned).toBe(true);
  // 고정한 링크: 이동은 막히고 복사는 된다
  await expect(page.getByTestId('rb-op-move')).toBeDisabled();
  await page.getByTestId('link-copy').click();
  await page.getByTestId('opt-multiple').check();
  await click(page, 0, 0);
  await move(page, 7000, 0);
  await page.screenshot({ path: 'test-results/link-copy.png' });
  await type(page, '@8000,0');
  await type(page, '@0,6000');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  let all = await links();
  expect(all).toHaveLength(3);
  expect(all.slice(1).map((u: any) => u.pinned)).toEqual([false, false]);
  expect(all[0]!.origin).toEqual([0, 0, 0]);
  await expect.poll(() => app(page, (o) => o.app.under.busy)).toBe(false);
  // 미리보기로 만든 것이 화면에 남지 않는다
  expect(await app(page, (o) => [...o.app.under.items.values()].filter((i: any) => i.ghost).length)).toBe(0);
  // 회전 복사: 새 것이 골라진다
  await app(page, (o) => o.app.selectUnderlay(o.store.query().underlays()[1].id));
  await rb(page, 'op-rotate');
  await page.getByTestId('opt-rotate-copy').check();
  await type(page, '0,0', '90');
  expect(await links()).toHaveLength(4);
  const picked = () => app(page, (o) => { const u = o.store.query().get(o.app.underSel, 'underlay'); return { origin: u.origin, angle: u.angle, unit: u.unit }; });
  const turned = await picked();
  expect(turned.angle).toBe(90);
  // 스케일: 단위와 자리가 함께
  await rb(page, 'op-scale');
  await type(page, '0,0', '2');
  expect(await picked()).toEqual({ angle: 90, unit: 2, origin: [turned.origin[0] * 2, turned.origin[1] * 2, 0] });
});

test('화면에서 링크의 선을 클릭해 고르고, 고정한 것이면 자물쇠로 알린다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('browser-view-레벨 1').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), rb(page, 'link')]);
  await chooser.setFiles({ name: '평면도.dxf', mimeType: 'application/dxf', buffer: Buffer.from(planDxf()) });
  await expect(page.getByTestId('link-edges')).toBeVisible({ timeout: 30_000 });
  await look(page, TOP, 6000);
  const sel = () => app(page, (o) => !!o.app.underSel);
  const lock = page.getByTestId('link-lock');
  const pinned = () => app(page, (o) => !!o.store.query().underlays()[0].pinned);
  await click(page, 1000, -3000); // 빈 곳
  expect(await sel()).toBe(false);
  await click(page, 3500, 200);
  expect(await sel()).toBe(true);
  await expect(lock).toHaveCount(0);
  await page.keyboard.type('PN');
  await expect(lock).toBeVisible();
  await click(page, 1000, -3000);
  await expect(lock).toHaveCount(0);
  // 고정한 것을 클릭: 알림과 자물쇠. 같은 자리를 또 눌러도 풀리지 않는다
  await click(page, 3500, 200);
  await expect(page.getByTestId('toast')).toContainText('고정된 링크');
  await expect(lock).toBeVisible();
  await page.screenshot({ path: 'test-results/link-lock.png' });
  await click(page, 3500, 200);
  expect(await pinned()).toBe(true);
  await lock.click();
  expect(await pinned()).toBe(false);
  await expect(lock).toHaveCount(0);
  expect(await sel()).toBe(true);
  // 선 위에서 끌면 박스 선택이지 링크 고르기가 아니다
  await click(page, 1000, -3000);
  await move(page, 3500, 200);
  await page.mouse.down();
  await move(page, 5000, 1500);
  await page.mouse.up();
  expect(await sel()).toBe(false);
  // 요소가 있는 자리에서는 요소가 먼저
  await app(page, (o) => void o.app.run({ command: 'extrusion.create', args: { levelId: o.store.query().levels()[0].id, profile: [[3000, -200], [4000, -200], [4000, 600], [3000, 600]], height: 1000 } }));
  await click(page, 3500, 200);
  expect(await sel()).toBe(false);
  expect(await app(page, (o) => o.app.selection.length)).toBe(1);
});
