// 기존 useLocation(목적지 길안내)의 언마운트 정리(NAV-01a, NAV-05 리뷰 지적 10).
const mockRemove = jest.fn();
let mockPendingWatch = null;
const mockWatchResolvers = [];
jest.mock('expo-location', () => ({
  Accuracy: { BestForNavigation: 6 },
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getCurrentPositionAsync: jest.fn(async () => ({ coords: { latitude: 1, longitude: 2 } })),
  watchPositionAsync: jest.fn(() => new Promise((resolve) => { const sub = { remove: jest.fn() }; mockPendingWatch = () => resolve(sub); mockWatchResolvers.push({ resolve: () => resolve(sub), sub }); })),
}));

import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import useLocation from '../hooks/useLocation';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let api;
function Probe() {
  api = useLocation();
  return null;
}
beforeEach(() => {
  mockRemove.mockClear();
  mockPendingWatch = null;
  mockWatchResolvers.length = 0;
});

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

test('시작이 끝난 뒤 stopTracking하면 구독을 해제한다', async () => {
  act(() => { TestRenderer.create(<Probe />); });
  let p;
  act(() => { p = api.startTracking(); });
  await flush();
  await act(async () => { mockPendingWatch(); await p; });
  act(() => api.stopTracking());
  expect(mockWatchResolvers[0].sub.remove).toHaveBeenCalledTimes(1);
});

test('시작 도중(구독 생성 전) stopTracking하면 뒤늦게 생긴 구독을 바로 해제한다', async () => {
  act(() => { TestRenderer.create(<Probe />); });
  let p;
  act(() => { p = api.startTracking(); });
  await flush();
  act(() => api.stopTracking()); // 화면 이탈
  await act(async () => { mockPendingWatch(); await p; });
  expect(mockWatchResolvers[0].sub.remove).toHaveBeenCalledTimes(1);
});

test('정리 뒤 다시 startTracking하면 정상적으로 구독한다', async () => {
  act(() => { TestRenderer.create(<Probe />); });
  act(() => api.stopTracking());
  let p;
  act(() => { p = api.startTracking(); });
  await flush();
  await act(async () => { mockPendingWatch(); await p; });
  expect(mockWatchResolvers[0].sub.remove).not.toHaveBeenCalled();
});

test('정리 직후 같은 인스턴스에서 다시 시작해도 먼저 시작한 호출의 구독은 해제하고 새 구독만 남긴다(세대 번호)', async () => {
  act(() => { TestRenderer.create(<Probe />); });
  let p1;
  let p2;
  act(() => { p1 = api.startTracking(); });
  await flush();
  act(() => api.stopTracking());
  act(() => { p2 = api.startTracking(); });
  await flush();
  expect(mockWatchResolvers.length).toBe(2);
  await act(async () => { mockWatchResolvers[0].resolve(); await p1; }); // 낡은 첫 호출이 뒤늦게 구독 생성
  await act(async () => { mockWatchResolvers[1].resolve(); await p2; });
  expect(mockWatchResolvers[0].sub.remove).toHaveBeenCalledTimes(1); // 낡은 구독 해제
  expect(mockWatchResolvers[1].sub.remove).not.toHaveBeenCalled(); // 새 구독 유지
  act(() => api.stopTracking());
  expect(mockWatchResolvers[1].sub.remove).toHaveBeenCalledTimes(1); // 정리하면 새 구독도 해제(덮어쓰기로 새지 않음)
});
