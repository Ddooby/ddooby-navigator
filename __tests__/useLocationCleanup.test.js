// 기존 useLocation(목적지 길안내)의 언마운트 정리(NAV-01a, NAV-05 리뷰 지적 10).
const mockRemove = jest.fn();
let mockPendingWatch = null;
jest.mock('expo-location', () => ({
  Accuracy: { BestForNavigation: 6 },
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getCurrentPositionAsync: jest.fn(async () => ({ coords: { latitude: 1, longitude: 2 } })),
  watchPositionAsync: jest.fn(() => new Promise((resolve) => { mockPendingWatch = () => resolve({ remove: mockRemove }); })),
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
});

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

test('시작이 끝난 뒤 stopTracking하면 구독을 해제한다', async () => {
  act(() => { TestRenderer.create(<Probe />); });
  let p;
  act(() => { p = api.startTracking(); });
  await flush();
  await act(async () => { mockPendingWatch(); await p; });
  act(() => api.stopTracking());
  expect(mockRemove).toHaveBeenCalledTimes(1);
});

test('시작 도중(구독 생성 전) stopTracking하면 뒤늦게 생긴 구독을 바로 해제한다', async () => {
  act(() => { TestRenderer.create(<Probe />); });
  let p;
  act(() => { p = api.startTracking(); });
  await flush();
  act(() => api.stopTracking()); // 화면 이탈
  await act(async () => { mockPendingWatch(); await p; });
  expect(mockRemove).toHaveBeenCalledTimes(1);
});

test('정리 뒤 다시 startTracking하면 정상적으로 구독한다', async () => {
  act(() => { TestRenderer.create(<Probe />); });
  act(() => api.stopTracking());
  let p;
  act(() => { p = api.startTracking(); });
  await flush();
  await act(async () => { mockPendingWatch(); await p; });
  expect(mockRemove).not.toHaveBeenCalled();
});
