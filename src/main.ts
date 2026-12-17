import './style.css';
import { t } from './i18n';
import { App } from './ui/app';

document.title = `${t('app.title')} — ${t('app.tagline')}`;
const app = new App(document.querySelector<HTMLDivElement>('#app')!);
// e2e 테스트와 디버깅용
(window as unknown as { __openbim: unknown }).__openbim = { app, viewport: app.viewport, store: app.store, executor: app.executor };
