// 리본 아이콘. 모두 같은 규칙으로 그린다:
// - 32×32 칸. 외곽선은 짙은 회청색 0.9, 선이 주인공인 것(스케치·동작·축)은 1.2, 보조선은 0.8. 둥근 끝과 모서리
// - 솔리드 = 윗면과 왼쪽은 흰색, 오른쪽만 회색 / 보이드 = 주황 점선 / 건물 요소(벽·바닥·문·창) = 연파랑
// - 스케치 = 자홍 선과 흰 점, 도움선 = 회색 점선, 동작(화살표·더하기) = 파랑, 회전축·참조 = 초록, 연필 = 노랑
// - 입체는 모두 같은 아이소메트릭(2:1)
const INK = '#3d4a57';
const BLUE = '#1f6fd1';
const SKY = '#dfeafb';
const SK = '#c318c3';
const PINK = '#fdf0fd';
const GRAY = '#98a4b0';
const GREEN = '#2f9e44';
const ORANGE = '#dd6a12';
/** 회색 면 */
const SHADE = '#d5dce3';

/** 선 굵기: 외곽선, 선이 주인공인 것, 보조선 */
const EDGE = 0.9;
const BOLD = 1.2;
const FINE = 0.8;

const svg = (body: string, w = EDGE) => `<svg viewBox="0 0 32 32" fill="none" stroke="${INK}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const p = (d: string, stroke = '', attrs = '') => `<path d="${d}"${stroke ? ` stroke="${stroke}"` : ''}${attrs ? ` ${attrs}` : ''}/>`;
const fill = (c: string) => `fill="${c}"`;
const sw = (w: number) => `stroke-width="${w}"`;
const dash = (a = '2.4 2.2') => `stroke-dasharray="${a}"`;
/** 스케치 점 */
const pt = (x: number, y: number, c = SK) => `<circle cx="${x}" cy="${y}" r="1.7" fill="#fff" stroke="${c}" stroke-width="1"/>`;
/** 화살촉 (x, y)에서 방향 deg로 끝남 */
const head = (x: number, y: number, deg: number, c: string, s = 3.6) => `<path d="M${-s} ${-s * 0.9}L0 0L${-s} ${s * 0.9}" transform="translate(${x} ${y}) rotate(${deg})" stroke="${c}" stroke-width="${BOLD}"/>`;
/** 연필 (끝이 x, y) */
const pencil = (x: number, y: number) =>
  `<g transform="translate(${x} ${y}) rotate(45)"><path d="M0 0l-2-4.200v-10a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v10z" fill="#ffd772"/><path d="M-2-4.200h4L0 0z" fill="#fff"/><path d="M-2-12.400h4"/></g>`;
/** 마우스 화살표 (끝이 x, y) */
const arrow = (x: number, y: number) => `<path d="M0 0l3.400 12.400 2.700-4.300 4.900-1.200z" transform="translate(${x} ${y})" fill="#fff"/>`;

interface Tone {
  readonly line: string;
  readonly top: string;
  readonly left: string;
  readonly right: string;
  readonly dash: string;
}
const SOLID: Tone = { line: INK, top: '#fff', left: '#fff', right: SHADE, dash: '' };
const VOID: Tone = { line: ORANGE, top: '#fff6ee', left: '#ffeedd', right: '#fcd9b8', dash: dash('2.2 1.8') };
const BUILD: Tone = { line: INK, top: '#fff', left: SKY, right: '#bdd3f4', dash: '' };

/** 아이소메트릭 상자: 윗면 꼭대기 (x, y), 반너비 w, 높이 h */
const box = (x: number, y: number, w: number, h: number, o: Tone) => {
  const q = w / 2;
  return (
    p(`M${x} ${y}l${w} ${q}l${-w} ${q}l${-w} ${-q}z`, o.line, `${fill(o.top)} ${o.dash}`) +
    p(`M${x - w} ${y + q}l${w} ${q}v${h}l${-w} ${-q}z`, o.line, `${fill(o.left)} ${o.dash}`) +
    p(`M${x + w} ${y + q}l${-w} ${q}v${h}l${w} ${-q}z`, o.line, `${fill(o.right)} ${o.dash}`)
  );
};
const extrusion = (o: Tone) => box(16, 12.500, 12, 5, o) + p('M16 18.500V3.500', BLUE, sw(BOLD)) + head(16, 3, -90, BLUE);
const revolution = (o: Tone) =>
  p('M6 12.500v10c0 2.400 4.500 4.300 10 4.300s10-1.900 10-4.300v-10', o.line, `${fill(o.left)} ${o.dash}`) +
  `<path d="M16 16.800c5.500 0 10-1.900 10-4.300v10c0 2.400-4.500 4.300-10 4.300z" fill="${o.right}" stroke="none"/>` +
  p('M26 12.500v10c0 2.400-4.500 4.300-10 4.300', o.line, o.dash) +
  `<ellipse cx="16" cy="12.500" rx="10" ry="4.300" fill="${o.top}" stroke="${o.line}" ${o.dash}/>` +
  p('M16 2.500v27', GREEN, `${sw(1.05)} ${dash('4 2 1 2')}`) +
  p('M10.500 6.300c1.500-.8 3.400-1.200 5.500-1.200 2.700 0 5.100.7 6.600 1.800', BLUE, sw(BOLD)) +
  head(23, 7.300, 42, BLUE, 3.2);
// 경로를 따라 휜 관. 화살표가 경로를 지나 끝 면 밖으로 나간다
const sweeping = (o: Tone) =>
  p('M4 25.500C4 17.500 16 19 16 11h11C27 19 15 17.500 15 25.500a5.500 2.500 0 0 1-11 0z', '', `${fill(o.left)} stroke="none"`) +
  p('M23.800 11H27C27 19 15 17.500 15 25.500c0 .9-1.200 1.700-3.200 2.200v-2.200C11.800 17.500 23.800 19 23.800 11z', '', `${fill(o.right)} stroke="none"`) +
  p('M16 11C16 19 4 17.500 4 25.500a5.500 2.500 0 0 0 11 0C15 17.500 27 19 27 11', o.line, o.dash) +
  `<ellipse cx="21.500" cy="11" rx="5.500" ry="2.500" fill="${o.top}" stroke="${o.line}" ${o.dash}/>` +
  p('M9.500 25.500C9.500 17.500 21.500 19 21.500 11V3.500', BLUE, sw(BOLD)) +
  head(21.500, 3, -90, BLUE);
const page = p('M7 3.500h12l6 6v19H7z', '', fill('#fff')) + p('M19 3.500v6h6', '', fill(SHADE));
const floppy = p('M5 7a2 2 0 0 1 2-2h15.500L27 9.500V25a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z', '', fill(SKY)) + p('M10 5v7h11V5', '', fill('#fff')) + p('M17.800 7v2.800') + p('M9.500 27v-9h13v9', '', fill('#fff'));
const badge = (x: number, y: number, c: string, d: string) => `<circle cx="${x}" cy="${y}" r="5.200" fill="${c}" stroke="#fff"/><path d="${d}" stroke="#fff" stroke-width="${BOLD}"/>`;
const turn = (flip: boolean) => `<g${flip ? ' transform="matrix(-1 0 0 1 32 0)"' : ''}><path d="M6 12.500h13.500a6.750 6.750 0 0 1 0 13.500H11M11.500 6.500l-6 6 6 6" stroke="${BLUE}" stroke-width="1.350"/></g>`;
const round = (c: string, d: string) => `<circle cx="16" cy="16" r="12" fill="${c}" stroke="none"/><path d="${d}" stroke="#fff" stroke-width="1.900"/>`;
const mirror = p('M12.500 7v18H3.500z', '', fill(SHADE)) + p('M19.500 7v18h9z', BLUE, `${fill('#fff')} ${dash()}`);
/** 바닥에 누운 네모 (스케치 면). 가운데 (x, y), 반너비 w */
const lying = (x: number, y: number, w: number) => `M${x - w} ${y}l${w} ${-w / 2}l${w} ${w / 2}l${-w} ${w / 2}z`;

export const ICONS = {
  // 파일
  fileNew: svg(page + p('M11 14.500h8M11 18.500h5', GRAY) + badge(23.500, 24, BLUE, 'M20.900 24h5.200M23.500 21.400v5.200')),
  fileOpen: svg(p('M4 25V8a2 2 0 0 1 2-2h6.500l3 3.500H25a2 2 0 0 1 2 2V14', '', fill('#ffd772')) + p('M4 25.500L8.200 14h21.300L25.500 25.500z', '', fill('#fff4d6'))),
  fileSave: svg(floppy),
  fileSaveAs: svg(floppy + pencil(17, 29)),
  // 재료: 벽돌, 콘크리트, 단열재, 유리
  materials: svg(
    '<rect x="3.500" y="3.500" width="11.500" height="11.500" rx="1" fill="#f3cdb5"/><rect x="17" y="3.500" width="11.500" height="11.500" rx="1" fill="#d5dce3"/><rect x="3.500" y="17" width="11.500" height="11.500" rx="1" fill="#fff0bf"/><rect x="17" y="17" width="11.500" height="11.500" rx="1" fill="#dfeafb"/>' +
      p('M3.500 7.300H15M3.500 11.200H15M9.200 3.500v3.800M6.300 7.300v3.900M12 7.300v3.900M9.200 11.200V15', '', sw(0.75)) +
      p('M20 7.300h.01M24.500 6.300h.01M22 10h.01M26 10.800h.01M20 12.600h.01', '', sw(1.6)) +
      p('M3.500 22.700c1.900-5.500 3.800-5.500 5.700 0s3.900 5.500 5.800 0', '', sw(FINE)) +
      p('M19.800 24.200l4-4M22.500 25.500l3.500-3.500', BLUE, sw(FINE)),
  ),
  // 벽: 끝에서 레이어가 보이는 긴 벽
  wall: svg(
    p('M3.500 13.500l19-9.500 6 3-19 9.500z', '', fill(BUILD.top)) +
      p('M9.500 16.500l19-9.500v11.500L9.500 28z', '', fill(BUILD.right)) +
      p('M3.500 13.500l6 3V28l-6-3z', '', fill('#fff')) +
      p('M5.300 14.400l2.600 1.300v11.500l-2.600-1.300z', '', `${fill(SHADE)} ${sw(FINE)}`) +
      p('M5.300 14.400l19-9.500M7.900 15.700l19-9.500', '', sw(FINE)),
  ),
  // 창: 틀과 유리 / 문: 도면의 문짝과 여는 호 / 개구부: 벽에 뚫린 자리 / 패밀리: 문·창 + 치수
  window: svg('<rect x="5" y="4.500" width="22" height="21" fill="#bdd3f4"/><path d="M7.500 7h7.300v16H7.500zM17.200 7h7.300v16h-7.300z" fill="#fff"/><path d="M3.500 25.500h25v2.500h-25z" fill="#fff"/>' + p('M9.700 14l3-3M9.700 17.500l3-3M19.400 14l3-3M19.400 17.500l3-3', BLUE, sw(FINE))),
  door: svg('<path d="M2.500 24.500H7v4H2.500zM25 24.500h4.500v4H25z" fill="#bdd3f4"/><path d="M7 7h2.200v17.500H7z" fill="#fff"/>' + p('M9.200 7A17.500 17.500 0 0 1 25 24.500', BLUE, `${sw(1.05)} ${dash()}`)),
  opening: svg('<path d="M3.500 5h25v22h-25z" fill="#dfeafb"/>' + p('M10.500 11h11v16h-11z', ORANGE, `${fill('#fff')} ${sw(1.05)} ${dash('2.2 1.8')}`)),
  component: svg('<path d="M6 4.500h20v23H6z" fill="#bdd3f4"/><path d="M8.200 6.700h15.600v5.400H8.200zM8.200 14.200h15.600v5.400H8.200zM8.200 21.700h15.600v3.600H8.200z" fill="#fff"/>' + p('M11 12.100V8.500M13.300 12.100V8.500M15.600 12.100l1.300-3.400M20.500 19.600v-3.500', BLUE, sw(FINE))),
  family: svg('<rect x="4" y="4" width="15" height="17" fill="#bdd3f4"/><rect x="6.300" y="6.300" width="10.400" height="12.400" fill="#fff"/>' + p('M8.700 13.500l3-3M8.700 16.500l3-3', BLUE, sw(FINE)) + p('M4 26h15M4 24v4M19 24v4M25.500 4v17M23.500 4h4M23.500 21h4', ORANGE, sw(1.05))),
  floor: svg(box(16, 8, 13, 6, BUILD) + p('M3 16.500l13 6.500 13-6.500', '', sw(FINE)) + p('M3 18l13 6.500L29 18', '', sw(FINE))),
  // 천장: 달대에 매달린 얇은 천장판의 단면
  ceiling: svg('<path d="M3 21h26v2.200H3z" fill="#bdd3f4"/>' + p('M7.500 8v13M16 8v13M24.500 8v13', GRAY, `${sw(1)} ${dash('2 1.700')}`)),
  inPlace: svg(box(13, 11, 10, 7, SOLID) + box(22.500, 4, 6.500, 5.500, VOID)),
  solid: svg(extrusion(SOLID)),
  voidForm: svg(extrusion(VOID)),
  revolve: svg(revolution(SOLID)),
  revolveVoid: svg(revolution(VOID)),
  sweep: svg(sweeping(SOLID)),
  sweepVoid: svg(sweeping(VOID)),
  // 편집
  undo: svg(turn(false)),
  redo: svg(turn(true)),
  // 스케치 편집: 바닥에 누운 스케치 위에 연필 / 모델 편집: 같은 자리의 솔리드 위에 연필
  editSketch: svg(p(lying(15, 20.500, 12), SK, `${fill(PINK)} ${sw(1.1)} ${dash()}`) + pt(3, 20.500) + pt(15, 26.500) + pt(27, 20.500) + pencil(15, 20.500)),
  editModel: svg(box(15, 12.500, 12, 5.500, SOLID) + pencil(15, 18.500)),
  explode: svg('<path d="M4 9.500l4-2v14l-4 2z" fill="#ffeedd"/><path d="M12.500 9l6-3v15l-6 3z" fill="#d5dce3"/><path d="M24 7l3.500-1.700v14L24 21z" fill="#dfeafb"/>' + p('M12 28H4.500M20 28h7.500', BLUE, sw(BOLD)) + head(4, 28, 180, BLUE, 3) + head(28, 28, 0, BLUE, 3)),
  delete: svg(p('M8 9.500h16l-1.400 16.700a2 2 0 0 1-2 1.800h-9.200a2 2 0 0 1-2-1.800z', '', fill('#fff')) + p('M5.500 9.500h21M12.500 9.500V6a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v3.500') + p('M13.300 13.500l.5 10M18.700 13.500l-.5 10', '', sw(FINE))),
  clear: svg(p('M6 27.500h21', GRAY) + p('M5.800 18.800L17.500 7.100a2.400 2.400 0 0 1 3.400 0l5 5a2.400 2.400 0 0 1 0 3.400L14.200 27.200H12L5.800 21a1.600 1.600 0 0 1 0-2.200z', '', fill('#fff')) + p('M5.800 18.800L11.700 12.900l8.400 8.400-5.900 5.900H12L5.800 21a1.600 1.600 0 0 1 0-2.200z', '', fill('#fbd3da'))),
  // 절단: 보이드가 솔리드를 판 자리 / 절단 해제: 보이드가 겹쳐도 솔리드는 그대로
  cutForm: svg(box(14, 9, 11, 9, SOLID) + p('M14 20l5.500-2.750V9.250L14 12v8z', '', fill(SHADE)) + p('M14 12l5.500-2.750 5.500 2.750v5.500l-5.500 2.750L14 17.500z', ORANGE, `${fill('#fff')} ${sw(0.9)} ${dash('2.2 1.8')}`) + p('M19.500 15v5.500M14 12l5.500 3 5.500-3', ORANGE, `${sw(0.9)} ${dash('2.2 1.8')}`)),
  uncutForm: svg(box(14, 9, 11, 9, SOLID) + p('M19.500 5l5.500 2.750v5.500L19.500 16 14 13.250v-5.500z', ORANGE, `${sw(0.9)} ${dash('2.2 1.8')}`) + p('M14 7.750l5.500 2.750 5.500-2.750M19.500 10.500V16', ORANGE, `${sw(0.9)} ${dash('2.2 1.8')}`)),
  // 뷰 · 내보내기
  fit: svg(p('M4.500 10.500v-6h6M21.500 4.500h6v6M27.500 21.500v6h-6M10.500 27.500h-6v-6', BLUE, sw(BOLD)) + box(16, 9.500, 7.500, 5.500, SOLID)),
  section: svg(p('M5 13.500V6h22v7.500', '', fill(SHADE)) + p('M5 20.500h22', BLUE, `${sw(BOLD)} ${dash('5 2.500 1 2.500')}`) + p('M5 20.500V14M27 20.500V14', BLUE, sw(BOLD)) + head(5, 13.500, -90, BLUE, 3) + head(27, 13.500, -90, BLUE, 3) + p('M9 26h14', GRAY)),
  room: svg(p('M5 6h22v20H5z', GRAY, sw(1.8)) + p('M5 16h6M16 16h11', BLUE, `${sw(1.3)} ${dash('3 2')}`) + p('M12.500 9.500h7M12.500 12.500h7M12.500 20h7M12.500 23h7', '', sw(1))),
  dimension: svg(p('M6 8v18M26 8v18', GRAY) + p('M3 13h26', BLUE, sw(1.05)) + p('M4 15l4-4M24 15l4-4', BLUE, sw(1.4)) + p('M12.700 25v-5.800l-1.900 1.100M16 20.700a2 2 0 1 1 3.500 1.700L16 25h4', '', sw(1))),
  // 3D 뷰: 박공집
  view3d: svg(p('M4.500 17l3.750-6.500L12 20.750v8.500l-7.500-3.750z', '', fill('#fff')) + p('M12 20.750l15-7.500v8.500l-15 7.500z', '', fill(SHADE)) + p('M8.250 10.500l15-7.500L27 13.250l-15 7.500z', '', fill(SKY))),
  camera: svg(p('M4 11h16.500v11.500H4z', '', fill('#fff')) + p('M20.500 15l7-3.500V22l-7-3.500z', '', fill(SKY)) + '<circle cx="8.500" cy="8" r="3" fill="#fff"/><circle cx="15.500" cy="8" r="3" fill="#fff"/>' + p('M8 27.500l4.300-5 4.300 5', GRAY)),
  elevation: svg(p('M6.500 26.500V13L16 5.500 25.500 13v13.500z', '', fill('#fff')) + p('M10 16.500h4.500V21H10zM18 16.500h4v10h-4z', '', fill(SKY)) + p('M3 26.500h26', '', sw(BOLD))),
  link: svg(p('M5 4.500h14l5 5v10', '', fill('#fff')) + p('M19 4.500v5h5M5 4.500v23h9') + p('M9 11h6M9 15.500h10M9 20h5', GRAY, sw(FINE)) + p('M18.500 25.500l5-5M17.500 22.500l-1.300 1.300a3 3 0 0 0 4.200 4.200l1.300-1.300M20.700 19.300l1.300-1.300a3 3 0 0 1 4.200 4.200l-1.300 1.300', BLUE, sw(BOLD))),
  // 단면 상자: 상자의 윗면이 모델을 자른 면(주황)
  sectionBox: svg(box(16, 4.750, 7.500, 14.500, SOLID) + p(lying(16, 8.500, 7.500), ORANGE, fill('#fcd9b8')) + p('M16 2.500L28 8.500v14.500L16 29.500 4 23V8.500zM4 8.500l12 6 12-6', ORANGE, `${sw(1)} ${dash('2.8 2')}`)),
  ifc: svg(page + `<rect x="3.500" y="13" width="17" height="8.500" rx="1.500" fill="${GREEN}" stroke="none"/><text x="12" y="19.700" text-anchor="middle" font-family="Arial, sans-serif" font-size="7.200" font-weight="700" fill="#fff" stroke="none">IFC</text>` + p('M24.500 18.500v9.500', BLUE, sw(BOLD)) + head(24.500, 28.500, 90, BLUE)),
  importFile: svg(page + `<rect x="3.500" y="13" width="17" height="8.500" rx="1.500" fill="${BLUE}" stroke="none"/><text x="12" y="19.700" text-anchor="middle" font-family="Arial, sans-serif" font-size="6.200" font-weight="700" fill="#fff" stroke="none">OBM</text>` + p('M24.500 28.500v-9.500', GREEN, sw(BOLD)) + head(24.500, 18.500, -90, GREEN)),
  exportFile: svg(page + `<rect x="3.500" y="13" width="17" height="8.500" rx="1.500" fill="${BLUE}" stroke="none"/><text x="12" y="19.700" text-anchor="middle" font-family="Arial, sans-serif" font-size="6.200" font-weight="700" fill="#fff" stroke="none">CAD</text>` + p('M24.500 18.500v9.500', BLUE, sw(BOLD)) + head(24.500, 28.500, 90, BLUE)),
  // 스케치 — 그리기
  modify: svg(p('M8.500 3.500l16.500 13-7.600 1.200 4.300 8.300-3.900 2-4.200-8.300-5.100 5.300z', '', fill('#fff'))),
  line: svg(p('M6 26L26 6', SK, sw(BOLD)) + pt(6, 26) + pt(26, 6)),
  rect: svg(p('M5 8h22v16H5z', SK, `${sw(BOLD)} ${fill(PINK)}`) + pt(5, 24) + pt(27, 8)),
  arc: svg(p('M5 23a11 11 0 0 1 22 0', SK, sw(BOLD)) + pt(5, 23) + pt(27, 23) + pt(16, 12)),
  arcCenter: svg(p('M16 23L5.500 17M16 23l10.500-6', GRAY, dash()) + p('M5.500 17a12 12 0 0 1 21 0', SK, sw(BOLD)) + pt(16, 23, INK) + pt(5.500, 17) + pt(26.500, 17)),
  spline: svg(p('M4 22C7 8 12 7 16 16s9 8 12-6', SK, sw(BOLD)) + pt(4, 22) + pt(10.300, 10.500) + pt(20.800, 21) + pt(28, 10)),
  arcTangent: svg(p('M3.500 25.500H13', INK, sw(BOLD)) + p('M13 25.500A12.500 12.500 0 0 0 25.500 13V5', SK, sw(BOLD)) + pt(13, 25.500) + pt(25.500, 5)),
  circle: svg(`<circle cx="16" cy="16" r="11.500" stroke="${SK}" stroke-width="${BOLD}" fill="${PINK}"/>` + p('M16 16l8.100-8.100', GRAY, dash()) + pt(16, 16, INK) + pt(24.100, 7.900)),
  polygon: svg(p('M16 4l10.400 6v12L16 28 5.600 22V10z', SK, `${sw(BOLD)} ${fill(PINK)}`) + p('M16 16V4', GRAY, dash()) + pt(16, 16, INK) + pt(16, 4)),
  pick: svg(p('M4 7h17v14H4z', GRAY, fill('#fff')) + p('M4 21h17', SK, sw(1.6)) + arrow(17, 14.500)),
  axis: svg(p('M16 3v26', GREEN, `${sw(BOLD)} ${dash('5 2.500 1 2.500')}`) + p('M9.500 16c-1 .7-1.500 1.500-1.500 2.500 0 2.500 3.600 4.500 8 4.500s8-2 8-4.500c0-1.900-2.100-3.500-5-4.200', BLUE, sw(BOLD)) + head(18.500, 14.200, 194, BLUE, 3.2)),
  site: svg('<path d="M4 21l6-13h15l3 14-12 4z" fill="#fff" stroke="#c2255c" stroke-width="1.600" stroke-dasharray="5 2"/><path d="M16 21V11M12.500 14.500L16 11l3.500 3.500" stroke="#0b7285" stroke-width="1.600"/>', 1.4),
  refPlane: svg(p('M7 23L25 9', GREEN, `${sw(BOLD)} ${dash('5 2.800')}`) + `<circle cx="5" cy="24.500" r="2.500" fill="#fff" stroke="${GREEN}" stroke-width="1.050"/><circle cx="27" cy="7.500" r="2.500" fill="#fff" stroke="${GREEN}" stroke-width="1.050"/>`),
  plane: svg(p(lying(16, 21, 13), BLUE, fill(SKY)) + p('M9.500 17.750V5.500l13 6.500v12.250z', '', `${fill('#fff')} fill-opacity=".8"`) + p('M9.500 17.750l13 6.500', BLUE, sw(BOLD))),
  pickEdges: svg(box(14, 5, 11, 10, SOLID) + p('M3 10.500L14 16l11-5.500', BLUE, sw(1.6)) + arrow(18.500, 17)),
  path3d: svg(p('M4 24.500v4M11 24.500v4M20.500 10v18.500M28 10v18.500', GRAY, dash('2 2')) + p('M2.500 28.500h27', GRAY) + p('M4 22h7L20.500 8H28', SK, sw(BOLD)) + pt(4, 22) + pt(11, 22) + pt(20.500, 8) + pt(28, 8)),
  path: svg(p('M6 25V17a4 4 0 0 1 4-4h6A10 10 0 0 0 26 4', SK, sw(BOLD)) + pt(26, 4) + `<rect x="2" y="24.500" width="8" height="5" fill="${SKY}" stroke="${BLUE}"/>`),
  // 스케치 — 편집
  offset: svg(p('M4 4h24v24H4z', GRAY, dash()) + p('M9.500 9.500h13v13h-13z', SK, `${sw(BOLD)} ${fill(PINK)}`) + p('M16 16h11', BLUE, sw(BOLD)) + head(27.500, 16, 0, BLUE, 3)),
  fillet: svg(p('M5 5v22M5 5h22', GRAY, dash()) + p('M5 27v-8A14 14 0 0 1 19 5h8', SK, sw(BOLD)) + pt(5, 19) + pt(19, 5)),
  trim: svg(p('M4 25h12.500M25 4v12.500', SK, sw(BOLD)) + p('M16.500 25H25v-8.500', BLUE, `${sw(BOLD)} ${dash()}`) + pt(25, 25, BLUE)),
  split: svg(p('M4 23l8-4.600M20 13.700l8-4.600', SK, sw(BOLD)) + pt(4, 23) + pt(28, 9) + p('M12.700 13.200l3 5.200M16.300 13.700l3 5.200', BLUE, sw(BOLD)) + p('M10.500 8.500L9 5.900M14.300 7.500l-.3-3M21.500 23.600l1.500 2.600M17.700 24.600l.3 3', GRAY)),
  move: svg(p('M16 4v24M4 16h24', BLUE, sw(BOLD)) + head(16, 3.500, -90, BLUE) + head(16, 28.500, 90, BLUE) + head(3.500, 16, 180, BLUE) + head(28.500, 16, 0, BLUE)),
  copy: svg(p('M4 12h14v15H4z', '', fill(SHADE)) + p('M12.500 5H27v15.500H12.500z', BLUE, fill('#fff')) + p('M16.300 12.750h7M19.800 9.250v7', BLUE, sw(BOLD))),
  rotate: svg(p('M11 14.500l9-3.500 3.500 9-9 3.500z', '', fill(SHADE)) + p('M26.500 21.500A12 12 0 1 1 27.600 12.500', BLUE, sw(BOLD)) + head(27.900, 13.400, 75, BLUE, 4) + `<circle cx="17.200" cy="17.200" r="1.300" fill="${GREEN}" stroke="none"/>`),
  scale: svg(p('M5 18h9v9H5z', '', fill(SHADE)) + p('M5 14V5h22v22h-9', BLUE, sw(BOLD)) + p('M15.500 16.500l6-6', GREEN, sw(BOLD)) + head(22.600, 9.400, -45, GREEN, 4)),
  mirrorPick: svg(mirror + p('M16 3v26', GREEN, sw(1.6))),
  mirrorDraw: svg(mirror + p('M16 3v26', GREEN, `${sw(BOLD)} ${dash('3 2.600')}`) + pencil(17, 30)),
  // 완료 · 취소
  finish: svg(round(GREEN, 'M10.300 16.400l4 4L21.900 12.300')),
  cancel: svg(round('#d64545', 'M11.600 11.600l8.800 8.800M20.400 11.600l-8.800 8.800')),
} as const;

/** 뷰 조절 막대의 작은 그림. 청록 = 임시, 자주 = 뷰에 저장. 20 px로 작게 보여 리본보다 굵은 선을 쓴다 */
export const VIEW_ICONS = {
  grid: svg('<path d="M9 7h20l-6 18H3z" fill="#eef7f8" stroke="#0f8a96" stroke-width="1.700"/><path d="M15.700 7l-6 18M22.300 7l-6 18M7 13h20M5 19h20" stroke="#0f8a96" stroke-width="1.100"/>', 1.4),
  sunHours: svg('<circle cx="16" cy="16" r="7" fill="#ffd24d" stroke="#c98a00" stroke-width="1.500"/><path d="M16 12v4.200l3 2" stroke="#6b4a00" stroke-width="1.500"/><path d="M16 3v2.500M16 26.500V29M3 16h2.500M26.500 16H29M6.800 6.800l1.800 1.800M23.400 23.400l1.800 1.800M6.800 25.200l1.800-1.800M23.400 8.600l1.800-1.800" stroke="#c98a00" stroke-width="1.500"/>', 1.4),
  measure: svg('<path d="M3.500 21.500L21.500 3.500l7 7-18 18z" fill="#fff6d6" stroke="#8a6d1a" stroke-width="1.500"/><path d="M8 17l3 3M12 13l4.500 4.500M16 9l3 3M20 5l4.500 4.500" stroke="#8a6d1a" stroke-width="1.300"/>', 1.4),
  edges: svg('<path d="M16 4l11 6v12l-11 6-11-6V10z" fill="#eef7f8" stroke="#0f8a96" stroke-width="1.700"/><path d="M5 10l11 6 11-6M16 16v12" stroke="#0f8a96" stroke-width="1.700"/>', 1.4),
  hatch: svg('<path d="M4 5h10v22H4z" fill="#8a949e" stroke="#0f8a96" stroke-width="1.500"/><path d="M14 5h14v22H14z" fill="#fff" stroke="#0f8a96" stroke-width="1.500"/><path d="M14 12l7-7M14 19L28 5M14 26l14-14M20 27l8-8" stroke="#0f8a96" stroke-width="1.100"/>', 1.4),
  wireframe: svg('<path d="M16 4l11 6v12l-11 6-11-6V10z" stroke="#0f8a96" stroke-width="1.300"/><path d="M5 10l11 6 11-6M16 16v12M16 4v12M5 22l11-6 11 6" stroke="#0f8a96" stroke-width="1.100"/>', 1.4),
  thinLines: svg('<path d="M4 8h24" stroke-width="5" stroke="#9aa4ae"/><path d="M4 17h24" stroke-width="1.400" stroke="#0f8a96"/><path d="M4 24h24" stroke-width="1.400" stroke="#0f8a96"/>', 1.4),
  region: svg('<path d="M3 5h26v22H3z" fill="#fdeef1" stroke="#e0264b" stroke-width="1.400" stroke-dasharray="4 2.600"/><path d="M12 13a4 4 0 1 1 5.600 3.700c-1.200.600-1.600 1.200-1.600 2.500" stroke="#e0264b" stroke-width="1.700"/><circle cx="16" cy="23" r="1.500" fill="#e0264b" stroke="none"/>', 1.4),
  hideTemp: svg('<path d="M3 16c3.500-6 8-9 13-9s9.500 3 13 9c-3.500 6-8 9-13 9S6.500 22 3 16z" fill="#fff" stroke="#0f8a96"/><circle cx="16" cy="16" r="4" fill="#0f8a96" stroke="none"/><path d="M6 27L26 5" stroke="#fff" stroke-width="5"/><path d="M6 27L26 5" stroke="#0f8a96" stroke-width="1.700"/>', 1.4),
  isolate: svg('<path d="M3 3h8v8H3zM21 3h8v8h-8zM3 21h8v8H3zM21 21h8v8h-8z" stroke="#9aa7b4" stroke-dasharray="2.600 2.400"/><path d="M9.500 9.500h13v13h-13z" fill="#bfe8ec" stroke="#0f8a96" stroke-width="1.700"/>', 1.4),
  endTemp: svg('<path d="M3 16c3.500-6 8-9 13-9s9.500 3 13 9c-3.500 6-8 9-13 9S6.500 22 3 16z" fill="#fff" stroke="#0f8a96"/><circle cx="16" cy="16" r="4" fill="#0f8a96" stroke="none"/>', 1.4),
  keepTemp: svg('<path d="M4 15v13h24V15" stroke="#b3246f" stroke-width="1.700"/><path d="M16 3v16M9.500 13L16 19.500 22.500 13" stroke="#0f8a96" stroke-width="1.700"/>', 1.4),
  sun: svg('<path d="M4 27.500h17l7-4.500H16z" fill="#c3cad1" stroke="none"/><path d="M4 13h12v14.500H4z" fill="#fff" stroke="#0f8a96" stroke-width="1.600"/><circle cx="23.500" cy="8.500" r="4" fill="#ffd24d" stroke="#c98a00" stroke-width="1.400"/><path d="M23.500 1v1.800M29.500 8.500h1.500M28 3.700l1-1M28 13.300l1 1M18.900 3.700l-1-1" stroke="#c98a00" stroke-width="1.400"/>', 1.4),
  hideLines: svg('<path d="M16 4l11 6v12l-11 6-11-6V10z" fill="#fbe9f2" stroke="#9aa7b4" stroke-width="1.300"/><path d="M5 10l11 6 11-6" stroke="#9aa7b4" stroke-width="1.300"/><path d="M16 16v12" stroke="#b3246f" stroke-width="2.200" stroke-dasharray="2.600 2.400"/>', 1.4),
  hideInView: svg('<path d="M4 4h24v24H4z" fill="#fbe9f2" stroke="#b3246f" stroke-width="1.400"/><g transform="translate(5 5) scale(.69)"><path d="M3 16c3.500-6 8-9 13-9s9.500 3 13 9c-3.500 6-8 9-13 9S6.500 22 3 16z" fill="#fff" stroke="#b3246f"/><circle cx="16" cy="16" r="4" fill="#b3246f" stroke="none"/><path d="M6 27L26 5" stroke="#fff" stroke-width="5"/><path d="M6 27L26 5" stroke="#b3246f" stroke-width="1.700"/></g>', 1.4),
  reveal: svg('<path d="M11 21c-3-2-4.500-4.600-4.500-7.800A9.500 9.500 0 0 1 16 3.500a9.500 9.500 0 0 1 9.500 9.700c0 3.200-1.500 5.800-4.500 7.800v2.500H11z" fill="#fff3b8" stroke="#b3246f" stroke-width="1.700"/><path d="M12 26.500h8M13.500 29.500h5" stroke="#b3246f" stroke-width="1.700"/>', 1.4),
  unhideInView: svg('<path d="M4 4h24v24H4z" fill="#fbe9f2" stroke="#b3246f" stroke-width="1.400"/><g transform="translate(5 5) scale(.69)"><path d="M3 16c3.500-6 8-9 13-9s9.500 3 13 9c-3.500 6-8 9-13 9S6.500 22 3 16z" fill="#fff" stroke="#b3246f"/><circle cx="16" cy="16" r="4" fill="#b3246f" stroke="none"/></g>', 1.4),
} as const;
