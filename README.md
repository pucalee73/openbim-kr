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
| STEP 02 | 기반 정비: 데이터 모델, 트랜잭션, 명령 계층, STEP 01 편집기 이식 + 스케치 도구(호 3종·원·다각형·선 선택·간격띄우기·모깎기 호), 다중 레벨, `.obm` 저장/열기, OCCT 시험 | 진행 중 — [`docs/STEP02_계획.md`](docs/STEP02_계획.md), 웹 버전: https://pucalee73.github.io/openbim-kr/ |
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

## 웹 버전 조작

PC(Windows) 브라우저 + 휠 마우스 기준입니다.

- 뷰: 휠 줌 · 휠 드래그 팬 · Shift+휠 드래그 회전 · 휠 더블클릭/`ZF` 전체 보기 · 우상단 뷰큐브
- 만들기: `IP` 모델 인플레이스 → [솔리드 익스트루전]·[보이드 익스트루전] 스케치 → [모델 완료]
- 스케치 도구: `LI` 선 · `RC` 직사각형 · `AR` 시작-끝-반지름 호 · `AC` 중심-끝 호 · `AT` 접선 끝 호 · `CI` 원 · `PG` 정다각형 · `PL` 선 선택 · `OF` 간격띄우기 · `FL` 모깎기 호(두 선 → 마우스로 반지름) · `TR` 코너로 자르기/연장 · `MD` 수정 · `F8` Ortho
- 선 끝내기: 우클릭 또는 `Esc` — 그린 선은 열린 선으로 남고, 끝점이 이어지면 자동으로 닫힌 루프가 됨
- 숫자 입력: 숫자 키를 누르면 입력창. `3000`(커서 방향 길이·반지름) · `1200,800`(절대 좌표) · `@500,0`(상대)
- 선택: 클릭 · `Ctrl`+클릭 더하기/빼기 · 빈 곳에서 끌어 박스(왼쪽→오른쪽 = 완전히 들어간 것, 오른쪽→왼쪽 = 걸친 것까지)
- 편집: 면 그립 드래그(클릭하면 거리 입력) · 더블클릭 스케치 편집 · `MV` 이동 · `CO` 복사(다중) · `MM` 대칭 - 축 선택 · `DM` 대칭 - 축 그리기 · `Delete` · `Ctrl+Z`/`Ctrl+Y` — 이동·복사·대칭은 스케치 안 선에도 같이 쓴다
- 레벨: 아무것도 고르지 않은 속성창의 레벨 목록에서 추가·이름·높이·삭제, ●로 현재 작업 레벨. 상태 표시줄 [레벨]로도 바꿈. 새 스케치와 그리드는 현재 작업 레벨에, 레벨 높이를 바꾸면 그 레벨의 요소가 함께 움직임. 요소의 기준 레벨은 속성창에서
- 구멍: 닫힌 루프 안에 닫힌 루프를 그리면 구멍
- 모델 인플레이스: 형상을 클릭하면 그립(윗면 = 끝, 아랫면 = 시작, 옆면 = 변 밀기, 원 = 반지름, 클릭 = 거리 입력), 속성창에서 시작·끝·솔리드/보이드, 더블클릭·[스케치 편집]으로 형상 스케치 편집. 솔리드는 합쳐지고 보이드는 빠짐(OCCT 형상 커널, 처음 쓸 때 약 7 MB 내려받음). 만든 요소는 더블클릭·[모델 편집]으로 다시 편집
- 내보내기: 리본 [IFC 저장] → IFC4 파일 (레벨마다 IfcBuildingStorey)

## STEP 01 프로토타입 실행

`prototypes/step01/index.html`을 PC 브라우저(Chrome/Edge)에서 직접 열면 됩니다. Three.js를 CDN에서 불러오므로 인터넷 연결이 필요합니다.

조작: 휠 줌 · 휠 드래그 팬 · Shift+휠 드래그 회전 · 우상단 뷰큐브 · `IP` 모델 인플레이스 · `BX` 단면 상자(테두리를 클릭해 고르면 면 그립·속성창에서 범위) · `F8` Ortho

## 라이선스

[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only)

이 소프트웨어를 수정해 배포하거나 네트워크 서비스로 제공하는 경우, 수정한 소스 코드를 같은 라이선스로 공개해야 합니다.

### 함께 배포하는 라이브러리

- [occt-wasm](https://github.com/andymai/occt-wasm) — Open CASCADE Technology(OCCT)를 WebAssembly로 빌드한 형상 커널. wasm 바이너리는 LGPL-2.1-only(+ OCCT 예외 1.0), JS 래퍼는 MIT 또는 Apache-2.0. 웹 버전에서는 `assets/occt-wasm-*.wasm` 별도 파일로 내려받으므로 다른 빌드로 바꿔 끼울 수 있습니다.
