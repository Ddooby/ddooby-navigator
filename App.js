import 'react-native-gesture-handler';
import React from 'react';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { Text, TouchableOpacity } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';

import MapScreen from './screens/MapScreen';
import NavigationScreen from './screens/NavigationScreen';
import ArrivalScreen from './screens/ArrivalScreen';

const Stack = createNativeStackNavigator();
const navigationRef = createNavigationContainerRef();

// 기록 시험 화면: 개발 빌드이거나 빌드 시점에 EXPO_PUBLIC_WALK_DEBUG=1일 때만(NAV-05).
// 둘 다 아니면 require하지 않아 출시 번들에 들어가지 않는다.
const SHOW_WALK_DEBUG = __DEV__ || process.env.EXPO_PUBLIC_WALK_DEBUG === '1';
const WalkDebugScreen = SHOW_WALK_DEBUG ? require('./screens/dev/WalkDebugScreen').default : null;

export default function App() {
  return (
    <NavigationContainer ref={navigationRef}>
      <StatusBar style="dark" />
      <Stack.Navigator
        initialRouteName="Map"
        screenOptions={{ headerShown: false }}
      >
        <Stack.Screen name="Map" component={MapScreen} />
        <Stack.Screen name="Navigation" component={NavigationScreen} />
        <Stack.Screen name="Arrival" component={ArrivalScreen} />
        {SHOW_WALK_DEBUG && <Stack.Screen name="WalkDebug" component={WalkDebugScreen} />}
      </Stack.Navigator>
      {SHOW_WALK_DEBUG && (
        <TouchableOpacity
          style={{ position: 'absolute', top: 40, right: 8, backgroundColor: '#111827', padding: 6, borderRadius: 6, opacity: 0.8 }}
          onPress={() => navigationRef.isReady() && navigationRef.navigate('WalkDebug')}
        >
          <Text style={{ color: '#fff', fontSize: 11 }}>기록 시험</Text>
        </TouchableOpacity>
      )}
    </NavigationContainer>
  );
}
