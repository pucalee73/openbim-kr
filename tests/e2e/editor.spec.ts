import { expect, test, type Page } from '@playwright/test';

// 편집기 조작 테스트: 실제 마우스·키보드 입력으로 스케치 → 명령 → 모델을 확인한다.

const app = (page: Page) => page.evaluate(() => (window as any).__openbim.app);
const count = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().all('element').length);
const undoLabel = (page: Page) => page.evaluate(() => (window as any).__openbim.store.undoLabel ?? null);

/** 평면 시점으로 고정 (뷰큐브 '위'와 같음) */
async function planView(page: Page, cx = 6000, cy = 3000, half = 7000) {
  await page.evaluate(([x, y, h]) => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = -Math.PI / 2;
    v.view.phi = Math.PI / 2 - 1e-4;
    v.view.target.set(x, y, 0);
    v.view.halfHeight = h;
    v.updateCamera();
  }, [cx, cy, half]);
}

/** 모델 좌표 → 페이지 좌표 */
async function screen(page: Page, x: number, y: number, z = 0) {
  return page.evaluate(([x, y, z]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z]);
}

async function typeValue(page: Page, text: string) {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await planView(page);
});

test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('직사각형을 숫자로 그려 완료 → 요소 1개, 실행 취소 1단계', async ({ page }) => {
  await rb(page, 'extrude');
  await expect(page.getByTestId('tab-context')).toHaveText('수정 | 익스트루전 작성');
  await typeValue(page, '0,0');
  await typeValue(page, '4000,3000');
  await expect(page.getByTestId('prop-loops')).toContainText('1개');
  await rb(page, 'finish');
  expect(await count(page)).toBe(1);
  expect(await undoLabel(page)).toBe('익스트루전 만들기');
  await expect(page.getByTestId('prop-footprintArea')).toContainText('12.0000 m²');
  await page.keyboard.press('Control+z');
  expect(await count(page)).toBe(0);
  await page.keyboard.press('Control+y');
  expect(await count(page)).toBe(1);
});

test('호·원·다각형·모깎기·간격띄우기 → 루프마다 요소, 명령 1회', async ({ page }) => {
  await rb(page, 'extrude');
  // 직사각형 + 한 모서리 모깎기
  await typeValue(page, '0,0');
  await typeValue(page, '4000,3000');
  await rb(page, 'tool-fillet');
  const corner = await screen(page, 4000, 3000);
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.click(corner.x, corner.y);
  await expect(page.getByTestId('toast')).toHaveText('R 300 모깎기');
  // 바깥쪽 간격띄우기 (아래 변 바로 밖을 클릭)
  await rb(page, 'tool-offset');
  const below = await screen(page, 2000, -15);
  await page.mouse.move(below.x, below.y);
  await page.mouse.click(below.x, below.y);
  await expect(page.getByTestId('toast')).toHaveText('바깥쪽으로 100 mm 간격띄우기');
  // 원
  await rb(page, 'tool-circle');
  await typeValue(page, '8000,1500');
  await typeValue(page, '1000');
  // 선 → 호(반지름 입력) → 선으로 D자형, Enter로 닫기
  await rb(page, 'tool-line');
  await typeValue(page, '11000,0');
  await typeValue(page, '15000,0');
  await rb(page, 'tool-arc');
  await typeValue(page, '15000,3000');
  await typeValue(page, '2000');
  await rb(page, 'tool-line');
  await typeValue(page, '11000,3000');
  await page.keyboard.press('Enter');
  // 정육각형
  await rb(page, 'tool-polygon');
  await typeValue(page, '0,6000');
  await typeValue(page, '1000');
  await expect(page.getByTestId('prop-loops')).toContainText('5개');
  // 스케치 안 실행 취소·다시 실행
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('prop-loops')).toContainText('4개');
  await page.keyboard.press('Control+y');
  await expect(page.getByTestId('prop-loops')).toContainText('5개');

  await rb(page, 'finish');
  expect(await count(page)).toBe(5);
  const arcs = await page.evaluate(() =>
    (window as any).__openbim.store.query().all('element').map((e: any) => e.recipe.profile.arcs?.length ?? 0).sort(),
  );
  expect(arcs).toEqual([0, 1, 1, 1, 2]);
  await page.keyboard.press('Control+z');
  expect(await count(page)).toBe(0); // 다섯 개가 실행 취소 1단계
});

test('그립 클릭으로 높이 입력, 속성창으로 높이 변경', async ({ page }) => {
  await rb(page, 'extrude');
  await typeValue(page, '0,0');
  await typeValue(page, '3000,3000');
  await rb(page, 'finish');
  // 3D 시점에서 윗면 그립 클릭 → +500
  await page.evaluate(() => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = -Math.PI / 4;
    v.view.phi = 0.5;
    v.updateCamera();
    v.fit();
  });
  const grip = page.getByTestId('grip-top');
  await expect(grip).toBeVisible();
  await grip.click();
  await typeValue(page, '500');
  await expect(page.getByTestId('prop-height')).toHaveValue('3500.00');
  expect(await undoLabel(page)).toBe('익스트루전 편집');
  await page.getByTestId('prop-height').fill('2400');
  await page.getByTestId('prop-height').press('Enter');
  await expect(page.getByTestId('prop-height')).toHaveValue('2400.00');
  expect(await undoLabel(page)).toBe('속성 변경');
});

test('더블클릭 스케치 편집: 꼭짓점 드래그 후 완료하면 같은 요소가 바뀐다', async ({ page }) => {
  await rb(page, 'extrude');
  await typeValue(page, '0,0');
  await typeValue(page, '4000,3000');
  await rb(page, 'finish');
  const id = await page.evaluate(() => (window as any).__openbim.app.selected);
  const inside = await screen(page, 2000, 1500, 3000);
  await page.mouse.dblclick(inside.x, inside.y);
  await expect(page.getByTestId('tab-context')).toHaveText('수정 | 익스트루전 편집');
  const v = await screen(page, 4000, 3000);
  const to = await screen(page, 5000, 3000);
  await page.mouse.move(v.x, v.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await rb(page, 'finish');
  const outer = await page.evaluate((id) => (window as any).__openbim.store.query().get(id, 'element').recipe.profile.outer, id);
  expect(outer).toContainEqual([5000, 3000]);
  expect(await count(page)).toBe(1);
  expect(await undoLabel(page)).toBe('익스트루전 편집');
});

test('IFC 내보내기: 호는 IfcIndexedPolyCurve로', async ({ page }) => {
  await rb(page, 'extrude');
  await rb(page, 'tool-circle');
  await typeValue(page, '0,0');
  await typeValue(page, '1000');
  await rb(page, 'finish');
  await rb(page, 'ifc');
  await expect(page.getByTestId('ifc-dialog')).toBeVisible();
  const text = await page.getByTestId('ifc-text').inputValue();
  expect(text).toContain("FILE_SCHEMA(('IFC4'))");
  expect(text.match(/IFCARCINDEX\(/g)).toHaveLength(2);
  await expect(page.getByTestId('ifc-download')).toHaveAttribute('download', /\.ifc$/);
  await page.getByTestId('ifc-close').click();
  await expect(page.getByTestId('ifc-dialog')).toBeHidden();
});

// ── 작업 5 나머지: 우클릭 끝내기, 모깎기 호(두 선), 중심-끝 호, 접선 끝 호, 선 선택 ──

const sketchCounts = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__openbim.app.sketch.session.state;
    return { loops: s.loops.length, opens: s.opens.length, chain: s.chain.length };
  });

async function clickAt(page: Page, x: number, y: number, button: 'left' | 'right' = 'left') {
  const p = await screen(page, x, y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y, { button });
}

test('우클릭으로 선 끝내기 → 열린 선 둘을 모깎기 호로 이어 닫기', async ({ page }) => {
  await rb(page, 'extrude');
  await rb(page, 'tool-line');
  await typeValue(page, '0,0');
  await typeValue(page, '3000,0');
  await clickAt(page, 3000, 800, 'right');
  await expect(page.getByTestId('toast')).toHaveText('선 끝냄 — 열린 선으로 남음');
  expect(await sketchCounts(page)).toEqual({ loops: 0, opens: 1, chain: 0 });
  await typeValue(page, '4000,1000');
  await typeValue(page, '4000,3000');
  await typeValue(page, '0,3000');
  await typeValue(page, '0,1000');
  await clickAt(page, 2000, 2000, 'right');
  await expect(page.getByTestId('prop-opens')).toContainText('2개');
  // 닫히지 않은 채로 [완료] → 거부, 스케치는 그대로
  await rb(page, 'finish');
  await expect(page.getByTestId('toast')).toContainText('닫히지 않은 선이 2개');
  expect(await count(page)).toBe(0);
  // 모깎기 호: 아래 선 → 오른쪽 선 (교점까지 늘여 이음), 다시 아래 선 → 왼쪽 선 (닫힘)
  await rb(page, 'tool-fillet');
  await clickAt(page, 1500, 0);
  await expect(page.getByTestId('toast')).toHaveText('두 번째 선을 클릭하세요');
  await clickAt(page, 4000, 2000);
  expect(await sketchCounts(page)).toEqual({ loops: 0, opens: 1, chain: 0 });
  await clickAt(page, 1000, 0);
  await clickAt(page, 0, 2000);
  expect(await sketchCounts(page)).toEqual({ loops: 1, opens: 0, chain: 0 });
  await rb(page, 'finish');
  expect(await count(page)).toBe(1);
  const arcs = await page.evaluate(() => (window as any).__openbim.store.query().all('element')[0].recipe.profile.arcs.length);
  expect(arcs).toBe(2);
});

test('중심-끝 호: 커서를 돌린 방향으로 반원, 선으로 이어 닫기', async ({ page }) => {
  await rb(page, 'extrude');
  await rb(page, 'tool-arcCenter');
  await clickAt(page, 8000, 1500);
  await clickAt(page, 9000, 1500);
  for (let a = 15; a <= 180; a += 15) {
    const p = await screen(page, 8000 + 1000 * Math.cos((a * Math.PI) / 180), 1500 + 1000 * Math.sin((a * Math.PI) / 180));
    await page.mouse.move(p.x, p.y);
  }
  await clickAt(page, 7000, 1500);
  expect(await sketchCounts(page)).toEqual({ loops: 0, opens: 1, chain: 0 });
  await rb(page, 'tool-line');
  await typeValue(page, '7000,1500');
  await typeValue(page, '9000,1500');
  await clickAt(page, 8000, 0, 'right');
  expect(await sketchCounts(page)).toEqual({ loops: 1, opens: 0, chain: 0 });
  await rb(page, 'finish');
  // 반원이 위쪽(반시계)으로 그려졌는지: 면적 = π·1000²/2, 호 중간점 y > 1500
  const el = await page.evaluate(() => (window as any).__openbim.store.query().all('element')[0].recipe.profile);
  expect(el.arcs).toHaveLength(1);
  expect(el.arcs[0].mid[1]).toBeGreaterThan(2400);
  await expect(page.getByTestId('prop-footprintArea')).toContainText('1.5708 m²');
});

test('접선 끝 호: 선에서 이어 반원, Enter로 닫기 · 선 선택으로 같은 외곽 복사', async ({ page }) => {
  await rb(page, 'extrude');
  await rb(page, 'tool-line');
  await typeValue(page, '0,0');
  await typeValue(page, '2000,0');
  await rb(page, 'tool-arcTangent');
  await clickAt(page, 2000, 2000);
  await rb(page, 'tool-line');
  await typeValue(page, '0,2000');
  await page.keyboard.press('Enter');
  expect(await sketchCounts(page)).toEqual({ loops: 1, opens: 0, chain: 0 });
  await rb(page, 'finish');
  expect(await count(page)).toBe(1);
  await expect(page.getByTestId('prop-footprintArea')).toContainText(`${((4e6 + (Math.PI * 1e6) / 2) / 1e6).toFixed(4)} m²`);

  // 선 선택: 방금 만든 요소의 모서리 네 개를 골라 같은 외곽의 새 요소
  await page.keyboard.press('Escape');
  await rb(page, 'extrude');
  await rb(page, 'tool-pick');
  for (const [x, y] of [[1000, 0], [3000, 1000], [1000, 2000], [0, 1000]] as const) await clickAt(page, x, y);
  expect(await sketchCounts(page)).toEqual({ loops: 1, opens: 0, chain: 0 });
  await rb(page, 'finish');
  expect(await count(page)).toBe(2);
  const areas = await page.evaluate(() => {
    const { store } = (window as any).__openbim;
    return store.query().all('element').map((e: any) => Math.round(store.query().derived(e, store.registry).footprintArea));
  });
  expect(areas[0]).toBe(areas[1]);
});
