import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import {
  bulgeByRadius,
  circleInfo,
  circleLoop,
  deleteVertex,
  filletLoop,
  offsetLoop,
  polygonLoop,
} from '../../src/geometry/sketch2d';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import {
  arcInfo,
  bulgeThrough,
  checkProfile,
  loopArea,
  loopToProfile,
  normalizeProfile,
  profileArea,
  profileToLoop,
  reverseLoop,
  type LoopVertex,
} from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import type { Point2 } from '../../src/model/types';
import { profileOf } from './recipeHelpers';

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);
const RECT: LoopVertex[] = [[0, 0], [4000, 0], [4000, 3000], [0, 3000]];

describe('호 프로파일', () => {
  it('세 점 ↔ 벌지 변환과 정확한 면적', () => {
    close(bulgeThrough([-1, 0], [1, 0], [0, -1]), 1); // 반시계 반원 (진행 방향 오른쪽으로 볼록)
    close(bulgeThrough([-1, 0], [1, 0], [0, 1]), -1);
    expect(bulgeThrough([0, 0], [2, 0], [1, 0])).toBe(0); // 한 직선
    const circle = circleLoop([0, 0], 1000);
    close(loopArea(circle), Math.PI * 1e6, 1e-3);
    const p = loopToProfile(circle);
    expect(p.arcs).toHaveLength(2);
    close(profileArea(p), Math.PI * 1e6, 1e-3);
    const back = profileToLoop(p);
    close(back[0]![2]!, 1);
  });

  it('시계 방향 입력은 반시계로 뒤집고 호 변 번호도 맞춘다', () => {
    // D자형을 시계 방향으로: (0,0) → (0,3000) → (4000,3000) → 호 → (4000,0)
    const outer: Point2[] = [[0, 0], [0, 3000], [4000, 3000], [4000, 0]];
    const p = normalizeProfile(outer, [{ edge: 2, mid: [5500, 1500] }]);
    expect(profileArea(p)).toBeGreaterThan(0);
    expect(p.arcs).toHaveLength(1);
    const a = p.arcs![0]!;
    const s = p.outer[a.edge]!;
    const e = p.outer[(a.edge + 1) % p.outer.length]!;
    expect([s, e].map(String).sort()).toEqual(['4000,0', '4000,3000']);
    expect(checkProfile(p)).toEqual([]);
  });

  it('검사: 한 직선 위의 호, 없는 변, 같은 변 두 번, 자기 교차', () => {
    const codes = (arcs: { edge: number; mid: Point2 }[]) => checkProfile({ outer: RECT.map(([x, y]) => [x, y] as Point2), arcs }).map((c) => c[0]);
    expect(codes([{ edge: 0, mid: [2000, 0] }])).toEqual(['profile.arcs']);
    expect(codes([{ edge: 7, mid: [2000, -500] }])).toEqual(['profile.arcs']);
    expect(codes([{ edge: 0, mid: [2000, -500] }, { edge: 0, mid: [2000, -400] }])).toEqual(['profile.arcs']);
    expect(codes([{ edge: 0, mid: [2000, 2900] }])).toContain('profile.selfIntersect'); // 호가 반대 변을 넘어감
    expect(codes([{ edge: 1, mid: [5000, 1500] }])).toEqual([]);
  });

  it('뒤집은 루프는 면적 부호만 바뀐다', () => {
    const d: LoopVertex[] = [[0, 0], [4000, 0, 0.5], [4000, 3000], [0, 3000]];
    close(loopArea(reverseLoop(d)), -loopArea(d), 1e-6);
  });
});

describe('스케치 형상', () => {
  it('원·정다각형', () => {
    const c = circleInfo(circleLoop([100, 200], 500, 1));
    close(c!.radius, 500, 0.01);
    expect(circleInfo(RECT)).toBeNull();
    const hex = polygonLoop([0, 0], 1000, 6, Math.PI / 2);
    expect(hex[0]).toEqual([0, 1000]);
    close(loopArea(hex), ((3 * Math.sqrt(3)) / 2) * 1e6, 50);
  });

  it('반지름 호: 현의 절반보다 작으면 거부', () => {
    close(bulgeByRadius([0, 0], [2000, 0], 1000, 1)!, 1);
    expect(bulgeByRadius([0, 0], [2000, 0], 900, 1)).toBeNull();
  });

  it('모깎기: 면적이 해석값과 같고, 너무 큰 반지름은 최대값을 알려 준다', () => {
    let loop: LoopVertex[] = RECT;
    for (let k = 0; k < 4; k++) {
      const vi = loop.findIndex((v, i) => !v[2] && !loop[(i - 1 + loop.length) % loop.length]![2]);
      const r = filletLoop(loop, vi, 400);
      expect(r.ok).toBe(true);
      if (r.ok) loop = r.loop;
    }
    close(loopArea(loop), 12e6 - (4 - Math.PI) * 400 * 400, 1);
    const big = filletLoop(RECT, 0, 5000);
    expect(big).toMatchObject({ ok: false, reason: 'tooLarge', max: 2999.99 });
    expect(filletLoop(loop, 1, 100)).toMatchObject({ ok: false, reason: 'notLines' });
  });

  it('간격띄우기: 직선은 연장 교차, 호는 동심원, 너무 깊으면 null', () => {
    const r = filletLoop(RECT, 2, 500);
    if (!r.ok) throw new Error('모깎기 실패');
    const out = offsetLoop(r.loop, 200)!;
    close(loopArea(out), 4400 * 3400 - (1 - Math.PI / 4) * 700 * 700, 1);
    const inner = offsetLoop(r.loop, -200)!;
    close(loopArea(inner), 3600 * 2600 - (1 - Math.PI / 4) * 300 * 300, 1);
    const c = offsetLoop(circleLoop([0, 0], 1000), 250)!;
    close(circleInfo(c)!.radius, 1250, 0.01);
    expect(offsetLoop(circleLoop([0, 0], 1000), -1200)).toBeNull();
    expect(offsetLoop(RECT, -1600)).toBeNull();
  });

  it('꼭짓점 삭제: 앞 변은 직선으로', () => {
    const d: LoopVertex[] = [[0, 0], [4000, 0, 0.5], [4000, 3000], [0, 3000]];
    const out = deleteVertex(d, 2);
    expect(out).toEqual([[0, 0], [4000, 0], [0, 3000]]);
  });
});

describe('호가 있는 익스트루전 명령', () => {
  const setup = () => {
    const registry = createDefaultRegistry();
    const store = new ModelStore(createEmptyModel(), registry);
    const exec = new CommandExecutor(store, createDefaultCommands());
    const level = store.query().levels()[0]!;
    return { store, exec, level, registry };
  };

  it('원기둥: 점 2개 + 호 2개로 만들고, 면적·체적이 정확하다', () => {
    const { store, exec, level, registry } = setup();
    const p = loopToProfile(circleLoop([0, 0], 1000));
    const r = exec.execute<{ elementId: string }>({
      command: 'extrusion.create',
      args: { levelId: level.id, profile: p.outer, arcs: p.arcs, height: 3000 },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const el = store.query().get(r.result.elementId, 'element')!;
    expect(profileOf(el).arcs).toHaveLength(2);
    const d = store.query().derived(el, registry)!;
    close(d.footprintArea, Math.PI * 1e6, 1);
    close(d.volume, Math.PI * 1e6 * 3000, 3000);
  });

  it('호 없이 점 2개는 인자 오류, 한 직선 위의 호는 검증에서 롤백', () => {
    const { exec, level, store } = setup();
    const before = store.doc;
    const a = exec.execute({ command: 'extrusion.create', args: { levelId: level.id, profile: [[0, 0], [1000, 0]], height: 3000 } });
    expect(a).toMatchObject({ ok: false, reason: 'invalidArgs' });
    const b = exec.execute({
      command: 'extrusion.create',
      args: { levelId: level.id, profile: [[0, 0], [1000, 0], [1000, 1000]], arcs: [{ edge: 0, mid: [500, 0] }], height: 3000 },
    });
    expect(b).toMatchObject({ ok: false, reason: 'invalidModel' });
    expect(store.doc).toBe(before);
  });

  it('편집: 프로파일만 바꾸면 호가 지워지고, arcs만 주면 인자 오류', () => {
    const { exec, level, store } = setup();
    const r = exec.execute<{ elementId: string }>({
      command: 'extrusion.create',
      args: { levelId: level.id, profile: [[0, 0], [4000, 0], [4000, 3000], [0, 3000]], arcs: [{ edge: 1, mid: [5500, 1500] }], height: 3000 },
    });
    if (!r.ok) throw new Error(r.message);
    const id = r.result.elementId;
    expect(exec.execute({ command: 'extrusion.edit', args: { elementId: id, arcs: [] } })).toMatchObject({ ok: false, reason: 'invalidArgs' });
    expect(exec.execute({ command: 'extrusion.edit', args: { elementId: id, profile: [[0, 0], [4000, 0], [4000, 3000], [0, 3000]] } }).ok).toBe(true);
    expect(profileOf(store.query().get(id, 'element')!).arcs).toBeUndefined();
    const arc = arcInfo([0, 0], [1, 0], 1);
    close(arc.radius, 0.5);
  });
});

describe('3D 모서리선: 꺾인 꼭짓점만 수직선', () => {
  it('직사각형은 네 모서리, D자(직선에 접하는 반원)는 꺾인 두 모서리만', async () => {
    const { extrusionEdges, isSharpCorner } = await import('../../src/ui/edgeLines');
    const vert = (e: Float32Array) => {
      let n = 0;
      for (let i = 0; i < e.length; i += 6) if (e[i] === e[i + 3] && e[i + 1] === e[i + 4] && e[i + 2] !== e[i + 5]) n++;
      return n;
    };
    expect(vert(extrusionEdges([[[0, 0], [1000, 0], [1000, 1000], [0, 1000]]], 3000))).toBe(4);
    const D = [[0, 0], [2000, 0, 1], [2000, 2000], [0, 2000]] as [number, number, number?][];
    expect(D.map((_, i) => isSharpCorner(D as never, i))).toEqual([true, false, false, true]);
    expect(vert(extrusionEdges([D as never], 3000))).toBe(2);
    // 원(반원 둘)은 수직선 없음, 안으로 볼록한 호(접선 아님)는 꺾임
    expect(vert(extrusionEdges([[[1000, 0, 1], [-1000, 0, 1]]], 3000))).toBe(0);
    const inward = [[0, 0], [2000, 0, -0.5], [2000, 2000], [0, 2000]];
    expect(isSharpCorner(inward as never, 1)).toBe(true);
  });

  it('원기둥 실루엣 후보: 옆에서 보면 양쪽 가장자리 두 줄, 위에서 보면 없음', async () => {
    const THREE = await import('three');
    const { silhouetteCandidates } = await import('../../src/ui/edgeLines');
    // 화면에서는 그래픽 칩이 고른다(batchDraw의 silhouetteMaterial). 여기서는 같은 조건을 후보에 적용한다
    const silhouettes = (c: Float32Array, d: readonly [number, number, number]) => {
      let n = 0;
      for (let i = 0; i < c.length; i += 12) {
        const [s1, s2] = [6, 9].map((k) => c[i + k]! * d[0] + c[i + k + 1]! * d[1] + c[i + k + 2]! * d[2]) as [number, number];
        if (s1 < 0 !== s2 < 0 && Math.max(Math.abs(s1), Math.abs(s2)) > 1e-3) n++;
      }
      return n;
    };
    const geo = new THREE.CylinderGeometry(1000, 1000, 3000, 64, 1, false);
    const c = silhouetteCandidates(geo);
    expect(c.length).toBeGreaterThan(0);
    expect(silhouettes(c, [0, 0, -1])).toBe(2); // 원기둥 축 = y, z 방향에서 봄
    expect(silhouettes(c, [0, -1, 0])).toBe(0);
  });
});
