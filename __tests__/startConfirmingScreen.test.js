// 디버그 화면의 "(확인 중)": 미확정이면서 수집 중일 때만 보인다(NAV-06 후속 1).
jest.mock('@react-native-async-storage/async-storage', () => require('./helpers/fakeAsyncStorage'));
jest.mock('expo-sqlite', () => require('./helpers/fakeSqlite'));
jest.mock('expo-file-system', () => ({ File: class {}, Paths: { document: 'file:///doc' } }));
jest.mock('../services/legacyImport', () => ({ runHistoryMigration: () => new Promise(() => {}) }));
jest.mock('../hooks/useWalkSession', () => ({ __esModule: true, default: () => global.__session }));

import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import WalkDebugScreen from '../screens/dev/WalkDebugScreen';
import { WalkSessionProvider } from '../hooks/WalkSessionProvider';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function distanceText(extra) {
  global.__session = {
    isTracking: true, isPaused: false, pausePending: false, acquiring: false, lostPending: false, restoring: false,
    busy: false, starting: false, weakSignal: false, pauses: [], distanceMeters: 12, elapsedSeconds: 5, movingSeconds: 5,
    speedKmh: 0, pending: null, pendingSummary: null, startConfirming: false, ...extra,
  };
  let tree;
  act(() => {
    tree = TestRenderer.create(React.createElement(WalkSessionProvider, null, React.createElement(WalkDebugScreen)));
  });
  return tree.root.findByProps({ testID: 'distance' }).props.children.join('');
}

describe('"(확인 중)" 표시', () => {
  test('미확정 + 수집 중이면 보인다', () => {
    expect(distanceText({ startConfirming: true })).toContain('(확인 중)');
  });
  test('확정됐으면 안 보인다', () => {
    expect(distanceText({ startConfirming: false })).not.toContain('(확인 중)');
  });
  test('수집 중이 아니면(기록 종료 등) 안 보인다', () => {
    expect(distanceText({ startConfirming: true, isTracking: false })).not.toContain('(확인 중)');
  });
});
