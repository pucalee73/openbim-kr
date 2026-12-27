import { expect, test, type Page } from '@playwright/test';

// 리본 [선택]: 도구 끝내기 → 선택 해제. 요소 위에서 끌어도 박스 선택 (콜리, 2026-12-28)
const app = <T>(page: Page, f: (o: any) => T): Promise<T> => page.evaluate((src) => new Function('o', `return (${src})(o)`)((window as any).__openbim), f.toString()) as Promise<T>;
const at = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => { const v = (window as any).__openbim.viewport; const r = v.canvas.getBoundingClientRect(); const q = v.toScreen(x, y, 0); return [q.x + r.left, q.y + r.top] as [number, number]; }, [x, y] as const);
const kinds = (page: Page) => app(page, (o) => o.app.selection.map((id: string) => o.store.query().get(id, 'element').recipe.kind).sort());

test('선택 단추와 끌어서 고르기', async ({ page }) => {
  await page.goto('/');
  await app(page, (o) => {
    const q = o.store.query();
    const levelId = q.levels()[0].id;
    const run = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); };
    run('floor.create', { levelId, typeId: q.all('type').find((x: any) => x.ifcClass === 'IfcSlabType').id, profiles: [{ profile: [[0, 0], [9000, 0], [9000, 6000], [0, 6000]] }] });
    for (const x of [2000, 4000]) run('wall.create', { levelId, typeId: q.all('type').find((t: any) => t.name.startsWith('칸막이')).id, height: 2400, lines: [{ a: [x, 2000], b: [x, 4000] }] });
  });
  await page.getByTestId('browser-view-레벨 1').click();
  for (const k of 'zf') await page.keyboard.press(k);
  const btn = page.getByTestId('rb-select');
  await expect(btn).toHaveClass(/on/);
  // 도구를 켜면 꺼지고, 누르면 도구가 끝난다
  await page.getByTestId('rb-component').click();
  await expect(btn).not.toHaveClass(/on/);
  await btn.click();
  await expect(btn).toHaveClass(/on/);
  expect(await app(page, (o) => o.app.op)).toBeNull();
  const drag = async (a: [number, number], b: [number, number]) => {
    await page.mouse.move(...(await at(page, ...a)));
    await page.mouse.down();
    await page.mouse.move(...(await at(page, ...b)), { steps: 4 });
    if (a[0] < b[0]) await expect(page.getByTestId('select-box')).toBeVisible();
    await page.mouse.up();
  };
  // 바닥 위에서 시작: 다 들어온 벽 둘만
  await drag([1000, 1000], [5000, 5000]);
  expect(await kinds(page)).toEqual(['wall', 'wall']);
  // 오른쪽 → 왼쪽: 걸친 바닥까지. Ctrl을 누르고 끌면 더한다
  await drag([3000, 5000], [1000, 1000]);
  expect(await kinds(page)).toEqual(['wall']);
  await page.keyboard.down('Control');
  await drag([3000, 1000], [5000, 5000]);
  await page.keyboard.up('Control');
  expect(await kinds(page)).toEqual(['wall', 'wall']);
  // 끌지 않고 누르면 그 요소 하나, [선택]을 다시 누르면 해제
  await page.mouse.click(...(await at(page, 7000, 3000)));
  expect(await kinds(page)).toEqual(['floor']);
  await btn.click();
  expect(await kinds(page)).toEqual([]);
  await page.screenshot({ path: 'test-results/select.png' });
});
