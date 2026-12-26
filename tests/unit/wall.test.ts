// 벽: 레이어 배치, 위치선, 높이, 명령, 이행
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { migrateModel, readModel } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { elementParts } from '../../src/model/forms';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { profileArea } from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import { MODEL_VERSION, type WallLine } from '../../src/model/types';
import { coreSpan, lineLength, locationDepth, WALL_LOCATIONS, WALL_PRESETS, wallBands, wallHeight, wallPlan, wallWidth, type WallElement } from '../../src/model/wall';

function setup() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = <R = any>(command: string, args: object): R => {
    const r = ex.execute({ command, args } as never) as any;
    if (!r.ok) throw Object.assign(new Error(r.code ?? r.reason), { r });
    return r.result;
  };
  const q = () => store.query();
  const type = (i: number) => q().all('type').find((x) => x.name === WALL_PRESETS[i]!.name)!.id;
  const levelId = q().levels()[0]!.id;
  const el = (id: GlobalId) => q().get(id, 'element') as WallElement;
  const draw = (line: WallLine, extra: object = {}, i = 0): GlobalId => run('wall.create', { levelId, typeId: type(i), lines: [line], ...extra }).elementIds[0];
  const ys = (id: GlobalId) => {
    const b = wallBands(wallPlan(el(id), q(), registry))!.flatMap((x) => x.profile.outer.map((p) => p[1]));
    return [Math.min(...b), Math.max(...b)];
  };
  return { registry, store, run, q, type, levelId, el, draw, ys };
}
const X: WallLine = { a: [0, 0], b: [4000, 0] };

describe('레이어', () => {
  it('기본 외벽: 벽돌 90 + 공기층 30 + 단열재 100 / 콘크리트 200 / 마감면까지 50', () => {
    const l = WALL_PRESETS[0]!.layers;
    expect(wallWidth(l)).toBe(470);
    expect(coreSpan(l)).toEqual([220, 420]);
    expect(WALL_PRESETS.map((p) => wallWidth(p.layers))).toEqual([470, 300, 103]);
    expect(WALL_LOCATIONS.map((x) => locationDepth(l, x))).toEqual([320, 235, 0, 470, 220, 420]);
  });

  it('바깥 = 그린 방향의 왼쪽. 구성별로 묶이고, 공기로 채운 자리(각상·공기층)는 물량에서 뺀다', () => {
    const s = setup();
    const id = s.draw(X);
    expect(s.ys(id)).toEqual([-150, 320]);
    const parts = elementParts(s.el(id), s.registry, s.q());
    expect(parts.map((p) => [p.part, p.forms.length])).toEqual([['structure', 1], ['interior', 1], ['interior', 2], ['exterior', 1], ['exterior', 1], ['exterior', 1]]);
    s.run('wall.flip', { ids: [id] });
    expect(s.ys(id)).toEqual([-320, 150]);
    // 체적: (90 + 100 + 200 + 19) × 4000 × 3000
    expect(s.q().derived(s.el(id), s.registry)!.volume).toBeCloseTo(409 * 4000 * 3000, 3);
  });

  it('호: 띠의 넓이 = 두께 × 가운데 호 길이. 반지름이 두께를 못 견디면 거부', () => {
    const s = setup();
    const line: WallLine = { a: [0, 0], b: [4000, 0], mid: [2000, 2000] };
    const id = s.draw(line, {}, 1);
    const bands = wallBands(wallPlan(s.el(id), s.q(), s.registry))!;
    expect(lineLength(line)).toBeCloseTo(Math.PI * 2000, 6);
    const core = bands.find((b) => b.part === 'structure')!;
    expect(Math.abs(profileArea(core.profile))).toBeCloseTo(200 * Math.PI * 2000, 2);
    expect(() => s.draw({ a: [0, 0], b: [200, 0], mid: [100, 100] })).toThrow();
  });
});

describe('편집', () => {
  it('위치선 기준을 바꾸면 벽은 제자리, 선만 옮겨 간다', () => {
    const s = setup();
    const id = s.draw(X);
    const before = s.ys(id);
    for (const at of WALL_LOCATIONS) {
      s.run('wall.edit', { elementId: id, locationLine: at });
      const now = s.ys(id);
      expect(now[0]).toBeCloseTo(before[0]!, 6);
      expect(now[1]).toBeCloseTo(before[1]!, 6);
    }
    expect(() => s.run('params.set', { id, params: { locationLine: 'coreCenter' } })).toThrow();
  });

  it('대칭하면 안팎이 함께 대칭, 회전·복사는 그대로', () => {
    const s = setup();
    const id = s.draw(X);
    s.run('elements.mirror', { ids: [id], axis: [[0, 0], [1, 0]], copy: false });
    expect(s.ys(id)).toEqual([-320, 150]);
    s.run('elements.rotate', { ids: [id], center: [0, 0], angle: 180 });
    expect(s.ys(id)).toEqual([-150, 320]);
    const copy = s.run('elements.copy', { ids: [id], delta: [0, 1000] }).elementIds[0];
    expect(s.ys(copy)).toEqual([850, 1320]);
    expect(s.q().typeOf(copy)!.id).toBe(s.type(0));
  });

  it('상단 레벨: 레벨 높이를 바꾸면 벽이 다시 만들어지고, 그 레벨은 지울 수 없다', () => {
    const s = setup();
    const top = s.run('level.create', { elevation: 3600 }).levelId;
    const id = s.draw(X, { topLevelId: top, topOffset: -150 });
    const h = () => wallHeight(s.el(id), s.q(), s.registry);
    expect(h()).toBe(3450);
    let hit: ReadonlySet<string> = new Set();
    s.store.subscribe((e) => (hit = e.affected.regenerate));
    s.run('level.edit', { levelId: top, elevation: 4000 });
    expect(hit.has(id)).toBe(true);
    expect(h()).toBe(3850);
    expect(() => s.run('level.delete', { levelId: top })).toThrow();
    expect(() => s.run('level.edit', { levelId: top, elevation: 100 })).toThrow(); // 위가 아래보다 낮아짐
    s.run('elements.move', { ids: [id], delta: [0, 0, 500] });
    expect(h()).toBe(3850); // 위아래가 함께
    s.run('params.set', { id, params: { topLevel: null } });
    expect(h()).toBe(3000);
  });

  it('유형: 바꾸기·편집·복제·삭제, 벽에는 구성을 직접 정할 수 없다', () => {
    const s = setup();
    const id = s.draw(X);
    s.run('wall.setType', { ids: [id], typeId: s.type(2) });
    expect(s.ys(id)).toEqual([-51.5, 51.5]);
    const { typeId } = s.run('wallType.create', { name: '옹벽', layers: [{ thickness: 300, part: 'structure' }] });
    s.run('wall.setType', { ids: [id], typeId });
    s.run('wallType.edit', { typeId, layers: [{ thickness: 400, part: 'structure' }] });
    expect(s.ys(id)).toEqual([-200, 200]);
    expect(() => s.run('wallType.delete', { typeId })).toThrow();
    expect(() => s.run('wallType.create', { name: '옹벽', layers: [{ thickness: 1, part: 'none' }] })).toThrow();
    expect(() => s.run('wallType.create', { name: '빈 벽', layers: [{ thickness: 30, part: 'none', gap: true }] })).toThrow();
    expect(() => s.run('elements.setPart', { ids: [id], part: 'structure' })).toThrow();
    s.run('elements.delete', { ids: [id] });
    s.run('wallType.delete', { typeId });
    expect(s.q().get(typeId, 'type')).toBeUndefined();
  });
});

it('버전 5 문서를 열면 벽 유형 셋이 생긴다', () => {
  const doc = createEmptyModel();
  const entities = Object.fromEntries(Object.entries(doc.entities).filter(([, e]) => !(e.kind === 'type' && e.ifcClass === 'IfcWallType') && e.kind !== 'material'));
  const up = migrateModel({ ...doc, version: 5, entities }) as any;
  expect(up.version).toBe(MODEL_VERSION);
  expect(Object.values(up.entities).filter((e: any) => e.ifcClass === 'IfcWallType')).toHaveLength(3);
  expect(up.entities[up.entities[doc.projectId].defaultMaterials.structure].name).toBe('콘크리트');
  expect(readModel({ ...doc, version: 5, entities }).version).toBe(MODEL_VERSION);
});
