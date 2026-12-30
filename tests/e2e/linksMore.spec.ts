import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { create } from 'openskp';

// 링크 3단계: PDF·이미지·메시·스케치업, 축척 맞추기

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
const link = async (page: Page, name: string, buffer: Buffer) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), rb(page, 'link')]);
  await chooser.setFiles({ name, mimeType: 'application/octet-stream', buffer });
  await expect(page.getByTestId(`browser-link-${name}`)).toHaveClass(/on/, { timeout: 60_000 });
  await expect(page.getByTestId('link-calibrate')).toBeVisible({ timeout: 60_000 });
};
const file = (n: string) => readFileSync(resolve('tests/fixtures', n));
const under = (page: Page) => page.evaluate(() => { const { store } = (window as any).__openbim; return JSON.parse(JSON.stringify([...store.query().underlays()].at(-1))); });
const bounds = (page: Page) => page.evaluate(() => { const b = (window as any).__openbim.app.under.bounds(); return [...b.min.toArray(), ...b.max.toArray()].map((v: number) => Math.round(v)); });
const sketch = (page: Page) => page.evaluate(() => { const s = (window as any).__openbim.app.sketch.session.state; return JSON.parse(JSON.stringify({ loops: s.loops, opens: s.opens })); });
/** 화면 한 점의 밝기 */
const pixel = async (page: Page, x: number, y: number, z = 0) => {
  const q = await at(page, x, y, z);
  const png = (await page.screenshot({ clip: { x: Math.round(q.x), y: Math.round(q.y), width: 1, height: 1 } })).toString('base64');
  return page.evaluate(async (b) => {
    const im = await createImageBitmap(await (await fetch(`data:image/png;base64,${b}`)).blob());
    const c = new OffscreenCanvas(1, 1).getContext('2d')!;
    c.drawImage(im, 0, 0);
    return c.getImageData(0, 0, 1, 1).data[0]!;
  }, png);
};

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

test('PDF: 1:100으로 놓이고, 선과 원을 따오고, 축척과 쪽을 바꾼다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('browser-view-레벨 1').click();
  await link(page, '평면도.pdf', file('plan.pdf'));
  expect((await under(page)).unit).toBeCloseTo((25.4 / 72) * 100, 6);
  await page.screenshot({ path: 'test-results/link-pdf.png' });
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await rb(page, 'tool-pick');
  for (const [x, y] of [[9000, 5000], [11000, 6500], [9000, 9000], [5000, 6500]] as const) await click(page, x, y);
  await click(page, 8000 + 500 * Math.cos(1), 7000 + 500 * Math.sin(1));
  const s = await sketch(page);
  expect(s.opens).toEqual([]);
  expect(s.loops).toHaveLength(2);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await rb(page, 'cancel');
  await rb(page, 'ip-cancel');
  await page.getByTestId('browser-link-평면도.pdf').click();
  await page.getByTestId('link-unit').selectOption({ label: '1:50' });
  expect((await under(page)).unit).toBeCloseTo((25.4 / 72) * 50, 6);
  await page.getByTestId('link-page').selectOption('2');
  await expect(page.getByTestId('link-edges')).toContainText('1');
  expect((await under(page)).page).toBe(2);
});

test('이미지: 축척 맞추기로 두 점 사이를 실제 길이로 (첫 점은 제자리), 저장·실행 취소', async ({ page }) => {
  await page.getByTestId('browser-view-레벨 1').click();
  await link(page, '스캔.png', file('scan.png'));
  expect(await bounds(page)).toEqual([0, 0, 0, 10000, 5000, 0]);
  // 왼쪽과 위의 가장자리가 검은 그림
  expect(await pixel(page, 100, 2000)).toBeLessThan(60);
  expect(await pixel(page, 5000, 4900)).toBeLessThan(60);
  expect(await pixel(page, 5030, 2030)).toBeGreaterThan(200);
  await page.getByTestId('link-calibrate').click();
  await click(page, 2000, 1000);
  await click(page, 6000, 1000);
  await expect(page.getByTestId('num-input')).toBeVisible();
  await page.keyboard.type('8000');
  await page.keyboard.press('Enter');
  const b = await bounds(page);
  [-2000, -1000, 0, 18000, 9000, 0].forEach((v, i) => expect(Math.abs(b[i]! - v)).toBeLessThan(80));
  await page.screenshot({ path: 'test-results/link-image.png' });
  await page.keyboard.press('Control+z');
  expect(await bounds(page)).toEqual([0, 0, 0, 10000, 5000, 0]);
});

test('세운 이미지도 정면도에서 축척을 맞춘다', async ({ page }) => {
  await link(page, '입면.png', file('scan.png'));
  await page.getByTestId('link-upright').check();
  await page.getByTestId('browser-view-정면도').click();
  await page.getByTestId('browser-link-입면.png').click();
  expect(await bounds(page)).toEqual([0, 0, 0, 10000, 0, 5000]);
  await page.getByTestId('link-calibrate').click();
  await click(page, 1000, 0, 1000);
  await click(page, 1000, 0, 3000);
  await expect(page.getByTestId('num-input')).toBeVisible();
  await page.keyboard.type('1000');
  await page.keyboard.press('Enter');
  const b = await bounds(page);
  [500, 0, 500, 5500, 0, 3000].forEach((v, i) => expect(Math.abs(b[i]! - v)).toBeLessThan(80));
});

test('스캔한 PDF는 그림으로 놓인다', async ({ page }) => {
  test.setTimeout(60_000);
  await page.getByTestId('browser-view-레벨 1').click();
  await link(page, '스캔.pdf', file('scan.pdf'));
  expect(await bounds(page)).toEqual([0, 0, 0, 20000, 10000, 0]);
  expect(await pixel(page, 200, 4000)).toBeLessThan(90);
  expect(await pixel(page, 10030, 4030)).toBeGreaterThan(180);
});

test('OBJ·glTF·SKP: Y축이 위인 파일은 세워지고, 모서리를 따온다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('browser-view-레벨 1').click();
  const v = [[0, 0, 0], [2, 0, 0], [2, 3, 0], [0, 3, 0], [0, 0, 1], [2, 0, 1], [2, 3, 1], [0, 3, 1]];
  const f = [[1, 4, 3, 2], [5, 6, 7, 8], [1, 2, 6, 5], [2, 3, 7, 6], [3, 4, 8, 7], [4, 1, 5, 8]];
  await link(page, '상자.obj', Buffer.from([...v.map((p) => `v ${p.map((n) => n * 1000).join(' ')}`), ...f.map((q) => `f ${q.join(' ')}`)].join('\n')));
  expect(await bounds(page)).toEqual([0, 0, 0, 2000, 3000, 1000]);
  await page.getByTestId('link-upright').check(); // Y축을 위로
  expect(await bounds(page)).toEqual([0, -1000, 0, 2000, 0, 3000]);
  await page.getByTestId('link-upright').uncheck();
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await rb(page, 'tool-pick');
  for (const [x, y] of [[1000, 0], [2000, 1500], [1000, 3000], [0, 1500]] as const) await click(page, x, y, 1000);
  expect((await sketch(page)).loops).toHaveLength(1);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await rb(page, 'cancel');
  await rb(page, 'ip-cancel');
  // 그림을 입힌 glTF: m, Y가 위 → 3 m가 높이
  const pos = Buffer.from(new Float32Array(v.flat()).buffer);
  const idx = Buffer.from(new Uint16Array(f.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]).map((i) => i! - 1)).buffer);
  const uri = (b: Buffer, t: string) => `data:${t};base64,${b.toString('base64')}`;
  await link(page, '상자.gltf', Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }], textures: [{ source: 0 }], images: [{ uri: uri(file('scan.png'), 'image/png') }],
    buffers: [{ byteLength: pos.length, uri: uri(pos, 'application/octet-stream') }, { byteLength: idx.length, uri: uri(idx, 'application/octet-stream') }],
    bufferViews: [{ buffer: 0, byteLength: pos.length }, { buffer: 1, byteLength: idx.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [0, 0, 0], max: [2, 3, 1] }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }],
  })));
  await expect(page.getByTestId('link-edges')).toContainText('12');
  expect(await bounds(page)).toEqual([0, -1000, 0, 2000, 3000, 3000]);
  const m = create();
  m.addFace([[0, 0, 0], [100, 0, 0], [100, 50, 0], [0, 50, 0]]);
  await link(page, '집.skp', Buffer.from(m.toBytes()));
  await expect(page.getByTestId('link-edges')).toContainText('4');
  await page.screenshot({ path: 'test-results/link-mesh.png' });
});

test('이미지를 고정하면 옮기기·축척·지우기가 막히고, 저장해도 남고, 풀면 다시 된다', async ({ page }) => {
  await page.getByTestId('browser-view-레벨 1').click();
  await link(page, '배경.png', file('scan.png'));
  await page.getByTestId('link-calibrate').click();
  await click(page, 2000, 1000);
  await click(page, 6000, 1000);
  await expect(page.getByTestId('num-input')).toBeVisible();
  await page.keyboard.type('8000');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('toast')).toContainText('고정');
  await page.getByTestId('link-pin').click();
  await expect(page.getByTestId('link-pinned')).toBeVisible();
  await expect(page.getByTestId('browser-link-배경.png')).toContainText('📌');
  const pinned = await under(page);
  expect(pinned.pinned).toBe(true);
  for (const id of ['link-move', 'link-rotate', 'link-calibrate', 'link-x', 'link-level', 'link-unit', 'link-scale', 'link-upright', 'link-delete', 'rb-op-move', 'rb-op-rotate']) await expect(page.getByTestId(id)).toBeDisabled();
  await page.screenshot({ path: 'test-results/link-pinned.png' });
  // 단축키로도 안 된다
  await page.keyboard.press('m');
  await page.keyboard.press('v');
  await expect(page.getByTestId('toast')).toContainText('먼저 고정을 해제');
  await page.keyboard.press('Delete');
  expect(await under(page)).toEqual(pinned);
  // 저장했다 열어도 고정
  const back = await page.evaluate(async () => {
    const { app, store } = (window as any).__openbim;
    let bytes: Uint8Array | null = null;
    app.files.save = async (name: string, _as: boolean, make: () => Promise<Uint8Array>) => ((bytes = await make()), name);
    await app.saveFile();
    await app.openFile(async () => ({ name: 't.obm', bytes: bytes!.buffer, handle: null }));
    return store.query().underlays()[0].pinned;
  });
  expect(back).toBe(true);
  // UP으로 풀고 지우기, 실행 취소
  await page.getByTestId('browser-link-배경.png').click();
  await page.keyboard.press('u');
  await page.keyboard.press('p');
  await expect(page.getByTestId('link-move')).toBeEnabled();
  await page.keyboard.press('p');
  await page.keyboard.press('n');
  expect((await under(page)).pinned).toBe(true);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Delete');
  expect(await page.evaluate(() => (window as any).__openbim.store.query().underlays().length)).toBe(0);
});

test('평면도에서 그림은 모델 뒤에: 레벨보다 낮춘 바닥도 가리지 않는다. 3D 뷰에서는 제 높이에', async ({ page }) => {
  await page.getByTestId('browser-view-레벨 1').click();
  await link(page, '배경.png', file('scan.png'));
  expect(await pixel(page, 100, 2000)).toBeLessThan(60); // 그림의 검은 가장자리
  await page.evaluate(() => {
    const { store, executor } = (window as any).__openbim;
    const q = store.query();
    const typeId = q.all('type').find((t: any) => t.ifcClass === 'IfcSlabType').id;
    const r = executor.execute({ command: 'floor.create', args: { levelId: q.levels()[0].id, typeId, baseOffset: -100, profiles: [{ profile: [[-1000, 1000], [3000, 1000], [3000, 3000], [-1000, 3000]] }] } });
    if (!r.ok) throw new Error(JSON.stringify(r));
  });
  await page.evaluate(() => (window as any).__openbim.app.whenDrawn(10_000));
  await expect.poll(() => pixel(page, 100, 2000)).toBeGreaterThan(150);
  expect(await pixel(page, 100, 4000)).toBeLessThan(60); // 바닥 밖은 그대로
  await page.screenshot({ path: 'test-results/link-backdrop.png' });
  await page.getByTestId('browser-view-3D 뷰').click();
  await expect.poll(() => pixel(page, 110, 1700)).toBeLessThan(90); // 위에 있는 그림이 보인다
});
