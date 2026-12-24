// 시험용 평면도 DXF (mm): 방 하나, 문 블록(호)을 뒤집어·돌려 삽입, 원기둥, 한글 도면층과 글자(CP949)
type G = readonly [number, string | number];
const ent = (type: string, layer: string, ...g: G[]): G[] => [[0, type], [8, layer], ...g];
const line = (layer: string, x0: number, y0: number, x1: number, y1: number, ...g: G[]) => ent('LINE', layer, [10, x0], [20, y0], [30, 0], [11, x1], [21, y1], [31, 0], ...g);

export function planDxf(o: { dx?: number; dy?: number; units?: number; room?: number; utf8?: boolean } = {}): Uint8Array {
  const { dx = 0, dy = 0, units = 4, room = 6000, utf8 = false } = o;
  const pair = (g: G[]) => g.map(([c, v]) => `${c}\r\n${v}`).join('\r\n');
  const X = (v: number) => v + dx;
  const Y = (v: number) => v + dy;
  const all: G[] = [
    [0, 'SECTION'], [2, 'HEADER'], [9, '$ACADVER'], [1, utf8 ? 'AC1032' : 'AC1015'], [9, '$DWGCODEPAGE'], [3, 'ANSI_949'], ...(units ? ([[9, '$INSUNITS'], [70, units]] as G[]) : []), [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'TABLES'], [0, 'TABLE'], [2, 'LAYER'],
    [0, 'LAYER'], [2, '0'], [70, 0], [62, 7], [0, 'LAYER'], [2, 'A-벽'], [70, 0], [62, 2], [0, 'LAYER'], [2, 'A-문'], [70, 0], [62, 1], [0, 'LAYER'], [2, '중심선'], [70, 0], [62, -1], [0, 'LAYER'], [2, '글자'], [70, 0], [62, 3],
    [0, 'ENDTAB'], [0, 'ENDSEC'],
    // 문: 원점이 경첩, 문짝 900, 여닫는 호. 도면층 0이라 삽입한 도면층을 물려받는다
    [0, 'SECTION'], [2, 'BLOCKS'], [0, 'BLOCK'], [8, '0'], [2, '문900'], [70, 0], [10, 0], [20, 0], [30, 0],
    ...line('0', 0, 0, 0, 900), ...ent('ARC', '0', [10, 0], [20, 0], [30, 0], [40, 900], [50, 0], [51, 90]), [0, 'ENDBLK'], [8, '0'], [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'ENTITIES'],
    ...ent('LWPOLYLINE', 'A-벽', [90, 4], [70, 1], [10, X(0)], [20, Y(0)], [10, X(room)], [20, Y(0)], [10, X(room)], [20, Y(4000)], [10, X(0)], [20, Y(4000)]),
    ...ent('LWPOLYLINE', 'A-벽', [90, 4], [70, 1], [10, X(200)], [20, Y(200)], [10, X(room - 200)], [20, Y(200)], [42, 0.4142135623730951], [10, X(room - 200)], [20, Y(3800)], [10, X(200)], [20, Y(3800)]),
    ...ent('CIRCLE', 'A-벽', [10, X(3000)], [20, Y(2000)], [30, 0], [40, 300]),
    ...ent('INSERT', 'A-문', [2, '문900'], [10, X(1000)], [20, Y(200)], [30, 0], [41, 1], [42, 1], [43, 1], [50, 0]),
    ...ent('INSERT', 'A-문', [2, '문900'], [10, X(5000)], [20, Y(200)], [30, 0], [41, -1], [42, 1], [43, 1], [50, 0]),
    ...line('중심선', X(-500), Y(2000), X(room + 500), Y(2000)),
    ...ent('TEXT', '글자', [10, X(2500)], [20, Y(3000)], [30, 0], [40, 250], [1, '거실 25%%p1']),
    ...ent('HATCH', 'A-벽', [10, 0], [20, 0], [30, 0], [210, 0], [220, 0], [230, 1], [2, 'SOLID'], [70, 1], [71, 0], [91, 1], [92, 2], [72, 0], [73, 1], [93, 4], [10, X(0)], [20, Y(0)], [10, X(200)], [20, Y(0)], [10, X(200)], [20, Y(4000)], [10, X(0)], [20, Y(4000)], [97, 0], [75, 0], [76, 1], [98, 0]),
    ...ent('RAY', '0', [10, 0], [20, 0], [30, 0], [11, 1], [21, 0], [31, 0]),
    [0, 'ENDSEC'], [0, 'EOF'],
  ];
  const text = pair(all) + '\r\n';
  if (utf8) return new TextEncoder().encode(text);
  // 시험에 나오는 한글만 CP949로
  const kr: Record<string, number[]> = { 벽: [0xba, 0xae], 문: [0xb9, 0xae], 중: [0xc1, 0xdf], 심: [0xbd, 0xc9], 선: [0xbc, 0xb1], 글: [0xb1, 0xdb], 자: [0xc0, 0xda], 거: [0xb0, 0xc5], 실: [0xbd, 0xc7] };
  return Uint8Array.from([...text].flatMap((c) => kr[c] ?? [c.charCodeAt(0)]));
}
