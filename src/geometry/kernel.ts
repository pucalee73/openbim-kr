// 형상 커널 인터페이스 (결정사항 2026-12-20 (3)).
// 화면·물량에 쓸 솔리드를 레시피에서 만든다. 우리 코드는 이 인터페이스로만 커널을 쓴다 —
// 지금 구현은 OCCT(occt-wasm, Web Worker), 바꾸더라도 어댑터 하나만 고친다.
import type { Vec3 } from './workPlane';
import type { Path3D, Point2, Profile, SweepPath, WorkPlane } from '../model/types';

interface SolidBase {
  /** 빼는 형상 */
  readonly void: boolean;
  readonly profile: Profile;
}

/** 프로파일을 z0 → z1로 수직 압출 (요소 기준면에서 mm) */
export interface ExtrusionSolid extends SolidBase {
  readonly kind?: undefined;
  readonly z0: number;
  readonly z1: number;
}

/** 작업면의 프로파일을 면의 법선 방향으로 z0 → z1 압출 */
export interface PlaneExtrusionSolid extends SolidBase {
  readonly kind: 'extrude';
  readonly plane: WorkPlane;
  readonly z0: number;
  readonly z1: number;
}

/** 작업면의 프로파일을 축 둘레로 angle0 → angle1(도, angle0 < angle1) 회전 */
export interface RevolveSolid extends SolidBase {
  readonly kind: 'revolve';
  readonly plane: WorkPlane;
  readonly axis: readonly [Point2, Point2];
  readonly angle0: number;
  readonly angle1: number;
}

/** 프로파일(경로 시작점의 단면 좌표)을 경로를 따라 밀기 */
export interface SweepSolid extends SolidBase {
  readonly kind: 'sweep';
  readonly plane: WorkPlane;
  readonly path: SweepPath;
}

/** 프로파일을 3D 경로를 따라 밀기 */
export interface Sweep3DSolid extends SolidBase {
  readonly kind: 'sweep3d';
  readonly path: Path3D;
}

/** 형상 하나 */
export type SolidForm = ExtrusionSolid | PlaneExtrusionSolid | RevolveSolid | SweepSolid | Sweep3DSolid;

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
  /** 그리는 모서리의 정확한 곡선: 점 둘 = 직선, 셋 = 원호(시작·중간·끝). 원은 반원 둘. 다른 곡선은 빠짐 */
  readonly curves: readonly (readonly Vec3[])[];
  /** 정확한 체적 (mm³, B-rep 기준) */
  readonly volume: number;
  /** 결과 솔리드 개수 (떨어진 덩어리가 있으면 2 이상, 모두 잘려 나가면 0) */
  readonly solids: number;
  /** 아래·위 높이 (요소 기준면에서 mm, B-rep 기준). 형상이 없으면 null */
  readonly zRange: readonly [number, number] | null;
  /** B-rep이 올바른가. 경로가 단면보다 급하게 꺾인 스윕처럼 자기 교차하면 false */
  readonly valid: boolean;
}

export interface GeometryKernel {
  build(job: SolidJob): Promise<SolidResult>;
}

/** 캐시 키: 같은 레시피면 같은 결과 */
export const jobKey = (job: SolidJob): string => JSON.stringify(job.forms);

/** 메시 정밀도: 곡면 현 오차 mm · 각도 rad */
export const MESH_DEFLECTION = { linear: 2, angular: 0.25 } as const;
