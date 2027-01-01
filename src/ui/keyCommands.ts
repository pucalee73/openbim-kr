// 두 글자 단축키 → 명령. 더하거나 바꾸면 사용법의 단축키 표(src/manual/manual.json의 shortcuts)도 고친다.
export const KEY_COMMANDS: Record<string, string> = {
  ZF: 'fit', ZE: 'fit', EX: 'extrude', IP: 'inPlace', WA: 'wall', SB: 'floor', CL: 'ceiling', WN: 'window', DR: 'door', OP: 'opening', CM: 'component', BX: 'sectionBox', // EX는 인플레이스 편집 중 솔리드 익스트루전
  MD: 'tool-modify', LI: 'tool-line', RC: 'tool-rect', AR: 'tool-arc', AC: 'tool-arcCenter', AT: 'tool-arcTangent', SP: 'tool-spline',
  CI: 'tool-circle', PG: 'tool-polygon', PL: 'tool-pick', OF: 'tool-offset', FL: 'tool-fillet', TR: 'tool-trim', SL: 'tool-split',
  MV: 'op-move', CO: 'op-copy', RO: 'op-rotate', RE: 'op-scale', RP: 'refPlane', DI: 'dimension', RM: 'room', ME: 'measure', LK: 'link', PN: 'pin', UP: 'unpin', XP: 'explode', TL: 'thinLines', EL: 'edges', WF: 'wireframe', HL: 'hideLines', SH: 'shadows', SU: 'sunHours', ST: 'site', AQ: 'askRegion', HH: 'hide', HI: 'isolate', HR: 'endTemp', EH: 'hideInView', RH: 'reveal', EU: 'unhideInView', MM: 'op-mirrorPick', DM: 'op-mirrorDraw',
};
