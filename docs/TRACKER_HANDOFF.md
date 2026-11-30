# Tracker 인계 요약 (NAV-00)

> 원본: `Ddooby/ddooby-tracker`의 `docs/HANDOFF.md` (로컬 `../ddooby-tracker/docs/HANDOFF.md`). 계산 정의·현장 증거·화면에 남은 필수 동작의 **상세는 원본이 기준**이며, 이 문서는 Navigator에서 무엇을 이어받는지만 정리한다.
> 전환 승인: 2026-11-30 사용자. 개인 GPS 좌표·집·직장 동선은 적지 않는다.

## 1. 기준

| 항목 | 값 |
|---|---|
| Tracker 기준 코드 | `32d7a82` |
| 검증 기기 | Galaxy A16 (SM-A166L) 1대 |
| 스택 | Expo SDK 54, RN 0.81.5, expo-location 19.0.8, expo-task-manager 14.0.9, react-native-maps 1.20.1, AsyncStorage 2.2.0 |
| 독립 리뷰 | Tracker `.codex-out/TRK-04-review.md` (로컬 전용, claude-2 대행): 높음 0·중간 4·낮음 3, 반영 보류 없음 |

## 2. 이어받는 것 (검증됨)

- **수집 방식**: 포그라운드 서비스 + `startLocationUpdatesAsync`(`BestForNavigation`, 2초, 5m). 위치 권한은 "앱 사용 중 허용"만, `ACCESS_BACKGROUND_LOCATION` 없음. PIN 잠금·다른 앱 사용 중 수집 유지(실외 6건).
- **유효 샘플 기준** (Tracker 사용자 승인 2026-11-21): `accuracy ≤ 20m`, 직전 유효 샘플 대비 `≤ 25km/h`, 출발점 = 첫 유효 샘플(30초 대기 후 안내).
- **시간**: 총시간은 실시각(시작·종료) 기준. 이동시간 = 총시간 − 사용자 일시정지. 강제 종료 시 종료 시각은 하한 추정 + `endedAtEstimated`.
- **일시정지**: 구간 분리, 일시정지 중 미수집·거리 미가산.
- **재사용 모듈**: `utils/track.js`(순수 계산), `utils/distance.js`(Haversine), `storage/activeWalk.js`(진행 중 산책·경합 처리), `tasks/locationTask.js`. `hooks/useLocation.js`는 흐름만 유지하고 재작성.
- **개인정보**: Android 자동 백업 끔(`allowBackup: false`, Tracker 사용자 결정 2026-11-30).

## 3. 이어받지 않는 것 (미검증·미정)

| 항목 | 상태 | Navigator 태스크 |
|---|---|---|
| 시간 정확도(스톱워치 대비 10초 이내) | 비교 0회 | NAV-07 |
| 거리 정확도(기준 코스 대비 10% 이내) | 비교 0회. Tracker의 "약 1%"는 임계값을 정한 같은 기록이라 독립 검증 아님 | NAV-07 |
| 출발점 오류 방어 | 없음(리뷰 지적 1, 시험상 360m → 1,062m 과다 가능) | NAV-06 |
| 일시정지 없는 정지 자동 판정·임계값 | 없음 | NAV-03 |
| 자동 테스트 | 저장소에 없음 | NAV-05 |
| 화면(`HomeScreen.js`)에만 있는 필수 동작(하트비트 루프, 첫 종료 시각 보존, 저장 멱등성 등) | 훅·모듈로 옮겨야 함 | NAV-05 |
| Expo 기본 추가 권한(`READ/WRITE_EXTERNAL_STORAGE`, `SYSTEM_ALERT_WINDOW`, `VIBRATE`) | 정리 필요 | NAV-05 |
| 이력 저장소(AsyncStorage 단일 키, 크기 미측정) | `expo-sqlite`·레코드별 키 검토 | NAV-05 |
| 지도 디자인 | Tracker는 리디자인 안 함. 공식 NAVER Maps SDK 검토 + 자체 디자인(타사 앱 분석·모방 금지, 사용자 결정 2026-11-25) | NAV-08 |
| 다른 기기·제조사 절전 정책 | 미검증 | — |
