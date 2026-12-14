import { describe, expect, it, vi } from 'vitest';
import { createEmptyModel, newExtrusion, newLevel, relation } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore, type StoreEvent } from '../../src/model/store';
import type { Element, ModelDoc, Point2 } from '../../src/model/types';

const SQUARE: Point2[] = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]];

function setup(doc: ModelDoc = createEmptyModel()) {
  const store = new ModelStore(doc, createDefaultRegistry());
  const events: StoreEvent[] = [];
  store.subscribe((e) => events.push(e));
  const q = store.query();
  return { store, events, level: q.levels()[0]!, type: q.all('type')[0]!, building: q.all('building')[0]! };
}

function addBox(store: ModelStore, levelId: string, typeId?: string, height = 3000): Element {
  const entities = newExtrusion({ levelId: levelId as Element['id'], typeId: typeId as Element['id'], profile: SQUARE, height });
  const r = store.transact('익스트루전 만들기', (tx) => tx.add(...entities));
  expect(r.ok).toBe(true);
  return entities[0] as Element;
}

describe('트랜잭션 기본', () => {
  it('만들기 → 실행 취소 → 다시 실행', () => {
    const { store, events, level, type } = setup();
    const el = addBox(store, level.id, type.id);
    expect(store.query().elementsOn(level.id)).toHaveLength(1);
    expect(store.undoLabel).toBe('익스트루전 만들기');
    expect(events.at(-1)!.affected.regenerate).toEqual(new Set([el.id]));

    expect(store.undo()).toBe(true);
    expect(store.query().elementsOn(level.id)).toHaveLength(0);
    expect(store.doc.entities[el.id]).toBeUndefined();
    expect(events.at(-1)!.kind).toBe('undo');
    expect(events.at(-1)!.affected.removed).toEqual(new Set([el.id]));
    expect(store.canRedo).toBe(true);

    expect(store.redo()).toBe(true);
    expect(store.doc.entities[el.id]).toEqual(el);
    expect(store.canRedo).toBe(false);
  });

  it('바뀐 객체만 기록한다 (요소 1 + 관계 2)', () => {
    const { store, level, type } = setup();
    const entities = newExtrusion({ levelId: level.id, typeId: type.id, profile: SQUARE, height: 3000 });
    const r = store.transact('익스트루전 만들기', (tx) => tx.add(...entities));
    expect(r.ok && r.change?.patches.length).toBe(3);
  });

  it('값이 같으면 실행 취소 단계를 만들지 않는다', () => {
    const { store, level, events } = setup();
    const r = store.transact('아무것도 안 함', (tx) => tx.update(level.id, 'level', (l) => ({ ...l })));
    expect(r).toEqual({ ok: true, change: null });
    expect(store.canUndo).toBe(false);
    expect(events).toHaveLength(0);
  });

  it('새 편집을 하면 다시 실행 목록은 비운다', () => {
    const { store, level } = setup();
    addBox(store, level.id);
    store.undo();
    addBox(store, level.id);
    expect(store.canRedo).toBe(false);
  });

  it('실행 취소 단계 수 제한', () => {
    const store = new ModelStore(createEmptyModel(), createDefaultRegistry(), { undoLimit: 3 });
    const level = store.query().levels()[0]!;
    for (let i = 0; i < 5; i++) addBox(store, level.id);
    let n = 0;
    while (store.undo()) n++;
    expect(n).toBe(3);
    expect(store.query().all('element')).toHaveLength(2);
  });

  it('트랜잭션 안에서 트랜잭션을 열 수 없다', () => {
    const { store } = setup();
    expect(() => store.transact('바깥', () => store.transact('안', () => {}))).toThrow();
    expect(store.canUndo).toBe(false);
  });
});

describe('롤백', () => {
  it('검증 실패(높이 0)면 모델을 그대로 두고 오류를 돌려준다', () => {
    const { store, level, events } = setup();
    const el = addBox(store, level.id);
    const before = store.doc;
    const r = store.transact('높이 바꾸기', (tx) =>
      tx.update(el.id, 'element', (e) => ({ ...e, params: { ...e.params, height: 0 } })),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.code)).toEqual(['param.value']);
    expect(store.doc).toBe(before);
    expect(store.undoLabel).toBe('익스트루전 만들기');
    expect(events).toHaveLength(1);
  });

  it('도중에 예외가 나면 되돌리고 예외를 전달한다', () => {
    const { store, level } = setup();
    const before = store.doc;
    expect(() =>
      store.transact('실패', (tx) => {
        tx.add(...newExtrusion({ levelId: level.id, profile: SQUARE, height: 1 }));
        throw new Error('중단');
      }),
    ).toThrow('중단');
    expect(store.doc).toBe(before);
    expect(store.canUndo).toBe(false);
  });

  it('원래 있던 오류는 다른 편집을 막지 않지만, 새 오류는 막는다', () => {
    const doc = createEmptyModel();
    const level = Object.values(doc.entities).find((e) => e.kind === 'level')!;
    const [el, ...rels] = newExtrusion({ levelId: level.id, profile: SQUARE, height: 1 });
    const broken: ModelDoc = {
      ...doc,
      entities: { ...doc.entities, [el!.id]: { ...(el as Element), params: { height: -5 } }, ...Object.fromEntries(rels.map((r) => [r.id, r])) },
    };
    const { store } = setup(broken);
    expect(store.issues.some((i) => i.severity === 'error')).toBe(true);
    expect(store.transact('레벨 이름', (tx) => tx.update(level.id, 'level', (l) => ({ ...l, name: '1층' }))).ok).toBe(true);
    expect(
      store.transact('잘못된 요소', (tx) => tx.add(...newExtrusion({ levelId: level.id, profile: SQUARE, height: 0 }))).ok,
    ).toBe(false);
  });
});

describe('의존성', () => {
  it('레벨 높이를 바꾸면 그 레벨 요소만 다시 계산하고 바닥 Z가 따라간다', () => {
    const { store, events, level, building } = setup();
    const lv2 = newLevel({ buildingId: building.id, name: '레벨 2', elevation: 3600 });
    store.transact('레벨 추가', (tx) => tx.add(...lv2));
    const a = addBox(store, level.id);
    const b = addBox(store, lv2[0]!.id);

    store.transact('레벨 높이', (tx) => tx.update(lv2[0]!.id, 'level', (l) => ({ ...l, elevation: 4000 })));
    expect(events.at(-1)!.affected.regenerate).toEqual(new Set([b.id]));
    expect(store.query().baseZ(b, store.registry)).toBe(4000);
    expect(store.query().baseZ(a, store.registry)).toBe(0);

    store.undo();
    expect(events.at(-1)!.affected.regenerate).toEqual(new Set([b.id]));
    expect(store.query().baseZ(b, store.registry)).toBe(3600);
  });

  it('유형을 바꾸면 인스턴스가 모두 대상', () => {
    const { store, events, level, type } = setup();
    const a = addBox(store, level.id, type.id);
    const b = addBox(store, level.id, type.id);
    addBox(store, level.id);
    store.transact('유형 주석', (tx) => tx.update(type.id, 'type', (t) => ({ ...t, params: { typeComments: '메모' } })));
    expect(events.at(-1)!.affected.regenerate).toEqual(new Set([a.id, b.id]));
  });

  it('요소를 다른 레벨로 옮기면 그 요소가 대상', () => {
    const { store, events, level, building } = setup();
    const lv2 = newLevel({ buildingId: building.id, name: '레벨 2', elevation: 3000 });
    store.transact('레벨 추가', (tx) => tx.add(...lv2));
    const a = addBox(store, level.id);
    const oldRel = store.query().all('relation').find((r) => r.relType === 'contains' && r.related === a.id)!;
    store.transact('레벨 옮기기', (tx) => {
      tx.remove(oldRel.id);
      tx.add(relation('contains', lv2[0]!.id, a.id));
    });
    expect(events.at(-1)!.affected.regenerate).toEqual(new Set([a.id]));
    expect(store.query().levelOf(a.id)?.name).toBe('레벨 2');
  });

  it('관계까지 함께 지우고, 실행 취소하면 모두 돌아온다', () => {
    const { store, events, level, type } = setup();
    const a = addBox(store, level.id, type.id);
    const countBefore = Object.keys(store.doc.entities).length;
    const r = store.transact('삭제', (tx) => tx.remove(a.id, { withRelations: true }));
    expect(r.ok).toBe(true);
    expect(Object.keys(store.doc.entities).length).toBe(countBefore - 3);
    expect(events.at(-1)!.affected.removed).toEqual(new Set([a.id]));
    store.undo();
    expect(Object.keys(store.doc.entities).length).toBe(countBefore);
    expect(store.query().typeOf(a.id)?.id).toBe(type.id);
  });

  it('관계 없이 요소만 지우면 검증에서 막힌다', () => {
    const { store, level } = setup();
    const a = addBox(store, level.id);
    const r = store.transact('삭제', (tx) => tx.remove(a.id));
    expect(r.ok).toBe(false);
  });
});

describe('파일 교체', () => {
  it('reset은 기록을 비우고 전체 재계산을 알린다', () => {
    const { store, level } = setup();
    const a = addBox(store, level.id);
    const listener = vi.fn();
    store.subscribe(listener);
    const fresh = createEmptyModel();
    store.reset(fresh);
    expect(store.canUndo).toBe(false);
    const ev = listener.mock.calls[0]![0] as StoreEvent;
    expect(ev.kind).toBe('reset');
    expect(ev.affected.removed).toEqual(new Set([a.id]));
  });
});
