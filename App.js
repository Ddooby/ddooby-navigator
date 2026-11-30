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

// 개발 빌드에서만 기록 시험 화면에 들어간다(NAV-05). 출시 빌드에서는 import도 하지 않는다.
const WalkDebugScreen = __DEV__ ? require('./screens/dev/WalkDebugScreen').default : null;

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
        {__DEV__ && <Stack.Screen name="WalkDebug" component={WalkDebugScreen} />}
      </Stack.Navigator>
      {__DEV__ && (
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
