// BIMBLY 피드백 창구 (Cloudflare Worker). bimbly.org의 [피드백]이 보낸 글을 깃헙 이슈로 만든다.
// 깃헙 토큰은 여기(비밀 값 GITHUB_TOKEN)에만 있고 웹 화면에는 없다. 설치: feedback/README.md
export const KINDS = { bug: '오류', idea: '제안', question: '질문' };
export const LIMITS = { text: 5000, contact: 200, info: 300, image: 2_000_000, body: 2_200_000 };

const json = (status, data, headers) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });

/** 받은 글이 깃헙에서 사람을 부르거나(@이름) 태그·그림·링크로 바뀌지 않게 한다 */
export const plain = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/@/g, '@\u200b').replace(/[[\]`]/g, '\\$&');
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();

/** 받은 것을 확인해 쓸 것만 돌려준다. 맞지 않으면 null */
export function readFeedback(x) {
  if (!x || typeof x !== 'object') return null;
  const text = typeof x.text === 'string' ? x.text.trim() : '';
  if (!text || text.length > LIMITS.text || !Object.hasOwn(KINDS, x.kind)) return null;
  const contact = typeof x.contact === 'string' ? oneLine(x.contact) : '';
  if (contact.length > LIMITS.contact) return null;
  const info = [];
  for (const [k, v] of Object.entries(x.info && typeof x.info === 'object' ? x.info : {}).slice(0, 12)) {
    if (typeof v === 'string' || typeof v === 'number') info.push([oneLine(k).slice(0, 40), oneLine(String(v)).slice(0, LIMITS.info)]);
  }
  let image = null;
  if (x.image !== undefined && x.image !== null) {
    // JPEG의 base64는 늘 /9j/로 시작한다
    if (typeof x.image !== 'string' || x.image.length > LIMITS.image || !x.image.startsWith('/9j/') || !/^[A-Za-z0-9+/]+={0,2}$/.test(x.image)) return null;
    image = x.image;
  }
  return { kind: x.kind, text, contact, info, image };
}

export function issueOf(f, imageUrl) {
  const first = oneLine(f.text);
  const title = `[${KINDS[f.kind]}] ${(first.length > 60 ? `${first.slice(0, 60)}…` : first).replace(/@/g, '@\u200b')}`;
  const body = [
    plain(f.text),
    ...(imageUrl ? [`![화면](${imageUrl})`] : f.image ? ['_화면 그림을 받았지만 저장하지 못함_'] : []),
    '---',
    [...(f.contact ? [`- 연락처: ${plain(f.contact)}`] : []), ...f.info.map(([k, v]) => `- ${plain(k)}: ${plain(v)}`)].join('\n'),
  ].filter(Boolean).join('\n\n');
  return { title, body, labels: ['피드백', KINDS[f.kind]] };
}

async function github(env, method, path, data) {
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/${path}`, {
    method,
    headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'bimbly-feedback', 'x-github-api-version': '2022-11-28' },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw new Error(`github ${method} ${path.split('/')[0]} ${r.status}`);
  return r.json();
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('origin') ?? '';
    const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!allowed.includes(origin)) return json(403, { error: 'origin' });
    const cors = { 'access-control-allow-origin': origin, vary: 'Origin' };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } });
    if (request.method !== 'POST') return json(405, { error: 'method' }, cors);
    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
      if (!success) return json(429, { error: 'busy' }, cors);
    }
    if (Number(request.headers.get('content-length') ?? 0) > LIMITS.body) return json(413, { error: 'size' }, cors);
    const raw = await request.text();
    if (raw.length > LIMITS.body) return json(413, { error: 'size' }, cors);
    let f = null;
    try {
      f = readFeedback(JSON.parse(raw));
    } catch {
      // 아래에서 거절
    }
    if (!f) return json(400, { error: 'content' }, cors);
    try {
      let url = null;
      if (f.image) {
        const path = `images/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.jpg`;
        try {
          const saved = await github(env, 'PUT', `contents/${path}`, { message: '피드백 화면', content: f.image });
          url = `${saved.content.html_url}?raw=true`;
        } catch (e) {
          console.error(String(e)); // 그림을 못 넣어도 글은 남긴다
        }
      }
      await github(env, 'POST', 'issues', issueOf(f, url));
      return json(201, { ok: true }, cors);
    } catch (e) {
      console.error(String(e));
      return json(502, { error: 'github' }, cors);
    }
  },
};
