import { expect, test, type Page } from '@playwright/test';

// 모델링 도구: 사선·호·작업면 그립, 밀 수 없을 때의 안내, 절단 관계, 편집 중의 윤곽선, 오브젝트 스냅
const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const ip = <T>(page: Page, f: (ip: any, app: any) => T) => page.evaluate(`(${f.toString()})(window.__openbim.app.inPlace, window.__openbim.app)`) as Promise<T>;
const add = (page: Page, forms: object[]) =>
  page.evaluate((forms) => {
    const { app } = (window as any).__openbim;
    app.inPlace.addForms(forms);
    app.refresh();
    app.viewport.fit();
  }, forms);
const ready = (page: Page) => page.waitForFunction(() => { const i = (window as any).__openbim.app.inPlace; return i.resultMesh() && !i.drafts.length && !i.computing; }, null, { timeout: 60_000 });
const drag = async (page: Page, testid: string, dx: number, dy: number, drop = true) => {
  let b = { x: 0, y: 0, width: 0, height: 0 };
  await expect.poll(async () => !!(b = (await page.getByTestId(testid).boundingBox()) ?? b).width).toBe(true);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + dx / 2, b.y + b.height / 2 + dy / 2, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 4 });
  if (drop) await page.mouse.up();
};

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('사선과 호가 있는 익스트루전: 변마다 그립, 거리 입력, 밀 수 없으면 되는 거리를 알려 준다', async ({ page }) => {
  await rb(page, 'inPlace');
  await add(page, [{ profile: { outer: [[0, 0], [4000, 0], [3000, 2000], [1000, 2000]] }, start: 0, end: 1000 }]);
  await expect(page.locator('[data-testid^="grip-"]')).toHaveCount(6);
  const type = async (grip: string, v: string) => {
    // 형상 커널의 결과가 오면 그립을 새로 그린다 — 그 순간에 걸리면 다시 누른다
    await expect(async () => {
      await page.getByTestId(grip).click({ force: true, timeout: 2000 });
      await expect(page.getByTestId('num-input')).toBeVisible({ timeout: 2000 });
    }).toPass();
    await page.getByTestId('num-input').fill(v);
    await page.keyboard.press('Enter');
  };
  await type('grip-1', '500');
  expect(await ip(page, (i) => i.forms[0].profile.outer[1][0])).toBeCloseTo(4559.02, 1);
  // 윗변을 두 사선이 만나는 자리 너머로
  const before = await ip(page, (i) => JSON.stringify(i.forms[0].profile));
  await type('grip-2', '9000');
  await expect(page.getByTestId('toast')).toContainText(/이쪽으로는 [\d,.]+ mm까지 가능/);
  expect(await ip(page, (i) => JSON.stringify(i.forms[0].profile))).toBe(before);
  // 아치: 호와 그 옆 변에도
  await add(page, [{ profile: { outer: [[6000, 0], [8000, 0], [8000, 2000], [6000, 2000]], arcs: [{ edge: 2, mid: [7000, 2600] }] }, start: 0, end: 1000 }]);
  await expect(page.locator('[data-testid^="grip-"]')).toHaveCount(6);
  await type('grip-2', '300');
  expect(await ip(page, (i) => i.forms[1].profile.outer[2])).toEqual([8000, 2300]);
  await page.keyboard.press('Control+z');
  expect(await ip(page, (i) => i.forms[1].profile.outer[2])).toEqual([8000, 2000]);
});

test('수직면과 경사면에 그린 익스트루전: 그 면의 방향으로 밀고 당긴다', async ({ page }) => {
  await rb(page, 'inPlace');
  const c = Math.SQRT1_2;
  await add(page, [
    { kind: 'extrude', plane: { line: [[0, 0], [3000, 1000]] }, profile: { outer: [[0, 0], [3000, 0], [2000, 2000], [0, 2000]] }, start: 0, end: 300 },
    { kind: 'extrude', plane: { origin: [6000, 0, 0], normal: [0, -c, c], xDir: [1, 0, 0] }, profile: { outer: [[0, 0], [2000, 0], [2000, 1500], [0, 1500]] }, start: 0, end: 400 },
  ]);
  await expect(page.locator('[data-testid^="grip-"]')).toHaveCount(6);
  await drag(page, 'grip-top', -30, -40);
  const end = await ip(page, (i) => i.forms[1].end);
  expect(end).toBeGreaterThan(500);
  expect(await ip(page, (i) => i.forms[1].start)).toBe(0);
  await page.evaluate(() => { const { app } = (window as any).__openbim; app.inPlace.select(app.inPlace.forms[0].id); app.refresh(); });
  await page.getByTestId('grip-1').click({ force: true });
  await page.getByTestId('num-input').fill('200');
  await page.keyboard.press('Enter');
  expect(await ip(page, (i) => i.forms[0].profile.outer[1][0])).toBeCloseTo(3000 + 200 * Math.sqrt(1.25), 1);
  await ready(page);
  await rb(page, 'ip-finish');
  await expect(page.getByTestId('tab-context')).toBeHidden();
});

test('끌다가 만들 수 없는 자리: 이름표와 알림에 되는 거리, 놓으면 그대로', async ({ page }) => {
  await rb(page, 'inPlace');
  await add(page, [{ profile: { outer: [[0, 0], [4000, 0], [2500, 1500], [1500, 1500]] }, start: 0, end: 500 }]);
  await page.evaluate(() => { const { app, store } = (window as any).__openbim; app.openView(store.query().views().find((v: any) => v.viewType === 'plan').id); app.viewport.fit(); });
  await ready(page); // 형상 커널의 결과가 오면 그립을 새로 그린다 — 그 순간에 자리를 재지 않게
  const before = await ip(page, (i) => JSON.stringify(i.forms));
  await drag(page, 'grip-2', 0, -300, false);
  await expect(page.locator('.lbl-grip')).toContainText('여기서는 만들 수 없음');
  await page.mouse.up();
  await expect(page.getByTestId('toast')).toContainText('mm까지 가능');
  expect(await ip(page, (i) => JSON.stringify(i.forms))).toBe(before);
});

test('절단 해제와 절단: 보이드가 자를 솔리드를 고른다. 완료했다 다시 열어도 남는다', async ({ page }) => {
  await rb(page, 'inPlace');
  await add(page, [
    { profile: { outer: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]] }, start: 0, end: 1000 },
    { profile: { outer: [[2000, 0], [3000, 0], [3000, 1000], [2000, 1000]] }, start: 0, end: 1000 },
    { profile: { outer: [[-200, 250], [3200, 250], [3200, 750], [-200, 750]] }, start: 500, end: 1200, void: true },
  ]);
  const volume = () => ip(page, (i) => i.volume && Math.round(i.volume / 1e6) / 1e3);
  await expect.poll(volume, { timeout: 60_000 }).toBe(1.5);
  await expect(page.getByTestId('prop-form-cuts')).toContainText('모두');
  const click = async (p: number[]) => {
    const at = await page.evaluate((p) => { const { app } = (window as any).__openbim; const s = app.viewport.toScreen(...p); const r = app.viewport.canvas.getBoundingClientRect(); return { x: s.x + r.left, y: s.y + r.top }; }, p);
    await page.mouse.click(at.x, at.y);
  };
  // 솔리드 하나를 클릭해 그 솔리드만 풀기
  await ip(page, (i, app) => (i.select(null), app.refresh()));
  await rb(page, 'ip-uncut');
  await expect(page.locator('[data-testid^="grip-"]')).toHaveCount(0);
  await click([2500, 0, 200]);
  await expect.poll(volume).toBe(1.75);
  await click([500, 0, 200]);
  await expect.poll(volume).toBe(2);
  await page.keyboard.press('Control+z');
  await expect.poll(volume).toBe(1.75);
  await page.keyboard.press('Escape');
  await rb(page, 'ip-finish');
  // 다시 열어 [절단]
  await page.evaluate(() => { const { app, store } = (window as any).__openbim; app.enterInPlace(store.query().all('element')[0].id); });
  await expect.poll(volume).toBe(1.75);
  await rb(page, 'ip-cut');
  await click([2500, 0, 200]); // 솔리드 먼저
  await click([1500, 250, 850]); // 두 상자 사이의 보이드
  await expect.poll(volume).toBe(1.5);
  // 고른 보이드의 속성창에 자르는 솔리드 수
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await rb(page, 'ip-uncut');
  await click([2500, 0, 200]);
  await page.keyboard.press('Escape');
  await click([1500, 250, 850]);
  await expect(page.getByTestId('prop-form-cuts')).toContainText('2개 중 1개');
});

test('스케치를 고쳐도 형상의 재료와 구분, 절단 관계가 남는다', async ({ page }) => {
  await rb(page, 'inPlace');
  await page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    const m = store.query().all('material').find((x: any) => x.name === '벽돌').id;
    app.inPlace.addForms([{ profile: { outer: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]] }, start: 0, end: 1000, material: m, part: 'exterior' }]);
    app.refresh();
    app.editForm(app.inPlace.forms[0]);
  });
  await rb(page, 'finish');
  expect(await ip(page, (i) => [!!i.forms[0].material, i.forms[0].part])).toEqual([true, 'exterior']);
});

test('편집하는 동안에도 원기둥 옆의 윤곽선이 있다', async ({ page }) => {
  await rb(page, 'inPlace');
  await add(page, [{ profile: { outer: [[0, 0], [2000, 0]], arcs: [{ edge: 0, mid: [1000, -1000] }, { edge: 1, mid: [1000, 1000] }] }, start: 0, end: 2500 }]);
  await ready(page);
  await ip(page, (i, app) => { i.select(null); app.refresh(); });
  expect(await ip(page, (i) => i.resultMesh().children.filter((c: any) => c.geometry.attributes.n1).length)).toBe(1);
  // 화면의 왼쪽 가장자리: 아래위 가운데 높이에 짙은 선이 있다
  const at = await page.evaluate(() => {
    const { app } = (window as any).__openbim;
    const r = app.viewport.axes().right;
    const L = Math.hypot(r.x, r.y);
    const s = app.viewport.toScreen(1000 - (r.x / L) * 1000, -(r.y / L) * 1000, 1250);
    const b = app.viewport.canvas.getBoundingClientRect();
    return { x: s.x + b.left, y: s.y + b.top };
  });
  const png = await page.screenshot({ clip: { x: at.x - 4, y: at.y - 1, width: 9, height: 3 } });
  const dark = await page.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
    c.drawImage(img, 0, 0);
    const d = c.getImageData(0, 0, img.width, img.height).data;
    let m = 255;
    for (let i = 0; i < d.length; i += 4) m = Math.min(m, d[i]!);
    return m;
  }, png.toString('base64'));
  expect(dark).toBeLessThan(110);
});

test('스케치 스냅: 중간점, 사분점, 중심점, 직선을 곡선에 댈 때는 접점', async ({ page }) => {
  await page.getByTestId('browser-view-레벨 1').click();
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await page.evaluate(() => {
    const { app } = (window as any).__openbim;
    const s = app.sketch.session.state;
    app.sketch.session.apply('t', { ...s, loops: [[[1000, 0, 1], [-1000, 0, 1]], [[2000, 2000], [4000, 2000], [4000, 3000], [2000, 3000]]] });
    app.viewport.fit();
    app.sketch.setTool('line');
  });
  const move = async (x: number, y: number) => {
    const at = await page.evaluate(([x, y]) => { const { app } = (window as any).__openbim; const s = app.viewport.toScreen(x, y, app.sketch.z); const r = app.viewport.canvas.getBoundingClientRect(); return { x: s.x + r.left, y: s.y + r.top }; }, [x, y] as const);
    await page.mouse.move(at.x, at.y);
    return at;
  };
  const mark = page.getByTestId('snap-mark');
  const label = (s: string) => expect(page.locator('.lbl', { hasText: s })).toBeVisible();
  await move(3020, 2010);
  await label('중간점');
  await expect(mark).toHaveAttribute('data-kind', 'mid');
  await move(20, 1010);
  await label('사분점');
  await move(15, 15);
  await label('중심점');
  // (3000, 0)에서 원에 그은 접선은 acos(1/3) = 70.53° 자리에 닿는다
  const p = await move(3000, 0);
  await page.mouse.click(p.x, p.y);
  const near = (d: number) => [1000 * Math.cos((d * Math.PI) / 180), 1000 * Math.sin((d * Math.PI) / 180)] as const;
  const q = await move(...near(66));
  await label('접점');
  await page.mouse.click(q.x, q.y);
  const end = await page.evaluate(() => (window as any).__openbim.app.sketch.session.state.chain.at(-1));
  expect(end[0]).toBeCloseTo(333.33, 1);
  expect(end[1]).toBeCloseTo(942.81, 1);
});

test('이동 도구도 모서리의 중간점과 원의 사분점에 붙는다', async ({ page }) => {
  await page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    app.run({ command: 'inPlace.create', args: { levelId: store.query().levels()[0].id, forms: [{ profile: [[0, 0], [2000, 0], [2000, 1000], [0, 1000]], end: 500 }] } });
    app.openView(store.query().views().find((v: any) => v.viewType === 'plan').id);
    app.viewport.fit();
    app.setSelection([store.query().all('element')[0].id]);
    app.refresh();
  });
  await page.waitForFunction(() => !(window as any).__openbim.app.modelView.busy);
  await rb(page, 'op-move');
  const at = await page.evaluate(() => { const { app } = (window as any).__openbim; const s = app.viewport.toScreen(1010, 5, 0); const r = app.viewport.canvas.getBoundingClientRect(); return { x: s.x + r.left, y: s.y + r.top }; });
  await page.mouse.move(at.x, at.y);
  await expect(page.locator('.lbl', { hasText: '중간점' })).toBeVisible();
  await page.keyboard.press('Escape');
});
