import { expect, test } from '@playwright/test';

const URL = 'https://feedback.bimbly.org/';
const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };

test('피드백: 실패하면 글이 남고, 다시 보내면 그림과 함께 간다', async ({ page }) => {
  let status = 502;
  const got: any[] = [];
  await page.route(URL, async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
    got.push(r.request().postDataJSON());
    return r.fulfill({ status, headers, json: {} });
  });
  await page.goto('/');
  await page.getByTestId('feedback-button').click();
  await expect(page.getByTestId('fb-send')).toBeDisabled();
  await page.getByTestId('fb-idea').check();
  await page.getByTestId('fb-text').pressSequentially('WA 벽 해치가 있으면 좋겠어요');
  await expect(page.getByTestId('fb-image')).toBeChecked();
  await page.screenshot({ path: 'test-results/feedback.png' });
  await page.getByTestId('fb-send').click();
  await expect(page.getByTestId('fb-state')).toContainText('보내지 못했습니다');
  // 닫았다 열어도 글과 종류가 남는다
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('feedback-dialog')).toHaveCount(0);
  await page.getByTestId('feedback-button').click();
  await expect(page.getByTestId('fb-text')).toHaveValue('WA 벽 해치가 있으면 좋겠어요');
  await expect(page.getByTestId('fb-idea')).toBeChecked();
  await expect(page.getByTestId('fb-image')).toBeChecked();
  status = 201;
  await page.getByTestId('fb-send').click();
  await expect(page.getByTestId('feedback-dialog')).toHaveCount(0);
  expect(got[1]).toMatchObject({ kind: 'idea', text: 'WA 벽 해치가 있으면 좋겠어요' });
  expect(got[1].image).toMatch(/^\/9j\//);
  expect(Object.keys(got[1].info)).toContain('모델 버전');
});

test('피드백: 그림을 끄면 글만 간다. 좁은 창에서도 단추가 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  let body: any;
  await page.route(URL, (r) => {
    if (r.request().method() === 'POST') body = r.request().postDataJSON();
    return r.fulfill({ status: 201, headers, json: {} });
  });
  await page.goto('/');
  await page.getByTestId('lang-en').click();
  await expect(page.getByTestId('app-stage')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: 'test-results/feedback-en.png' });
  await page.getByTestId('feedback-button').click();
  await page.getByTestId('fb-text').fill('How do I draw a roof?');
  await expect(page.getByTestId('fb-image')).toBeChecked();
  await page.getByTestId('fb-image').uncheck();
  await page.getByTestId('fb-send').click();
  await expect(page.getByTestId('feedback-dialog')).toHaveCount(0);
  expect(body.image).toBeUndefined();
});
