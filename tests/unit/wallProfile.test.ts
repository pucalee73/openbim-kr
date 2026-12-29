import { describe, expect, it } from 'vitest';
import { calc } from '../../src/ui/calc';
import { faceOffsets } from '../../src/geometry/faceSnap';
import { prismVolume } from '../../src/geometry/prism';
import { regionOf } from '../../src/geometry/clip';
import { FloorJoins } from '../../src/model/floorJoin';
import { isPlain, mirrored, outside, profileAt, withLine } from '../../src/model/wallProfile';
import type { GlobalId } from '../../src/model/globalId';
import type { Point2, WallRecipe } from '../../src/model/types';
import { wallHeight, type WallElement } from '../../src/model/wall';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import { validateModel } from '../../src/model/validate';

const L = 6000;
const GABLE: Point2[] = [[0, 0], [L, 0], [L, 3000], [3000, 5000], [0, 3000]];
function house() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const executor = new CommandExecutor(store, createDefaultCommands());
  const q = store.query();
  const type = q.all('type').find((x) => x.ifcClass === 'IfcWallType')!;
  const run = (command: string, args: object): any => {
    const r = executor.execute<any>({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(validateModel(store.doc, registry)).toEqual([]);
    return r.result;
  };
  const wall = (a: Point2, b: Point2): GlobalId => run('wall.create', { typeId: type.id, levelId: q.levels()[0]!.id, lines: [{ a, b }], height: 3000 }).elementIds[0];
  const el = (id: GlobalId) => store.query().get(id, 'element') as WallElement;
  const volume = (id: GlobalId) => FloorJoins.of(store.query(), registry).shape(id)!.solids.reduce((n, x) => n + (x.lo && x.hi ? prismVolume({ region: regionOf(x.profile), lo: x.lo, hi: x.hi }) : prismVolume({ region: regionOf(x.profile), lo: [0, 0, x.z0], hi: [0, 0, x.z1] })), 0);
  return { registry, store, executor, run, wall, el, volume };
}

describe('벽 프로파일', () => {
  it('프로파일 밖을 x 구간마다 비운다', () => {
    const cuts = outside({ outer: GABLE });
    // 박공 위 두 조각, 그리고 양 끝 밖은 처마 높이로 이어진다
    expect(cuts.some((c) => c.lo.m > 0)).toBe(true);
    expect(cuts.some((c) => c.lo.m < 0)).toBe(true);
    expect(cuts.every((c) => c.hi.k > 1e5)).toBe(true); // 벽 아래는 비우지 않는다
    const holed = outside({ outer: [[0, 0], [L, 0], [L, 3000], [0, 3000]], holes: [{ outer: [[1000, 1000], [2000, 1000], [2000, 2000], [1000, 2000]] }] });
    expect(holed).toMatchObject([{ x0: 1000, x1: 2000, lo: { k: 1000 }, hi: { k: 2000 } }]);
  });

  it('높이가 바뀌면 벽 윗면 이상의 점이, 길이가 바뀌면 끝에 닿은 점이 따라간다', () => {
    expect(profileAt({ outer: GABLE, height: 3000 }, 3500).outer).toEqual([[0, 0], [L, 0], [L, 3500], [3000, 5500], [0, 3500]]);
    const r: WallRecipe = { kind: 'wall', line: { a: [0, 0], b: [L, 0] }, profile: { outer: GABLE, height: 3000 } };
    expect(withLine(r, { a: [0, 0], b: [8000, 0] }).profile!.outer).toEqual([[0, 0], [8000, 0], [8000, 3000], [3000, 5000], [0, 3000]]);
    expect(withLine(r, { a: [-1000, 0], b: [L, 0] }).profile!.outer).toEqual([[0, 0], [7000, 0], [7000, 3000], [4000, 5000], [0, 3000]]);
    expect(withLine(r, { a: [0, 900], b: [L, 900] }).profile).toBe(r.profile);
  });

  it('좌우로 두 번 뒤집으면 제자리, 네모를 알아본다', () => {
    const p = { outer: GABLE, arcs: [{ edge: 0, mid: [2000, -300] as Point2 }] };
    const back = mirrored(mirrored(p, L), L);
    expect(back.arcs![0]!.mid[0]).toBeCloseTo(2000);
    expect(back.outer).toHaveLength(5);
    expect(isPlain({ outer: [[L, 0], [L, 3000], [0, 3000], [0, 0]] }, L, 3000)).toBe(true);
    expect(isPlain({ outer: GABLE }, L, 3000)).toBe(false);
  });

  it('박공벽: 부피가 정면 넓이를 따르고, 되돌리면 처음과 같다', () => {
    const { run, wall, el, volume, store, registry } = house();
    const id = wall([0, 0], [L, 0]);
    const plain = volume(id);
    run('wall.setProfile', { elementId: id, profile: GABLE });
    expect(volume(id) / plain).toBeCloseTo((L * 3000 + (L * 2000) / 2) / (L * 3000), 6);
    expect(wallHeight(el(id), store.query(), registry)).toBe(5000);
    run('wall.setProfile', { elementId: id, profile: null });
    expect(el(id).recipe.profile).toBeUndefined();
    expect(volume(id)).toBeCloseTo(plain, 3);
  });

  it('붙은 벽의 모서리는 그대로 이어진다', () => {
    const { run, wall, volume } = house();
    const a = wall([0, 0], [L, 0]);
    const b = wall([L, 0], [L, 4000]);
    const [va, vb] = [volume(a), volume(b)];
    // 가운데만 올리면 모서리 자리의 부피는 그대로
    run('wall.setProfile', { elementId: a, profile: [[0, 0], [L, 0], [L, 3000], [4000, 3000], [4000, 4000], [2000, 4000], [2000, 3000], [0, 3000]] });
    expect(volume(b)).toBeCloseTo(vb, 0);
    expect(volume(a)).toBeGreaterThan(va);
  });

  it('아래로 그리면 벽을 내린다. 휜 벽과 벽보다 긴 프로파일은 거절', () => {
    const { run, wall, el, executor } = house();
    const id = wall([0, 0], [L, 0]);
    run('wall.setProfile', { elementId: id, profile: [[0, -500], [2000, -500], [2000, 0], [L, 0], [L, 3000], [0, 3000]] });
    expect(el(id).params).toMatchObject({ baseOffset: -500, height: 3500 });
    expect(el(id).recipe.profile!.outer[0]).toEqual([0, 0]);
    expect(executor.execute({ command: 'wall.setProfile', args: { elementId: id, profile: [[0, 0], [9000, 0], [9000, 3000], [0, 3000]] } }).ok).toBe(false);
  });
});

describe('숫자 칸의 셈', () => {
  it.each([['3600/2+150', 1950], ['(1200+300)*2', 3000], ['-500', -500], ['1,200', 1200], ['1,200*2', 2400], ['3000 mm', 3000], ['2×450', 900], ['=100+1', 101], ['2*(3+4', NaN], ['abc', NaN], ['', NaN], ['1/0', NaN]])('%s', (s, v) => expect(calc(s)).toEqual(v));
});

describe('나란한 면', () => {
  it('방향이 다른 모서리 둘이 같은 자리에 있어야 면이다', () => {
    const e = (owner: string, a: [number, number, number], b: [number, number, number]) => ({ owner, pts: [a, b] });
    expect(faceOffsets([e('w', [100, 0, 0], [100, 500, 0]), e('w', [100, 0, 0], [100, 0, 3000]), e('w', [300, 0, 0], [300, 0, 3000])], [1, 0, 0])).toEqual([100]);
  });
});
