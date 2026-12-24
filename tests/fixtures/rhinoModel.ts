// 시험용 라이노 모델 (단위 m): 꺼진 도면층, 폴리선·원·자유 곡선, 원기둥 돌출, 블록 둘
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const rhinoWasm = () => new Uint8Array(readFileSync(resolve('node_modules/rhino3dm/rhino3dm.wasm')));

export async function rhinoModel(): Promise<Uint8Array> {
  const R = await ((await import('rhino3dm')).default as unknown as (o: object) => Promise<any>)({ wasmBinary: rhinoWasm() });
  const d = new R.File3dm();
  d.settings.modelUnitSystem = R.UnitSystem.Meters;
  const layer = (name: string, visible: boolean) => {
    const l = new R.Layer();
    l.name = name;
    l.color = { r: 200, g: 0, b: 0, a: 255 };
    l.isVisible = visible;
    d.layers.add(l);
    return [...d.layers].find((x: any) => x.name === name).layerIndex as number;
  };
  const wall = layer('벽체', true);
  const off = layer('숨은 층', false);
  const on = (i: number) => Object.assign(new R.ObjectAttributes(), { layerIndex: i });
  const P = (X: number, Y: number, Z = 0) => ({ X, Y, Z });
  d.objects.addPolyline([P(0, 0), P(4, 0), P(4, 3), P(0, 3), P(0, 0)], on(wall));
  d.objects.addCircle(new R.Circle(P(2, 1.5), 0.5), on(wall));
  d.objects.addCurve(R.Curve.createControlPointCurve([P(5, 0), P(6, 2), P(7, -2), P(8, 0)], 3), on(wall));
  d.objects.addLine(P(-1, -1), P(-1, 5), on(off));
  d.objects.addExtrusion(R.Extrusion.create(new R.ArcCurve(new R.Circle(P(6, 5), 0.3)), 2.8, true), on(wall));
  d.instanceDefinitions.add('의자', '', P(0, 0), [new R.LineCurve(P(0, 0), P(0.4, 0))], [on(wall)]);
  const def = d.instanceDefinitions.get(0);
  for (const x of [1, 2]) d.objects.addInstanceObject(def.index ?? 0, R.Transform.translation(P(x, 4)), on(wall));
  return d.toByteArray();
}
