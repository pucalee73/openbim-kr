# STEP 02 계획 — 기반 정비

STEP 01 프로토타입의 기능을 유지보수 가능한 구조로 옮기고, 이후 벽·슬래브·문을 얹을 기반(데이터 모델, 트랜잭션, 다중 레벨, 작업 파일, 형상 커널)을 만든다. 새 건축 요소는 만들지 않는다.

## 완료 기준 (한 줄 요약)
사무소 PC 브라우저에서 URL로 접속해, 레벨 여러 개에 익스트루전을 만들고 고치고, `.obm`으로 저장했다가 다시 열어 그대로 이어서 작업할 수 있고, IFC4로 내보내면 ifcopenshell 검증을 통과한다.

## 기술 구성

| 영역 | 선택 | 비고 |
|---|---|---|
| 언어·빌드 | TypeScript + Vite | |
| 3D 표시 | three.js | STEP 01과 같음 |
| 형상 커널 | OCCT (opencascade.js 커스텀 빌드 또는 occt-wasm) | 작업 9에서 선택. Web Worker에서 실행 |
| `.obm` 압축 | JSZip (MIT 선택) | |
| 테스트 | Vitest(단위), Playwright(브라우저 조작) | |
| IFC 검증 | Python ifcopenshell (CI에서 실행) | |
| CI·배포 | GitHub Actions, GitHub Pages | `main`에 병합되면 자동 배포 |

## 폴더 구조

```
src/
  model/      데이터 모델 타입, 파라미터 레지스트리, 관계, 트랜잭션, 의존성 그래프
  geometry/   형상 생성기(레시피 → 솔리드), 커널 인터페이스, OCCT 어댑터
  ifc/        IFC 내보내기
  io/         .obm 저장·열기, 버전 이전(migration)
  ui/         뷰포트, 뷰큐브, 리본, 속성창, 도구(스케치·그립)
  i18n/       terms.ko.json 용어 사전
tests/
  unit/  e2e/  ifc/
prototypes/step01/   참고용 원본
```

## 작업 항목

| # | 작업 | 완료 기준 |
|---|---|---|
| 1 | 프로젝트 골격 | Vite+TS 빌드, Vitest·Playwright 동작, GitHub Actions에서 테스트 + IFC 검증, Pages 배포 |
| 2 | 데이터 모델 v0 | Project·Site·Building·Level, Element(일반 익스트루전), Type, ParameterDef 레지스트리, Relation(포함·유형 지정). TS 타입 + JSON 스키마. 모든 ID는 GlobalId |
| 3 | 트랜잭션·의존성 | 변경분(전후 값) 기반 실행 취소·다시 실행, 검증 실패 시 롤백, 레벨 → 소속 요소 의존성으로 필요한 형상만 재계산 |
| 4 | 다중 레벨 | 레벨 추가·삭제·이름·높이 편집. 레벨 높이를 바꾸면 소속 요소가 따라 이동. 스케치 작업 기준면으로 레벨 선택 |
| 5 | STEP 01 기능 이식 | 선·직사각형·수정 스케치, 숫자 입력, Ortho, 스냅, 면 그립, 스케치 편집, 뷰큐브, 내비게이션. 요소 이름은 순번 없이(예: "익스트루전") |
| 6 | `.obm` 저장·열기 | zip 안에 `model.json`·`manifest.json`(형식 버전). 열 때 버전 이전 처리. 저장 시 IFC 동시 저장 옵션 |
| 7 | IFC 내보내기 이식 | 레벨별 IfcBuildingStorey, IfcRelDefinesByType, `OpenBIM_Recipe` Pset. ifcopenshell 검증 테스트 |
| 8 | 용어 사전 | 모든 UI 문구가 `terms.ko.json`을 거침. 키·화면 용어·IFC 이름 3열 |
| 9 | OCCT 시험 | 두 후보로 상자 빼기, 같은 평면이 겹치는 경우, 로딩 크기·시간, Worker 동작 비교 → 결정사항에 기록. 이번 단계에서 화면 형상은 three.js 그대로 둘 수 있음 |
| 10 | 표준 프로파일 칸 | 파라미터 레지스트리에 프로파일 매핑 필드만 추가(값은 STEP 03에서) |

## 진행 순서
1 → 2 → 3 → 8 → 5 → 4 → 6 → 7 → 10, 그리고 9는 2 이후 병행. 작업마다 브랜치와 PR을 만들고, PR마다 미리보기로 확인할 수 있게 한다.

## 이번 단계에서 하지 않는 것
벽·슬래브·기둥, 조달청 프로파일 실제 값, 공간(룸), 동시 편집 서버, 평면 뷰.

## 열린 질문
- 화면 용어 원칙(레빗 한국어판 용어 기본 + 어색한 것만 다듬기) 최종 확인
- KBIMS 512·521, 조달청 코드 목록 원본 엑셀 (STEP 03 전까지)
