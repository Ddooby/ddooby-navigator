# NAV-08 지도 SDK 검토 (결정 자료)

> 상태: **조사 1차 / 사용자 결정 전** (2026-11-30, Claude 메인). 웹 문서 조사만 했고 기기 시험·요금 확인은 하지 않았다.
> 방향(사용자 결정 2026-11-25): 공식 NAVER Maps SDK 검토 + 자체 디자인, 타사 앱 분석·모방 금지.

## 1. 비교

| 항목 | 현재: `react-native-maps` (Google) | 후보: NAVER Maps (Mobile Dynamic Map) |
|---|---|---|
| RN 연동 | 설치됨(1.20.1), Tracker에서 실기기 검증 | NAVER 공식은 Android/iOS 네이티브 SDK. RN은 커뮤니티 래퍼 `@mj-studio/react-native-naver-map`(2.x는 New Architecture 전용, Expo config plugin 제공, Naver Maven 저장소 추가 필요) |
| Expo SDK 54 | 동작 중 | 2.x + New Architecture(SDK 54 기본 활성)로 가능해 보임 — **기기 시험 필요** |
| 키 | Google Maps 키(Android 패키지+SHA-1 제한) | NAVER Cloud Platform 콘솔에서 Maps 앱 등록 후 Client ID. **사용자 계정 작업 필요** |
| 요금 | 기존 키 사용 중 | 문서에 무료 범위가 "포털 참조"로만 나와 수치 미확인. **NCP 콘솔에서 사용자 확인 필요** |
| 국내 도보 지도 표시 | 표시는 되나 국내 상세도는 비교 필요 | 국내 지도 데이터 기반. 골목·보행로 표시 비교는 기기 시험 필요 |
| 도보 길찾기 API | Google Directions `walking`은 한국에서 **지원되지 않는 것으로 보고됨**(지원 안 되는 지역은 `ZERO_RESULTS`). 현재 Navigator 목적지 안내 코드가 여기에 의존 | NAVER Directions 5/15는 **자동차 전용**, 도보 경로 API 없음 |
| 대안(경로가 필요할 때) | — | 카카오모빌리티 도보 길찾기 API(경유지 5개, 제휴 조건 확인 필요) |

## 2. 판단

- **첫 MVP(고정 순환 코스)는 길찾기 API가 필요 없다.** 코스는 현장에서 확인한 좌표로 저장하므로 지도는 "코스 선 + 현재 위치 + 진행 상태" 표시만 하면 된다. 그래서 지도 SDK 선택은 표시 품질·디자인 자유도·비용으로 정하면 된다.
- **현재 Navigator의 목적지 길안내(Google Directions walking)는 한국에서 동작하지 않을 가능성이 크다.** 기존 키로 실제 응답을 확인하기 전까지 이 기능을 살려 둘 근거로 삼지 않는다(SPEC 3.2 목적지 모드는 이미 확장 범위).
- NAVER 지도는 RN 공식 SDK가 아니라 커뮤니티 래퍼를 거친다. 유지보수·버전 호환 위험을 시험으로 확인해야 한다.

## 3. 권장 순서 (제안)

1. **사용자**: NCP 콘솔에서 Maps(Mobile Dynamic Map) 이용 신청·요금·무료 범위 확인, Client ID 발급(키는 `.env`에만, 저장소·채팅에 붙여 넣지 않기).
2. **스파이크(1~2일, NAV-05 뒤)**: 별도 브랜치에서 `@mj-studio/react-native-naver-map`으로 코스 선·현재 위치 점·방향 표시를 실기기에 띄우고, 같은 화면을 `react-native-maps`와 나란히 비교(빌드 성공 여부, 표시 품질, 성능). 결과를 이 문서에 추가.
3. **사용자 선택**: 지도 SDK 결정.
4. **codex-design**: 선택된 SDK 기준으로 코스 선택·산책 화면 시안. 시안 선택 후 NAV-01에 연결.

## 4. 확인 필요

- NAVER Maps 무료 사용 범위·초과 요금(NCP 포털).
- 래퍼 최신 버전과 Expo SDK 54·RN 0.81 호환(실빌드).
- Google Directions `walking` 한국 응답(기존 키로 1회 확인할지 사용자 결정).

## 출처

- [@mj-studio/react-native-naver-map (npm)](https://www.npmjs.com/package/@mj-studio/react-native-naver-map), [GitHub](https://www.github.com/mym0404/react-native-naver-map)
- [Expo New Architecture 안내](https://docs.expo.dev/guides/new-architecture)
- [NCP Maps 개요](https://guide.ncloud-docs.com/docs/maps-overview), [NCP Maps FAQ(무료 정책)](https://www.ncloud.com/support/faq/prod/2828)
- [NAVER Directions 5 API (자동차 전용)](https://guide.ncloud-docs.com/docs/en/maps-direction5-api)
- [Google Directions 지역 미지원 시 ZERO_RESULTS](https://developers.google.com/maps/documentation/javascript/directions), [한국 Google 지도 길찾기 제한 보도(2025-05)](https://www.thestar.com.my/aseanplus/aseanplus-news/2025/05/18/why-google-maps-is-still-broken-in-south-korea-it-might-not-be-about-national-security-anymore)
- [카카오모빌리티 도보 길찾기](https://developers.kakaomobility.com/affiliate-en/walking/directions)
