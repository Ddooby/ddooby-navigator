// CourseMap의 카메라 계산(NAV-01a). SDK는 불러오지 않고 대역으로 막는다.
jest.mock('@mj-studio/react-native-naver-map', () => ({ NaverMapView: 'NaverMapView', NaverMapPolylineOverlay: 'P', NaverMapMarkerOverlay: 'M' }));
import { fitCourse } from '../components/CourseMap';

const M = 1 / 111195;
test('빈 목록·잘못된 좌표는 null', () => {
  expect(fitCourse([])).toBeNull();
  expect(fitCourse(undefined)).toBeNull();
  expect(fitCourse([{ latitude: NaN, longitude: 1 }])).toBeNull();
});
test('중앙과 줌: 코스가 클수록 줌이 작다, 범위를 벗어나지 않는다', () => {
  const small = fitCourse([{ latitude: 0, longitude: 0 }, { latitude: 200 * M, longitude: 200 * M }]);
  const big = fitCourse([{ latitude: 0, longitude: 0 }, { latitude: 3000 * M, longitude: 3000 * M }]);
  expect(small.latitude).toBeCloseTo(100 * M, 6);
  expect(small.zoom).toBeGreaterThan(big.zoom);
  expect(small.zoom).toBeLessThanOrEqual(19);
  expect(big.zoom).toBeGreaterThanOrEqual(10);
  expect(fitCourse([{ latitude: 0, longitude: 0 }]).zoom).toBeLessThanOrEqual(19); // 점 하나
});
