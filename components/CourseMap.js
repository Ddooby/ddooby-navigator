// 코스 지도(NAV-01a). NAVER 지도 SDK 의존은 이 컴포넌트 안에만 둔다 — 화면은 SDK를 모른다.
// 입력: points(코스 선), start(출발점), current({latitude, longitude, heading}), walked(지나온 구간: 좌표 배열의 배열)
// 출력: 코스 선, 출발점 마커, 현재 위치 점(방향 포함). 마스코트 마커는 사용자 결정 전이라 기본 점을 쓴다.
import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { NaverMapView, NaverMapPolylineOverlay, NaverMapMarkerOverlay } from '@mj-studio/react-native-naver-map';
import { colors } from '../ui/theme';

const COURSE_WIDTH = 6;

// 좌표 목록의 중앙과 대략의 확대 단계(코스가 한 화면에 들어오게). 순수 계산이라 시험할 수 있다.
export function fitCourse(points) {
  const valid = (points ?? []).filter((p) => p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
  if (valid.length === 0) return null;
  const lats = valid.map((p) => p.latitude);
  const lons = valid.map((p) => p.longitude);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const spanM = Math.max((maxLat - minLat) * 111195, (maxLon - minLon) * 111195 * Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180), 50);
  // 화면 폭을 대략 360dp로 보고 줌을 고른다(zoom z에서 1dp ≈ 156543*cos(lat)/2^z m, 여유 1.6배).
  const zoom = Math.max(10, Math.min(19, Math.log2((156543 * 360) / (spanM * 1.6))));
  return { latitude: (minLat + maxLat) / 2, longitude: (minLon + maxLon) / 2, zoom };
}

export default function CourseMap({ points, start, current, walked, style, interactive = true }) {
  const camera = useMemo(() => fitCourse(points), [points]);
  if (!camera) return <View style={[styles.empty, style]} />;
  return (
    <NaverMapView
      style={[styles.map, style]}
      initialCamera={camera}
      isShowLocationButton={false}
      isShowZoomControls={false}
      isShowCompass={false}
      isScrollGesturesEnabled={interactive}
      isZoomGesturesEnabled={interactive}
      isRotateGesturesEnabled={false}
      isTiltGesturesEnabled={false}
      locationOverlay={{ isVisible: !!current, position: current ?? undefined, bearing: current?.heading ?? 0 }}
    >
      <NaverMapPolylineOverlay coords={points} width={COURSE_WIDTH} color={colors.accent} />
      {(walked ?? [])
        .filter((seg) => Array.isArray(seg) && seg.length >= 2)
        .map((seg, i) => (
          <NaverMapPolylineOverlay key={`w${i}`} coords={seg} width={COURSE_WIDTH - 2} color={colors.walked} />
        ))}
      {start && <NaverMapMarkerOverlay latitude={start.latitude} longitude={start.longitude} caption={{ text: '출발·복귀' }} />}
    </NaverMapView>
  );
}

const styles = StyleSheet.create({
  map: { backgroundColor: colors.mapBackground },
  empty: { backgroundColor: colors.mapBackground },
});
