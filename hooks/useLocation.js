// Ddooby-tracker 에서 그대로 재사용 (CLAUDE.md ♻️ Ddooby-tracker 재사용 자산)
import { useState, useRef, useCallback } from 'react';
import * as Location from 'expo-location';

export default function useLocation() {
  const [currentLocation, setCurrentLocation] = useState(null);
  const [coords, setCoords] = useState([]);
  const [permissionError, setPermissionError] = useState(false);
  const subscriptionRef = useRef(null);
  // stopTracking이 시작(권한·첫 위치 대기) 도중에 불리면 뒤늦게 만들어진 구독을 바로 해제한다(NAV-01a, 리뷰 지적 10).
  // 불리언 대신 세대 번호: 정리→재시작이 겹쳐도 먼저 시작한 호출은 낡은 것으로 취급해 구독을 해제한다.
  const genRef = useRef(0);

  const startTracking = useCallback(async () => {
    const gen = ++genRef.current;
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      setPermissionError(true);
      return false;
    }

    const initial = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.BestForNavigation,
    });
    if (genRef.current !== gen) return false;
    const firstCoord = {
      latitude: initial.coords.latitude,
      longitude: initial.coords.longitude,
    };
    setCurrentLocation(firstCoord);
    setCoords([firstCoord]);

    const subscription = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.BestForNavigation,
        timeInterval: 2000,
        distanceInterval: 5,
      },
      (loc) => {
        const coord = {
          latitude: loc.coords.latitude,
          longitude: loc.coords.longitude,
        };
        setCurrentLocation(coord);
        setCoords((prev) => [...prev, coord]);
      }
    );
    if (genRef.current !== gen) {
      subscription.remove();
      return false;
    }
    subscriptionRef.current = subscription;

    return true;
  }, []);

  const stopTracking = useCallback(() => {
    genRef.current += 1;
    if (subscriptionRef.current) {
      subscriptionRef.current.remove();
      subscriptionRef.current = null;
    }
  }, []);

  const resetTracking = useCallback(() => {
    setCoords([]);
    setCurrentLocation(null);
  }, []);

  return {
    currentLocation,
    coords,
    permissionError,
    startTracking,
    stopTracking,
    resetTracking,
  };
}
