// 클로드에게 넘기는 화면의 방향 (프로젝트 화면과 패밀리 편집기)
import type { CaptureView } from '../mcp/tools';
import { HOME_VIEW } from './viewport';

/** 화면 캡처 방향 [방위각, 올려본각]. front = −Y에서 본 정면 (뷰큐브의 앞) */
export const CAPTURE_ANGLES: Readonly<Record<Exclude<CaptureView, 'current'>, readonly [number, number]>> = {
  iso: [HOME_VIEW.theta, HOME_VIEW.phi],
  front: [-Math.PI / 2, 0],
  back: [Math.PI / 2, 0],
  right: [0, 0],
  left: [Math.PI, 0],
  top: [-Math.PI / 2, Math.PI / 2 - 1e-4],
};
