// .env 로딩 (빌드 시점에 process.env 에 주입)
require('dotenv').config();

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
