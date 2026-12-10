import 'react-native-gesture-handler';
import React, { useEffect } from 'react';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { View, Text, TouchableOpacity } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';

import HomeScreen from './screens/HomeScreen';
import CoursePreviewScreen from './screens/CoursePreviewScreen';
import WalkingScreen from './screens/WalkingScreen';
import MapScreen from './screens/MapScreen';
import NavigationScreen from './screens/NavigationScreen';
import ArrivalScreen from './screens/ArrivalScreen';
import { runHistoryMigration } from './services/legacyImport';
import { WalkSessionProvider } from './hooks/WalkSessionProvider';

const Stack = createNativeStackNavigator();
const navigationRef = createNavigationContainerRef();

// 기록 시험 화면: 개발 빌드이거나 빌드 시점에 EXPO_PUBLIC_WALK_DEBUG=1일 때만(NAV-05).
// 둘 다 아니면 require하지 않아 출시 번들에 들어가지 않는다.
const SHOW_WALK_DEBUG = __DEV__ || process.env.EXPO_PUBLIC_WALK_DEBUG === '1';
const WalkDebugScreen = SHOW_WALK_DEBUG ? require('./screens/dev/WalkDebugScreen').default : null;

// 실외 시험용 빌드(EXPO_PUBLIC_WALK_DEBUG=1) 식별 배지: 앱 전체 위에 항상 보여 실수로 배포하지 않게 한다.
const IS_WALK_DEBUG_BUILD = process.env.EXPO_PUBLIC_WALK_DEBUG === '1';

const devButton = { position: 'absolute', backgroundColor: '#111827', padding: 6, borderRadius: 6, opacity: 0.8 };

export default function App() {
  // 예전 AsyncStorage 이력·Tracker 이관 파일을 sqlite로 옮긴다(멱등, 결과는 건수만 로그). 실패해도 앱 동작에는 영향 없다.
  useEffect(() => {
    runHistoryMigration();
  }, []);

  return (
    <WalkSessionProvider>
      <NavigationContainer ref={navigationRef}>
        <StatusBar style="dark" />
        {/* 첫 화면은 새 코스 흐름(Home → CoursePreview → Walking). 기존 목적지 화면(Map·Navigation·Arrival)은 등록만 남기고,
            일반 화면에서는 들어가는 길이 없다(개발 빌드의 "목적지" 버튼으로만 진입). */}
        <Stack.Navigator initialRouteName="Home" screenOptions={{ headerShown: false }}>
          <Stack.Screen name="Home" component={HomeScreen} />
          <Stack.Screen name="CoursePreview" component={CoursePreviewScreen} />
          <Stack.Screen name="Walking" component={WalkingScreen} options={{ gestureEnabled: false }} />
          <Stack.Screen name="Map" component={MapScreen} />
          <Stack.Screen name="Navigation" component={NavigationScreen} />
          <Stack.Screen name="Arrival" component={ArrivalScreen} />
          {SHOW_WALK_DEBUG && <Stack.Screen name="WalkDebug" component={WalkDebugScreen} />}
        </Stack.Navigator>
        {IS_WALK_DEBUG_BUILD && (
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 999, backgroundColor: '#b91c1c', paddingTop: 24, paddingBottom: 2, alignItems: 'center' }}>
            <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>실외 시험용 빌드 (배포 금지)</Text>
          </View>
        )}
        {SHOW_WALK_DEBUG && (
          <>
            <TouchableOpacity style={[devButton, { top: 40, right: 8 }]} onPress={() => navigationRef.isReady() && navigationRef.navigate('WalkDebug')}>
              <Text style={{ color: '#fff', fontSize: 11 }}>기록 시험</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[devButton, { top: 40, right: 72 }]} onPress={() => navigationRef.isReady() && navigationRef.navigate('Map')}>
              <Text style={{ color: '#fff', fontSize: 11 }}>목적지</Text>
            </TouchableOpacity>
          </>
        )}
      </NavigationContainer>
    </WalkSessionProvider>
  );
}
