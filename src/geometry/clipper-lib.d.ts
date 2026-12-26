declare module 'clipper-lib' {
  interface IntPoint {
    X: number;
    Y: number;
  }
  type Path = IntPoint[];
  class PolyTree {}
  class Clipper {
    constructor(options?: number);
    static readonly ioStrictlySimple: number;
    static Orientation(p: Path): boolean;
    AddPaths(p: Path[], type: number, closed: boolean): boolean;
    Execute(op: number, out: PolyTree, subjectFill: number, clipFill: number): boolean;
  }
  const ClipperLib: {
    Clipper: typeof Clipper;
    PolyTree: typeof PolyTree;
    PolyType: { ptSubject: number; ptClip: number };
    ClipType: { ctIntersection: number; ctUnion: number; ctDifference: number };
    PolyFillType: { pftNonZero: number };
    JS: { PolyTreeToExPolygons(t: PolyTree): { outer: Path; holes: Path[] }[] };
  };
  export default ClipperLib;
}
