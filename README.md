# OpenBIM-KR

모두가 편하게 쓸 수 있는 한국형 오픈소스 BIM 저작 도구를 만드는 프로젝트입니다.

- 레빗(Revit)에 익숙한 건축 실무자가 바로 쓸 수 있는 조작 방식
- IFC 개념을 그대로 따르는 데이터 모델과 정확한 IFC 출력
- 조달청·국토부·KBIMS 등 국내 BIM 기준을 "표준 프로파일"로 지원
- 브라우저에서 동작하는 가벼운 도구

## 현재 상태

| 단계 | 내용 | 상태 |
|---|---|---|
| STEP 01 | 익스트루전 에디터 프로토타입 (스케치 → 높이 → IFC 저장, 면 그립, 스케치 편집) | 완료 — [`prototypes/step01`](prototypes/step01/index.html) |
| STEP 02 | 기반 정비: 데이터 모델, 트랜잭션, 다중 레벨, `.obm` 저장/열기, OCCT 시험 | 진행 중 — [`docs/STEP02_계획.md`](docs/STEP02_계획.md), 웹 버전: https://pucalee73.github.io/openbim-kr/ |
| STEP 03 | 벽 + 조달청 프로파일 | 예정 |

설계 결정은 [`docs/결정사항.md`](docs/결정사항.md)에 정리합니다.

## 개발 환경

Node.js 22 이상이 필요합니다.

```bash
npm install
npm run dev          # 개발 서버 (http://localhost:5173)
npm test             # 단위 테스트 + 샘플 IFC 생성 (tests/ifc/out/)
npm run test:e2e     # Playwright 조작 테스트 (npx playwright install chromium 필요)
python scripts/validate_ifc.py tests/ifc/out/*.ifc   # ifcopenshell 검증
```

`main`에 병합되면 GitHub Actions가 테스트·IFC 검증을 거쳐 GitHub Pages에 자동 배포합니다.

## STEP 01 프로토타입 실행

`prototypes/step01/index.html`을 PC 브라우저(Chrome/Edge)에서 직접 열면 됩니다. Three.js를 CDN에서 불러오므로 인터넷 연결이 필요합니다.

조작: 휠 줌 · 휠 드래그 팬 · Shift+휠 드래그 회전 · 우상단 뷰큐브 · `EX` 익스트루전 · `F8` Ortho

## 라이선스

[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only)

이 소프트웨어를 수정해 배포하거나 네트워크 서비스로 제공하는 경우, 수정한 소스 코드를 같은 라이선스로 공개해야 합니다.
