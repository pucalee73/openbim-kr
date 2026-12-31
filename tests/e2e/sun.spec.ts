// 태양빛과 그림자 (결정사항 2026-12-31 (3))
import { expect, test, type Page } from '@playwright/test';

async function scene(page: Page) {
  await page.goto('/');
  return page.evaluate(() => {
    const o = (window as any).__openbim;
    const go = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const levelId = o.store.query().levels()[0].id;
    // 기둥 하나: 춘분 14:30이면 그림자가 북동쪽으로 높이와 비슷한 길이로 떨어진다
    const post = go('extrusion.create', { levelId, profile: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]], height: 3000 }).elementId as string;
    o.app.setSelection([]);
    o.app.setGrid({ ...o.app.grid, on3d: false, on2d: false });
    const v = o.viewport;
    v.setAxesVisible(false);
    v.view.target.set(1000, 1500, 0); v.view.halfHeight = 5000; v.updateCamera();
    return { post, levelId: levelId as string };
  });
}
/** 모델의 그 점이 보이는 자리의 밝기 (0~255) */
const light = (page: Page, x: number, y: number, z: number) =>
  page.evaluate(([x, y, z]) => {
    const v = (window as any).__openbim.viewport;
    v.renderer.render(v.scene, v.camera);
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const p = v.toScreen(x, y, z);
    const k = v.canvas.width / v.width;
    c.getContext('2d')!.drawImage(v.canvas, Math.round(p.x * k), Math.round(p.y * k), 1, 1, 0, 0, 1, 1);
    return c.getContext('2d')!.getImageData(0, 0, 1, 1).data[1]!;
  }, [x, y, z] as const);
const view = (page: Page) => page.evaluate(() => { const v = (window as any).__openbim.app.activeView(); return { shade: v.shade ?? null, sun: v.sun ?? null }; });
/** 기둥의 남서쪽 해: 그림자가 지나는 땅 (북동쪽) */
const NE = [2100, 2300, 0] as const;
const SW = [-1200, -1500, 0] as const;

test('SH로 켜고 끈다. 땅과 면에 그림자가 지고, 비치는 재료는 그림자가 없고, 해를 옮기면 따라간다', async ({ page }) => {
  const { post } = await scene(page);
  expect(await light(page, ...NE)).toBe(255);
  await page.keyboard.press('s');
  await page.keyboard.press('h');
  await expect(page.getByTestId('view-sun')).toHaveClass(/ on$/);
  expect(await view(page)).toEqual({ shade: 'shadow', sun: null });
  expect(await light(page, ...NE)).toBeLessThan(215);
  expect(await light(page, ...SW)).toBe(255);
  // 해가 드는 앞면은 등진 옆면보다 밝다
  expect((await light(page, 500, 0, 1500)) - (await light(page, 1000, 500, 1500))).toBeGreaterThan(20);
  // 유리로 바꾸면 그림자가 없다
  await page.evaluate((id) => {
    const o = (window as any).__openbim;
    const { materialId } = o.app.run({ command: 'material.create', args: { name: '시험 유리', cutWeight: 0.1, color: '#88bbcc', transparency: 70 } }).result;
    o.app.run({ command: 'elements.setMaterial', args: { ids: [id], materialId } });
  }, post);
  await expect.poll(() => light(page, ...NE)).toBe(255);
  await page.keyboard.press('Control+z');
  await expect.poll(() => light(page, ...NE)).toBeLessThan(215);
  // 진북을 180° 돌리면 해가 도면의 위쪽에서 비친다
  await page.getByTestId('view-sun-more').click();
  await page.getByTestId('sun-north').fill('180');
  await page.getByTestId('sun-north').press('Enter');
  await expect.poll(() => light(page, ...NE)).toBe(255);
  expect(await light(page, ...SW)).toBeLessThan(215);
  // 명암만
  await page.getByTestId('sun-shade-sun').click();
  await expect.poll(() => light(page, ...SW)).toBe(255);
  await page.getByTestId('view-sun').click();
  expect(await view(page)).toEqual({ shade: null, sun: null });
});

test('날짜와 시각: 끄는 동안 미리 보고, 놓으면 한 번에 저장한다. 열어 둔 동안 태양 길이 보인다', async ({ page }) => {
  await scene(page);
  await page.getByTestId('view-sun').click();
  await page.getByTestId('view-sun-more').click();
  const path = () => page.evaluate(() => (window as any).__openbim.viewport.scene.getObjectByName('sunPath').visible as boolean);
  expect(await path()).toBe(true);
  await expect(page.getByTestId('sun-info')).toContainText('고도 44.8°');
  await page.getByTestId('sun-day').fill('12/22');
  await page.getByTestId('sun-day').press('Enter');
  expect(await view(page)).toEqual({ shade: 'shadow', sun: { month: 12, day: 22, minute: 870 } });
  // 끄는 동안
  await page.getByTestId('sun-time-slide').evaluate((el: HTMLInputElement) => { el.value = '720'; el.dispatchEvent(new Event('input')); });
  await expect(page.getByTestId('sun-time')).toHaveValue('12:00');
  expect((await view(page)).sun).toMatchObject({ minute: 870 });
  const dir = () => page.evaluate(() => (window as any).__openbim.viewport.lightState.sun.dir as number[]);
  expect(Math.abs((await dir())[0]!)).toBeLessThan(0.15); // 정오에는 거의 남쪽
  await page.getByTestId('sun-time-slide').evaluate((el: HTMLInputElement) => el.dispatchEvent(new Event('change')));
  expect((await view(page)).sun).toMatchObject({ minute: 720 });
  await page.keyboard.press('Control+z');
  expect((await view(page)).sun).toMatchObject({ minute: 870 });
  // 해가 진 시각에는 그림자가 없다
  await page.getByTestId('sun-time').fill('20:00');
  await page.getByTestId('sun-time').press('Enter');
  await expect(page.getByTestId('sun-info')).toContainText('해가 진 시각');
  expect(await page.evaluate(() => (window as any).__openbim.viewport.lightState.shadow)).toBe(false);
  // 지역
  await page.getByTestId('sun-place').selectOption('jeju');
  await expect(page.getByTestId('sun-lat')).toHaveValue('33.5');
  await page.getByTestId('sun-day').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sun-pop')).toBeHidden();
  expect(await path()).toBe(false);
});

test('입면도는 왼쪽 위 45°의 빛: 그림자의 길이가 튀어나온 깊이와 같다. 단면 상자가 잘라 낸 것은 그림자가 없다', async ({ page }) => {
  await scene(page);
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    const levelId = o.store.query().levels()[0].id;
    // 기둥 뒤 1 m에 벽 하나
    o.app.run({ command: 'extrusion.create', args: { levelId, profile: [[-3000, 2000], [5000, 2000], [5000, 2300], [-3000, 2300]], height: 4000 } });
    o.app.setSelection([]);
  });
  await page.getByTestId('browser-view-정면도').click();
  await page.keyboard.press('s');
  await page.keyboard.press('h');
  await page.getByTestId('view-sun-more').click();
  await expect(page.getByTestId('sun-light-left')).toHaveClass(/ on$/);
  await page.getByTestId('view-sun-more').click();
  // 기둥의 앞면(y=0)에서 벽(y=2000)까지 2 m: 그림자는 오른쪽 아래로 2 m까지
  const lit = await light(page, 4000, 2000, 2000);
  expect(await light(page, 2800, 2000, 800)).toBeLessThan(lit - 20);
  expect(Math.abs((await light(page, 3200, 2000, 500)) - lit)).toBeLessThan(4);
  expect(Math.abs((await light(page, 1500, 2000, 2600)) - lit)).toBeLessThan(4);
  await page.getByTestId('view-sun-more').click();
  await page.getByTestId('sun-light-right').click();
  await expect.poll(async () => Math.abs((await light(page, 2800, 2000, 800)) - lit)).toBeLessThan(4);
  // 3D 단면 상자로 기둥의 위쪽을 자르면 그림자도 짧아진다
  await page.getByTestId('browser-view-3D 뷰').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('s');
  await page.keyboard.press('h');
  const far = [2700, 3000, 0] as const;
  await page.evaluate(() => { const o = (window as any).__openbim; const v = o.viewport; o.app.run({ command: 'elements.delete', args: { ids: [o.store.query().all('element').at(-1).id] } }); v.view.target.set(1000, 1500, 0); v.view.halfHeight = 5000; v.updateCamera(); });
  await expect.poll(() => light(page, ...far)).toBeLessThan(215);
  await page.evaluate(() => { const o = (window as any).__openbim; o.app.run({ command: 'view.edit', args: { viewId: o.app.activeView().id, sectionBox: { min: [-500, -500, -500], max: [4000, 4000, 1000] } } }); });
  await expect.poll(() => light(page, ...far)).toBeGreaterThan(240);
});

/** 화면 가운데 말고 그 점에 면이 그려졌는가. 손대지 않은, 실제로 그려진 화면을 본다 (다시 그리면 문제가 가려진다) */
const seen = async (page: Page, x: number, y: number, z: number) => {
  await page.waitForTimeout(300);
  const at = await page.evaluate(([x, y, z]) => { const v = (window as any).__openbim.viewport; const r = v.canvas.getBoundingClientRect(); const p = v.toScreen(x, y, z); return [r.left + p.x, r.top + p.y] as [number, number]; }, [x, y, z] as const);
  const png = (await page.screenshot({ clip: { x: Math.round(at[0]), y: Math.round(at[1]), width: 1, height: 1 } })).toString('base64');
  return page.evaluate(async (b) => { const i = new Image(); i.src = `data:image/png;base64,${b}`; await i.decode(); const c = document.createElement('canvas'); const g = c.getContext('2d')!; g.drawImage(i, 0, 0); return g.getImageData(0, 0, 1, 1).data[1]!; }, png);
};

test('숨기면 그림자도 사라지고, 그림자를 끄며 숨겨도 남은 것의 면은 그대로다', async ({ page }) => {
  const { post, levelId } = await scene(page);
  await page.keyboard.press('s');
  await page.keyboard.press('h');
  expect(await seen(page, ...NE)).toBeLessThan(215);
  // 하나뿐인 것을 숨겨도
  await page.evaluate((id) => (window as any).__openbim.app.setSelection([id]), post);
  await page.keyboard.press('h');
  await page.keyboard.press('h');
  expect(await seen(page, ...NE)).toBe(255);
  await page.keyboard.press('h');
  await page.keyboard.press('r');
  expect(await seen(page, ...NE)).toBeLessThan(215);
  // 그림자를 만든 화면 바로 다음에, 그림자 없이 물체만 바뀌는 화면
  await page.evaluate(([post, levelId]) => {
    const o = (window as any).__openbim;
    const other = o.app.run({ command: 'extrusion.create', args: { levelId, profile: [[-2500, 3000], [-1500, 3000], [-1500, 4000], [-2500, 4000]], height: 1000 } }).result.elementId;
    o.app.setSelection([]);
    return new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => {
      o.app.run({ command: 'view.edit', args: { viewId: o.app.activeView().id, shade: 'none', hide: [other] } });
      ok(void post);
    })));
  }, [post, levelId] as const);
  expect(await seen(page, 500, 0, 1500)).toBeLessThan(240);
});

test('와이어프레임(WF): 면과 그림자가 없고 뒤의 선이 보인다. 끄면 전에 보던 대로', async ({ page }) => {
  await scene(page);
  await page.keyboard.press('s');
  await page.keyboard.press('h');
  const face = await seen(page, 500, 0, 1500);
  expect(face).toBeLessThan(240);
  await page.keyboard.press('w');
  await page.keyboard.press('f');
  await expect(page.getByTestId('view-wire')).toHaveClass(/ on$/);
  await page.mouse.move(5, 5);
  expect(await seen(page, 500, 0, 1500)).toBe(255);
  expect(await seen(page, ...NE)).toBe(255);
  expect(await seen(page, 0, 1000, 1200)).toBeLessThan(230); // 뒤의 세로 모서리
  await expect(page.getByTestId('view-sun')).toBeDisabled();
  await page.screenshot({ path: 'test-results/wireframe.png' });
  await page.getByTestId('view-wire').click();
  expect(await seen(page, 500, 0, 1500)).toBe(face);
  expect(await view(page)).toMatchObject({ shade: 'shadow' });
});

test('땅은 보이는 모델의 가장 낮은 자리. 높이를 넣으면 그 자리, 비우면 다시 저절로', async ({ page }) => {
  const { levelId } = await scene(page);
  const z = () => page.evaluate(() => (window as any).__openbim.viewport.lightState.groundZ as number);
  await page.getByTestId('view-sun').click();
  await expect.poll(z).toBe(0);
  const slab = await page.evaluate((levelId) => (window as any).__openbim.app.run({ command: 'extrusion.create', args: { levelId, profile: [[-4000, -4000], [6000, -4000], [6000, 6000], [-4000, 6000]], height: 500, baseOffset: -2500 } }).result.elementId, levelId);
  await expect.poll(z).toBe(-2500);
  await page.evaluate((id) => (window as any).__openbim.app.setSelection([id]), slab);
  await page.keyboard.press('h');
  await page.keyboard.press('h');
  await expect.poll(z).toBe(0);
  await page.getByTestId('view-sun-more').click();
  const field = page.getByTestId('sun-ground');
  await expect(field).toHaveValue('');
  await field.fill('-1200');
  await field.press('Enter');
  await expect.poll(z).toBe(-1200);
  await field.fill('');
  await field.press('Enter');
  await expect.poll(z).toBe(0);
});
