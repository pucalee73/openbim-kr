// 링크 파일: DXF·DWG 읽기, 놓기, 명령, .obm 첨부
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createDefaultCommands } from '../../src/commands/builtin';
import { MODEL_VERSION } from '../../src/model/types';
import { CommandExecutor } from '../../src/commands/executor';
import { packObm, readModel, unpackObmAll } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { ModelStore } from '../../src/model/store';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import type { Underlay } from '../../src/model/types';
import { aciColor, flattenCad, plainText, splinePoints } from '../../src/underlay/cad';
import { parseDwg } from '../../src/underlay/dwg';
import { parseDxf } from '../../src/underlay/dxf';
import { defaultBase, placeMatrix } from '../../src/underlay/place';
import type { UnderlayGeometry } from '../../src/underlay/types';
import { planDxf } from '../fixtures/planDxf';

const root = resolve(__dirname, '../..');
const WASM = resolve(root, 'node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm');
const file = (n: string) => new Uint8Array(readFileSync(resolve(root, 'tests/fixtures/libredwg', n)));
const edges = (g: UnderlayGeometry, layer?: string) =>
  Array.from(g.arc, (a, i) => ({ arc: a === 1, layer: g.layers[g.edgeLayer[i]!]!.name, group: g.edgeGroup[i]!, p: [...g.edges.slice(i * 9, i * 9 + (a ? 9 : 6))].map((v) => Math.round(v * 100) / 100 || 0) })).filter((e) => !layer || e.layer === layer);

describe('DXF', () => {
  const g = flattenCad(parseDxf(planDxf()));

  it('CP949 한글 도면층·글자, 꺼진 도면층, 단위', () => {
    expect(g.layers.map((l) => [l.name, l.off])).toEqual([['0', false], ['A-벽', false], ['A-문', false], ['중심선', true], ['글자', false]]);
    expect(g.texts.map((t) => [t.lines, t.h])).toEqual([[['거실 25±1'], 250]]);
    expect(g.unitMm).toBe(1);
    expect(g.skipped).toEqual({ RAY: 1 });
    expect(flattenCad(parseDxf(planDxf({ utf8: true }))).texts[0]!.lines).toEqual(['거실 25±1']);
  });

  it('닫힌 폴리선 + 벌지 호, 원 = 묶인 반원 둘', () => {
    const wall = edges(g, 'A-벽');
    expect(wall.filter((e) => !e.arc).map((e) => e.p)).toEqual([
      [0, 0, 0, 6000, 0, 0], [6000, 0, 0, 6000, 4000, 0], [6000, 4000, 0, 0, 4000, 0], [0, 4000, 0, 0, 0, 0],
      [200, 200, 0, 5800, 200, 0], [5800, 3800, 0, 200, 3800, 0], [200, 3800, 0, 200, 200, 0],
    ]);
    // tan(90°/4) 벌지: 현 3600, 볼록한 높이 = 1800 × 벌지, 오른쪽으로
    const arcs = wall.filter((e) => e.arc);
    expect(arcs[0]!.p).toEqual([5800, 200, 0, 5800, 3800, 0, 6545.58, 2000, 0]);
    expect(arcs[0]!.group).toBe(-1);
    expect(arcs.slice(1).map((e) => e.p)).toEqual([[3300, 2000, 0, 2700, 2000, 0, 3000, 2300, 0], [2700, 2000, 0, 3300, 2000, 0, 3000, 1700, 0]]);
    expect(arcs[1]!.group).toBe(arcs[2]!.group);
    // 칠한 해치
    expect(g.triLayer.length).toBe(2);
  });

  it('블록: 도면층 0은 삽입한 도면층으로, 뒤집은 삽입의 호도 호로', () => {
    const door = edges(g, 'A-문');
    expect(door.map((e) => e.p.slice(0, 6))).toEqual([[1000, 200, 0, 1000, 1100, 0], [1900, 200, 0, 1000, 1100, 0], [5000, 200, 0, 5000, 1100, 0], [4100, 200, 0, 5000, 1100, 0]]);
    expect(door.map((e) => e.arc)).toEqual([false, true, false, true]);
    expect(Math.hypot(door[3]!.p[6]! - 5000, door[3]!.p[7]! - 200)).toBeCloseTo(900, 1);
  });

  it('DXF가 아니면 오류', () => {
    expect(() => parseDxf(new TextEncoder().encode('hello\nworld\n'))).toThrow();
  });
});

describe('DWG', () => {
  it('2000·2018 버전, 같은 도면의 DXF와 같은 선', async () => {
    const dxf = flattenCad(parseDxf(file('example_2018.dxf')));
    const key = (e: ReturnType<typeof edges>[number]) => `${e.layer} ${e.p.map((v) => v.toFixed(0)).join()}`;
    const inDxf = new Set(edges(dxf).map(key));
    for (const n of ['example_2018.dwg', 'example_2000.dwg']) {
      const g = flattenCad(await parseDwg(file(n), false, WASM));
      const list = edges(g);
      expect(list.length).toBeGreaterThan(3900);
      const miss = list.filter((e) => e.group < 0 && !inDxf.has(key(e))); // 스플라인은 저장 방식이 달라(DWG는 맞춤점만) 조각이 다르다
      if (n.includes('2018')) expect(miss.length / list.length).toBeLessThan(0.002);
      expect(g.unitMm).toBe(1);
      expect(g.layers.map((l) => l.name)).toContain('Tavolo 2');
      expect(g.texts.flatMap((t) => t.lines)).toEqual(expect.arrayContaining(['teksto simpla', 'valoro de la teksto en bloko', 'Alia linio.']));
    }
    await expect(parseDwg(new Uint8Array(100), false, WASM)).rejects.toThrow();
  }, 60_000);
});

describe('계산', () => {
  it('색 번호, 글자 서식', () => {
    expect([1, 7, 10, 11, 12, 90, 150, 250].map((i) => aciColor(i).toString(16).padStart(6, '0'))).toEqual(['ff0000', 'ffffff', 'ff0000', 'ff7f7f', 'a50000', '00ff00', '007fff', '333333']);
    expect(plainText('{\\fMalgun Gothic|b0;방 이름}\\P\\H2.5x;\\C1;%%c300 \\U+AC00', true)).toEqual(['방 이름', 'Ø300 가']);
  });

  it('스플라인: 3차 베지어, 맞춤점', () => {
    const p = splinePoints(3, [0, 0, 0, 0, 1, 1, 1, 1], [[0, 0, 0], [0, 100, 0], [100, 100, 0], [100, 0, 0]], [], []);
    expect(p[0]).toEqual([0, 0, 0]);
    expect(p.at(-1)).toEqual([100, 0, 0]);
    expect(p[p.length >> 1]).toEqual([50, 75, 0]);
    const f = splinePoints(3, [], [], [], [[0, 0, 0], [100, 50, 0], [200, 0, 0]]);
    expect(f.some((q) => Math.hypot(q[0] - 100, q[1] - 50) < 1e-9)).toBe(true);
  });

  it('놓기: 기준점 → 원점, 단위, 회전, 세우기', () => {
    const at = (u: Parameters<typeof placeMatrix>[0], z: number, p: [number, number, number]) => new THREE.Vector3(...p).applyMatrix4(placeMatrix(u, z)).toArray().map((v) => Math.round(v * 1e6) / 1e6 || 0);
    const u = { base: [10, 20, 0], origin: [1000, 0, 50], unit: 1000, angle: 90 } as const;
    expect(at(u, 3000, [10, 20, 0])).toEqual([1000, 0, 3050]);
    expect(at(u, 3000, [11, 20, 0])).toEqual([1000, 1000, 3050]);
    expect(at({ ...u, upright: true }, 0, [11, 22, 0])).toEqual([1000, 1000, 2050]);
  });

  it('기준점: 가까우면 원점, 측량 좌표처럼 멀면 도면 가운데', () => {
    const near = flattenCad(parseDxf(planDxf()));
    expect(defaultBase(near, 1)).toEqual([0, 0, 0]);
    const far = defaultBase(flattenCad(parseDxf(planDxf({ dx: 200_000_000, dy: 450_000_000 }))), 1);
    expect(far[0]).toBeGreaterThanOrEqual(200_000_000);
    expect(far[0]).toBeLessThanOrEqual(200_006_000);
  });
});

describe('명령과 저장', () => {
  const id64 = 'ab'.repeat(32);
  const setup = () => {
    const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
    const ex = new CommandExecutor(store, createDefaultCommands());
    const levelId = store.query().levels()[0]!.id;
    const run = (command: string, args: unknown) => ex.execute<any>({ command, args });
    return { store, levelId, run };
  };
  it('만들기·편집·삭제·실행 취소, 같은 파일을 두 번 걸면 이름을 구별', () => {
    const { store, levelId, run } = setup();
    const r = run('underlay.create', { format: 'dwg', fileName: '1층.dwg', fileId: id64, levelId, unit: 1000 });
    expect(r.ok).toBe(true);
    const id = (r as { result: { underlayId: GlobalId } }).result.underlayId;
    const u = () => store.query().get(id, 'underlay') as Underlay;
    expect(u()).toMatchObject({ name: '1층.dwg', unit: 1000, origin: [0, 0, 0], angle: 0 });
    const second = run('underlay.create', { format: 'dwg', fileName: '1층.dwg', fileId: id64, levelId }) as any;
    expect(store.query().get(second.result.underlayId, 'underlay')!.name).toMatch(/^1층\.dwg · /);
    expect(run('underlay.edit', { underlayId: id, angle: -90, origin: [1.005, 2, 3], upright: true, hiddenLayers: ['b', 'a', 'a'] }).ok).toBe(true);
    expect(u()).toMatchObject({ angle: 270, upright: true, hiddenLayers: ['a', 'b'] });
    expect(run('underlay.edit', { underlayId: id, upright: false, hiddenLayers: [] }).ok).toBe(true);
    expect(u()).not.toHaveProperty('upright');
    expect(u()).not.toHaveProperty('hiddenLayers');
    expect(run('underlay.edit', { underlayId: id, unit: 0 }).ok).toBe(false);
    // 요소 구분: 파일 하나에, 도면층마다. 넣은 도면층만 바뀌고 null이면 지운다
    const parts = () => { const u = store.query().get(id, 'underlay')!; return [u.part, u.layerParts]; };
    expect(run('underlay.edit', { underlayId: id, part: 'site', layerParts: { 나무: 'entourage', 벽: 'structure' } }).ok).toBe(true);
    expect(run('underlay.edit', { underlayId: id, layerParts: { 벽: null } }).ok).toBe(true);
    expect(parts()).toEqual(['site', { 나무: 'entourage' }]);
    expect(run('underlay.edit', { underlayId: id, part: null, layerParts: { 나무: null } }).ok).toBe(true);
    expect(parts()).toEqual([undefined, undefined]);
    expect(run('underlay.edit', { underlayId: id, part: '대지' }).ok).toBe(false);
    // 원본의 자리: 폴더 안의 상대 경로만
    expect(run('underlay.edit', { underlayId: id, path: '도면/1층 평면.dwg' }).ok).toBe(true);
    expect(run('underlay.edit', { underlayId: id, angle: 270 }).ok).toBe(true);
    expect(u()).toMatchObject({ path: '도면/1층 평면.dwg' });
    for (const path of ['', '/a.dwg', 'a//b.dwg', '../a.dwg', 'a/../b.dwg', 'C:\\\\a.dwg', 'a/']) expect(run('underlay.edit', { underlayId: id, path }).ok).toBe(false);
    expect(run('underlay.setPaths', { paths: [{ underlayId: id, path: '..b/.c/a.dwg' }] } as any).ok).toBe(true);
    expect(run('underlay.setPaths', { paths: [{ underlayId: id, path: null }] } as any).ok).toBe(true);
    expect(u()).not.toHaveProperty('path');
    run('level.create', { elevation: 3000 });
    expect(run('level.delete', { levelId }).ok).toBe(false); // 링크가 있는 레벨
    expect(run('underlay.delete', { underlayId: id }).ok).toBe(true);
    expect(u()).toBeUndefined();
    store.undo();
    expect(u()).toBeDefined();
  });

  it('고정하면 자리·크기를 못 바꾸고 못 지운다. 보이기·색은 되고, 풀면서 옮길 수 있다', () => {
    const { store, levelId, run } = setup();
    const id = run('underlay.create', { format: 'image', fileName: 'a.png', fileId: id64, levelId, unit: 5 } as any) as any;
    const underlayId = id.result.underlayId as GlobalId;
    const u = () => store.query().get(underlayId, 'underlay') as Underlay;
    const edit = (a: object) => run('underlay.edit', { underlayId, ...a });
    expect(edit({ pinned: true }).ok).toBe(true);
    const before = u();
    for (const a of [{ unit: 6 }, { origin: [1, 0, 0] }, { angle: 90 }, { base: [1, 0, 0] }, { upright: true }]) expect(edit(a)).toMatchObject({ ok: false, code: 'underlay.pinned' });
    expect(run('underlay.delete', { underlayId })).toMatchObject({ ok: false, code: 'underlay.pinned' });
    expect(u()).toEqual(before);
    expect(edit({ colored: true, hidden: true, name: '1층', unit: 5 }).ok).toBe(true);
    expect(edit({ pinned: false, origin: [10, 0, 0] }).ok).toBe(true);
    expect(u()).toMatchObject({ origin: [10, 0, 0], unit: 5, name: '1층' });
    expect(u()).not.toHaveProperty('pinned');
    expect(run('underlay.delete', { underlayId }).ok).toBe(true);
  });

  it('.obm에 파일 내용을 담고, 문서가 가리키지 않는 것은 뺀다. 버전 3 문서도 열린다', async () => {
    const { store, levelId, run } = setup();
    run('underlay.create', { format: 'dxf', fileName: 'a.dxf', fileId: id64, levelId });
    const bytes = planDxf();
    const zip = await packObm(store.doc, 'test', new Date(0), new Map([[id64, bytes], ['cd'.repeat(32), bytes]]));
    const back = await unpackObmAll(zip);
    expect(back.doc).toEqual(store.doc);
    expect([...back.files.keys()]).toEqual([id64]);
    expect(back.files.get(id64)).toEqual(bytes);
    expect(readModel({ ...createEmptyModel(), version: 3 }).version).toBe(MODEL_VERSION);
  });
});
