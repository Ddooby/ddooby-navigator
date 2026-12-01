// useWalkSession 연결부 시험(NAV-05 리뷰 지적 7). 수집 훅(useWalkCollector)은 제어 가능한 대역으로 바꾸고,
// 이력 저장은 가짜 AsyncStorage, 임시 기록 정리(clearActiveWalk)는 실패를 주입할 수 있는 mock으로 둔다.
jest.mock('@react-native-async-storage/async-storage', () => require('./helpers/fakeAsyncStorage'));
jest.mock('expo-sqlite', () => require('./helpers/fakeSqlite'));
jest.mock('../services/activeWalk', () => ({ clearActiveWalk: jest.fn() }));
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
import useWalkSession from '../hooks/useWalkSession';
import { clearActiveWalk } from '../services/activeWalk';
import { SIGNAL_TIMEOUT_MS, ALIVE_HEARTBEAT_MS } from '../domain/track';

const fake = require('./helpers/fakeAsyncStorage');
const W = require('../services/walkStorage');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const T0 = 1_700_000_000_000;
const walk = (id = 'w1') => ({ id, startedAt: T0, coords: [], pauses: [], pausedAt: null });

function setup(state = {}) {
  const ctl = {
    state: {
      isTracking: true,
      isPaused: false,
      pausePending: false,
      pausedAt: null,
      pauses: [],
      startedAt: T0,
      segments: [],
      lostPending: false,
      acquiring: false,
      interruptedWalk: null,
      restoring: false,
      validCoords: [],
      currentLocation: null,
      heading: null,
      heartbeat: jest.fn(async () => 'alive'),
      startTracking: jest.fn(async () => ({ ok: true })),
      pauseTracking: jest.fn(async () => ({ ok: true })),
      resumeTracking: jest.fn(async () => ({ ok: true })),
      // 실제 수집 훅처럼 종료에 성공하면 isTracking이 false가 된다(종료 뒤 pending 동안의 조합을 시험하기 위해).
      stopTracking: jest.fn(async (endedAt) => {
        ctl.state.isTracking = false;
        ctl.rerender && ctl.rerender();
        return { ok: true, walk: { ...walk(), endedAt } };
      }),
      resetTracking: jest.fn(),
      ...state,
    },
    rerender: null,
  };
  global.__ctl = ctl;
  let hook;
  function Probe() {
    hook = useWalkSession();
    return null;
  }
  let renderer;
  act(() => {
    renderer = TestRenderer.create(<Probe />);
  });
  return { ctl, get: () => hook, unmount: () => act(() => renderer.unmount()) };
}
const setState = (ctl, patch) => {
  Object.assign(ctl.state, patch);
  act(() => ctl.rerender());
};
const advance = async (ms) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  fake.reset();
  require('./helpers/fakeSqlite').reset();
  clearActiveWalk.mockReset().mockResolvedValue(undefined);
  jest.useFakeTimers({ now: T0 });
  // jest 환경의 AppState는 대역이다. 하트비트는 앱이 화면에 있을 때만 돌므로 active로 맞추고, 이벤트 구독은 no-op으로 둔다.
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => {} });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('약한 신호 취소 실패와 종료 요청 시각', () => {
  test('취소(버리기)가 stop-failed면 안내는 남고, cancelStop 뒤 일반 종료는 새 시각을 쓴다', async () => {
    const h = setup({ acquiring: true });
    h.ctl.state.stopTracking
      .mockResolvedValueOnce({ ok: false, reason: 'stop-failed', message: 'x' })
      .mockImplementation(async (endedAt) => ({ ok: true, walk: { ...walk(), endedAt } }));
    await advance(SIGNAL_TIMEOUT_MS + 1000);
    expect(h.get().weakSignal).toBe(true);

    let r;
    await act(async () => {
      r = await h.get().cancelWeakSignal();
    });
    expect(r).toMatchObject({ ok: false, reason: 'stop-failed' });
    expect(h.get().weakSignal).toBe(true); // 실패하면 안내를 그대로 둔다
    const firstEnd = h.ctl.state.stopTracking.mock.calls[0][0];

    await advance(60_000);
    act(() => h.get().cancelStop());
    await act(async () => {
      await h.get().stop();
    });
    const secondEnd = h.ctl.state.stopTracking.mock.calls[1][0];
    expect(secondEnd).toBeGreaterThan(firstEnd); // 오래된 요청 시각을 쓰지 않는다
    expect(secondEnd - firstEnd).toBeGreaterThanOrEqual(60_000);
  });

  test('cancelStop 없이 다른 의도(일반 종료)로 종료해도 실패한 버리기의 요청 시각을 이어 쓰지 않는다', async () => {
    const h = setup();
    h.ctl.state.stopTracking
      .mockResolvedValueOnce({ ok: false, reason: 'stop-failed' })
      .mockImplementation(async (endedAt) => ({ ok: true, walk: { ...walk(), endedAt } }));
    await act(async () => {
      await h.get().stop({ discard: true });
    });
    const firstEnd = h.ctl.state.stopTracking.mock.calls[0][0];
    await advance(30_000);
    await act(async () => {
      await h.get().stop();
    });
    expect(h.ctl.state.stopTracking.mock.calls[1][0] - firstEnd).toBeGreaterThanOrEqual(30_000);
  });

  test('같은 의도로 재시도하면 처음 요청 시각을 유지한다', async () => {
    const h = setup();
    h.ctl.state.stopTracking
      .mockResolvedValueOnce({ ok: false, reason: 'stop-failed' })
      .mockImplementation(async (endedAt) => ({ ok: true, walk: { ...walk(), endedAt } }));
    await act(async () => {
      await h.get().stop();
    });
    await advance(30_000);
    await act(async () => {
      await h.get().stop();
    });
    expect(h.ctl.state.stopTracking.mock.calls[1][0]).toBe(h.ctl.state.stopTracking.mock.calls[0][0]);
  });
});

describe('weakSignal 자동 해제', () => {
  test('신호를 잡으면(acquiring=false) 안내가 사라진다', async () => {
    const h = setup({ acquiring: true });
    await advance(SIGNAL_TIMEOUT_MS + 1000);
    expect(h.get().weakSignal).toBe(true);
    setState(h.ctl, { acquiring: false });
    expect(h.get().weakSignal).toBe(false);
  });

  test('다른 산책(startedAt 변경)으로 넘어가면 이전 안내가 남지 않는다', async () => {
    const h = setup({ acquiring: true });
    await advance(SIGNAL_TIMEOUT_MS + 1000);
    expect(h.get().weakSignal).toBe(true);
    setState(h.ctl, { startedAt: null, isTracking: false, acquiring: false });
    setState(h.ctl, { startedAt: T0 + 120_000, isTracking: true, acquiring: true });
    expect(h.get().weakSignal).toBe(false);
  });

  test('"그대로 시작"(acknowledge) 후에는 같은 산책에서 다시 뜨지 않는다', async () => {
    const h = setup({ acquiring: true });
    await advance(SIGNAL_TIMEOUT_MS + 1000);
    act(() => h.get().acknowledgeWeakSignal());
    expect(h.get().weakSignal).toBe(false);
    await advance(60_000);
    expect(h.get().weakSignal).toBe(false);
  });
});

describe('버리기 의도 pending', () => {
  test('버리기 종료 뒤 정리가 실패해도 저장은 거부되고 이력에 남지 않는다', async () => {
    const h = setup();
    clearActiveWalk.mockRejectedValue(new Error('clear fail'));
    await act(async () => {
      await h.get().stop({ discard: true });
    });
    expect(h.get().pending).toMatchObject({ intent: 'discard', cleanupFailed: true });
    let r;
    await act(async () => {
      r = await h.get().savePending();
    });
    expect(r).toMatchObject({ ok: false, reason: 'discard-only' });
    expect(await W.getWalks()).toHaveLength(0);

    clearActiveWalk.mockResolvedValue(undefined);
    await act(async () => {
      r = await h.get().discardPending();
    });
    expect(r).toMatchObject({ ok: true });
    expect(h.get().pending).toBeNull();
    expect(await W.getWalks()).toHaveLength(0);
  });
});

describe('pending 저장 멱등', () => {
  test('정리 실패 뒤 다시 저장해도 이력은 1건이다', async () => {
    const h = setup();
    await act(async () => {
      await h.get().stop();
    });
    expect(h.get().pending).toMatchObject({ kind: 'finished' });
    clearActiveWalk.mockRejectedValueOnce(new Error('clear fail'));
    let r;
    await act(async () => {
      r = await h.get().savePending();
    });
    expect(r).toMatchObject({ ok: false, reason: 'cleanup-failed' });
    expect(await W.getWalks()).toHaveLength(1);
    expect(h.get().pending).toMatchObject({ cleanupFailed: true });

    await act(async () => {
      r = await h.get().savePending();
    });
    expect(r).toMatchObject({ ok: true });
    expect(await W.getWalks()).toHaveLength(1);
    expect(h.get().pending).toBeNull();
    expect(h.ctl.state.resetTracking).toHaveBeenCalled();
  });
});

describe('시작 중 보호', () => {
  test('시작이 끝나기 전 두 번째 시작·종료는 busy로 막힌다', async () => {
    const h = setup({ isTracking: false, startedAt: null });
    let release;
    h.ctl.state.startTracking.mockImplementation(() => new Promise((res) => (release = res)));
    let first;
    act(() => {
      first = h.get().start();
    });
    expect(h.get().starting).toBe(true);
    let second;
    await act(async () => {
      second = await h.get().start();
    });
    expect(second).toMatchObject({ ok: false, reason: 'busy' });
    expect(h.ctl.state.startTracking).toHaveBeenCalledTimes(1);
    await act(async () => {
      release({ ok: true });
      await first;
    });
    expect(h.get().starting).toBe(false);
    expect(h.get().busy).toBe(false);
  });
});

describe('start() busy 해제 경로', () => {
  const notTracking = { isTracking: false, startedAt: null };

  test('권한 거부면 busy·starting을 해제한다', async () => {
    const h = setup(notTracking);
    h.ctl.state.startTracking.mockResolvedValue({ ok: false, reason: 'permission', canAskAgain: true });
    let r;
    await act(async () => {
      r = await h.get().start();
    });
    expect(r).toMatchObject({ ok: false, reason: 'permission' });
    expect(h.get().busy).toBe(false);
    expect(h.get().starting).toBe(false);
  });

  test('startTracking이 던지면 start-failed로 알리고 busy를 해제한다', async () => {
    const h = setup(notTracking);
    h.ctl.state.startTracking.mockRejectedValue(new Error('boom'));
    let r;
    await act(async () => {
      r = await h.get().start();
    });
    expect(r).toMatchObject({ ok: false, reason: 'start-failed' });
    expect(h.get().busy).toBe(false);
    expect(h.get().starting).toBe(false);
  });

  test('중단 산책의 pendingSummary에 뒤 구간 건수·분이 들어간다(summarizeTrailing 연결)', async () => {
    const END = T0 + 5000;
    const HOUR = 3_600_000;
    const s = (t) => ({ latitude: 1, longitude: 2, timestamp: t, accuracy: 5 });
    const interrupted = {
      ...walk('old'),
      endedAt: END,
      endedAtEstimated: true,
      coords: [s(T0 + 1000), s(END), s(END + 6 * HOUR), s(END + 6 * HOUR + 6 * 60_000)], // 6시간 공백 뒤 6분 구간
    };
    const h = setup({ isTracking: false, interruptedWalk: interrupted });
    await act(async () => {});
    expect(h.get().pendingSummary).toMatchObject({ sampleCount: 2, trailingCount: 2, trailingMinutes: 6 });
    expect(h.get().pending.walk.trailingSamples).toHaveLength(2);
  });

  test('이전 기록이 남은 채 시작하면(pending-walk) pending이 열리고 busy가 유지되며, "나중에"로 해제된다', async () => {
    const h = setup(notTracking);
    h.ctl.state.startTracking.mockResolvedValue({ ok: false, reason: 'pending-walk', walk: walk('old') });
    await act(async () => {
      await h.get().start();
    });
    expect(h.get().pending).toMatchObject({ kind: 'interrupted' });
    expect(h.get().busy).toBe(true);
    expect(h.get().starting).toBe(false);
    let r;
    await act(async () => {
      r = await h.get().start(); // pending이 열려 있는 동안 새 시작은 막힌다
    });
    expect(r).toMatchObject({ ok: false, reason: 'busy' });
    act(() => h.get().postponePending());
    expect(h.get().pending).toBeNull();
    expect(h.get().busy).toBe(false);
  });

  test('pending-walk 뒤 저장하면 이력 1건이 남고 busy가 해제된다', async () => {
    const h = setup(notTracking);
    h.ctl.state.startTracking.mockResolvedValue({ ok: false, reason: 'pending-walk', walk: walk('old') });
    await act(async () => {
      await h.get().start();
    });
    await act(async () => {
      await h.get().savePending();
    });
    expect(await W.getWalks()).toHaveLength(1);
    expect(h.get().pending).toBeNull();
    expect(h.get().busy).toBe(false);
  });
});

describe('종료 뒤(isTracking=false) pending', () => {
  test('종료 성공 후 isTracking이 false여도 pending 저장·정리가 끝나고 하트비트는 멈춘다', async () => {
    const h = setup();
    await act(async () => {
      await h.get().stop();
    });
    expect(h.get().isTracking).toBe(false);
    expect(h.get().pending).toMatchObject({ kind: 'finished' });
    const n = h.ctl.state.heartbeat.mock.calls.length;
    await advance(ALIVE_HEARTBEAT_MS * 3);
    expect(h.ctl.state.heartbeat).toHaveBeenCalledTimes(n);
    await act(async () => {
      await h.get().savePending();
    });
    expect(await W.getWalks()).toHaveLength(1);
    expect(h.get().busy).toBe(false);
  });
});

describe('하트비트 루프', () => {
  test('3초마다 돌다가 lost를 받으면 멈춘다', async () => {
    const h = setup();
    expect(h.ctl.state.heartbeat).toHaveBeenCalledTimes(1); // 시작 즉시
    await advance(ALIVE_HEARTBEAT_MS);
    expect(h.ctl.state.heartbeat).toHaveBeenCalledTimes(2);
    h.ctl.state.heartbeat.mockResolvedValue('lost');
    await advance(ALIVE_HEARTBEAT_MS);
    const n = h.ctl.state.heartbeat.mock.calls.length;
    await advance(ALIVE_HEARTBEAT_MS * 5);
    expect(h.ctl.state.heartbeat).toHaveBeenCalledTimes(n);
  });

  test('일시정지 확인 대기(pausePending) 중에는 계속 돌고, 확인 후에는 멈춘다', async () => {
    const h = setup({ isPaused: true, pausePending: true });
    const n0 = h.ctl.state.heartbeat.mock.calls.length;
    await advance(ALIVE_HEARTBEAT_MS * 2);
    expect(h.ctl.state.heartbeat.mock.calls.length).toBeGreaterThan(n0);
    setState(h.ctl, { pausePending: false });
    const n1 = h.ctl.state.heartbeat.mock.calls.length;
    await advance(ALIVE_HEARTBEAT_MS * 3);
    expect(h.ctl.state.heartbeat).toHaveBeenCalledTimes(n1);
  });

  test('markEndIntent는 전환 없는 하트비트만 호출한다', () => {
    const h = setup();
    h.ctl.state.heartbeat.mockClear();
    act(() => h.get().markEndIntent());
    expect(h.ctl.state.heartbeat).toHaveBeenCalledWith({ transition: false });
  });
});
