import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// .obm 저장·열기: 내려받기 방식(파일 API 없는 브라우저)과 덮어쓰기 방식(크롬·엣지, 파일 창은 흉내)

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const title = (page: Page) => page.getByTestId('file-name');
const toast = (page: Page) => page.getByTestId('toast');
const doc = (page: Page) => page.evaluate(() => (window as any).__openbim.store.doc);
const addBox = (page: Page, x = 0) =>
  page.evaluate((x) => {
    const o = (window as any).__openbim;
    o.app.run({ command: 'extrusion.create', args: { levelId: o.store.query().levels()[0].id, profile: [[x, 0], [x + 1000, 0], [x + 1000, 1000], [x, 1000]], height: 3000 } });
  }, x);

test.beforeEach(async ({ page }) => {
  page.on('filechooser', () => {}); // 파일 창 가로채기를 처음부터 켜 둔다 (기다리기 시작할 때 켜면 단축키가 먼저 눌려 놓칠 때가 있다)
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('내려받기 저장 → 새로 만들기 → 열기: 모델이 그대로, 저장 안 함 표시와 물음', async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as any).showSaveFilePicker;
    delete (window as any).showOpenFilePicker;
  });
  await page.goto('/');
  await expect(title(page)).toHaveText('제목 없음');
  await addBox(page);
  await expect(title(page)).toHaveText('● 제목 없음');
  // 실행 취소로 처음 상태가 되면 저장할 것 없음
  await page.keyboard.press('Control+z');
  await expect(title(page)).toHaveText('제목 없음');
  await page.keyboard.press('Control+y');
  const saved = await doc(page);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  expect(dl.suggestedFilename()).toBe('새 프로젝트.obm');
  const path = await dl.path();
  expect(readFileSync(path).subarray(0, 2).toString()).toBe('PK');
  await expect(title(page)).toHaveText('새 프로젝트.obm');
  // 더 고친 뒤 새로 만들기 → 물음: 취소하면 그대로, 저장 안 함이면 비움
  await addBox(page, 5000);
  await rb(page, 'file-new');
  await expect(page.getByTestId('unsaved-dialog')).toBeVisible();
  await page.screenshot({ path: 'test-results/unsaved.png' });
  await page.keyboard.press('Escape');
  expect(Object.keys((await doc(page)).entities).length).toBeGreaterThan(Object.keys(saved.entities).length);
  await rb(page, 'file-new');
  await page.getByTestId('unsaved-discard').click();
  await expect(title(page)).toHaveText('제목 없음');
  expect(await page.evaluate(() => (window as any).__openbim.store.query().all('element').length)).toBe(0);
  // 열기
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), rb(page, 'file-open')]);
  await chooser.setFiles({ name: '별관.obm', mimeType: 'application/zip', buffer: readFileSync(path) });
  await expect(title(page)).toHaveText('별관.obm');
  expect(await doc(page)).toEqual(saved);
  expect(await page.evaluate(() => (window as any).__openbim.app.modelView.ids().length)).toBe(1);
  await expect(page.getByTestId('rb-undo')).toBeDisabled();
  // 엉뚱한 파일은 까닭을 알리고 지금 모델을 그대로 둔다
  const [c2] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')]);
  await c2.setFiles({ name: 'x.obm', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  await expect(toast(page)).toHaveText('.obm 파일이 아닙니다');
  expect(await doc(page)).toEqual(saved);
});

test('덮어쓰기 저장: 처음 한 번만 묻고, 다른 이름으로는 다시 묻고, 취소·실패는 저장 안 됨으로 남음', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.__disk = {};
    w.__asked = 0;
    const handle = (name: string) => ({
      name,
      getFile: async () => new File([w.__disk[name]], name),
      createWritable: async () => {
        if (w.__fail) throw new DOMException('x', 'NotAllowedError');
        let buf: Uint8Array;
        return { write: async (d: Uint8Array) => void (buf = d.slice()), close: async () => void (w.__disk[name] = buf) };
      },
    });
    w.showSaveFilePicker = async () => {
      w.__asked++;
      if (!w.__next) throw new DOMException('x', 'AbortError');
      return handle(w.__next);
    };
    w.showOpenFilePicker = async () => [handle(w.__next)];
  });
  await page.goto('/');
  const asked = () => page.evaluate(() => (window as any).__asked);
  const set = (k: string, v: unknown) => page.evaluate(([k, v]) => void ((window as any)[k as string] = v), [k, v]);
  await addBox(page);
  await page.keyboard.press('Control+s'); // 취소
  await expect.poll(asked).toBe(1);
  await expect(title(page)).toHaveText('● 제목 없음');
  await set('__next', 'a.obm');
  await rb(page, 'file-save');
  await expect(title(page)).toHaveText('a.obm');
  await addBox(page, 3000);
  await page.keyboard.press('Control+s');
  await expect(title(page)).toHaveText('a.obm');
  expect(await asked()).toBe(2); // 두 번째 저장은 묻지 않음
  await addBox(page, 6000);
  await set('__fail', true);
  await page.keyboard.press('Control+s');
  await expect(toast(page)).toContainText('저장하지 못했습니다');
  await expect(title(page)).toHaveText('● a.obm');
  await set('__fail', false);
  await set('__next', 'b.obm');
  await page.keyboard.press('Control+Shift+S');
  await expect(title(page)).toHaveText('b.obm');
  // a.obm(요소 둘)을 열고 고쳐 저장하면 a.obm에
  await set('__next', 'a.obm');
  await rb(page, 'file-open');
  await expect(title(page)).toHaveText('a.obm');
  expect(await page.evaluate(() => (window as any).__openbim.store.query().all('element').length)).toBe(2);
  const before = await asked();
  await addBox(page, 9000);
  await page.keyboard.press('Control+s');
  await expect(title(page)).toHaveText('a.obm');
  expect(await asked()).toBe(before);
});

test('편집 중에는 저장을 막고, 불리언 요소·평면도가 있는 파일도 열린다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    delete (window as any).showSaveFilePicker;
    delete (window as any).showOpenFilePicker;
  });
  await page.goto('/');
  await rb(page, 'inPlace');
  await page.keyboard.press('Control+s');
  await expect(toast(page)).toContainText('편집을 먼저 끝내세요');
  await rb(page, 'ip-cancel');
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    o.app.run({ command: 'level.create', args: { elevation: 3000 } });
    o.app.run({ command: 'inPlace.create', args: { levelId: o.store.query().levels()[0].id, forms: [{ kind: 'sweep', plane: { z: 0 }, path: { points: [[0, 0], [4000, 0], [4000, 3000]] }, profile: [[-50, 0], [50, 0], [50, 200], [-50, 200]] }] } });
  });
  const [dl] = await Promise.all([page.waitForEvent('download'), rb(page, 'file-save')]);
  const buffer = readFileSync(await dl.path());
  await page.getByTestId('browser-view-레벨 1').click(); // 평면도를 연 채로 다른 파일을 열어도 3D 뷰부터
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), rb(page, 'file-open')]);
  await chooser.setFiles({ name: 's.obm', mimeType: 'application/zip', buffer });
  await expect(title(page)).toHaveText('s.obm');
  await expect(page.getByTestId('browser-view-레벨 +3000')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__openbim.app.activeView().viewType)).toBe('3d');
  await page.evaluate(() => (window as any).__openbim.app.select((window as any).__openbim.store.query().all('element')[0].id));
  await expect(page.getByTestId('prop-volume')).toContainText('0.1400 m³', { timeout: 60_000 });
  await page.keyboard.press('Escape');
  await page.screenshot({ path: 'test-results/file-opened.png' });
});
