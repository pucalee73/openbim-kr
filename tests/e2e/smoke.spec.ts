import { expect, test } from '@playwright/test';

test('첫 화면: 캔버스가 뜨고 콘솔 오류가 없다', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/');
  await expect(page.getByTestId('app-title')).toHaveText('OpenBIM-KR');
  await expect(page.getByTestId('status-units')).toHaveText('mm · 0.01');
  const canvas = page.locator('[data-testid="viewport"] > canvas');
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  expect(box.width).toBeGreaterThan(300);
  expect(errors).toEqual([]);
});

test('휠 줌과 휠 드래그 팬', async ({ page }) => {
  await page.goto('/');
  const canvas = page.locator('[data-testid="viewport"] > canvas');
  const box = (await canvas.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const view = () =>
    page.evaluate(() => {
      const v = (window as any).__openbim.viewport.view;
      return { h: v.halfHeight, x: v.target.x, y: v.target.y, z: v.target.z };
    });

  const before = await view();
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -300);
  const zoomed = await view();
  expect(zoomed.h).toBeLessThan(before.h);

  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(cx + 120, cy + 40, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  const panned = await view();
  expect(Math.hypot(panned.x - zoomed.x, panned.y - zoomed.y, panned.z - zoomed.z)).toBeGreaterThan(1);
});
