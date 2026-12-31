import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { issueOf, LIMITS, plain, readFeedback } from '../../feedback/worker.js';

const env = { GITHUB_REPO: 'a/b', GITHUB_TOKEN: 'secret', ALLOWED_ORIGINS: 'https://bimbly.org' };
const post = (data: unknown, origin = 'https://bimbly.org', more = {}) => worker.fetch(new Request('https://feedback.bimbly.org', { method: 'POST', headers: { origin }, body: typeof data === 'string' ? data : JSON.stringify(data) }), { ...env, ...more });
const good = { kind: 'bug', text: '벽이 안 그려져요', contact: 'a@b.kr', info: { '모델 버전': '39' }, image: '/9j/AAAA' };
afterEach(() => vi.unstubAllGlobals());

/** 깃헙 흉내. fail에 든 주소는 실패한다 */
function fake(fail = '') {
  const calls: { url: string; body: any; auth: string }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: any) => {
    calls.push({ url, body: JSON.parse(init.body), auth: init.headers.authorization });
    return fail && url.includes(fail) ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ content: { html_url: 'https://github.com/a/b/blob/main/images/x.jpg' } }), { status: 201 });
  });
  return calls;
}

describe('피드백 워커', () => {
  it('그림을 저장하고 라벨이 붙은 이슈를 만든다. 답에는 깃헙 것이 섞이지 않는다', async () => {
    const calls = fake();
    const r = await post(good);
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ ok: true });
    expect(r.headers.get('access-control-allow-origin')).toBe('https://bimbly.org');
    expect(calls[0]!.url).toMatch(/repos\/a\/b\/contents\/images\/\d{4}-\d{2}\/[\w-]+\.jpg$/);
    expect(calls[1]).toMatchObject({ url: 'https://api.github.com/repos/a/b/issues', auth: 'Bearer secret', body: { title: '[오류] 벽이 안 그려져요', labels: ['피드백', '오류'] } });
    expect(calls[1]!.body.body).toContain('blob/main/images/x.jpg?raw=true');
    expect(calls[1]!.body.body).toContain('모델 버전: 39');
  });
  it('그림을 못 넣어도 글은 남긴다', async () => {
    const calls = fake('contents');
    expect((await post(good)).status).toBe(201);
    expect(calls[1]!.body.body).toContain('저장하지 못함');
  });
  it('이슈를 못 만들면 실패로 알린다', async () => {
    fake('issues');
    expect((await post(good)).status).toBe(502);
  });
  it('다른 곳에서 온 것, 틀린 것, 큰 것, 잦은 것은 깃헙까지 가지 않는다', async () => {
    const calls = fake();
    expect((await post(good, 'https://evil.example')).status).toBe(403);
    expect((await post('{')).status).toBe(400);
    expect((await post({ ...good, text: ' ' })).status).toBe(400);
    expect((await post('x'.repeat(LIMITS.body + 1))).status).toBe(413);
    expect((await post(good, undefined, { LIMITER: { limit: async () => ({ success: false }) } })).status).toBe(429);
    expect(calls).toEqual([]);
  });
  it('받은 것 확인', () => {
    expect(readFeedback({ ...good, kind: 'toString' })).toBeNull();
    expect(readFeedback({ ...good, image: '<svg>' })).toBeNull();
    expect(readFeedback({ ...good, text: 'a'.repeat(LIMITS.text + 1) })).toBeNull();
    expect(readFeedback({ kind: 'idea', text: '해치' })).toEqual({ kind: 'idea', text: '해치', contact: '', info: [], image: null });
  });
  it('사람을 부르거나 태그·그림이 되지 않는다', () => {
    expect(plain('@pucalee73 <img> ![x](y)')).toBe('@\u200bpucalee73 &lt;img> !\\[x\\](y)');
    expect(issueOf({ kind: 'idea', text: `@누구 ${'가'.repeat(80)}`, contact: '', info: [], image: null }, null).title).toMatch(/^\[제안\] @\u200b누구 가+…$/);
  });
});
