import { expect, test, type BrowserContext, type Page } from '@playwright/test';

// 자동 저장·복구: 탭이 죽거나 닫혀도 모델, 인플레이스 형상, 그리던 스케치·3D 경로를 되살린다

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const type = async (page: Page, ...texts: string[]) => {
  for (const x of texts) {
    await page.keyboard.type(x);
    await page.keyboard.press('Enter');
  }
};
const dialog = (page: Page) => page.getByTestId('recover-dialog');
const elements = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().all('element').length);
const doc = (page: Page) => page.evaluate(() => (window as any).__openbim.store.doc);
const flush = (page: Page) => page.evaluate(() => (window as any).__openbim.app.autosave.flush());
/** 시작할 때의 복구 확인이 끝났나 */
const ready = (page: Page) => page.waitForFunction(() => (window as any).__openbim?.app.autosave.paused === false);
const addBox = (page: Page, x = 0) =>
  page.evaluate((x) => {
    const o = (window as any).__openbim;
    o.app.run({ command: 'extrusion.create', args: { levelId: o.store.query().levels()[0].id, profile: [[x, 0], [x + 1000, 0], [x + 1000, 1000], [x, 1000]], height: 3000 } });
  }, x);

const errors: string[] = [];
const watch = (page: Page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
};
const open = async (context: BrowserContext) => {
  const page = await context.newPage();
  watch(page);
  await page.goto('/');
  return page;
};
const restore = async (page: Page) => {
  await page.getByTestId('recover-0').click();
  await expect(page.getByTestId('toast')).toHaveText('작업을 복구했습니다');
};
/** 묻지 않고 탭이 사라짐 */
const kill = (page: Page) => page.close({ runBeforeUnload: false });

test.beforeEach(() => void (errors.length = 0));
test.afterEach(() => expect(errors).toEqual([]));

test('모델: 스스로 저장하고, 탭이 죽은 뒤 되살리면 저장 안 함 상태로 이어진다', async ({ context }) => {
  let page = await open(context);
  await ready(page);
  await expect(page.getByTestId('autosave')).toHaveText('');
  await addBox(page);
  await expect(page.getByTestId('autosave')).toHaveText(/^자동 저장 \d+:\d\d$/); // 쉬면 스스로
  const before = await doc(page);
  const crashed = page.waitForEvent('crash');
  void page.goto('chrome://crash').catch(() => {});
  await crashed;
  page = await open(context);
  await expect(dialog(page)).toBeVisible();
  await expect(page.getByTestId('recover-item')).toHaveCount(1);
  await expect(page.getByTestId('recover-item')).toContainText('제목 없음');
  await expect(page.getByTestId('recover-item')).toContainText('요소 1개');
  await page.screenshot({ path: 'test-results/recover.png' });
  await restore(page);
  await expect(page.getByTestId('file-name')).toHaveText('● 제목 없음');
  expect(await doc(page)).toEqual(before);
  // 복구한 뒤 손대지 않고 다시 죽어도 남아 있다
  await kill(page);
  page = await open(context);
  await expect(page.getByTestId('recover-item')).toHaveCount(1);
  await restore(page);
  expect(await elements(page)).toBe(1);
  await kill(page);
});

test('저장하거나 변경을 버리면 되살릴 것이 없다', async ({ context }) => {
  await context.addInitScript(() => {
    delete (window as any).showSaveFilePicker;
    delete (window as any).showOpenFilePicker;
  });
  let page = await open(context);
  await ready(page);
  await addBox(page);
  await flush(page);
  await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  await expect(page.getByTestId('autosave')).toHaveText('');
  await addBox(page, 3000);
  await flush(page);
  await rb(page, 'file-new');
  await page.getByTestId('unsaved-discard').click();
  await expect(page.getByTestId('autosave')).toHaveText('');
  await kill(page);
  page = await open(context);
  await ready(page);
  await expect(dialog(page)).toHaveCount(0);
});

test('인플레이스 형상과 그리던 보이드 스케치까지 되살리고 이어서 완료한다', async ({ context }) => {
  test.setTimeout(90_000);
  let page = await open(context);
  await ready(page);
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await page.getByTestId('prop-sk-end').fill('3000');
  await page.getByTestId('prop-sk-end').press('Enter');
  await type(page, '0,0', '4000,3000');
  await rb(page, 'finish');
  await rb(page, 'ip-void');
  await page.getByTestId('prop-sk-end').fill('2000');
  await page.getByTestId('prop-sk-end').press('Enter');
  await type(page, '1000,1000', '1000,1000');
  const sketch = (p: Page) => p.evaluate(() => (window as any).__openbim.app.sketch.draft);
  const before = await sketch(page);
  await flush(page);
  await kill(page);

  page = await open(context);
  await expect(page.getByTestId('recover-item')).toContainText('모델 인플레이스 편집 중(형상 1개) · 스케치 그리는 중');
  await restore(page);
  await expect(page.getByTestId('tab-context')).toHaveText('수정 | 보이드 익스트루전 스케치');
  expect(await sketch(page)).toEqual(before);
  await rb(page, 'finish');
  await expect(page.getByTestId('prop-ip-forms')).toContainText('솔리드 1개 · 보이드 1개');
  await rb(page, 'ip-finish');
  await expect(page.getByTestId('prop-volume')).toContainText('34.0000 m³', { timeout: 60_000 }); // 36 − 2
  expect(await elements(page)).toBe(1);
});

test('있던 인플레이스 모델을 고치던 중이면 같은 요소로 되살린다', async ({ context }) => {
  test.setTimeout(90_000);
  let page = await open(context);
  await ready(page);
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await type(page, '0,0', '4000,3000');
  await rb(page, 'finish');
  await rb(page, 'ip-finish');
  const id = await page.evaluate(() => (window as any).__openbim.store.query().all('element')[0].id);
  await page.evaluate((x) => (window as any).__openbim.app.enterInPlace(x), id);
  await page.evaluate(() => {
    const ip = (window as any).__openbim.app.inPlace;
    ip.select(ip.forms[0].id);
    (window as any).__openbim.app.refresh();
  });
  await page.getByTestId('prop-form-end').fill('1500');
  await page.getByTestId('prop-form-end').press('Enter');
  await flush(page);
  await kill(page);
  page = await open(context);
  await restore(page);
  await expect(page.getByTestId('prop-form-end')).toHaveValue('1500.00');
  await rb(page, 'ip-finish');
  expect(await page.evaluate(() => (window as any).__openbim.store.query().all('element').map((e: any) => e.id))).toEqual([id]);
  await expect(page.getByTestId('prop-volume')).toContainText('18.0000 m³', { timeout: 60_000 });
});

test('그리던 3D 경로와 끝나지 않은 선', async ({ context }) => {
  let page = await open(context);
  await ready(page);
  // 익스트루전 스케치: 이어 그리던 선
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await rb(page, 'tool-line');
  await type(page, '0,0', '3000,0', '0,2000');
  const chain = (p: Page) => p.evaluate(() => (window as any).__openbim.app.sketch.session.state.chain);
  const before = await chain(page);
  expect(before.length).toBe(3);
  await flush(page);
  await kill(page);
  page = await open(context);
  await restore(page);
  expect(await chain(page)).toEqual(before);
  // 실행 취소하면 복구하기 전(빈 스케치)으로
  await page.keyboard.press('Control+z');
  expect(await chain(page)).toEqual([]);
  await rb(page, 'cancel');
  // 3D 경로
  await page.evaluate(() => {
    const app = (window as any).__openbim.app;
    app.drawPath3d({ kind: 'path', void: false, edit: null, plane: { kind: 'level' } }, { points: [[0, 0, 0], [3000, 0, 1500], [5000, 0, 1500]] });
  });
  await flush(page);
  await kill(page);
  page = await open(context);
  await expect(page.getByTestId('recover-item')).toContainText('3D 경로 그리는 중');
  await restore(page);
  expect(await page.evaluate(() => (window as any).__openbim.app.op.points)).toEqual([[0, 0, 0], [3000, 0, 1500], [5000, 0, 1500]]);
});

test('탭 두 개: 살아 있는 탭의 작업은 묻지 않고, 버리기는 두 번 눌러야 지운다', async ({ context }) => {
  const a = await open(context);
  await ready(a);
  await addBox(a);
  await flush(a);
  const b = await open(context);
  await ready(b);
  await expect(dialog(b)).toHaveCount(0);
  await addBox(b);
  await addBox(b, 2000);
  await flush(b);
  await kill(a);
  await kill(b);
  let c = await open(context);
  await expect(c.getByTestId('recover-item')).toHaveCount(2);
  await expect(c.getByTestId('recover-item').first()).toContainText('요소 2개'); // 새것부터
  await c.getByTestId('recover-discard-0').click();
  await expect(c.getByTestId('recover-discard-0')).toHaveText('정말 버리기');
  await c.getByTestId('recover-discard-0').click();
  await expect(c.getByTestId('recover-item')).toHaveCount(1);
  await c.getByTestId('recover-later').click();
  await ready(c);
  expect(await elements(c)).toBe(0);
  await kill(c);
  // 나중에 한 것은 다음에 또 묻는다
  c = await open(context);
  await expect(c.getByTestId('recover-item')).toHaveCount(1);
  await expect(c.getByTestId('recover-item')).toContainText('요소 1개');
});

test('편집 상태가 망가져도 모델은 되살리고, 모델이 망가지면 까닭을 알린다', async ({ context }) => {
  const tamper = (page: Page, what: 'edit' | 'doc') =>
    page.evaluate(
      (what) =>
        new Promise<void>((ok) => {
          const r = indexedDB.open('openbim-kr', 1);
          r.onsuccess = () => {
            const s = r.result.transaction('drafts', 'readwrite').objectStore('drafts');
            s.getAll().onsuccess = (e: any) => {
              const d = e.target.result[0];
              if (what === 'edit') d.edit.inPlace = { editingId: null, forms: null, selected: null };
              else d.doc = { formatVersion: 1 };
              s.put(d).onsuccess = () => ok();
            };
          };
        }),
      what,
    );
  let page = await open(context);
  await ready(page);
  await addBox(page);
  await flush(page);
  await tamper(page, 'edit');
  await kill(page);
  page = await open(context);
  await page.getByTestId('recover-0').click();
  await expect(page.getByTestId('toast')).toHaveText('모델은 복구했지만 편집 중이던 내용은 되살리지 못했습니다');
  expect(await elements(page)).toBe(1);
  expect(await page.evaluate(() => (window as any).__openbim.app.inPlace)).toBeNull();
  await flush(page);
  await tamper(page, 'doc');
  await kill(page);
  page = await open(context);
  await page.getByTestId('recover-0').click();
  await expect(page.getByTestId('toast')).toHaveText('자동 저장된 작업을 읽을 수 없습니다');
  expect(await elements(page)).toBe(0);
});
