import Ajv2020 from 'ajv/dist/2020';
import { OcctKernel } from 'occt-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { path3dStartFrame, pathLength, sweepRuns } from '../../src/geometry/path3d';
import { toWorld } from '../../src/geometry/workPlane';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { edgesToPath3d } from '../../src/geometry/modelEdges';
import { createEmptyModel } from '../../src/model/factory';
import { solidForm, transformForm } from '../../src/model/forms';
import schema from '../../src/model/model.schema.json';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import { normalizeProfile, transformPoint } from '../../src/model/profile';
import type { InPlaceRecipe, Path3D, Point2, Point3 } from '../../src/model/types';

let k: OcctKernel;
beforeAll(async () => {
  k = await OcctKernel.init();
}, 60_000);

// 난간 두겁: 가로 60 × 세로 40, 가운데가 경로 → 마이터로 이으면 체적 = 단면적 × 경로 길이 (정확히)
const rail = normalizeProfile([[-30, -20], [30, -20], [30, 20], [-30, 20]]);
const build = (path: Path3D, profile = rail) => buildSolid(k, { forms: [{ void: false, kind: 'sweep3d', path, profile }] });
const ratio = (path: Path3D) => {
  const r = build(path);
  expect(r.valid).toBe(true);
  expect(r.solids).toBe(1);
  return r.volume / (2400 * pathLength(path));
};
/** 메시에서 평면 x = c 위의 점들의 [y 최소, y 최대, z 최소, z 최대] 대신: 끝면 꼭짓점 */
const near = (r: { positions: Float32Array }, p: Point3, tol = 60) => {
  const out: Point3[] = [];
  for (let i = 0; i < r.positions.length; i += 3) {
    const q: Point3 = [r.positions[i]!, r.positions[i + 1]!, r.positions[i + 2]!];
    if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < tol) out.push(q);
  }
  return out;
};

const flight: Point3[] = [[0, 0, 900], [300, 0, 900], [3000, 0, 2700], [3300, 0, 2700], [3300, 1200, 2700], [3000, 1200, 2700], [300, 1200, 4500]];

describe('3D 경로 스윕', () => {
  it('계단 난간(경사 → 참 → 꺾기 → 경사): 한 번에 밀고, 단면이 계속 똑바로', () => {
    expect(sweepRuns({ points: flight })).toHaveLength(1);
    expect(ratio({ points: flight })).toBeCloseTo(1, 6);
    // 마지막 끝면: 가로 변 둘은 수평(같은 z 두 점씩)이고 폭 60이 Y 방향
    const end = near(build({ points: flight }), flight.at(-1)!, 40);
    const zs = [...new Set(end.map((p) => Math.round(p[2] * 10) / 10))];
    expect(zs).toHaveLength(2);
    expect(Math.max(...end.map((p) => p[1])) - Math.min(...end.map((p) => p[1]))).toBeCloseTo(60, 3);
  });

  it('참 없이 경사진 채로 꺾임: 끊어서 마이터로 맞대고, 양쪽 다 똑바로', () => {
    const p: Path3D = { points: [[0, 0, 0], [3000, 0, 1800], [3000, 3000, 3600]] };
    const runs = sweepRuns(p);
    expect(runs).toHaveLength(2);
    expect(ratio(p)).toBeCloseTo(1, 6);
    for (const r of runs) expect(r.section.u[2]).toBeCloseTo(0, 12); // 가로가 수평
    const end = near(build(p), [3000, 3000, 3600], 40);
    expect(new Set(end.map((q) => Math.round(q[2] * 10) / 10)).size).toBe(2);
  });

  it('수직 구간(난간 끝이 아래로 꺾임), 처음부터 수직, 원호, 닫힌 경로', () => {
    expect(ratio({ points: [[0, 0, 900], [2000, 0, 900], [2000, 0, 0]] })).toBeCloseTo(1, 6);
    expect(ratio({ points: [[0, 0, 0], [0, 0, 900], [2000, 0, 900], [2000, 1500, 900]] })).toBeCloseTo(1, 6);
    // 경사 → 수평 원호 → 경사 (접선은 평면에서만 이어짐)
    const R = 500;
    const s = Math.SQRT1_2 * R;
    const arc: Path3D = { points: [[0, 0, 0], [2000, 0, 1000], [2000 + R, R, 1000], [2000 + R, 2500, 2000]], arcs: [{ edge: 1, mid: [2000 + s, R - s, 1000] }] };
    expect(ratio(arc)).toBeCloseTo(1, 4);
    // 네 꼭짓점 높이가 다른 닫힌 경로 (경사 지붕 끝선)
    const roof: Path3D = { points: [[0, 0, 3000], [6000, 0, 3000], [6000, 4000, 4000], [0, 4000, 4000]], closed: true };
    expect(ratio(roof)).toBeCloseTo(1, 6);
    const flat: Path3D = { points: [[0, 0, 100], [1000, 0, 100], [1000, 1000, 100], [0, 1000, 100]], closed: true };
    expect(sweepRuns(flat)).toHaveLength(1);
    expect(ratio(flat)).toBeCloseTo(1, 6);
  });

  it('원형 관(구멍 있는 단면)도 경사진 꺾임에서 이어짐', () => {
    const ring = (r: number) => ({ profile: [[r, 0], [-r, 0]] as Point2[], arcs: [{ edge: 0, mid: [0, r] as Point2 }, { edge: 1, mid: [0, -r] as Point2 }] });
    const o = ring(25);
    const tube = normalizeProfile(o.profile, o.arcs, [ring(20)]);
    const p: Path3D = { points: [[0, 0, 0], [2000, 0, 1200], [2000, 2000, 2400]] };
    const r = build(p, tube);
    expect(r.valid && r.solids === 1).toBe(true);
    expect(r.volume / (Math.PI * (625 - 400) * pathLength(p))).toBeCloseTo(1, 5);
  });

  it('단면을 그리는 면: 시작점에서 가로 = 오른쪽(수평), 세로 = 경사에 수직으로 위', () => {
    const f = path3dStartFrame({ points: [[0, 0, 0], [300, 0, 400]] });
    expect(toWorld(f, [10, 0]).map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([0, -10, 0]);
    expect(toWorld(f, [0, 10]).map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([-8, 0, 6]);
  });

  it('명령·저장 형식·이동·대칭: 변환한 형상 = 원래 메시를 변환한 것', () => {
    const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
    const ex = new CommandExecutor(store, createDefaultCommands());
    const go = (path: unknown, profile: Point2[] = [[0, 0], [60, 0], [60, 40], [0, 20]]) =>
      ex.execute({ command: 'inPlace.create', args: { levelId: store.query().levels()[0]!.id, forms: [{ kind: 'sweep3d', path, profile }] } });
    expect(go({ points: flight }).ok).toBe(true);
    expect(go({ points: [[0, 0, 0], [0, 0, 1000]] }).ok).toBe(true);
    expect(go({ points: [[0, 0, 0], [1000, 0, 500], [1000, 1000, 1000]], arcs: [{ edge: 0, mid: [500, 0, 400] }] }).ok).toBe(true);
    expect(go({ points: [[0, 0, 0], [0, 0, 0]] }).ok).toBe(false);
    expect(go({ points: [[0, 0, 0], [1000, 0, 0], [0, 0, 1]] }).ok).toBe(false); // 되돌아감
    const valid = new Ajv2020({ strict: false }).compile(schema);
    expect(valid(store.doc), JSON.stringify(valid.errors)).toBe(true);
    for (const el of store.query().all('element')) {
      const f = (el.recipe as InPlaceRecipe).forms[0]!;
      const before = buildSolid(k, { forms: [solidForm(f)] });
      for (const T of [{ kind: 'move', d: [70, -30] }, { kind: 'mirror', a: [100, 0], b: [100, 1] }, { kind: 'mirror', a: [0, 0], b: [1, 1] }] as const) {
        const after = buildSolid(k, { forms: [solidForm(transformForm(f, T))] });
        const box = (p: Float32Array, map: (x: number, y: number) => readonly [number, number]) => {
          const lo = [1e9, 1e9, 1e9];
          const hi = [-1e9, -1e9, -1e9];
          for (let i = 0; i < p.length; i += 3) {
            const q = [...map(p[i]!, p[i + 1]!), p[i + 2]!];
            q.forEach((v, a) => ((lo[a] = Math.min(lo[a]!, v)), (hi[a] = Math.max(hi[a]!, v))));
          }
          return [...lo, ...hi];
        };
        expect(after.volume / before.volume).toBeCloseTo(1, 5);
        const want = box(before.positions, (x, y) => transformPoint([x, y], T));
        box(after.positions, (x, y) => [x, y]).forEach((v, i) => expect(Math.abs(v - want[i]!)).toBeLessThan(2.5));
      }
    }
  });

  it('높이가 다른 모서리를 이어 3D 경로로, 갈라지면 null', () => {
    const e = (a: Point3, b: Point3) => ({ owner: 'a', pts: [a, b] });
    const [A, B, C, D]: [Point3, Point3, Point3, Point3] = [[0, 0, 100], [1000, 0, 100], [1000, 0, 900], [1000, 500, 900]];
    expect(edgesToPath3d([e(C, B), e(A, B), e(D, C)], 100)).toEqual({ points: [[1000, 500, 800], [1000, 0, 800], [1000, 0, 0], [0, 0, 0]] });
    expect(edgesToPath3d([e(A, B), e(B, C), e(B, D)], 0)).toBeNull();
    expect(edgesToPath3d([e(A, B), e(C, D)], 0)).toBeNull();
  });
});
