import { copyFileSync, renameSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { planDxf } from '../fixtures/planDxf';

// 링크 원본 지켜보기: 프로젝트 폴더, 바뀜 알림, 다시 로드 (결정사항 2026-12-30 (3))
// 폴더와 파일 창은 브라우저 안의 저장소(OPFS)로 흉내 낸다: 손잡이는 진짜와 같은 것이다

const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
const notice = (page: Page) => page.getByTestId('link-notice');
const links = (page: Page) => app(page, (o) => o.store.query().underlays().map((u: any) => ({ name: u.name, path: u.path, file: u.fileId.slice(0, 8), origin: u.origin })));
/** 폴더에 파일을 쓴다 */
const write = (page: Page, path: string, bytes: Uint8Array) =>
  page.evaluate(async ([path, bytes]) => {
    let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('우만', { create: true });
    const names = path.split('/');
    for (const n of names.slice(0, -1)) d = await d.getDirectoryHandle(n, { create: true });
    const w = await (await d.getFileHandle(names.at(-1)!, { create: true })).createWritable();
    await w.write(new Uint8Array(bytes));
    await w.close();
  }, [path, [...bytes]] as const);
const dxf = (n: number) => planDxf({ room: 5000 + n * 100 });
/** 파일 창에서 이 파일을 고른 것처럼 */
const link = async (page: Page, path: string) => {
  await page.evaluate((p) => ((window as any).__pick = p), path);
  await page.getByTestId('rb-link').click();
  await expect(page.getByTestId('link-edges')).toBeVisible({ timeout: 30_000 });
};

/** 폴더 창과 파일 창, 접근 허락을 흉내 낸다 */
const fake = async (page: Page) => {
  await page.addInitScript(() => {
    const w = window as any;
    const at = async (path: string) => {
      let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('우만');
      const names = path.split('/');
      for (const n of names.slice(0, -1)) d = await d.getDirectoryHandle(n);
      return d.getFileHandle(names.at(-1)!);
    };
    w.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('우만', { create: true });
    w.showOpenFilePicker = async () => [await at(w.__pick)];
    const query = (FileSystemHandle.prototype as any).queryPermission;
    (FileSystemHandle.prototype as any).queryPermission = function (...a: unknown[]) { return sessionStorage.locked ? Promise.resolve('prompt') : query.apply(this, a); };
    (FileSystemHandle.prototype as any).requestPermission = () => (sessionStorage.removeItem('locked'), Promise.resolve('granted'));
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
};

test.beforeEach(({ page }) => fake(page));
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('폴더 없이도 고른 파일이 바뀌면 알리고, 다시 로드하면 자리는 그대로', async ({ page }) => {
  test.setTimeout(90_000);
  await write(page, '도면/평면.dxf', dxf(1));
  await link(page, '도면/평면.dxf');
  await expect(page.getByTestId('link-source')).toContainText('최신');
  await expect(page.getByTestId('link-folder')).toContainText('없음');
  await app(page, (o) => o.app.run({ command: 'underlay.edit', args: { underlayId: o.store.query().underlays()[0].id, origin: [500, 0, 0] } }));
  const [before] = await links(page);
  await expect(notice(page)).toBeHidden();
  await write(page, '도면/평면.dxf', dxf(2));
  await expect(notice(page)).toContainText('평면.dxf의 원본이 바뀌었습니다', { timeout: 15_000 });
  await expect(page.getByTestId('browser-link-평면.dxf')).toContainText('●');
  await expect(page.getByTestId('link-source')).toContainText('바뀜');
  expect(await links(page)).toEqual([before]); // 저절로 바꾸지 않는다
  await page.screenshot({ path: 'test-results/link-notice.png' });
  // [나중에]는 이번 것만 미룬다
  await page.getByTestId('link-notice-later').click();
  await expect(notice(page)).toBeHidden();
  await write(page, '도면/평면.dxf', dxf(3));
  await expect(notice(page)).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('link-notice-reload').click();
  await expect(notice(page)).toBeHidden();
  await expect(page.getByTestId('link-source')).toContainText('최신');
  const [after] = await links(page);
  expect(after!.origin).toEqual([500, 0, 0]);
  expect(after!.file).not.toBe(before!.file);
  // 실행 취소하면 예전 내용으로, 알림도 다시
  await page.keyboard.press('Control+z');
  expect((await links(page))[0]!.file).toBe(before!.file);
  await expect(notice(page)).toBeVisible();
});

test('복사한 링크도 같은 원본을 지켜보고 함께 다시 로드한다', async ({ page }) => {
  test.setTimeout(90_000);
  await write(page, '평면.dxf', dxf(1));
  await link(page, '평면.dxf');
  await page.getByTestId('link-copy').click();
  await page.keyboard.type('0,0');
  await page.keyboard.press('Enter');
  await page.keyboard.type('@9000,0');
  await page.keyboard.press('Enter');
  const before = await links(page);
  expect(before).toHaveLength(2);
  expect(before[0]!.file).toBe(before[1]!.file);
  await expect(page.getByTestId('link-source')).toContainText('최신'); // 새로 고른 복사본
  await write(page, '평면.dxf', dxf(2));
  await expect(notice(page)).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('link-notice-reload').click();
  await expect(notice(page)).toBeHidden();
  const after = await links(page);
  expect(after[0]!.file).not.toBe(before[0]!.file);
  expect(after.map((u: any) => u.file)).toEqual([after[0]!.file, after[0]!.file]);
  expect(after.map((u: any) => u.origin)).toEqual(before.map((u: any) => u.origin));
});

test('프로젝트 폴더: 상대 경로로 저장하고, 다른 컴퓨터에서는 폴더만 고르면 이어진다', async ({ page }) => {
  test.setTimeout(120_000);
  await write(page, '도면/평면.dxf', dxf(1));
  await write(page, '협력사/구조.dxf', dxf(5));
  await link(page, '도면/평면.dxf');
  await link(page, '협력사/구조.dxf');
  await page.getByTestId('link-folder').click();
  await expect(page.getByTestId('toast')).toContainText('링크 2개 가운데 2개');
  expect((await links(page)).map((u: any) => u.path).sort()).toEqual(['도면/평면.dxf', '협력사/구조.dxf']);
  await expect(page.getByTestId('link-path')).toContainText('협력사/구조.dxf');
  // 파일을 저장하고, 손잡이를 모두 잊은 브라우저에서 연다
  await page.evaluate(() => { delete (window as any).showSaveFilePicker; });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('rb-file-save').click()]);
  const buffer = (await import('node:fs')).readFileSync(await dl.path());
  await page.evaluate(() => new Promise((ok) => { const r = indexedDB.deleteDatabase('openbim-kr-links'); r.onsuccess = r.onblocked = () => ok(null); }));
  await write(page, '협력사/구조.dxf', dxf(6)); // 그사이 협력사가 고쳤다
  await page.goto('/');
  await page.evaluate(() => { delete (window as any).showOpenFilePicker; });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('rb-file-open').click()]);
  await chooser.setFiles({ name: '우만.obm', mimeType: 'application/zip', buffer });
  await expect(notice(page)).toContainText('링크 2개의 원본을 확인하려면', { timeout: 15_000 });
  await page.getByTestId('link-notice-folder').click();
  await expect(notice(page)).toContainText('구조.dxf의 원본이 바뀌었습니다', { timeout: 15_000 });
  await page.getByTestId('link-notice-reload').click();
  await expect(notice(page)).toBeHidden();
  // 원본을 옮기면 못 찾는다고 알리고, 폴더를 다시 고르면 이름으로 찾는다
  await page.evaluate(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('우만');
    await (await d.getDirectoryHandle('협력사')).removeEntry('구조.dxf');
  });
  await expect(page.getByTestId('browser-link-구조.dxf')).toContainText('⚠', { timeout: 20_000 });
  await write(page, '협력사/최종/구조.dxf', dxf(6));
  await page.getByTestId('link-folder').click();
  await expect.poll(async () => (await links(page)).map((u: any) => u.path).sort()).toEqual(['도면/평면.dxf', '협력사/최종/구조.dxf']);
  await expect(page.getByTestId('browser-link-구조.dxf')).not.toContainText('⚠');
});

test('다시 열면 접근을 한 번 허락받는다', async ({ playwright, baseURL, launchOptions }, info) => {
  test.setTimeout(90_000);
  // 시크릿 창(시험의 기본)에서는 크롬 153이 보관해 둔 손잡이를 꺼내다 죽는다. 실제 사용자처럼 보통 창으로 연다
  const context = await playwright.chromium.launchPersistentContext(info.outputPath('profile'), { ...launchOptions, baseURL: baseURL!, viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await fake(page);
  await write(page, '평면.dxf', dxf(1));
  await link(page, '평면.dxf');
  await page.getByTestId('link-folder').click();
  await expect(page.getByTestId('link-path')).toContainText('평면.dxf');
  await page.waitForTimeout(1500); // 자동 저장
  await write(page, '평면.dxf', dxf(2));
  await page.evaluate(() => (sessionStorage.locked = '1'));
  await page.reload();
  await page.getByTestId('recover-0').click();
  await expect(notice(page)).toContainText('접근을 허락하세요', { timeout: 15_000 });
  await page.getByTestId('link-notice-allow').click();
  await expect(notice(page)).toContainText('원본이 바뀌었습니다', { timeout: 15_000 });
  expect((page as any).__errors).toEqual([]);
  await context.close();
});

test('응답이 없는 원본이 있어도 다른 링크는 지켜본다', async ({ page }) => {
  test.setTimeout(90_000);
  await write(page, '서버.dxf', dxf(1));
  await write(page, '평면.dxf', dxf(2));
  await link(page, '서버.dxf');
  await link(page, '평면.dxf');
  await expect(page.getByTestId('link-source')).toContainText('최신');
  await page.evaluate(() => {
    const get = FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile = function () { return this.name === '서버.dxf' ? new Promise(() => {}) : get.call(this); };
  });
  await write(page, '평면.dxf', dxf(3));
  await expect(notice(page)).toContainText('평면.dxf의 원본이 바뀌었습니다', { timeout: 45_000 });
});

// 손잡이를 흉내 내지 않고 디스크의 진짜 DWG를 끌어다 놓는다
test('캐드가 저장하는 방식으로 DWG를 고쳐도, 캐드가 잡고 있어도 알린다', async ({ page }, info) => {
  test.setTimeout(120_000);
  const file = info.outputPath('도면.dwg');
  const [a, b] = ['2000', '2018'].map((v) => `tests/fixtures/libredwg/example_${v}.dwg`) as [string, string];
  copyFileSync(a, file);
  const cdp = await page.context().newCDPSession(page);
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', { type, x: 640, y: 450, data: { items: [], files: [file], dragOperationsMask: 1 } });
  await expect(page.getByTestId('link-source')).toContainText('최신', { timeout: 30_000 });
  // 새 파일을 만들어 바꿔치기한다
  copyFileSync(b, info.outputPath('a.tmp'));
  renameSync(file, info.outputPath('도면.bak'));
  renameSync(info.outputPath('a.tmp'), file);
  await expect(notice(page)).toContainText('도면.dwg의 원본이 바뀌었습니다', { timeout: 15_000 });
  await page.getByTestId('link-notice-reload').click();
  await expect(notice(page)).toBeHidden();
  // 캐드가 열고 있어 읽을 수 없는 동안에도 저장한 것은 알린다
  await page.evaluate(() => {
    const read = Blob.prototype.arrayBuffer;
    (window as any).__release = () => (Blob.prototype.arrayBuffer = read);
    Blob.prototype.arrayBuffer = () => Promise.reject(new DOMException('', 'NotReadableError'));
  });
  copyFileSync(a, file);
  await expect(notice(page)).toContainText('캐드가 파일을 잡고 있어', { timeout: 15_000 });
  await expect(page.getByTestId('link-source')).toContainText('바뀜');
  await page.getByTestId('link-notice-reload').click();
  await expect(page.getByTestId('toast')).toContainText('다른 프로그램이 파일을 잡고 있습니다');
  await page.evaluate(() => (window as any).__release());
  await expect(notice(page)).not.toContainText('잡고', { timeout: 15_000 });
  await page.getByTestId('link-notice-reload').click();
  await expect(notice(page)).toBeHidden();
  await expect(page.getByTestId('link-source')).toContainText('최신');
});

test('원본의 자리를 모르는 링크는 그렇다고 알리고, 폴더를 고르면 지켜본다', async ({ page }) => {
  test.setTimeout(90_000);
  await write(page, '도면/평면.dxf', dxf(1));
  await page.evaluate(() => ((window as any).__open = (window as any).showOpenFilePicker, delete (window as any).showOpenFilePicker));
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('rb-link').click()]);
  await chooser.setFiles({ name: '평면.dxf', mimeType: 'application/dxf', buffer: Buffer.from(dxf(1)) });
  await expect(notice(page)).toContainText('원본의 자리를 몰라', { timeout: 20_000 });
  await page.getByTestId('link-notice-folder').click();
  await expect(page.getByTestId('link-source')).toContainText('최신', { timeout: 15_000 });
  await expect(notice(page)).toBeHidden();
  await write(page, '도면/평면.dxf', dxf(2));
  await expect(notice(page)).toContainText('원본이 바뀌었습니다', { timeout: 15_000 });
});
