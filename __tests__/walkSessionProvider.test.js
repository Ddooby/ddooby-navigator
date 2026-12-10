// Provider(NAV-01a, NAV-05 리뷰 지적 4): 화면이 언마운트·재마운트돼도 세션 상태가 유지되고 하트비트가 끊기지 않는다.
jest.mock('@react-native-async-storage/async-storage', () => require('./helpers/fakeAsyncStorage'));
jest.mock('expo-sqlite', () => require('./helpers/fakeSqlite'));
jest.mock('../services/activeWalk', () => ({ clearActiveWalk: jest.fn(async () => {}) }));
jest.mock('../hooks/useWalkCollector', () => ({
  __esModule: true,
  default: () => {
    const React = require('react');
    const [, force] = React.useState(0);
    global.__ctl.rerender = () => force((n) => n + 1);
    return global.__ctl.state;
  },
}));

import React from 'react';
import { AppState } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import { WalkSessionProvider, useWalkSessionContext } from '../hooks/WalkSessionProvider';
import { ALIVE_HEARTBEAT_MS } from '../domain/track';

const fake = require('./helpers/fakeAsyncStorage');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const T0 = 1_700_000_000_000;

let seen;
function Screen() {
  seen = useWalkSessionContext();
  return null;
}

function mountApp() {
  const ctl = {
    state: {
      isTracking: true, isPaused: false, pausePending: false, pausedAt: null, pauses: [], startedAt: T0, segments: [],
      lostPending: false, acquiring: false, interruptedWalk: null, restoring: false, validCoords: [], currentLocation: null,
      heading: null,
      heartbeat: jest.fn(async () => 'alive'),
      startTracking: jest.fn(async () => ({ ok: true })),
      pauseTracking: jest.fn(async () => ({ ok: true })),
      resumeTracking: jest.fn(async () => ({ ok: true })),
      stopTracking: jest.fn(async (endedAt) => ({ ok: true, walk: { id: 'w1', startedAt: T0, coords: [], pauses: [], pausedAt: null, endedAt } })),
      resetTracking: jest.fn(),
    },
    rerender: null,
  };
  global.__ctl = ctl;
  // Provider는 그대로 두고 화면(자식)만 갈아 끼운다.
  const tree = (showScreen) => React.createElement(WalkSessionProvider, null, showScreen ? React.createElement(Screen) : null);
  let renderer;
  act(() => {
    renderer = TestRenderer.create(tree(true));
  });
  return { ctl, show: (v) => act(() => renderer.update(tree(v))) };
}

beforeEach(() => {
  fake.reset();
  require('./helpers/fakeSqlite').reset();
  jest.useFakeTimers({ now: T0 });
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => {} });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('화면이 언마운트돼도 하트비트가 계속 돈다', async () => {
  const app = mountApp();
  const n0 = app.ctl.state.heartbeat.mock.calls.length;
  app.show(false); // 화면 언마운트
  await act(async () => {
    jest.advanceTimersByTime(ALIVE_HEARTBEAT_MS * 3);
  });
  expect(app.ctl.state.heartbeat.mock.calls.length).toBeGreaterThanOrEqual(n0 + 3);
});

test('재마운트해도 pending(저장/버리기 대기)과 busy 상태가 그대로 유지된다', async () => {
  const app = mountApp();
  await act(async () => {
    await seen.stop();
  });
  expect(seen.pending).not.toBeNull();
  const pendingBefore = seen.pending;
  app.show(false);
  app.show(true); // 새 화면 인스턴스
  expect(seen.pending).toBe(pendingBefore);
  expect(app.ctl.state.stopTracking).toHaveBeenCalledTimes(1); // 다시 종료·초기화되지 않음
});

test('언마운트 중에도 종료 요청 시각(endRequest)이 보존된다', async () => {
  const app = mountApp();
  app.ctl.state.stopTracking.mockResolvedValueOnce({ ok: false, reason: 'stop-failed' });
  await act(async () => {
    await seen.stop();
  });
  const first = app.ctl.state.stopTracking.mock.calls[0][0];
  app.show(false);
  await act(async () => {
    jest.advanceTimersByTime(20_000);
  });
  app.show(true);
  await act(async () => {
    await seen.stop();
  });
  expect(app.ctl.state.stopTracking.mock.calls[1][0]).toBe(first); // 같은 의도의 재시도는 첫 요청 시각을 쓴다
});

test('Provider 밖에서는 두 번째 세션이 생기지 않고 오류가 난다', () => {
  const err = jest.spyOn(console, 'error').mockImplementation(() => {});
  expect(() => act(() => {
    TestRenderer.create(React.createElement(Screen));
  })).toThrow(/WalkSessionProvider/);
  err.mockRestore();
});
