// 명령이 거부된 까닭을 사용자에게 보일 말로
import type { CommandResult } from '../commands/types';
import { errorText, t } from '../i18n';

export function failText(r: Extract<CommandResult<unknown>, { ok: false }>): string {
  if (r.reason === 'invalidArgs') return t('msg.invalidArgs');
  if (r.reason === 'rejected') return errorText(r.message, r.code);
  const bad = r.reason !== 'invalidModel' ? undefined : r.issues.find((i) => i.severity === 'error');
  return bad ? errorText(bad.message, bad.code) : errorText(r.message);
}
