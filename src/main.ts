import './style.css';
import { t } from './i18n';
import { Viewport } from './ui/viewport';

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <header class="bar">
    <strong data-testid="app-title"></strong>
    <span class="muted" data-testid="app-tagline"></span>
    <span class="badge" data-testid="app-stage"></span>
  </header>
  <main class="viewport" data-testid="viewport"></main>
  <footer class="status">
    <span data-testid="status-hint"></span>
    <span class="muted" data-testid="status-units"></span>
  </footer>
`;
// 문구는 용어 사전에서 textContent로 넣는다 (HTML 해석 없음).
const set = (id: string, text: string) => {
  app.querySelector(`[data-testid="${id}"]`)!.textContent = text;
};
set('app-title', t('app.title'));
set('app-tagline', t('app.tagline'));
set('app-stage', t('app.stage'));
set('status-hint', t('status.ready'));
set('status-units', t('status.units'));
document.title = `${t('app.title')} — ${t('app.tagline')}`;

const viewport = new Viewport(app.querySelector<HTMLElement>('[data-testid="viewport"]')!);
// e2e 테스트와 디버깅용
(window as unknown as { __openbim: unknown }).__openbim = { viewport };
