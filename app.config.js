// .env 로딩 (빌드 시점에 process.env 에 주입)
require('dotenv').config();
const { withGradleProperties, withAndroidManifest } = require('expo/config-plugins');

// 빌드할 ABI. 기본은 arm64-v8a만(NAVER 지도 SDK의 libnavermap.so가 ABI마다 20MB대라 APK 크기가 크게 늘어난다, NAV-08).
// 에뮬레이터용 x86은 필요할 때만 빌드 시점에 NAV_ABIS=arm64-v8a,x86_64 처럼 지정한다.
const ABIS = process.env.NAV_ABIS || 'arm64-v8a';
// NAVER 지도 Client ID가 비면 지도가 빈 APK가 만들어진다. Android prebuild(네이티브 설정 생성) 단계에서만 실패시킨다 —
// 매니페스트 mod는 prebuild·run:android에서만 실행되므로 jest와 `expo config`는 키 없이도 돈다(NAV-01a 리뷰 낮음 6).
const withNaverKeyCheck = (config) =>
  withAndroidManifest(config, (cfg) => {
    if (!process.env.NAVER_MAP_CLIENT_ID) {
      throw new Error('NAVER_MAP_CLIENT_ID가 비어 있습니다. .env에 값을 넣고(.env.example 참고) 다시 prebuild 하세요.');
    }
    return cfg;
  });

const withAbis = (config) =>
  withGradleProperties(config, (cfg) => {
    cfg.modResults = cfg.modResults.filter((i) => !(i.type === 'property' && i.key === 'reactNativeArchitectures'));
    cfg.modResults.push({ type: 'property', key: 'reactNativeArchitectures', value: ABIS });
    return cfg;
  });

module.exports = {
  expo: {
    name: '뚜비',
    slug: 'ddooby-navigator',
    version: '1.0.0',
    orientation: 'portrait',
    icon: './assets/icon.png',
    userInterfaceStyle: 'light',
    assetBundlePatterns: ['**/*'],
    // Android only (초기 버전)
    android: {
      package: 'com.ddooby.navigator',
      adaptiveIcon: {
        foregroundImage: './assets/adaptive-icon.png',
        backgroundColor: '#E8F2E3',
        monochromeImage: './assets/adaptive-icon-monochrome.png',
      },
      // 위치는 "앱 사용 중 허용"만 쓴다. ACCESS_BACKGROUND_LOCATION은 요청·선언하지 않는다(포그라운드 서비스로 수집).
      permissions: [
        'ACCESS_FINE_LOCATION',
        'ACCESS_COARSE_LOCATION',
        'POST_NOTIFICATIONS',
      ],
      // Expo 기본 템플릿이 추가하는 권한 중 이 앱이 쓰지 않는 것은 막는다(NAV-05, Tracker 리뷰 지적 7).
      blockedPermissions: [
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.VIBRATE',
        'android.permission.ACCESS_BACKGROUND_LOCATION',
      ],
      // 원시 GPS 이력이 Android 자동 백업(Google 계정)에 올라가지 않게 한다(Tracker 리뷰 지적 4).
      allowBackup: false,
      config: {
        googleMaps: {
          // 절대 하드코딩 금지 — process.env 만 사용
          apiKey: process.env.GOOGLE_MAPS_API_KEY,
        },
      },
    },
    plugins: [
      withAbis,
      withNaverKeyCheck,
      // NAVER 지도(NAV-08 결정). Client ID는 process.env로만 참조한다(하드코딩 금지). SDK(com.naver.maps:map-sdk)는 Maven Central에 없어 NAVER 저장소를 추가한다.
      ['expo-build-properties', { android: { extraMavenRepos: ['https://repository.map.naver.com/archive/maven'] } }],
      ['@mj-studio/react-native-naver-map', { client_id: process.env.NAVER_MAP_CLIENT_ID }],
      [
        'expo-splash-screen',
        {
          image: './assets/splash.png',
          backgroundColor: '#F5F8F2',
          imageWidth: 200,
          resizeMode: 'contain',
        },
      ],
      [
        'expo-location',
        {
          locationWhenInUsePermission: '뚜비가 길 안내와 산책 기록을 위해 현재 위치를 사용해요.',
          isAndroidForegroundServiceEnabled: true,
          isAndroidBackgroundLocationEnabled: false,
        },
      ],
    ],
  },
};
