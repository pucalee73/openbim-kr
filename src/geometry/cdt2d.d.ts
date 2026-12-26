declare module 'cdt2d' {
  /** 제약 들로네 삼각분할. exterior: false = 닫힌 경계 바깥(구멍 포함)의 삼각형은 뺀다 */
  export default function cdt2d(points: readonly (readonly number[])[], edges: readonly (readonly number[])[], options?: { delaunay?: boolean; interior?: boolean; exterior?: boolean; infinity?: boolean }): [number, number, number][];
}
