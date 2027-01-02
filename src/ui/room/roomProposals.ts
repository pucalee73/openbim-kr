// 클로드가 낸 실 나누기 제안. 모델에도 파일에도 저장하지 않고, 사용자가 받아들일 때만 명령 하나로 모델에 넣는다 (결정사항 2027-01-02).
import { stored, t, tf, shown } from '../../i18n';
import type { GlobalId } from '../../model/globalId';
import type { ParameterRegistry } from '../../model/parameters';
import type { ModelQuery } from '../../model/query';
import { Rooms } from '../../model/room';
import { planSpace, innerPoint, readOption, roomIn, ruleOptions, spaceSign, PlanError, type PlanOption, type PlanOptionInput, type RuleName, type RuleOption } from '../../model/roomPlan';
import { splitCandidates } from '../../model/roomSplit';
import type { Point2, RoomUse } from '../../model/types';
import { h, nameValue } from '../dom';
import { help } from '../propsPanel';
import { legalText } from './roomDraw';

export interface Proposal {
  readonly key: string;
  /** 누가 냈나: 프로그램의 규칙 또는 연결한 클로드 */
  readonly by: 'rule' | 'claude';
  readonly levelId: GlobalId;
  readonly at: Point2;
  /** 제안을 낼 때의 자리 모양. 달라지면 보이지 않는다 */
  readonly sign: string;
  readonly options: readonly PlanOption[];
  /** 사용자가 보고 있는 안 */
  pick: number;
  /** 사용자가 고친 이름: 안과 실의 순서 → 이름 */
  readonly names: Map<string, string>;
}

export interface ProposalArea {
  readonly at: Point2;
  readonly options: readonly PlanOptionInput[];
}

const RULE_USE: Partial<Record<RuleName, RoomUse>> = { stair: 'stair', elevator: 'elevator' };
/** 규칙의 안에 말을 붙인다. 실의 이름은 늘 한국어로 저장한다 */
const worded = (o: RuleOption): PlanOptionInput => ({
  title: t(`proposal.rule.${o.title}`),
  reason: o.confidence === 'low' && o.title !== 'neck' ? t('proposal.rule.noFloor') : t(`proposal.rule.${o.title}.why`),
  confidence: o.confidence,
  splits: o.splits,
  rooms: o.rooms.map((r) => ({ at: r.at, name: stored(r.name === 'room' ? 'room.defaultName' : `room.name.${r.name}`), ...(RULE_USE[r.name] ? { use: RULE_USE[r.name]! } : {}) })),
});

export const optionOf = (p: Proposal): PlanOption => p.options[p.pick]!;
export const nameOf = (p: Proposal, i: number): string => p.names.get(`${p.pick}:${i}`) ?? optionOf(p).rooms[i]!.name;

export class RoomProposals {
  private items: Proposal[] = [];
  private project = '';
  private count = 0;
  private cache: { q: ModelQuery['doc']; list: Proposal[]; of: Proposal[] } | null = null;

  /** 전부 맞을 때만 더한다. 같은 자리의 지난 제안은 새것으로 바뀐다 */
  add(q: ModelQuery, registry: ParameterRegistry, levelId: GlobalId, areas: readonly ProposalArea[], by: Proposal['by'] = 'claude'): Proposal[] {
    const rooms = Rooms.of(q, registry);
    const made = areas.map((a): Proposal => {
      const s = planSpace(rooms, levelId, a.at);
      const candidates = splitCandidates(rooms, registry, s);
      return { key: `p${++this.count}`, by, levelId, at: a.at, sign: spaceSign(s), options: a.options.map((o) => readOption(rooms, registry, s, candidates, o)), pick: 0, names: new Map() };
    });
    if (new Set(made.map((p) => p.sign)).size < made.length) throw new PlanError('rooms', '같은 자리를 areas에 두 번 넣음. 다른 안은 그 자리의 options에 넣을 것');
    if (this.project !== q.doc.projectId) this.items = [];
    this.project = q.doc.projectId;
    this.items = [...this.items.filter((p) => !made.some((n) => n.levelId === p.levelId && n.sign === p.sign)), ...made];
    this.cache = null;
    return made;
  }

  /** 규칙으로 한 층을 나눈다. 실이 있거나 클로드의 제안이 있는 자리는 그대로 둔다. 새로 낸 안의 수 */
  addRules(q: ModelQuery, registry: ParameterRegistry, levelId: GlobalId): number {
    const rooms = Rooms.of(q, registry);
    const taken = new Set(this.visible(q, registry).filter((p) => p.by === 'claude' && p.levelId === levelId).map((p) => p.sign));
    const areas = rooms.all(levelId).filter((s) => s.net >= 0.3e6 && !roomIn(rooms, s) && !taken.has(spaceSign(s))).map((s): ProposalArea => ({ at: innerPoint(s), options: ruleOptions(rooms, registry, s).map(worded) }));
    return areas.length ? this.add(q, registry, levelId, areas, 'rule').length : 0;
  }

  /** 지금 모델에 맞는 제안만: 자리의 모양이 그대로이고 아직 실이 없는 것. 받아들인 것을 실행 취소하면 다시 보인다 */
  visible(q: ModelQuery, registry: ParameterRegistry): Proposal[] {
    if (!this.items.length || this.project !== q.doc.projectId) return [];
    if (this.cache?.q === q.doc && this.cache.of === this.items) return this.cache.list;
    const rooms = Rooms.of(q, registry);
    const list = this.items.filter((p) => {
      const s = rooms.at(p.levelId, p.at);
      return !!s && !roomIn(rooms, s) && spaceSign(s) === p.sign;
    });
    this.cache = { q: q.doc, list, of: this.items };
    return list;
  }

  drop(keys: readonly string[]): void {
    this.items = this.items.filter((p) => !keys.includes(p.key));
  }
}

/** 받아들일 때의 명령 인자 */
export const arrangeArgs = (list: readonly Proposal[]) => ({
  areas: list.map((p) => ({
    levelId: p.levelId,
    lines: optionOf(p).lines.map(([a, b]) => ({ a, b })),
    rooms: optionOf(p).rooms.map((r, i) => ({ at: r.at, name: nameOf(p, i), ...(r.use ? { use: r.use } : {}), ...(r.habitable ? { habitable: true } : {}) })),
  })),
});

export interface ProposalActions {
  accept(list: readonly Proposal[]): void;
  drop(list: readonly Proposal[]): void;
  changed(): void;
}

const button = (text: string, id: string, run: () => void, cls = 'pbtn') => {
  const b = h('button', { class: cls, text, 'data-testid': id });
  b.addEventListener('click', () => (b.blur(), run()));
  return b;
};

/** 속성창: 자리마다 안을 고르고, 이름을 고치고, 받아들이거나 버린다 */
export function proposalProps(list: readonly Proposal[], q: ModelQuery, act: ProposalActions): HTMLElement[] {
  return [
    h('h3', { text: t('proposal.title') }),
    help(t('help.proposal')),
    ...(list.length > 1 ? [h('div', { class: 'rp-foot' }, button(tf('proposal.acceptAll', { n: list.length }), 'proposal-accept-all', () => act.accept(list), 'pbtn primary'), button(t('proposal.dropAll'), 'proposal-drop-all', () => act.drop(list)))] : []),
    ...list.map((p) => {
      const o = optionOf(p);
      const tabs = p.options.map((x, i) =>
        button(tf('proposal.option', { n: i + 1 }), 'proposal-option', () => {
          p.pick = i;
          act.changed();
        }, `lv-add${i === p.pick ? ' on' : ''}`),
      );
      tabs.forEach((b, i) => (b.title = p.options[i]!.title));
      return h('section', { class: 'rp-card', 'data-testid': 'proposal' },
        h('div', { class: 'rp-head' }, h('span', { text: `${shown(q.get(p.levelId, 'level')?.name ?? '')} · ${t(`proposal.by.${p.by}`)}`, 'data-testid': 'proposal-by' }), ...(tabs.length > 1 ? [h('div', { class: 'btnpair' }, ...tabs)] : [])),
        h('b', { class: 'rp-title', text: o.title, 'data-testid': 'proposal-title' }),
        ...(o.confidence === 'low' ? [h('span', { class: 'rp-low', text: t('proposal.low'), 'data-testid': 'proposal-low' })] : []),
        h('p', { text: o.reason }),
        h('ul', {}, ...o.rooms.map((r, i) => {
          const name = h('input', { class: 'l', value: shown(nameOf(p, i)), 'aria-label': t('props.name'), 'data-testid': 'proposal-name' });
          name.addEventListener('change', () => {
            if (name.value.trim()) p.names.set(`${p.pick}:${i}`, nameValue(name).trim());
            else name.value = shown(nameOf(p, i));
            act.changed();
          });
          const facts = [legalText(r.space), ...(r.use && r.use !== 'room' ? [t(`room.use.${r.use}`)] : []), ...(r.habitable ? [t('room.habitable')] : [])].join(' · ');
          return h('li', {}, name, h('span', { text: facts }), ...(r.reason ? [h('p', { text: r.reason })] : []));
        })),
        h('div', { class: 'rp-foot' }, button(t('proposal.accept'), 'proposal-accept', () => act.accept([p]), 'pbtn primary'), button(t('proposal.drop'), 'proposal-drop', () => act.drop([p]))),
      );
    }),
  ];
}
