"""IFC 형상의 체적을 ifcopenshell(OpenCASCADE)로 다시 재서 Volume 물량과 비교한다.
스키마 검증만으로는 뷰어에서 형상 일부가 사라지는 것을 잡지 못한다 (결정사항 2026-12-23)."""
import sys

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.shape as shape

TOLERANCE = 0.01  # 곡면을 삼각형으로 나눈 오차


def check(path: str) -> int:
    model = ifcopenshell.open(path)
    settings = ifcopenshell.geom.settings()
    bad = 0
    # 구성이 섞인 요소는 형상이 부분(IfcBuildingElementPart)에 있다
    for el in model.by_type("IfcBuildingElementProxy") + model.by_type("IfcWall") + model.by_type("IfcSlab") + model.by_type("IfcCovering") + model.by_type("IfcBuildingElementPart") + model.by_type("IfcSpace"):
        # 벽의 형상이 부분에 있으면 벽에는 위치선(Axis)만 있다
        if not el.Representation or not any(r.RepresentationIdentifier == "Body" for r in el.Representation.Representations):
            continue
        want = [q.VolumeValue for r in el.IsDefinedBy for q in getattr(r.RelatingPropertyDefinition, "Quantities", ()) if q.is_a("IfcQuantityVolume")]
        if not want:
            continue
        got = shape.get_volume(ifcopenshell.geom.create_shape(settings, el).geometry)
        if abs(got - want[-1]) > max(want[-1] * TOLERANCE, 1e-6):
            bad += 1
            print(f"  {el.Name}: 형상 {got:.5f} m³ ≠ 물량 {want[-1]:.5f} m³")
    print(f"{path}: 체적이 어긋난 요소 {bad}개")
    return bad


if __name__ == "__main__":
    sys.exit(1 if sum(check(p) for p in sys.argv[1:]) else 0)
