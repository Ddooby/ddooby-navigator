// 개발·시험 빌드(EXPO_PUBLIC_WALK_DEBUG=1) 전용 가짜 순환 코스(NAV-01a). 배포 번들에 들어가면 안 된다 —
// services/courseSource.js가 조건부 require만 하고, 배포 점검 스크립트(check-release-bundle)가 아래 표식 문자열을 0건으로 확인한다.
// 좌표를 하드코딩하지 않는다: 실행 시 현재 위치를 중심으로 만든다. 현장 확인 코스가 아니므로 verified=false.
import * as Location from 'expo-location';
import { makeCourse, DEFAULT_WALK_SPEED_KMH, polylineLength } from '../../domain/course';

export const FAKE_COURSE_MARKER = 'FakeCourseDev';

// 중심에서 둘레가 targetMeters인 불규칙한 12각형 닫힌 선(결정적). phase로 모양을 바꾼다.
export function makeFakeLoop(center, targetMeters, phase = 0) {
  const mPerLat = 111195;
  const mPerLon = 111195 * Math.cos((center.latitude * Math.PI) / 180);
  const build = (scale) => {
    const pts = Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * 2 * Math.PI + phase;
      const r = scale * (0.8 + 0.2 * Math.sin(i * 2.3 + phase));
      return { latitude: center.latitude + (r * Math.cos(a)) / mPerLat, longitude: center.longitude + (r * Math.sin(a)) / mPerLon };
    });
    return [...pts, pts[0]];
  };
  const base = polylineLength(build(100));
  return build((100 * targetMeters) / base);
}

export async function buildFakeCourses() {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (!perm.granted) return [];
  const cur = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  const center = { latitude: cur.coords.latitude, longitude: cur.coords.longitude };
  return [15, 30].map((minutes, i) =>
    makeCourse({
      id: `fake-${minutes}`,
      minutes,
      points: makeFakeLoop(center, (DEFAULT_WALK_SPEED_KMH * 1000 * minutes) / 60, i * 1.1),
      verified: false,
      name: `${FAKE_COURSE_MARKER} ${minutes}`,
    })
  );
}
