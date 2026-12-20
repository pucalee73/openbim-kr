// 형상 커널 인터페이스 (결정사항 2026-12-20 (3)).
// 화면·물량에 쓸 솔리드를 레시피에서 만든다. 우리 코드는 이 인터페이스로만 커널을 쓴다 —
// 지금 구현은 OCCT(occt-wasm, Web Worker), 바꾸더라도 어댑터 하나만 고친다.
import type { Profile } from '../model/types';

/** 솔리드 하나: 프로파일을 z0 → z1로 수직 압출 (요소 기준면에서 mm). void면 빼는 형상 */
export interface SolidForm {
  readonly void: boolean;
  readonly profile: Profile;
  readonly z0: number;
  readonly z1: number;
}

/** 솔리드 형상을 모두 합치고(union) 보이드를 모두 뺀다(difference) */
export interface SolidJob {
  readonly forms: readonly SolidForm[];
}

export interface SolidResult {
  /** 삼각형 메시 (요소 기준면 좌표, mm) */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  /** 모서리 선분 (두 점씩 XYZ) — 같은 면 정리 뒤의 실제 모서리 */
  readonly edges: Float32Array;
  /** 정확한 체적 (mm³, B-rep 기준) */
  readonly volume: number;
  /** 결과 솔리드 개수 (떨어진 덩어리가 있으면 2 이상, 모두 잘려 나가면 0) */
  readonly solids: number;
}

export interface GeometryKernel {
  build(job: SolidJob): Promise<SolidResult>;
}

/** 캐시 키: 같은 레시피면 같은 결과 */
export const jobKey = (job: SolidJob): string => JSON.stringify(job.forms);

/** 메시 정밀도: 곡면 현 오차 mm · 각도 rad */
export const MESH_DEFLECTION = { linear: 2, angular: 0.25 } as const;
