// 새 코스 흐름 화면(NAV-01a): 코스 없음·첫 사용·권한 거부·정확도 낮음·중단 발견(뒤 구간 삭제 확인)·"(확인 중)"·일시정지 중 앱 내 위치 요청 0.
jest.mock('@react-native-async-storage/async-storage', () => require('./helpers/fakeAsyncStorage'));
jest.mock('expo-sqlite', () => require('./helpers/fakeSqlite'));
jest.mock('../hooks/useWalkSession', () => ({ __esModule: true, default: () => global.__session }));
jest.mock('../components/CourseMap', () => ({ __esModule: true, default: () => null, fitCourse: () => null }));
jest.mock('../services/courseSource', () => ({ listCourses: jest.fn() }));
jest.mock('expo-location', () => ({
  Accuracy: {},
  requestForegroundPermissionsAsync: jest.fn(),
  getForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  watchPositionAsync: jest.fn(),
  watchHeadingAsync: jest.fn(),
  startLocationUpdatesAsync: jest.fn(),
}));

import React from 'react';
import { Alert } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import { WalkSessionProvider } from '../hooks/WalkSessionProvider';
import HomeScreen from '../screens/HomeScreen';
import CoursePreviewScreen from '../screens/CoursePreviewScreen';
import WalkingScreen from '../screens/WalkingScreen';
import { listCourses } from '../services/courseSource';
import { makeCourse } from '../domain/course';
import * as Location from 'expo-location';

const fake = require('./helpers/fakeAsyncStorage');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const M = 1 / 111195;
const sq = (n = 225) => [
  { latitude: 0, longitude: 0 }, { latitude: n * M, longitude: 0 }, { latitude: n * M, longitude: n * M }, { latitude: 0, longitude: n * M }, { latitude: 0, longitude: 0 },
];
const course = (minutes = 15) => makeCourse({ id: `t-${minutes}`, minutes, points: sq(), verified: false });

const baseSession = (extra = {}) => ({
  isTracking: false, isPaused: false, pausePending: false, acquiring: false, lostPending: false, restoring: false,
  busy: false, starting: false, weakSignal: false, pauses: [], distanceMeters: 12, elapsedSeconds: 5, movingSeconds: 5, speedKmh: 0,
  pending: null, pendingSummary: null, startConfirming: false, currentLocation: null, heading: null, segments: [],
  start: jest.fn(async () => ({ ok: true })), pause: jest.fn(async () => ({ ok: true })), resume: jest.fn(async () => ({ ok: true })),
  stop: jest.fn(async () => ({ ok: true })), cancelStop: jest.fn(), markEndIntent: jest.fn(), savePending: jest.fn(async () => ({ ok: true })),
  discardPending: jest.fn(async () => ({ ok: true })), postponePending: jest.fn(), acknowledgeWeakSignal: jest.fn(), cancelWeakSignal: jest.fn(async () => ({ ok: true })),
  ...extra,
});
const nav = () => ({ navigate: jest.fn(), replace: jest.fn(), goBack: jest.fn(), isFocused: () => true });

async function render(Screen, session, props = {}) {
  global.__session = baseSession(session);
  const navigation = nav();
  let tree;
  await act(async () => {
    tree = TestRenderer.create(React.createElement(WalkSessionProvider, null, React.createElement(Screen, { navigation, route: { params: {} }, ...props })));
  });
  await act(async () => {});
  return { tree, navigation };
}
const texts = (tree) => JSON.stringify(tree.toJSON());
const has = (tree, id) => tree.root.findAllByProps({ testID: id }).length > 0;

beforeEach(() => {
  fake.reset();
  require('./helpers/fakeSqlite').reset();
  listCourses.mockReset().mockResolvedValue([]);
  Object.values(Location).forEach((f) => typeof f?.mockReset === 'function' && f.mockReset());
});

describe('HomeScreen', () => {
  const seen = async () => { await require('../services/courseSelection').markIntroSeen(); };
  test('코스가 없으면 "코스 준비 중"(크래시·빈 화면 없음)', async () => {
    await seen();
    const { tree } = await render(HomeScreen, {});
    expect(has(tree, 'no-courses')).toBe(true);
    expect(texts(tree)).toContain('코스 준비 중');
  });
  test('코스 목록 오류도 "코스 준비 중"', async () => {
    await seen();
    listCourses.mockRejectedValue(new Error('x'));
    const { tree } = await render(HomeScreen, {});
    expect(has(tree, 'no-courses')).toBe(true);
  });
  test('코스가 있으면 15/30분 카드, 누르면 미리보기로', async () => {
    await seen();
    listCourses.mockResolvedValue([course(15), course(30)]);
    const { tree, navigation } = await render(HomeScreen, {});
    expect(has(tree, 'course-15') && has(tree, 'course-30')).toBe(true);
    act(() => tree.root.findByProps({ testID: 'course-30' }).props.onPress());
    expect(navigation.navigate).toHaveBeenCalledWith('CoursePreview', { course: expect.objectContaining({ minutes: 30 }) });
  });
  test('처음이면 안내를 보이고 "시작하기" 뒤에는 다시 보이지 않는다', async () => {
    listCourses.mockResolvedValue([course(15)]);
    const { tree } = await render(HomeScreen, {});
    expect(has(tree, 'intro')).toBe(true);
    expect(texts(tree)).not.toContain('보장'); // 안전을 단언하지 않는다
    await act(async () => { tree.root.findAllByType(require('react-native').TouchableOpacity)[0].props.onPress(); });
    expect(has(tree, 'intro')).toBe(false);
    expect(await require('../services/courseSelection').hasSeenIntro()).toBe(true);
  });
  test('수집 중이면 산책 화면으로 보낸다', async () => {
    await seen();
    const { navigation } = await render(HomeScreen, { isTracking: true });
    expect(navigation.navigate).toHaveBeenCalledWith('Walking');
  });
  test('중단된 산책: 뒤 구간이 있으면 경고를 보이고 버리기는 삭제 확인을 거친다, 취소하면 지우지 않는다', async () => {
    await seen();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const session = { pending: { kind: 'interrupted', estimated: true }, pendingSummary: { distanceMeters: 300, elapsedSeconds: 600, movingSeconds: 500, pauseCount: 0, sampleCount: 50, trailingCount: 12, trailingMinutes: 9 } };
    const { tree } = await render(HomeScreen, session);
    expect(has(tree, 'pending-panel')).toBe(true);
    expect(has(tree, 'trailing-warning')).toBe(true);
    await act(async () => { tree.root.findByProps({ testID: 'pending-discard' }).props.onPress(); });
    expect(alert).toHaveBeenCalledTimes(1);
    expect(global.__session.discardPending).not.toHaveBeenCalled(); // 확인 전에는 지우지 않는다
    const buttons = alert.mock.calls[0][2];
    await act(async () => { buttons.find((b) => b.text === '삭제').onPress(); });
    expect(global.__session.discardPending).toHaveBeenCalledTimes(1);
    alert.mockRestore();
  });
  test('중단된 산책: 뒤 구간이 없으면 확인 없이 바로 버린다', async () => {
    await seen();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { tree } = await render(HomeScreen, { pending: { kind: 'interrupted' }, pendingSummary: { distanceMeters: 1, elapsedSeconds: 1, movingSeconds: 1, trailingCount: 0 } });
    await act(async () => { tree.root.findByProps({ testID: 'pending-discard' }).props.onPress(); });
    expect(alert).not.toHaveBeenCalled();
    expect(global.__session.discardPending).toHaveBeenCalledTimes(1);
    alert.mockRestore();
  });
});

describe('CoursePreviewScreen', () => {
  test('코스 없이 열면 안내 화면(크래시 없음)', async () => {
    const { tree } = await render(CoursePreviewScreen, {});
    expect(has(tree, 'no-course')).toBe(true);
  });
  test('예상 복귀 시각과 시험용 코스 안내를 보인다', async () => {
    const { tree } = await render(CoursePreviewScreen, {}, { route: { params: { course: course(15) } } });
    expect(has(tree, 'return-clock')).toBe(true);
    expect(has(tree, 'unverified-note')).toBe(true);
  });
  test('시작 성공 → 산책 화면으로 replace, 코스 id 저장', async () => {
    const { tree, navigation } = await render(CoursePreviewScreen, {}, { route: { params: { course: course(15) } } });
    await act(async () => { await tree.root.findByProps({ testID: 'start' }).props.onPress(); });
    expect(global.__session.start).toHaveBeenCalled();
    expect(navigation.replace).toHaveBeenCalledWith('Walking', { course: expect.objectContaining({ id: 't-15' }) });
    expect(await require('../services/courseSelection').loadSelectedCourseId()).toBe('t-15');
  });
  test('권한 거부 → 권한 안내 화면(설정 열기), 산책 화면으로 가지 않는다', async () => {
    const { tree, navigation } = await render(CoursePreviewScreen, { start: jest.fn(async () => ({ ok: false, reason: 'permission' })) }, { route: { params: { course: course(30) } } });
    await act(async () => { await tree.root.findByProps({ testID: 'start' }).props.onPress(); });
    expect(has(tree, 'permission-denied')).toBe(true);
    expect(navigation.replace).not.toHaveBeenCalled();
  });
  test('수집 중·대기 기록이 있으면 시작 버튼이 막힌다', async () => {
    const { tree } = await render(CoursePreviewScreen, { pending: { kind: 'interrupted' } }, { route: { params: { course: course(15) } } });
    expect(tree.root.findByProps({ testID: 'start' }).props.disabled).toBe(true);
  });
});

describe('WalkingScreen', () => {
  const loc = { latitude: 100 * M, longitude: 0 };
  const params = { route: { params: { course: course(15) } } };
  test('미확정 + 수집 중이면 "(확인 중)", 일시정지 중에는 숨긴다', async () => {
    let r = await render(WalkingScreen, { isTracking: true, startConfirming: true }, params);
    expect(texts(r.tree)).toContain('(확인 중)');
    r = await render(WalkingScreen, { isTracking: true, isPaused: true, startConfirming: true }, params);
    expect(texts(r.tree)).not.toContain('(확인 중)');
    r = await render(WalkingScreen, { isTracking: true, startConfirming: false }, params);
    expect(texts(r.tree)).not.toContain('(확인 중)');
  });
  test('진행도·남은 거리는 표시만 하고 완료 화면으로 가지 않는다(코스 끝 근처여도)', async () => {
    const { tree, navigation } = await render(WalkingScreen, { isTracking: true, currentLocation: { latitude: 3 * M, longitude: 0 } }, params);
    await act(async () => { await tree.root.findByProps({ testID: 'distance' }); });
    expect(has(tree, 'percent')).toBe(true);
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
  });
  test('현재 위치가 있으면 진행도 표시(첫 변 중간 ≈ 12%)', async () => {
    const { tree } = await render(WalkingScreen, { isTracking: true, currentLocation: loc }, params);
    const p = tree.root.findByProps({ testID: 'percent' }).props.children.join('');
    expect(Number(p.replace('%', ''))).toBeGreaterThanOrEqual(10);
    expect(Number(p.replace('%', ''))).toBeLessThanOrEqual(14);
  });
  test('복원: 끝 근처 위치 + 걸은 거리가 크면 첫 렌더부터 90%대(0%로 시작하지 않는다)', async () => {
    // 코스 둘레 약 900m, 위치는 출발점 27m 앞(약 97%), 걸은 거리 870m
    const { tree } = await render(WalkingScreen, { isTracking: true, currentLocation: { latitude: 0, longitude: 27 * M }, distanceMeters: 870 }, { route: { params: { course: course(15) } } });
    const pct = Number(tree.root.findByProps({ testID: 'percent' }).props.children.join('').replace('%', ''));
    expect(pct).toBeGreaterThanOrEqual(90);
  });
  test('걸은 거리가 0이면 출발점 근처는 0%(시드가 0이어도 정상)', async () => {
    const { tree } = await render(WalkingScreen, { isTracking: true, currentLocation: { latitude: 0, longitude: 3 * M }, distanceMeters: 0 }, { route: { params: { course: course(15) } } });
    const pct = Number(tree.root.findByProps({ testID: 'percent' }).props.children.join('').replace('%', ''));
    expect(pct).toBeLessThan(5);
  });
  test('위치 신호 약함 → 정확도 낮음 상태 화면', async () => {
    const { tree } = await render(WalkingScreen, { isTracking: true, weakSignal: true, acquiring: true }, params);
    expect(has(tree, 'low-accuracy')).toBe(true);
  });
  test('코스 정보가 없어도(복원된 산책 등) 기록은 보인다', async () => {
    const { tree } = await render(WalkingScreen, { isTracking: true }, { route: { params: {} } });
    expect(has(tree, 'no-course-info')).toBe(true);
    expect(has(tree, 'distance')).toBe(true);
  });
  test('종료하면 저장/버리기 대기 패널을 보인다', async () => {
    const { tree } = await render(WalkingScreen, { isTracking: false, pending: { kind: 'finished' }, pendingSummary: { distanceMeters: 1, elapsedSeconds: 1, movingSeconds: 1, trailingCount: 0 } }, params);
    expect(has(tree, 'pending-panel')).toBe(true);
  });
  test('수집 중이었다가 저장·정리까지 끝나면 처음 화면으로(종료 처리 중 busy일 때는 돌아가지 않는다)', async () => {
    const { tree, navigation } = await render(WalkingScreen, { isTracking: true }, params);
    global.__session = baseSession({ isTracking: false, busy: true });
    await act(async () => { tree.update(React.createElement(WalkSessionProvider, null, React.createElement(WalkingScreen, { navigation, route: params.route }))); });
    expect(navigation.replace).not.toHaveBeenCalled();
    global.__session = baseSession({ isTracking: false, busy: false });
    await act(async () => { tree.update(React.createElement(WalkSessionProvider, null, React.createElement(WalkingScreen, { navigation, route: params.route }))); });
    expect(navigation.replace).toHaveBeenCalledWith('Home', { saved: false });
  });
});

describe('종료 뒤 결과 문구와 복원 가드', () => {
  const params = { route: { params: { course: course(15) } } };
  const rerender = async (tree, navigation, session) => {
    global.__session = baseSession(session);
    await act(async () => { tree.update(React.createElement(WalkSessionProvider, null, React.createElement(WalkingScreen, { navigation, route: params.route }))); });
  };
  const sum = { distanceMeters: 1, elapsedSeconds: 1, movingSeconds: 1, trailingCount: 0 };
  const startToEnd = async () => {
    const r = await render(WalkingScreen, { isTracking: true }, params);
    await rerender(r.tree, r.navigation, { isTracking: false, pending: { kind: 'finished' }, pendingSummary: sum });
    return r;
  };
  test('저장 성공 → saved: true, 코스 id 삭제', async () => {
    await require('../services/courseSelection').saveSelectedCourseId('t-15');
    const { tree, navigation } = await startToEnd();
    await act(async () => { await tree.root.findByProps({ testID: 'pending-save' }).props.onPress(); });
    await rerender(tree, navigation, { isTracking: false, pending: null });
    expect(navigation.replace).toHaveBeenCalledWith('Home', { saved: true });
    expect(await require('../services/courseSelection').loadSelectedCourseId()).toBeNull();
  });
  test('"나중에" → saved: false(저장 완료 문구 없음), 코스 id는 남긴다', async () => {
    await require('../services/courseSelection').saveSelectedCourseId('t-15');
    const { tree, navigation } = await startToEnd();
    await act(async () => { tree.root.findByProps({ testID: 'pending-later' }).props.onPress(); });
    await rerender(tree, navigation, { isTracking: false, pending: null });
    expect(navigation.replace).toHaveBeenCalledWith('Home', { saved: false });
    expect(await require('../services/courseSelection').loadSelectedCourseId()).toBe('t-15');
  });
  test('저장 실패(ok:false)면 saved가 아니다', async () => {
    const { tree, navigation } = await render(WalkingScreen, { isTracking: true }, params);
    await rerender(tree, navigation, { isTracking: false, pending: { kind: 'finished' }, pendingSummary: sum, savePending: jest.fn(async () => ({ ok: false, reason: 'save-failed', message: 'x' })) });
    await act(async () => { await tree.root.findByProps({ testID: 'pending-save' }).props.onPress(); });
    await rerender(tree, navigation, { isTracking: false, pending: null });
    expect(navigation.replace).toHaveBeenCalledWith('Home', { saved: false });
  });
  test('복원 중(restoring)에는 수집이 잠시 꺼져도 처음 화면으로 튕기지 않는다', async () => {
    const { tree, navigation } = await render(WalkingScreen, { isTracking: true }, params);
    await rerender(tree, navigation, { isTracking: false, restoring: true });
    expect(navigation.replace).not.toHaveBeenCalled();
  });
});

describe('일시정지 중 앱 안의 위치 요청 0 (NAV-05 리뷰 지적 10)', () => {
  test('일시정지 상태의 산책 화면은 expo-location을 한 번도 호출하지 않는다', async () => {
    const { tree } = await render(WalkingScreen, { isTracking: true, isPaused: true, currentLocation: null, heading: null }, { route: { params: { course: course(15) } } });
    expect(texts(tree)).toContain('일시정지됨');
    for (const [name, fn] of Object.entries(Location)) {
      if (typeof fn?.mock !== 'undefined') expect([name, fn.mock.calls.length]).toEqual([name, 0]);
    }
  });
  test('새 화면 파일은 useLocation·expo-location을 import하지 않는다', () => {
    const fs = require('fs');
    for (const f of ['HomeScreen', 'CoursePreviewScreen', 'WalkingScreen']) {
      const src = fs.readFileSync(`${__dirname}/../screens/${f}.js`, 'utf8');
      expect(src).not.toMatch(/useLocation|expo-location/);
    }
  });
});
