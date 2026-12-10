jest.mock('@react-native-async-storage/async-storage', () => require('./helpers/fakeAsyncStorage'));
jest.mock('expo-sqlite', () => require('./helpers/fakeSqlite'));
jest.mock('expo-file-system', () => ({ File: class {}, Paths: { document: 'file:///doc' } }));
jest.mock('../services/legacyImport', () => ({ runHistoryMigration: () => new Promise(() => {}) }));
jest.mock('../hooks/useWalkSession', () => ({ __esModule: true, default: () => global.__session }));

import React from 'react';
import { Alert } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import WalkDebugScreen from '../screens/dev/WalkDebugScreen';
import { WalkSessionProvider } from '../hooks/WalkSessionProvider';
import { summarizeTrailing, discardConfirmation, formatTrailingSpan } from '../services/walkSession';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const base = { startedAt: 1000, coords: [] };
const sample = (t) => ({ latitude: 1, longitude: 2, timestamp: t, accuracy: 5 });

describe('뒤 구간 요약·확인 문구(순수)', () => {
  test('뒤 샘플이 있으면 건수와 분이 요약에 들어간다(좌표 없음)', () => {
    const walk = { ...base, trailingSamples: [sample(10_000), sample(10_000 + 5 * 60_000)] };
    const r = summarizeTrailing(walk);
    expect(r).toEqual({ trailingCount: 2, trailingMinutes: 5 });
    expect(JSON.stringify(r)).not.toMatch(/latitude|longitude/);
  });

  test('사고 형태: 6시간 공백 뒤 6분 구간은 약 6분(공백 시간은 세지 않는다)', () => {
    const END = 1_000_000_000_000 + 5000;
    const HOUR = 3_600_000;
    const walk = { ...base, trailingSamples: [sample(END + 6 * HOUR), sample(END + 6 * HOUR + 3 * 60_000), sample(END + 6 * HOUR + 6 * 60_000)] };
    expect(summarizeTrailing(walk)).toEqual({ trailingCount: 3, trailingMinutes: 6 });
  });

  test('뒤 샘플이 1개거나 1분 미만이면 0분 → "1분 미만"', () => {
    expect(summarizeTrailing({ ...base, trailingSamples: [sample(2000)] }).trailingMinutes).toBe(0);
    expect(summarizeTrailing({ ...base, trailingSamples: [sample(2000), sample(20_000)] }).trailingMinutes).toBe(0);
    expect(formatTrailingSpan(0)).toBe('1분 미만');
    expect(formatTrailingSpan(6)).toBe('약 6분');
    expect(discardConfirmation({ trailingCount: 1, trailingMinutes: 0 }).message).toContain('1분 미만');
  });

  test('뒤 샘플이 없으면 0이고 확인 문구도 없다', () => {
    expect(summarizeTrailing(base, 5000)).toEqual({ trailingCount: 0, trailingMinutes: 0 });
    expect(discardConfirmation({ trailingCount: 0, trailingMinutes: 0 })).toBeNull();
    expect(discardConfirmation(null)).toBeNull();
  });

  test('있으면 함께 삭제됨을 알리는 문구', () => {
    const c = discardConfirmation({ trailingCount: 12, trailingMinutes: 7 });
    expect(c.title).toBe('뒤 구간도 함께 삭제됩니다');
    expect(c.message).toContain('12개');
    expect(c.message).toContain('7분');
  });
});

function renderScreen(summaryExtra) {
  const discardPending = jest.fn(async () => ({ ok: true }));
  global.__session = {
    isTracking: false,
    isPaused: false,
    pausePending: false,
    acquiring: false,
    lostPending: false,
    restoring: false,
    busy: false,
    starting: false,
    weakSignal: false,
    pauses: [],
    distanceMeters: 0,
    elapsedSeconds: 0,
    movingSeconds: 0,
    speedKmh: 0,
    pending: { kind: 'interrupted', estimated: true, noLocation: false, noValidPath: false, walk: base },
    pendingSummary: { distanceMeters: 0, elapsedSeconds: 0, movingSeconds: 0, pauseCount: 0, sampleCount: 1, ...summaryExtra },
    discardPending,
    savePending: jest.fn(),
    postponePending: jest.fn(),
    markEndIntent: jest.fn(),
  };
  let tree;
  act(() => {
    tree = TestRenderer.create(React.createElement(WalkSessionProvider, null, React.createElement(WalkDebugScreen)));
  });
  const press = (label) => {
    const btn = tree.root.findAll((n) => typeof n.props.onPress === 'function' && n.findAll((c) => c.children?.includes?.(label)).length > 0)[0];
    return btn;
  };
  return { tree, discardPending, press };
}

describe('버리기 확인(WalkDebug 화면)', () => {
  let alertSpy;
  beforeEach(() => {
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => alertSpy.mockRestore());

  test('뒤 샘플이 있으면 경고 문구를 보이고, 버리기는 Alert 확인을 거친다. 취소하면 아무것도 지우지 않는다', async () => {
    const { tree, discardPending, press } = renderScreen({ trailingCount: 3, trailingMinutes: 4 });
    expect(tree.root.findByProps({ testID: 'trailing-warning' })).toBeTruthy();
    await act(async () => {
      press('버리기').props.onPress();
    });
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(discardPending).not.toHaveBeenCalled(); // 확인 전에는 삭제하지 않는다
    const buttons = alertSpy.mock.calls[0][2];
    const cancel = buttons.find((b) => b.style === 'cancel');
    expect(cancel.onPress).toBeUndefined(); // 취소: 아무 동작 없음
    expect(discardPending).not.toHaveBeenCalled();
  });

  test('확인(삭제)을 누르면 그때 버린다', async () => {
    const { discardPending, press } = renderScreen({ trailingCount: 3, trailingMinutes: 4 });
    await act(async () => {
      press('버리기').props.onPress();
    });
    const del = alertSpy.mock.calls[0][2].find((b) => b.text === '삭제');
    await act(async () => {
      await del.onPress();
    });
    expect(discardPending).toHaveBeenCalledTimes(1);
  });

  test('뒤 샘플이 없으면 확인 없이 바로 버린다(기존 흐름)', async () => {
    const { tree, discardPending, press } = renderScreen({ trailingCount: 0, trailingMinutes: 0 });
    expect(tree.root.findAllByProps({ testID: 'trailing-warning' })).toHaveLength(0);
    await act(async () => {
      await press('버리기').props.onPress();
    });
    expect(alertSpy).not.toHaveBeenCalled();
    expect(discardPending).toHaveBeenCalledTimes(1);
  });
});
