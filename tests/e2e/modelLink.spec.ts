import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// 다른 .obm: 링크(요소처럼 잘리고 필터가 듣는다), 부착과 중첩, IFC·DWG에 넣기, 가져오기 (결정사항 2026-12-30 (8))

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<Awaited<T>> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<Awaited<T>>;

test.beforeEach(async ({ page }) => {
  page.on('filechooser', () => {});
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.addInitScript(() => { delete (window as any).showOpenFilePicker; delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; });
  await page.goto('/');
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

/** 4 × 3 m 상자 건물: 외벽 넷, 바닥, 창, 구멍이 난 매스(형상 엔진을 쓴다) */
const build = (page: Page) =>
  app(page, (o) => {
    const run = (command: string, args: any) => { const r = o.app.run({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const q = o.store.query();
    const levelId = q.levels()[0].id;
    const type = (c: string) => q.all('type').find((t: any) => t.ifcClass === c).id;
    const P = [[0, 0], [4000, 0], [4000, 3000], [0, 3000]];
    const { elementIds } = run('wall.create', { levelId, typeId: type('IfcWallType'), height: 3000, lines: P.map((a, i) => ({ a, b: P[(i + 1) % 4] })) });
    run('floor.create', { levelId, typeId: type('IfcSlabType'), profiles: [{ profile: P }] });
    run('opening.place', { hostId: elementIds[0], typeId: type('IfcWindowType'), at: [2000, 0], sill: 900 });
    run('inPlace.create', { levelId, forms: [{ profile: [[1000, 1000], [2000, 1000], [2000, 2000], [1000, 2000]], start: 0, end: 2000 }, { void: true, profile: [[1300, 1300], [1600, 1300], [1600, 1600], [1300, 1600]], start: 500, end: 2000 }] });
  });
const save = async (page: Page, name: string) => {
  const b = await app(page, async (o, name) => {
    let bytes: Uint8Array | null = null;
    const old = o.app.files.save;
    o.app.files.save = async (_n: string, _as: boolean, make: () => Promise<Uint8Array>) => ((bytes = await make()), name);
    await o.app.saveFile();
    o.app.files.save = old;
    return [...bytes!];
  }, name);
  return { name, mimeType: 'application/octet-stream', buffer: Buffer.from(b) };
};
type F = Awaited<ReturnType<typeof save>>;
const choose = async (page: Page, button: string, f: F) => {
  const [c] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId(button).click()]);
  await c.setFiles(f);
};
const link = async (page: Page, f: F) => {
  await choose(page, 'rb-link', f);
  await expect(page.getByTestId('link-edges')).toBeVisible({ timeout: 40_000 });
};
const fresh = async (page: Page) => {
  await rb(page, 'file-new');
  await expect.poll(() => app(page, (o) => o.store.query().all('element').length)).toBe(0);
};
const count = (page: Page) => app(page, (o) => ({ elements: o.store.query().all('element').length, links: o.store.query().underlays().length }));
const cuts = (page: Page) => app(page, (o) => o.app.sectionBox.cutLines.reduce((n: number, c: any) => n + c.segs.length / 6, 0));

test('링크: 3D와 평면도에 보이고, 표시 필터가 듣고, 가져오기로 바꾸면 우리 요소가 된다', async ({ page }) => {
  test.setTimeout(120_000);
  await build(page);
  const f = await save(page, 'B동.obm');
  const n = (await count(page)).elements;
  await page.getByTestId('browser-view-레벨 1').click();
  await expect.poll(() => app(page, (o) => o.app.modelView.busy)).toBe(false);
  const own = await cuts(page);
  await fresh(page);
  await link(page, f);
  expect(await count(page)).toEqual({ elements: 0, links: 1 });
  // 크기를 바꾸는 단추와 칸은 없다
  for (const id of ['link-resize', 'link-calibrate', 'link-unit', 'link-upright']) await expect(page.getByTestId(id)).toHaveCount(0);
  await page.screenshot({ path: 'test-results/model-link-3d.png' });
  await page.getByTestId('browser-view-레벨 1').click();
  await expect.poll(() => cuts(page)).toBe(own); // 우리가 열었을 때와 같은 선
  await page.getByTestId('browser-link-B동.obm').click();
  await page.screenshot({ path: 'test-results/model-link-plan.png' });
  // 구조만: 콘크리트의 잘린 선만 남는다
  const all = await cuts(page);
  await page.getByRole('button', { name: '구조', exact: true }).click();
  await expect.poll(() => cuts(page)).toBeLessThan(all * 0.8);
  expect(await cuts(page)).toBeGreaterThan(0);
  await page.getByRole('button', { name: '모두', exact: true }).click();
  // 원본이 바뀌면(요소 하나 더) 다시 로드. 자리와 이름은 그대로
  const more = await (async () => { const g = await page.context().newPage(); await g.goto('/'); await build(g); await app(g, (o) => void o.app.run({ command: 'extrusion.create', args: { levelId: o.store.query().levels()[0].id, profile: [[6000, 0], [7000, 0], [7000, 1000], [6000, 1000]], height: 1000 } })); const x = await save(g, 'B동.obm'); await g.close(); return x; })();
  await page.getByTestId('browser-link-B동.obm').click();
  const before = await page.getByTestId('link-edges').innerText();
  await choose(page, 'link-reload', more);
  await expect(page.getByTestId('link-edges')).not.toHaveText(before, { timeout: 30_000 });
  // 옮기고 돌린 자리 그대로 우리 요소로
  await page.getByTestId('browser-link-B동.obm').click();
  await app(page, (o) => void o.app.run({ command: 'underlay.edit', args: { underlayId: o.store.query().underlays()[0].id, origin: [10000, 0, 0], angle: 90 } }));
  await page.getByTestId('link-bind').click();
  await expect.poll(() => count(page)).toEqual({ elements: n + 1, links: 0 });
  const wall = await app(page, (o) => o.store.query().all('element').find((e: any) => e.recipe.kind === 'wall').recipe.line);
  expect(wall).toEqual({ a: [10000, 0], b: [10000, 4000] });
  await page.keyboard.press('Control+z');
  expect(await count(page)).toEqual({ elements: 0, links: 1 });
});

test('중첩은 따라가지 않고 부착은 따라간다. 자기 자신은 링크할 수 없다', async ({ page }) => {
  test.setTimeout(150_000);
  await build(page);
  const c = await save(page, 'C.obm');
  await choose(page, 'rb-link', c);
  await expect(page.getByTestId('toast')).toContainText('링크할 수 없습니다');
  expect((await count(page)).links).toBe(0);
  // B = 매스 하나 + C를 링크 (중첩)
  await fresh(page);
  await app(page, (o) => void o.app.run({ command: 'extrusion.create', args: { levelId: o.store.query().levels()[0].id, profile: [[-3000, 0], [-2000, 0], [-2000, 1000], [-3000, 1000]], height: 1000 } }));
  await link(page, c);
  const overlay = await save(page, 'B.obm');
  await page.getByTestId('link-attach').selectOption('1');
  const attached = await save(page, 'B.obm');
  expect(attached.buffer.length).toBeGreaterThan(1000);
  await fresh(page);
  await link(page, overlay);
  await expect(page.getByTestId('link-inside')).toHaveCount(0);
  await expect(page.getByTestId('toast')).toContainText('1개는 여기서는 보이지 않습니다');
  const edges = () => page.getByTestId('link-edges').innerText();
  const few = await edges();
  await page.getByTestId('link-delete').click();
  await link(page, attached);
  await expect(page.getByTestId('link-inside')).toContainText('1개');
  expect(await edges()).not.toBe(few);
  await page.screenshot({ path: 'test-results/model-link-nested.png' });
});

test('IFC에는 고른 때만 넣고, DWG에는 보이는 대로 들어간다', async ({ page }) => {
  test.setTimeout(150_000);
  await build(page);
  const f = await save(page, 'B동.obm');
  await fresh(page);
  await app(page, (o) => void o.app.run({ command: 'extrusion.create', args: { levelId: o.store.query().levels()[0].id, profile: [[-3000, 0], [-2000, 0], [-2000, 1000], [-3000, 1000]], height: 1000 } }));
  await link(page, f);
  await rb(page, 'ifc');
  const text = page.getByTestId('ifc-text');
  await expect(text).toHaveValue(/IFCBUILDINGELEMENTPROXY/);
  await expect(page.getByTestId('ifc-links')).not.toBeChecked();
  expect(await text.inputValue()).not.toContain('IFCWALL(');
  await page.getByTestId('ifc-links').check();
  await expect(text).toHaveValue(/IFCWALL\(/, { timeout: 20_000 });
  expect((await text.inputValue()).match(/IFCWALL\(/g)).toHaveLength(4);
  await page.screenshot({ path: 'test-results/model-link-ifc.png' });
  await page.getByTestId('ifc-links').uncheck();
  await expect(text).not.toHaveValue(/IFCWALL\(/);
  await page.getByTestId('ifc-close').click();
  await page.getByTestId('browser-view-레벨 1').click();
  await rb(page, 'export');
  await page.getByTestId('export-format').selectOption('dxf2010');
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-save').click()]);
  const dxf = readFileSync((await d.path())!, 'utf8');
  expect(dxf).toContain('링크-B동');
  expect(dxf).toContain('콘크리트');
});

test('가져오기 단추와, 끌어다 놓았을 때의 물음', async ({ page }) => {
  test.setTimeout(120_000);
  await build(page);
  const f = await save(page, 'B동.obm');
  const n = (await count(page)).elements;
  await fresh(page);
  await choose(page, 'rb-import', f);
  await expect.poll(() => count(page)).toEqual({ elements: n, links: 0 });
  await expect(page.getByTestId('toast')).toContainText(`요소 ${n}개`);
  expect(await app(page, (o) => o.app.selection.length)).toBe(n);
  await page.keyboard.press('Control+z');
  const drop = () => page.evaluate((b) => {
    const d = new DataTransfer();
    d.items.add(new File([new Uint8Array(b)], 'B동.obm'));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true }));
  }, [...f.buffer]);
  await drop();
  await expect(page.getByTestId('drop-dialog')).toBeVisible();
  await page.screenshot({ path: 'test-results/model-drop.png' });
  await page.getByTestId('drop-cancel').click();
  expect(await count(page)).toEqual({ elements: 0, links: 0 });
  await drop();
  await page.getByTestId('drop-link').click();
  await expect.poll(async () => (await count(page)).links, { timeout: 30_000 }).toBe(1);
  await drop();
  await page.getByTestId('drop-import').click();
  await expect.poll(async () => (await count(page)).elements, { timeout: 30_000 }).toBe(n);
});

test('IFC: 끌어다 놓으면 링크할지 가져올지 묻고, 가져오면 우리 요소, 링크는 나중에 바꿀 수 있다', async ({ page }) => {
  const ifc = readFileSync('tests/fixtures/links3d/sample.ifc');
  const drop = () => page.evaluate((b) => {
    const d = new DataTransfer();
    d.items.add(new File([new Uint8Array(b)], 'sample.ifc'));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true }));
  }, [...ifc]);
  await drop();
  await expect(page.getByTestId('drop-dialog')).toBeVisible();
  await expect(page.getByTestId('drop-open')).toHaveCount(0); // IFC는 열 수 없다
  await page.getByTestId('drop-import').click();
  await expect.poll(async () => (await count(page)).elements, { timeout: 40_000 }).toBeGreaterThan(3);
  const n = (await count(page)).elements;
  await expect(page.locator('.toast').first()).toContainText('sample.ifc');
  await rb(page, 'undo');
  expect((await count(page)).elements).toBe(0);
  // 링크로 걸었다가 옮긴 자리에서 바꾼다
  await choose(page, 'rb-link', { name: 'sample.ifc', mimeType: 'application/octet-stream', buffer: ifc });
  await expect(page.getByTestId('link-edges')).toBeVisible({ timeout: 40_000 });
  const at = () => app(page, (o) => { const e = o.store.query().all('element')[0]; return e?.recipe.profile?.outer?.[0] ?? e?.recipe.forms?.[0].profile?.outer?.[0] ?? null; });
  await app(page, (o) => o.app.run({ command: 'underlay.edit', args: { underlayId: o.store.query().underlays()[0].id, origin: [5000, 0, 0] } }));
  await page.getByTestId('link-bind').click();
  await expect.poll(() => count(page), { timeout: 40_000 }).toEqual({ elements: n, links: 0 });
  const moved = await at();
  await rb(page, 'undo');
  expect(await count(page)).toEqual({ elements: 0, links: 1 });
  expect(moved![0]).toBeGreaterThan(3000);
});

test('면 덩어리: 화면에 나오고, 모델 편집에서 치수 대신 설명이 보이고, 재료를 바꿀 수 있다', async ({ page }) => {
  await app(page, (o) => {
    const levelId = o.store.query().levels()[0].id;
    const r = o.app.run({ command: 'inPlace.create', args: { levelId, forms: [{ kind: 'mesh', points: [0, 0, 0, 2000, 0, 0, 0, 2000, 0, 0, 0, 2000], triangles: [0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3] }] } });
    if (!r.ok) throw new Error(JSON.stringify(r));
    o.app.setSelection([r.result.elementId]);
  });
  await rb(page, 'editModel');
  await app(page, (o) => { const ip = o.app.inPlace; ip.select(ip.forms[0].id); o.app.refresh(); });
  await expect(page.getByTestId('prop-form-method')).toContainText('면 덩어리');
  await expect(page.getByTestId('prop-form-kind')).toHaveCount(0);
  await expect(page.getByTestId('prop-form-start')).toHaveCount(0);
  await page.getByTestId('prop-form-material').selectOption({ label: '목재' });
  await rb(page, 'ip-finish');
  await expect.poll(() => app(page, (o) => { const q = o.store.query(); const f = q.all('element')[0].recipe.forms[0]; return [f.kind, q.get(f.material, 'material')?.name]; })).toEqual(['mesh', '목재']);
});

test('파일 창: 쓸 수 있는 확장자만 넘기고, 크롬이 .exe를 덧붙이는 종류 이름을 쓰지 않는다', async ({ page }) => {
  await page.evaluate(() => {
    (window as any).asked = [];
    (window as any).showOpenFilePicker = async (o: any) => {
      (window as any).asked.push(o.types[0]);
      throw new DOMException('취소', 'AbortError');
    };
  });
  await rb(page, 'import');
  await rb(page, 'link');
  const asked = () => page.evaluate(() => (window as any).asked as { description: string; accept: Record<string, string[]> }[]);
  await expect.poll(async () => (await asked()).length).toBe(2);
  const [imp, link] = await asked();
  expect(imp).toEqual({ description: '가져올 파일', accept: { 'application/x-bimbly-source': ['.obm', '.ifc'] } });
  expect(link!.description).toBe('링크할 파일');
  expect(Object.keys(link!.accept)).toEqual(['application/x-bimbly-source']);
  expect(link!.accept['application/x-bimbly-source']).toContain('.dwg');
});
