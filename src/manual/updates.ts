// 업데이트 목록과 "어디까지 보았나". 사람과 클로드를 따로 적는다(이 브라우저에만).
import { lang } from '../i18n';
import type { Update, UpdateText } from './types';
import english from './updates.en.json';
import list from './updates.json';

export const UPDATES = list as readonly Update[];

export function updatesNow(): readonly Update[] {
  if (lang() === 'ko') return UPDATES;
  return UPDATES.map((u) => ({ ...u, ...(english as Record<string, UpdateText | undefined>)[u.id] }));
}

const KEY = 'openbim-kr.updates';
interface Seen {
  /** 업데이트 창을 연 때의 맨 위 */
  person: string;
  /** 클로드가 사용자에게 알려 준 데까지 */
  claude: string;
}
let memory: Seen | null = null;

function read(): Seen {
  if (memory) return memory;
  const s = globalThis.localStorage;
  try {
    const v = JSON.parse(s?.getItem(KEY) ?? 'null') as Partial<Seen> | null;
    if (typeof v?.person === 'string' && typeof v.claude === 'string') return (memory = { person: v.person, claude: v.claude });
    // 처음 온 사람에게는 지난 일을 새 소식으로 알리지 않는다. 전에 쓰던 사람이면 맨 위 하나만
    const before = !!s && Array.from({ length: s.length }, (_, i) => s.key(i)).some((k) => k?.startsWith('openbim-kr'));
    const from = UPDATES[before ? 1 : 0]!.id;
    return write({ person: from, claude: from });
  } catch {
    return (memory = { person: UPDATES[0]!.id, claude: UPDATES[0]!.id }); // 저장소를 못 쓰면 알리지 않는다
  }
}

function write(next: Seen): Seen {
  memory = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
  } catch {
    // 이번만
  }
  return next;
}

/** 이 사람이 아직 보지 않은 업데이트 */
export const unseenByPerson = (): Update[] => {
  const { person } = read();
  return updatesNow().filter((u) => u.id > person);
};
export const markPerson = (): void => void write({ ...read(), person: UPDATES[0]!.id });

/** 사람도 보지 않았고 클로드도 알려 주지 않은 업데이트. 가져가면 알려 준 것으로 적는다 */
export function takeForClaude(): Update[] {
  const s = read();
  const news = updatesNow().filter((u) => u.id > s.person && u.id > s.claude);
  if (news.length) write({ ...s, claude: UPDATES[0]!.id });
  return news;
}
