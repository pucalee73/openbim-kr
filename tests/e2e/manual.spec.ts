import { expect, test } from '@playwright/test';

test('사용법: 목차, 찾기, 업데이트 표시와 이어 보기', async ({ page }) => {
  await page.goto('/');
  // 처음 온 사람에게는 점이 없다
  await expect(page.getByTestId('manual-button')).not.toHaveClass(/new/);
  await page.getByTestId('manual-button').click();
  await expect(page.getByTestId('man-page')).toContainText('빔블리는 어떤 프로그램인가요');
  await page.screenshot({ path: 'test-results/about.png' });
  await page.getByTestId('man-first').click();
  await expect(page.getByTestId('man-page')).toContainText('처음 시작하기');
  await page.getByTestId('man-wall').click();
  await expect(page.getByTestId('man-page')).toContainText('안 되는 것');
  await page.screenshot({ path: 'test-results/manual.png' });
  await page.getByTestId('man-search').pressSequentially('난간');
  await expect(page.getByTestId('man-toc').locator('button').first()).toBeVisible();
  await expect(page.getByTestId('man-wall')).toHaveCount(0);
  await page.getByTestId('man-search').fill('없는낱말');
  await expect(page.getByTestId('man-page')).toContainText('맞는 내용이 없습니다');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('manual-dialog')).toHaveCount(0);
  // 안 본 업데이트가 있으면 점이 붙고, 열면 업데이트부터
  await page.evaluate(() => localStorage.setItem('openbim-kr.updates', JSON.stringify({ person: '2026-12-29-06', claude: '2026-12-29-06' })));
  await page.reload();
  await expect(page.getByTestId('manual-button')).toHaveClass(/new/);
  await page.getByTestId('manual-button').click();
  await expect(page.locator('.man-new').first()).toBeVisible();
  await expect(page.getByTestId('manual-button')).not.toHaveClass(/new/);
  await page.screenshot({ path: 'test-results/updates.png' });
  await page.locator('.man-see button').first().click();
  await expect(page.getByTestId('man-tab-manual')).toHaveClass(/primary/);
  await page.getByTestId('man-close').click();
  await page.reload();
  await expect(page.getByTestId('manual-button')).not.toHaveClass(/new/);
});

test('웹 문서로도 나온다', async ({ request }) => {
  const md = await (await request.get('/manual.md')).text();
  expect(md).toContain('# BIMBLY 사용법');
  expect(md).toContain('## 업데이트');
  expect(await (await request.get('/manual.en.md')).text()).toContain('## Updates');
  expect(await (await request.get('/llms.txt')).text()).toContain('manual.md');
});
