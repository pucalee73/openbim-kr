// 리본 아이콘. 모두 같은 규칙으로 그린다:
// - 32×32 칸, 선 굵기 1.6, 둥근 끝과 모서리. 외곽선은 짙은 회청색
// - 솔리드 = 회색 세 톤(위 밝게, 왼쪽 중간, 오른쪽 어둡게), 보이드 = 주황 세 톤 + 점선
// - 스케치 = 자홍 선과 흰 점, 도움선 = 회색 점선, 동작(화살표·더하기) = 파랑, 회전축 = 초록
const INK = '#3d4a57';
const BLUE = '#1f6fd1';
const SKY = '#dbe9fc';
const SK = '#c318c3';
const PINK = '#fbe6fb';
const GRAY = '#98a4b0';
const GREEN = '#2f9e44';
const ORANGE = '#dd6a12';

const svg = (body: string) => `<svg viewBox="0 0 32 32" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const p = (d: string, stroke = '', attrs = '') => `<path d="${d}"${stroke ? ` stroke="${stroke}"` : ''}${attrs ? ` ${attrs}` : ''}/>`;
const fill = (c: string) => `fill="${c}"`;
const dash = (a = '2.6 2.4') => `stroke-dasharray="${a}"`;
/** 스케치 점 */
const pt = (x: number, y: number, c = SK) => `<circle cx="${x}" cy="${y}" r="2.1" fill="#fff" stroke="${c}"/>`;
/** 화살촉 (x, y)에서 방향 deg로 끝남 */
const head = (x: number, y: number, deg: number, c: string, s = 4) => `<path d="M${-s} ${-s * 0.85}L0 0L${-s} ${s * 0.85}" transform="translate(${x} ${y}) rotate(${deg})" stroke="${c}" stroke-width="2"/>`;
/** 연필 (끝이 x, y) */
const pencil = (x: number, y: number) =>
  `<g transform="translate(${x} ${y})"><path d="M0 0l1.2-4.400 8.800-8.800a1.700 1.700 0 0 1 2.400 0l.8.8a1.700 1.700 0 0 1 0 2.400l-8.800 8.800z" fill="#ffd772"/><path d="M8.100-11.300l3.200 3.200M1.200-4.400l3.200 3.200"/></g>`;
/** 마우스 화살표 (끝이 x, y) */
const arrow = (x: number, y: number) => `<path d="M0 0l3.400 12.400 2.700-4.300 4.900-1.200z" transform="translate(${x} ${y})" fill="#fff"/>`;

interface Tone {
  readonly line: string;
  readonly top: string;
  readonly left: string;
  readonly right: string;
  readonly dash: string;
}
const SOLID: Tone = { line: INK, top: '#f1f4f7', left: '#cdd6df', right: '#a9b6c3', dash: '' };
const VOID: Tone = { line: ORANGE, top: '#fff3e8', left: '#fddcbe', right: '#f8c090', dash: dash('2.4 2') };

/** 아이소메트릭 상자: 윗면 꼭대기 (x, y), 반너비 w, 높이 h */
const box = (x: number, y: number, w: number, h: number, o: Tone) => {
  const q = w / 2;
  return (
    p(`M${x} ${y}l${w} ${q}l${-w} ${q}l${-w} ${-q}z`, o.line, `${fill(o.top)} ${o.dash}`) +
    p(`M${x - w} ${y + q}l${w} ${q}v${h}l${-w} ${-q}z`, o.line, `${fill(o.left)} ${o.dash}`) +
    p(`M${x + w} ${y + q}l${-w} ${q}v${h}l${w} ${-q}z`, o.line, `${fill(o.right)} ${o.dash}`)
  );
};
const extrusion = (o: Tone) => box(16, 11, 11, 8, o) + p('M16 16.500V3.500', BLUE, 'stroke-width="2"') + head(16, 3, -90, BLUE);
const revolution = (o: Tone) =>
  p('M6 11v11c0 2.400 4.500 4.300 10 4.300S26 24.400 26 22V11', o.line, `${fill(o.left)} ${o.dash}`) +
  `<path d="M16 15.300c5.500 0 10-1.900 10-4.300v11c0 2.400-4.500 4.300-10 4.300z" fill="${o.right}" stroke="none"/>` +
  `<ellipse cx="16" cy="11" rx="10" ry="4.300" fill="${o.top}" stroke="${o.line}" ${o.dash}/>` +
  p('M16 2v28', GREEN, `stroke-width="1.8" ${dash('4 2 1 2')}`) +
  p('M11.500 5.200c1.300-.5 2.900-.7 4.500-.7 3 0 5.700.8 7.200 2', BLUE, 'stroke-width="2"') +
  head(24, 7.500, 52, BLUE, 3.6);
const sweeping = (o: Tone) => {
  const path = 'M9 23.500C9 11 23 21 23 6';
  return (
    p(path, o.line, `stroke-width="11.600" stroke-linecap="butt" ${o.dash ? 'stroke-dasharray="2.4 1.6"' : ''}`) +
    p(path, o.left, 'stroke-width="8.600" stroke-linecap="butt"') +
    p('M7.400 21.500C8.500 12 19.500 18.500 21.300 6', o.top, 'stroke-width="2.600" stroke-linecap="butt"') +
    `<ellipse cx="23" cy="6" rx="5.700" ry="2.300" fill="${o.top}" stroke="${o.line}"/>` +
    `<ellipse cx="9" cy="24" rx="5.700" ry="2.900" fill="${SKY}" stroke="${BLUE}"/>`
  );
};
const page = p('M7 3.500h12l6 6v19H7z', '', fill('#fff')) + p('M19 3.500v6h6', '', fill('#e6ebf0'));
const floppy = p('M5 7a2 2 0 0 1 2-2h15.500L27 9.500V25a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z', '', fill(SKY)) + p('M10 5v7h11V5', '', fill('#fff')) + p('M17.800 7v2.800') + p('M9.500 27v-9h13v9', '', fill('#fff'));
const badge = (x: number, y: number, c: string, d: string) => `<circle cx="${x}" cy="${y}" r="5.600" fill="${c}" stroke="#fff" stroke-width="1.4"/><path d="${d}" stroke="#fff" stroke-width="2"/>`;
const turn = (flip: boolean) => `<g${flip ? ' transform="matrix(-1 0 0 1 32 0)"' : ''}><path d="M6 13h13.500a6.500 6.500 0 0 1 0 13H12" stroke="${BLUE}" stroke-width="2.600"/><path d="M12 6.500L5.500 13l6.500 6.500" stroke="${BLUE}" stroke-width="2.600"/></g>`;
const round = (c: string, d: string) => `<circle cx="16" cy="16" r="12.500" fill="${c}" stroke="none"/><path d="${d}" stroke="#fff" stroke-width="3.200"/>`;
const mirror = p('M12.500 7v18H3.500z', '', fill('#cdd6df')) + p('M19.500 7v18h9z', BLUE, `${fill(SKY)} ${dash()}`);

export const ICONS = {
  // 파일
  fileNew: svg(page + p('M11 14.500h8M11 18.500h5', GRAY) + badge(23.500, 24, BLUE, 'M20.800 24h5.400M23.500 21.300v5.400')),
  fileOpen: svg(p('M4 25V8a2 2 0 0 1 2-2h6.500l3 3.500H25a2 2 0 0 1 2 2V14', '', fill('#f3c75d')) + p('M4 25.500L8.200 14h21.300L25.500 25.500z', '', fill('#ffe4a0'))),
  fileSave: svg(floppy),
  fileSaveAs: svg(floppy + pencil(16.500, 29)),
  // 형태
  materials: svg('<rect x="3" y="4" width="12" height="11" rx="1.5" fill="#9aa7b4" stroke="#1f6fd1" stroke-width="1.4"/><rect x="17" y="4" width="12" height="11" rx="1.5" fill="#e3a37a" stroke="#1f6fd1" stroke-width="1.4"/><path d="M17 9.5h12M23 4v5.5M20 9.5V15M26 9.5V15" stroke="#fff" stroke-width="1.1"/><rect x="3" y="17" width="12" height="11" rx="1.5" fill="#fbe6a2" stroke="#1f6fd1" stroke-width="1.4"/><path d="M4 25q2-6 4 0t4 0 3-3" stroke="#b98b16" stroke-width="1.1" fill="none"/><rect x="17" y="17" width="12" height="11" rx="1.5" fill="#eef4fc" stroke="#1f6fd1" stroke-width="1.4"/>'),
  wall: svg('<path d="M3 11 19 4l10 5-16 8z" fill="#dbe7f7" stroke="#1f6fd1" stroke-width="1.4" stroke-linejoin="round"/><path d="M3 11v10l10 6V17z" fill="#b9d0ee" stroke="#1f6fd1" stroke-width="1.4" stroke-linejoin="round"/><path d="M13 17v10l16-8V9z" fill="#eef4fc" stroke="#1f6fd1" stroke-width="1.4" stroke-linejoin="round"/><path d="M6.5 13.1 22.5 5.8M10 15.1 26 7.6" stroke="#1f6fd1" stroke-width="1.1" fill="none"/>'),
  // 창: 벽에 뚫린 틀과 유리 / 문: 열린 문짝과 여는 호 / 패밀리: 문·창 + 치수
  window: svg('<rect x="5" y="4" width="22" height="24" rx="1" fill="#b9d0ee" stroke="#1f6fd1"/><rect x="8.5" y="7.5" width="15" height="17" fill="#f4f9ff" stroke="#1f6fd1" stroke-width="1.3"/><path d="M16 7.5v17M10.8 13.500l3-3.500M18.300 13.500l3-3.500" stroke="#1f6fd1" stroke-width="1.2"/>'),
  door: svg('<path d="M4 27h4M24 27h4" stroke="#1f6fd1" stroke-width="3.4"/><path d="M8 27V9" stroke="#3d4a57" stroke-width="2.600"/><path d="M8 9a17 17 0 0 1 16.500 17.500" stroke="#1f6fd1" stroke-dasharray="2.600 2.400"/>'),
  opening: svg('<path d="M3 4h26v24h-6V11H9v17H3z" fill="#b9d0ee" stroke="#1f6fd1" stroke-width="1.4" stroke-linejoin="round"/><path d="M9 28h14" stroke="#1f6fd1" stroke-width="1.2" stroke-dasharray="2.600 2.400"/>'),
  component: svg('<path d="M6 5h20v23H6z" fill="#b9d0ee" stroke="#1f6fd1" stroke-width="1.4" stroke-linejoin="round"/><path d="M8.500 7.500h15v5h-15zM8.500 14.500h15v5h-15zM8.500 21.500h15v4h-15z" fill="#f4f9ff" stroke="#1f6fd1" stroke-width="1.100"/>'),
  family: svg('<rect x="4" y="4" width="15" height="17" rx="1" fill="#b9d0ee" stroke="#1f6fd1"/><rect x="7" y="7" width="9" height="11" fill="#f4f9ff" stroke="#1f6fd1" stroke-width="1.200"/><path d="M4 26h15M4 24v4M19 24v4M25 4v17M23 4h4M23 21h4" stroke="#dd6a12" stroke-width="1.500"/>'),
  floor: svg('<path d="M3 13 17 6l12 5-14 8z" fill="#eef4fc" stroke="#1f6fd1" stroke-width="1.4" stroke-linejoin="round"/><path d="M3 13v3l12 6v-3z" fill="#dbe7f7" stroke="#1f6fd1" stroke-width="1.1" stroke-linejoin="round"/><path d="M15 19v3l14-8v-3z" fill="#dbe7f7" stroke="#1f6fd1" stroke-width="1.1" stroke-linejoin="round"/><path d="M3 16v6l12 6v-6zM15 22v6l14-8v-6z" fill="#b9d0ee" stroke="#1f6fd1" stroke-width="1.4" stroke-linejoin="round"/>'),
  ceiling: svg('<path d="M3 7h26v5H3z" fill="#b9c3cd" stroke="#5b6670" stroke-width="1.2"/><path d="M8 12v7M16 12v7M24 12v7" stroke="#8a96a1" stroke-width="1.2" stroke-dasharray="2 1.500"/><path d="M3 19h26v4H3z" fill="#b9d0ee" stroke="#1f6fd1" stroke-width="1.4"/>'),
  inPlace: svg(box(13, 9, 10, 9, SOLID) + box(22, 3, 7, 7, VOID)),
  solid: svg(extrusion(SOLID)),
  voidForm: svg(extrusion(VOID)),
  revolve: svg(revolution(SOLID)),
  revolveVoid: svg(revolution(VOID)),
  sweep: svg(sweeping(SOLID)),
  sweepVoid: svg(sweeping(VOID)),
  // 편집
  undo: svg(turn(false)),
  redo: svg(turn(true)),
  editSketch: svg(p('M5 9.500h17.500V27H5z', SK, `${fill(PINK)} ${dash()}`) + pt(5, 27) + pt(5, 9.500) + pt(22.500, 27) + pencil(14, 21)),
  // 모델 편집: 솔리드 위에 연필. 스케치 편집(자홍 점선)과 구별되게
  editModel: svg(box(12.500, 11, 9.500, 9, SOLID) + pencil(15, 17.500)),
  explode: svg('<path d="M3 9l4-2v15l-4 2z" fill="#fddcbe"/><path d="M12 8l6-3v16l-6 3z" fill="#a9b6c3"/><path d="M25 6l3-1.500v15l-3 1.500z" fill="#dbe9fc"/>' + p('M11 28H4M21 28h7', BLUE, 'stroke-width="2"') + head(4, 28, 180, BLUE, 3.4) + head(28, 28, 0, BLUE, 3.4)),
  delete: svg(p('M8 10h16l-1.400 16.200a2 2 0 0 1-2 1.800h-9.200a2 2 0 0 1-2-1.800z', '', fill('#e6ebf0')) + p('M5.500 9.500h21', '', 'stroke-width="2"') + p('M12.500 9V5.500h7V9M13.500 14.500l.5 9M18.500 14.500l-.5 9')),
  clear: svg(p('M6 27.500h21', GRAY) + p('M5.800 18.800L17.500 7.100a2.400 2.400 0 0 1 3.400 0l5 5a2.400 2.400 0 0 1 0 3.400L14.200 27.200H12L5.800 21a1.600 1.600 0 0 1 0-2.200z', '', fill('#fff')) + p('M5.800 18.800L11.700 12.900l8.400 8.400-5.900 5.900H12L5.800 21a1.600 1.600 0 0 1 0-2.200z', '', fill('#f7b9c4'))),
  // 뷰 · 내보내기
  fit: svg(p('M5 11V5h6M21 5h6v6M27 21v6h-6M11 27H5v-6', BLUE, 'stroke-width="2.200"') + box(16, 9.500, 6.500, 6, SOLID)),
  section: svg(p('M5 13V6.500h22V13', '', fill('#cdd6df')) + p('M5 20h22', BLUE, `stroke-width="2" ${dash('5 2.500')}`) + p('M5 20v-6M27 20v-6', BLUE, 'stroke-width="2"') + head(5, 13, -90, BLUE, 3.200) + head(27, 13, -90, BLUE, 3.200) + p('M9 25.500h14', GRAY)),
  dimension: svg(p('M6 8v18M26 8v18', GRAY) + p('M3.500 13h25', BLUE, 'stroke-width="2"') + p('M3.500 15.500l5-5M23.500 15.500l5-5', BLUE, 'stroke-width="2.200"') + p('M12 24.500v-5.500l-1.800 1M15.500 20.200a1.900 1.900 0 1 1 3.300 1.700l-3.300 2.600h3.800', '', 'stroke-width="1.500"')),
  view3d: svg(p('M5 14.500l10-6 12 5v11l-12 5-10-6z', '', fill('#eef2f6')) + p('M15 18.500v11M5 14.500l10 4 12-5', '') + p('M3.500 14l7-9.500 12-1 6 9.500-13 6z', '', fill(SKY)) + p('M10.500 4.500l5 14.500', '')),
  camera: svg(p('M4 10.500h16.500v12H4z', '', fill('#cdd6df')) + p('M20.500 15l7-3.500v10l-7-3.500z', '', fill(SKY)) + p('M8.500 10.500a3 3 0 1 1 5 0', '', fill('#eef2f6')) + p('M8 26.500l4.500-4 4.500 4', GRAY)),
  elevation: svg(p('M3 26.500h26', '', 'stroke-width="2"') + p('M6.500 26.500V13L16 5.500 25.500 13v13.500z', '', fill('#eef2f6')) + p('M10 17h4v4h-4zM18.500 17h4v9.500h-4z', '', fill(SKY))),
  link: svg(p('M5 4.500h14l5 5v10', '', fill('#fff')) + p('M19 4.500v5h5M5 4.500v23h9') + p('M9 11h6M9 15.500h10M9 20h5', GRAY) + p('M18.500 25.500l5-5M17.500 22.500l-1.300 1.300a3 3 0 0 0 4.200 4.200l1.300-1.300M20.700 19.300l1.300-1.300a3 3 0 0 1 4.200 4.200l-1.300 1.300', BLUE, 'stroke-width="2"')),
  sectionBox: svg(box(16, 13, 7.500, 6, SOLID) + p('M16 2.500L28 8.500v14.500L16 29.500 4 23V8.500z', ORANGE, dash('3 2.200')) + p('M4 8.500l12 6 12-6M16 14.500v-1', ORANGE, dash('3 2.200')) + p('M8.500 16.750l7.500 3.750 7.500-3.750L16 13z', ORANGE, fill('#fbd0a8'))),
  ifc: svg(page + `<rect x="3.500" y="13" width="17" height="8.500" rx="1.500" fill="${GREEN}" stroke="none"/><text x="12" y="19.700" text-anchor="middle" font-family="Arial, sans-serif" font-size="7.200" font-weight="700" fill="#fff" stroke="none">IFC</text>` + p('M24.500 18.500v9', BLUE, 'stroke-width="2.200"') + head(24.500, 28.500, 90, BLUE)),
  // 스케치 — 그리기
  modify: svg(p('M8.500 3.500l16.500 13-7.600 1.200 4.300 8.300-3.900 2-4.200-8.300-5.100 5.300z', '', fill('#fff'))),
  line: svg(p('M6 26L26 6', SK, 'stroke-width="2"') + pt(6, 26) + pt(26, 6)),
  rect: svg(p('M5 8h22v16H5z', SK, `stroke-width="2" ${fill(PINK)}`) + pt(5, 24) + pt(27, 8)),
  arc: svg(p('M5 24a11.700 11.700 0 0 1 22 0', SK, 'stroke-width="2"') + pt(5, 24) + pt(27, 24) + pt(16, 16.300)),
  arcCenter: svg(p('M16 23L5.500 17M16 23l10.500-6', GRAY, dash()) + p('M5.500 17a12 12 0 0 1 21 0', SK, 'stroke-width="2"') + pt(16, 23, INK) + pt(5.500, 17) + pt(26.500, 17)),
  spline: svg(p('M4 22C7 8 12 7 16 16s9 8 12-6', SK, 'stroke-width="2"') + pt(4, 22) + pt(10.500, 10.800) + pt(20.500, 21) + pt(28, 10)),
  arcTangent: svg(p('M3.500 25.500H13', INK, 'stroke-width="2"') + p('M13 25.500A12.500 12.500 0 0 0 25.500 13V5', SK, 'stroke-width="2"') + pt(13, 25.500) + pt(25.500, 5)),
  circle: svg(`<circle cx="16" cy="16" r="11.500" stroke="${SK}" stroke-width="2" fill="${PINK}"/>` + p('M16 16l8.100-8.100', GRAY, dash()) + pt(16, 16, INK) + pt(24.100, 7.900)),
  polygon: svg(p('M16 4l10.400 6v12L16 28 5.600 22V10z', SK, `stroke-width="2" ${fill(PINK)}`) + p('M16 16V4', GRAY, dash()) + pt(16, 16, INK) + pt(16, 4)),
  pick: svg(p('M4 7h17v14H4z', GRAY, fill('#f1f4f7')) + p('M4 21h17', SK, 'stroke-width="3"') + arrow(17, 14.500)),
  axis: svg(p('M16 3v26', GREEN, `stroke-width="2.200" ${dash('5 2.500 1 2.500')}`) + p('M8 19.500c0 2.300 3.600 4 8 4s8-1.700 8-4-2.200-3.400-5.200-3.900', BLUE, 'stroke-width="2"') + head(17.500, 15.400, 190, BLUE)),
  refPlane: svg(p('M5.500 24L26.500 8', '#2b8a3e', `stroke-width="2" ${dash('5 2.800')}`) + `<circle cx="5" cy="24.400" r="2.600" fill="#fff" stroke="#2b8a3e" stroke-width="1.600"/><circle cx="27" cy="7.600" r="2.600" fill="#fff" stroke="#2b8a3e" stroke-width="1.600"/>`),
  plane: svg(p('M3.500 21.500L12 11h17l-8.500 10.500z', BLUE, fill(SKY)) + p('M10 21.500V5l12 4.500v12', '', `${fill('#fff')} fill-opacity=".75"`) + p('M10 21.500h12', INK, 'stroke-width="2.200"')),
  pickEdges: svg(box(15, 4, 11, 11, SOLID) + p('M4 9.500L15 15l11-5.500', BLUE, 'stroke-width="3.200"') + arrow(18.500, 17)),
  path3d: svg(p('M4 24.500v4M11 24.500v4M20.500 10v18.500M28 10v18.500', GRAY, dash('2 2')) + p('M2.500 28.500h27', GRAY) + p('M4 22h7L20.500 8H28', SK, 'stroke-width="2.200"') + pt(4, 22) + pt(11, 22) + pt(20.500, 8) + pt(28, 8)),
  path: svg(p('M6 27V17a4 4 0 0 1 4-4h6A10 10 0 0 0 26 4', SK, 'stroke-width="2.200"') + pt(6, 27) + pt(26, 4) + `<rect x="2" y="24.500" width="8" height="5" fill="${SKY}" stroke="${BLUE}"/>`),
  // 스케치 — 편집
  offset: svg(p('M4 4h24v24H4z', GRAY, dash()) + p('M9.500 9.500h13v13h-13z', SK, `stroke-width="2" ${fill(PINK)}`) + p('M22.500 16H27', BLUE, 'stroke-width="2"') + head(28, 16, 0, BLUE, 3)),
  fillet: svg(p('M5 5v22M5 5h22', GRAY, dash()) + p('M5 27v-8A14 14 0 0 1 19 5h8', SK, 'stroke-width="2.200"') + pt(5, 19) + pt(19, 5)),
  trim: svg(p('M4 25h12.500M25 4v12.500', SK, 'stroke-width="2.200"') + p('M16.500 25H25v-8.500', BLUE, `stroke-width="2" ${dash()}`) + pt(25, 25, BLUE)),
  split: svg(p('M4 23l8-4.600M20 13.700l8-4.600', SK, 'stroke-width="2.200"') + pt(4, 23) + pt(28, 9) + p('M12.700 13.200l3 5.200M16.300 13.700l3 5.200', BLUE, 'stroke-width="2.200"') + p('M10.500 8.500L9 5.900M14.300 7.500l-.3-3M21.500 23.600l1.500 2.600M17.700 24.600l.3 3', GRAY)),
  move: svg(p('M16 5v22M5 16h22', BLUE, 'stroke-width="2.400"') + head(16, 3.500, -90, BLUE) + head(16, 28.500, 90, BLUE) + head(3.500, 16, 180, BLUE) + head(28.500, 16, 0, BLUE)),
  copy: svg(p('M4 12h14v15H4z', '', fill('#e6ebf0')) + p('M13 5h14v15H13z', BLUE, fill(SKY)) + p('M16.500 12.500h7M20 9v7', BLUE, 'stroke-width="2"')),
  rotate: svg(p('M11 14.500l9-3.500 3.500 9-9 3.500z', '', fill('#cdd6df')) + p('M26.500 21.500A12 12 0 1 1 27.600 12.500', BLUE, 'stroke-width="2.200"') + head(27.900, 13.400, 75, BLUE, 4.500) + `<circle cx="17.200" cy="17.200" r="1.500" fill="${GREEN}" stroke="none"/>`),
  mirrorPick: svg(mirror + p('M16 3v26', GREEN, 'stroke-width="2.600"')),
  mirrorDraw: svg(mirror + p('M16 3v26', GREEN, `stroke-width="2.200" ${dash('3 2.600')}`) + pencil(16.500, 30)),
  // 완료 · 취소
  finish: svg(round(GREEN, 'M10 16.600l4.300 4.300L22.300 12')),
  cancel: svg(round('#d64545', 'M11.300 11.300l9.400 9.400M20.700 11.300l-9.400 9.400')),
} as const;

/** 뷰 조절 막대의 작은 그림. 청록 = 임시, 자주 = 뷰에 저장 */
export const VIEW_ICONS = {
  thinLines: svg('<path d="M4 8h24" stroke-width="5" stroke="#9aa4ae"/><path d="M4 17h24" stroke-width="1.400" stroke="#0f8a96"/><path d="M4 24h24" stroke-width="1.400" stroke="#0f8a96"/>'),
  region: svg('<path d="M3 5h26v22H3z" fill="#fdeef1" stroke="#e0264b" stroke-width="2.200" stroke-dasharray="4 2.600"/><path d="M12 13a4 4 0 1 1 5.600 3.700c-1.200.600-1.600 1.200-1.600 2.500" stroke="#e0264b" stroke-width="2.400"/><circle cx="16" cy="23" r="1.500" fill="#e0264b" stroke="none"/>'),
  hideTemp: svg('<path d="M3 16c3.500-6 8-9 13-9s9.500 3 13 9c-3.500 6-8 9-13 9S6.500 22 3 16z" fill="#fff" stroke="#0f8a96"/><circle cx="16" cy="16" r="4" fill="#0f8a96" stroke="none"/><path d="M6 27L26 5" stroke="#fff" stroke-width="5"/><path d="M6 27L26 5" stroke="#0f8a96" stroke-width="2.400"/>'),
  isolate: svg('<path d="M3 3h8v8H3zM21 3h8v8h-8zM3 21h8v8H3zM21 21h8v8h-8z" stroke="#9aa7b4" stroke-dasharray="2.600 2.400"/><path d="M9.500 9.500h13v13h-13z" fill="#bfe8ec" stroke="#0f8a96" stroke-width="2.400"/>'),
  endTemp: svg('<path d="M3 16c3.500-6 8-9 13-9s9.500 3 13 9c-3.500 6-8 9-13 9S6.500 22 3 16z" fill="#fff" stroke="#0f8a96"/><circle cx="16" cy="16" r="4" fill="#0f8a96" stroke="none"/>'),
  keepTemp: svg('<path d="M4 15v13h24V15" stroke="#b3246f" stroke-width="2.400"/><path d="M16 3v16M9.500 13L16 19.500 22.500 13" stroke="#0f8a96" stroke-width="2.600"/>'),
  hideInView: svg('<path d="M4 4h24v24H4z" fill="#fbe9f2" stroke="#b3246f" stroke-width="1.600"/><g transform="translate(5 5) scale(.69)"><path d="M3 16c3.500-6 8-9 13-9s9.500 3 13 9c-3.500 6-8 9-13 9S6.500 22 3 16z" fill="#fff" stroke="#b3246f"/><circle cx="16" cy="16" r="4" fill="#b3246f" stroke="none"/><path d="M6 27L26 5" stroke="#fff" stroke-width="5"/><path d="M6 27L26 5" stroke="#b3246f" stroke-width="2.400"/></g>'),
  reveal: svg('<path d="M11 21c-3-2-4.500-4.600-4.500-7.800A9.500 9.500 0 0 1 16 3.500a9.500 9.500 0 0 1 9.500 9.700c0 3.200-1.500 5.800-4.500 7.800v2.500H11z" fill="#fff3b8" stroke="#b3246f" stroke-width="2"/><path d="M12 26.500h8M13.500 29.500h5" stroke="#b3246f" stroke-width="2"/>'),
  unhideInView: svg('<path d="M4 4h24v24H4z" fill="#fbe9f2" stroke="#b3246f" stroke-width="1.600"/><g transform="translate(5 5) scale(.69)"><path d="M3 16c3.500-6 8-9 13-9s9.500 3 13 9c-3.500 6-8 9-13 9S6.500 22 3 16z" fill="#fff" stroke="#b3246f"/><circle cx="16" cy="16" r="4" fill="#b3246f" stroke="none"/></g>'),
} as const;
