// courseSource: 배포 기본은 빈 목록, WALK_DEBUG=1이면 가짜 순환 코스 2개(NAV-01a).
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));
const Location = require('expo-location');

function load(debug) {
  const prev = process.env.EXPO_PUBLIC_WALK_DEBUG;
  if (debug) process.env.EXPO_PUBLIC_WALK_DEBUG = '1';
  else delete process.env.EXPO_PUBLIC_WALK_DEBUG;
  let mod;
  jest.isolateModules(() => {
    mod = require('../services/courseSource');
  });
  if (prev === undefined) delete process.env.EXPO_PUBLIC_WALK_DEBUG;
  else process.env.EXPO_PUBLIC_WALK_DEBUG = prev;
  return mod;
}

beforeEach(() => {
  Location.requestForegroundPermissionsAsync.mockReset().mockResolvedValue({ granted: true });
  Location.getCurrentPositionAsync.mockReset().mockResolvedValue({ coords: { latitude: 10, longitude: 20 } }); // 가상 값
});

test('배포 기본: 빈 목록이고 위치를 요청하지 않는다', async () => {
  expect(await load(false).listCourses()).toEqual([]);
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
});

test('WALK_DEBUG=1: 15/30분 가짜 코스, verified=false, 닫힌 순환, 길이는 목표에 가깝다', async () => {
  const list = await load(true).listCourses();
  expect(list.map((c) => c.minutes)).toEqual([15, 30]);
  for (const c of list) {
    expect(c.verified).toBe(false);
    expect(c.id).toMatch(/^fake-/);
    expect(Math.abs(c.lengthMeters - c.minutes * 60)).toBeLessThan(20); // 3.6km/h = 분당 60m
  }
});

test('WALK_DEBUG=1이어도 권한이 없으면 빈 목록, 위치 오류도 빈 목록(크래시 없음)', async () => {
  Location.requestForegroundPermissionsAsync.mockResolvedValue({ granted: false });
  expect(await load(true).listCourses()).toEqual([]);
  Location.requestForegroundPermissionsAsync.mockResolvedValue({ granted: true });
  Location.getCurrentPositionAsync.mockRejectedValue(new Error('no fix'));
  expect(await load(true).listCourses()).toEqual([]);
});

test('WALK_DEBUG: 가짜 코스는 세션 동안 한 번만 만든다(같은 모양, 위치 요청 1회)', async () => {
  const mod = load(true);
  const a = await mod.listCourses();
  const b = await mod.listCourses();
  expect(b).toBe(a);
  expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
});

test('WALK_DEBUG: 빈 결과(권한 없음)는 캐시하지 않아 나중에 다시 시도한다', async () => {
  const mod = load(true);
  Location.requestForegroundPermissionsAsync.mockResolvedValueOnce({ granted: false });
  expect(await mod.listCourses()).toEqual([]);
  expect((await mod.listCourses()).length).toBe(2);
});
