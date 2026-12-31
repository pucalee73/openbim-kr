// 피드백 창: 글과 화면 그림을 feedback.bimbly.org(워커, feedback/)로 보낸다. 모델은 바꾸지도 보내지도 않는다.
import { lang, t, type TermKey } from '../i18n';
import { UPDATES } from '../manual/updates';
import { MODEL_VERSION } from '../model/types';
import { h } from './dom';

export const FEEDBACK_URL = 'https://feedback.bimbly.org';
const KINDS = ['bug', 'idea', 'question'] as const;
type Kind = (typeof KINDS)[number];

/** 보내지 못했거나 닫은 글. 다시 열면 이어 쓴다 (새로 고치면 없어짐) */
let draft: { kind: Kind; text: string; contact: string } = { kind: 'bug', text: '', contact: '' };

/** PNG(base64)를 작은 JPEG(base64)로 */
async function toJpeg(png: string): Promise<string> {
  const img = new Image();
  img.src = `data:image/png;base64,${png}`;
  await img.decode();
  const c = document.createElement('canvas');
  [c.width, c.height] = [img.width, img.height];
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1]!;
}

export interface FeedbackHost {
  /** 지금 화면 PNG(base64) */
  readonly snapshot: () => string;
  readonly toast: (m: string) => void;
}

export async function openFeedbackDialog(root: HTMLElement, host: FeedbackHost): Promise<void> {
  if (root.querySelector('[data-testid="feedback-dialog"]')) return;
  const info: Record<string, string> = {
    '모델 버전': String(MODEL_VERSION),
    업데이트: UPDATES[0]!.id,
    언어: lang(),
    '창 크기': `${window.innerWidth}×${window.innerHeight}`,
    브라우저: navigator.userAgent,
  };
  const kinds = h('div', { class: 'fb-kinds', role: 'radiogroup', 'aria-label': t('feedback.kind') }, ...KINDS.map((k) => {
    const input = h('input', { type: 'radio', name: 'fb-kind', value: k, 'data-testid': `fb-${k}` });
    input.checked = draft.kind === k;
    input.addEventListener('change', () => (draft.kind = k));
    return h('label', {}, input, h('span', { text: t(`feedback.kind.${k}` as TermKey) }));
  }));
  const text = h('textarea', { placeholder: t('feedback.text'), maxlength: 5000, 'data-testid': 'fb-text' });
  text.value = draft.text;
  const contact = h('input', { type: 'text', placeholder: t('feedback.contact'), maxlength: 200, 'data-testid': 'fb-contact' });
  contact.value = draft.contact;
  const withImage = h('input', { type: 'checkbox', 'data-testid': 'fb-image' });
  const thumb = h('img', { alt: '', 'data-testid': 'fb-thumb' });
  const shot = h('label', { class: 'fb-shot' }, withImage, h('span', { text: t('feedback.image') }), thumb);
  const state = h('span', { class: 'info', role: 'status', 'data-testid': 'fb-state' });
  const cancel = h('button', { class: 'pbtn', text: t('feedback.cancel'), 'data-testid': 'fb-cancel' });
  const send = h('button', { class: 'pbtn primary', text: t('feedback.send'), 'data-testid': 'fb-send' });

  let image: string | null = null;
  let open = true;
  const close = () => ((open = false), window.removeEventListener('keydown', key, true), el.remove());
  const key = (e: KeyboardEvent) => {
    e.stopPropagation(); // 뒤의 편집기 단축키가 먹지 않게
    if (e.key === 'Escape' && !e.isComposing) close();
  };
  const ready = () => (send.disabled = !text.value.trim());
  text.addEventListener('input', () => ((draft.text = text.value), ready()));
  contact.addEventListener('input', () => (draft.contact = contact.value));
  withImage.addEventListener('change', () => thumb.classList.toggle('off', !withImage.checked));
  cancel.addEventListener('click', close);
  send.addEventListener('click', async () => {
    send.disabled = true;
    state.textContent = t('feedback.sending');
    try {
      const r = await fetch(FEEDBACK_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...draft, info, ...(withImage.checked && image ? { image } : {}) }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!r.ok) throw new Error(String(r.status));
      draft = { kind: 'bug', text: '', contact: draft.contact };
      host.toast(t('feedback.sent'));
      if (open) close();
    } catch (e) {
      const m = t(e instanceof Error && e.message === '429' ? 'feedback.busy' : 'feedback.failed');
      if (open) state.textContent = m;
      else host.toast(m);
      ready();
    }
  });

  const el = h('div', { class: 'dlg show', 'data-testid': 'feedback-dialog' }, h('div', { class: 'box fb' },
    h('header', { text: t('feedback.title') }),
    kinds, text,
    h('div', { class: 'row' }, contact),
    shot,
    h('p', { class: 'mt-note', text: t('feedback.what') }),
    h('footer', {}, state, cancel, send)));
  const png = host.snapshot(); // 창을 띄우기 전의 화면
  ready();
  window.addEventListener('keydown', key, true);
  root.append(el);
  text.focus();
  try {
    image = await toJpeg(png);
    thumb.src = `data:image/jpeg;base64,${image}`;
    withImage.checked = true;
  } catch {
    shot.hidden = true; // 그림 없이 글만
  }
}
