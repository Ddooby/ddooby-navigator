# 구현 지시서 — NAV-10, NAV-05

> 작성 2026-12-10 (Claude-main). 다음 세션(macOS)에서 **NAV-10 → NAV-05** 순서로 진행한다. 각 절은 자기완결형이며 WORKFLOW 4절 형식을 따른다.
> 기준: Navigator `origin/main`(이 문서가 들어간 커밋), Tracker `32d7a82`.

## 0. macOS 준비 (한 번)

- [ ] Navigator: `git pull` → `npm install`. 노드 버전 고정 파일(`.nvmrc`)은 없다 — 설치된 LTS 버전을 보고에 적는다.
- [ ] `.env` 생성(git 제외): `GOOGLE_MAPS_API_KEY=` 값 입력. 키를 채팅·문서에 붙여 넣지 않는다.
- [ ] Tracker: `git -C ../ddooby-tracker fetch origin` 후 `git -C ../ddooby-tracker cat-file -t 32d7a82`가 `commit`인지 확인. 기준 커밋은 **origin/main에만** 있다(2026-12-10 Windows PC 로컬 main에는 없었음). 이후 커밋은 문서 변경뿐이다.
- [ ] Android 실기기(Galaxy A16 등) USB 디버깅, `adb devices`로 연결 확인.
- [ ] 빌드 경로 택1: EAS(`npm i -g eas-cli` → `eas login`, `docs/EAS_Build_운영노트.md`) 또는 로컬(Android Studio + `npx expo run:android`). EAS 서버에 `GOOGLE_MAPS_API_KEY` 시크릿 등록 여부는 **확인 필요**(`eas env:list` 또는 노트 3절).

---

## 1. NAV-10 앱 아이콘·스플래시 연결 (먼저, 소규모)

> **완료 (2026-12-10):** TASKS NAV-10 완료 메모 참고.

- **태스크**: NAV-10 (TASKS M0c). 선택 결과: 아이콘 시안 **A 정면 전신**(2026-12-10 사용자 선택).
- **브랜치**: `feat/NAV-10-app-icon` (기준 `origin/main`).
- **수정 파일**

| 파일 | 내용 |
|---|---|
| `assets/icon.png` | `assets/icon-src/a-icon.png`로 교체(현재 1×1 자리표시) |
| `assets/adaptive-icon.png` | `assets/icon-src/a-adaptive-foreground.png`로 교체 |
| `assets/splash.png` | `assets/icon-src/a-splash.png`로 교체 |
| `assets/adaptive-icon-monochrome.png` (신규) | `assets/icon-src/a-monochrome.png` 복사 |
| `app.config.js` | `android.adaptiveIcon.backgroundColor: '#E8F2E3'`, `android.adaptiveIcon.monochromeImage: './assets/adaptive-icon-monochrome.png'`. 스플래시는 배경 `#F5F8F2` |
| `CREDITS.md` (신규) | `Codex(OpenAI) 생성, 2026-12-10, 프롬프트 요약: 둥근 음영 청개구리(마스코트 C) 정면 전신 앱 아이콘` (WORKFLOW 8.8) |

- **스플래시 설정**: Expo 현행 문서는 `expo-splash-screen` 설정 플러그인(`image`, `backgroundColor`, `imageWidth` 기본 100dp)을 쓴다. 현재 `app.config.js`의 `splash` 키가 SDK 54에서 그대로 적용되는지는 **확인 필요** — 먼저 `npx expo install expo-splash-screen` 후 플러그인 방식으로 설정하고 `splash` 키 처리 결과를 보고한다. `imageWidth`는 200 전후에서 실기기를 보고 정한다.
- **원본 유지**: `assets/icon-src/`는 지우지 않는다. 파일명 변경 금지.
- **검증**
  - 자동: lint/typecheck/test 스크립트 **없음**(package.json에 `start`·`android`·`web`만). `npx expo config --type public`으로 설정이 오류 없이 풀리는지 확인.
  - 실기기: **Expo Go·development 빌드로는 아이콘·스플래시를 확인할 수 없다.** preview APK(`eas build -p android --profile preview`) 또는 release 로컬 빌드로 설치 후 ① 런처 원형/둥근 사각 마스크 ② 48dp 크기 가독성 ③ Android 13+ 테마 아이콘(단색) ④ 스플래시 배경·로고 크기를 확인하고 캡처를 남긴다.
- **완료 기준**: TASKS NAV-10 (연결 + `CREDITS.md` + 실기기 런처·스플래시 확인).
- **커밋**: `[feat] NAV-10 앱 아이콘·스플래시 연결`. main 반영은 사용자 승인 후.
- **금지**: API 키 하드코딩, 다른 화면·기능 수정.

---

## 2. NAV-05 기록 모듈 이식과 자동 테스트 (본 작업, 여러 세션 예상)

> **폐기 (2026-12-10 병합 확인):** NAV-05는 macOS 세션에서 이미 완료했다(TASKS NAV-05 완료 메모, 이력 저장은 expo-sqlite). 이 절은 그 사실을 모르는 세션이 쓴 것이라 실행하지 않는다.

- **태스크**: NAV-05 (SPEC NAV-F00 인계, PLAN 4.1a, `docs/TRACKER_HANDOFF.md`). 담당 제안 claude-1, 독립 리뷰 Codex-main.
- **브랜치**: `feat/NAV-05-record-module` (NAV-10 반영 후 `origin/main` 기준).
- **구현 전 (권장)**: Codex-main 테스트 전략 → `.codex-out/NAV-05-test-plan.md` (WORKFLOW 8.1·8.3). 경계 조건이 많은 수집·저장 경합 로직이기 때문.

### 2.1 이식 대상 (Tracker `32d7a82`, `git -C ../ddooby-tracker show 32d7a82:<경로>`)

| Tracker | 줄 수 | Navigator 위치 | 방식 |
|---|---|---|---|
| `utils/track.js` | 298 | `domain/track.js` | 순수 계산 그대로 |
| `utils/distance.js` | 39 | `domain/distance.js` | 그대로. 기존 Navigator `utils/distance.js`와 정의를 Tracker 쪽으로 통일(PLAN 4.1a) |
| `storage/activeWalk.js` | 593 | `services/activeWalk.js` | 경합 처리 유지해 이식 |
| `storage/walkStorage.js` | 26 | `services/walkStorage.js` | 이식 후 저장 방식 결정(2.3) |
| `tasks/locationTask.js` | 21 | `services/locationTask.js` | 이식 |
| `hooks/useLocation.js` | 547 | `hooks/useLocation.js` | **재작성**(흐름만 유지) |
| `screens/HomeScreen.js` | 620 | — | 화면은 이식하지 않음. 아래 필수 동작만 훅·모듈로 |

- 기존 Navigator의 `utils/distance.js`·`hooks/useLocation.js`는 `components/TurnByTurnCard.js`, `hooks/useNavigation.js`, `screens/MapScreen.js`, `screens/NavigationScreen.js`가 참조한다. 통일·재작성 시 이 참조가 깨지지 않게 하거나 깨지는 범위를 보고한다. 기존 Phase 1 화면 제거는 범위 밖.
- `HomeScreen.js`에만 있던 필수 동작(훅·모듈로 이동): 하트비트 루프, 첫 종료 요청 시각 보존, 저장 멱등성·정리 재시도, 30초 약한 신호 안내, 중단 산책 저장/버리기.

### 2.2 의존성·설정

- 추가: `@react-native-async-storage/async-storage` 2.2.0, `expo-task-manager` ~14.0.9 (`npx expo install`로 SDK 54 호환 버전 확인).
- `app.config.js`: `android.allowBackup: false`, `ACCESS_BACKGROUND_LOCATION` 없음 유지, Expo 기본 추가 권한(`READ/WRITE_EXTERNAL_STORAGE`, `SYSTEM_ALERT_WINDOW`, `VIBRATE`)은 `blockedPermissions`로 정리. `expo-location` 플러그인은 Tracker와 같이 `isAndroidForegroundServiceEnabled: true`, `isAndroidBackgroundLocationEnabled: false`. Tracker는 `POST_NOTIFICATIONS` 권한을 썼다(포그라운드 서비스 알림) — 필요 여부 확인.
- 테스트 러너 도입: `jest-expo` 프리셋(설치 명령은 Expo 문서로 확인) + `package.json`에 `"test"` 스크립트.

### 2.3 결정 사항 (구현 중 근거와 함께 기록)

- **이력 저장 방식**: AsyncStorage 단일 키 유지 vs 레코드별 키 vs `expo-sqlite`. 산책 기록 크기를 측정한 근거로 정하고 PLAN 4.1a에 기록.
- NAV-06 임계값(출발점 방어)은 이번 범위 아님.

### 2.4 검증

- 자동: `npm test` — 순수 함수(거리·구간·일시정지·시간 계산)와 수집 제어(경합·멱등 저장·정리 재시도) 시험 통과. 테스트 수와 결과를 보고.
- 실기기 회귀 1회(좌표 기록 금지): 화면 잠금 중 수집 유지, 일시정지/재개, force-stop 후 복원, 종료 후 수집 중단. 판정과 캡처만 남긴다.
- 독립 리뷰: Codex-main `.codex-out/NAV-05-review.md`. 높은 심각도 지적은 main 반영 보류.
- **완료 기준**: TASKS NAV-05 전부(테스트 스크립트·통과, 권한 정리, 저장 방식 결정 근거, 실기기 회귀 1회, Codex 리뷰).
- **커밋**: 단계별 `[feat] NAV-05 …` (예: 순수 계산 이식+테스트 → 저장·수집 이식+테스트 → 훅 재작성 → 설정·권한). main 반영은 Claude-main 승인 + 품질 게이트 후.
- **금지**: 원시 GPS 좌표·경로를 코드·로그·테스트 픽스처·커밋에 넣지 않는다(테스트는 가상 좌표). API 키 하드코딩 금지.
