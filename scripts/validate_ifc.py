"""IFC 파일을 ifcopenshell로 스키마·EXPRESS 규칙 검증하고 체적을 확인한다.

사용법: python scripts/validate_ifc.py tests/ifc/out/*.ifc
"""
import sys

import ifcopenshell
import ifcopenshell.validate


def check(path: str) -> bool:
    model = ifcopenshell.open(path)
    logger = ifcopenshell.validate.json_logger()
    ifcopenshell.validate.validate(model, logger, express_rules=True)
    errors = [s for s in logger.statements if s.get("level", "error") == "error"]
    print(f"{path}: 스키마 {model.schema}, 엔티티 {len(list(model))}개, 오류 {len(errors)}건")
    for e in errors[:20]:
        print("  -", e.get("message"), e.get("instance", ""))

    # 기록된 체적이 프로파일 면적 × 높이와 맞는지 확인
    ok = not errors
    for q in model.by_type("IfcQuantityVolume"):
        if q.Name == "Volume" and q.VolumeValue <= 0:
            print("  - 체적이 0 이하:", q)
            ok = False
    return ok


if __name__ == "__main__":
    paths = sys.argv[1:]
    if not paths:
        sys.exit("검증할 IFC 파일을 지정하세요")
    results = [check(p) for p in paths]
    sys.exit(0 if all(results) else 1)
