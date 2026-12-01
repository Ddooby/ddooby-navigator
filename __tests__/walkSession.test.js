jest.mock('@react-native-async-storage/async-storage', () => require('./helpers/fakeAsyncStorage'));
jest.mock('expo-sqlite', () => require('./helpers/fakeSqlite'));

import {
  shouldRunHeartbeat,
  nextEndRequest,
  endRequestAfterCancel,
  signalRemainingMs,
  describeWalkForPrompt,
  resolveInterruptedWalk,
  emptyWalkAt,
  persistWalkOnce,
  clearWalkRecord,
} from '../services/walkSession';
import { SIGNAL_TIMEOUT_MS, ALIVE_HEARTBEAT_MS } from '../domain/track';

const fake = require('./helpers/fakeAsyncStorage');
const W = require('../services/walkStorage');

const s = (t, dn, acc = 5) => ({ latitude: 37 + dn / 111195, longitude: 127, timestamp: t * 1000, accuracy: acc });

describe('하트비트 루프 판단(Tracker HomeScreen에서 이관)', () => {
  const on = { isTracking: true, isPaused: false, pausePending: false, lostPending: false };
  test('기본 주기는 3초', () => expect(ALIVE_HEARTBEAT_MS).toBe(3000));
  test('수집 중이면 돈다, 수집 중이 아니면 멈춘다', () => {
    expect(shouldRunHeartbeat(on)).toBe(true);
    expect(shouldRunHeartbeat({ ...on, isTracking: false })).toBe(false);
  });
  test('일시정지 확인 완료 후에는 서비스 확인(lost 판정)을 하지 않으므로 멈춘다', () => {
    expect(shouldRunHeartbeat({ ...on, isPaused: true })).toBe(false);
  });
  test('일시정지 확인 대기(pausePending) 중에는 재시도를 위해 계속 돈다', () => {
    expect(shouldRunHeartbeat({ ...on, isPaused: true, pausePending: true })).toBe(true);
  });
  test('lost 전환 재시도(lostPending)는 수집 중이 아니어도, 일시정지여도 돈다', () => {
    expect(shouldRunHeartbeat({ ...on, isTracking: false, lostPending: true })).toBe(true);
    expect(shouldRunHeartbeat({ ...on, isPaused: true, lostPending: true })).toBe(true);
  });
});

describe('첫 종료 요청 시각 보존', () => {
  test('처음 값을 유지하고 재시도에서도 새로 잡지 않는다', () => {
    const first = nextEndRequest(null, 5000);
    expect(first).toBe(5000);
    expect(nextEndRequest(first, 9000)).toBe(5000);
    expect(nextEndRequest(undefined, 7000)).toBe(7000);
  });
  test('취소 시 stop-failed(수집 지속 확인)만 비우고 read-failed·stop-unconfirmed는 보존', () => {
    expect(endRequestAfterCancel(5000, 'stop-failed')).toBeNull();
    expect(endRequestAfterCancel(5000, 'read-failed')).toBe(5000);
    expect(endRequestAfterCancel(5000, 'stop-unconfirmed')).toBe(5000);
    expect(endRequestAfterCancel(5000, null)).toBe(5000);
  });
});

describe('30초 약한 신호', () => {
  test('남은 시간 계산: 기본 30초, 0 이하면 즉시 안내', () => {
    expect(SIGNAL_TIMEOUT_MS).toBe(30000);
    expect(signalRemainingMs(1000, 1000)).toBe(30000);
    expect(signalRemainingMs(1000, 11000)).toBe(20000);
    expect(signalRemainingMs(1000, 31000)).toBe(0);
    expect(signalRemainingMs(1000, 40000)).toBeLessThan(0);
  });
});

describe('저장/버리기 안내 판단', () => {
  test('위치 0개 → noLocation(noValidPath도 true)', () => {
    expect(describeWalkForPrompt({ coords: [] }, 1000)).toEqual({ noLocation: true, noValidPath: true });
  });
  test('유효 샘플 2개 미만 → noValidPath', () => {
    expect(describeWalkForPrompt({ coords: [s(0, 0, 50), s(2, 5, 50)] }, 5000)).toEqual({ noLocation: false, noValidPath: true });
  });
  test('유효 경로 있음', () => {
    expect(describeWalkForPrompt({ coords: [s(0, 0), s(2, 3)] }, 5000)).toEqual({ noLocation: false, noValidPath: false });
  });
  test('진행 중 일시정지로 종료되면 종료 시각까지 일시정지로 보고 경로를 판정한다', () => {
    // 일시정지 시작(5초) 이전 샘플 2개 → 유효 경로 있음
    expect(describeWalkForPrompt({ coords: [s(1, 0), s(3, 3)], pausedAt: 5000 }, 20000).noValidPath).toBe(false);
    // 샘플이 전부 일시정지 구간 안이면 유효 경로 없음(원본은 저장)
    const inside = describeWalkForPrompt({ coords: [s(6, 0), s(8, 3)], pausedAt: 5000 }, 20000);
    expect(inside).toEqual({ noLocation: false, noValidPath: true });
  });
  test('중단 산책 종료 시각: 영속값 우선, 없으면 하한 추정(estimated)', () => {
    expect(resolveInterruptedWalk({ startedAt: 1000, endedAt: 4000, coords: [] })).toEqual({ endedAt: 4000, estimated: false });
    expect(resolveInterruptedWalk({ startedAt: 1000, lastAliveAt: 3000, coords: [] })).toEqual({ endedAt: 3000, estimated: true });
  });
  test('임시 기록 없이 종료된 경우의 빈 산책', () => {
    expect(emptyWalkAt(5000)).toEqual({ id: '5000', startedAt: 5000, coords: [] });
  });
});

describe('저장 멱등성·정리 재시도', () => {
  const walk = { id: 'w1', startedAt: 0, coords: [s(0, 0), s(2, 3), s(4, 6)] };
  beforeEach(() => {
    fake.reset();
    require('./helpers/fakeSqlite').reset();
  });

  test('같은 id를 두 번 저장해도 이력은 한 건', async () => {
    const deps = { hasWalk: W.hasWalk, saveWalk: W.saveWalk };
    expect((await persistWalkOnce({ walk, endedAt: 10000 }, deps)).saved).toBe(true);
    expect((await persistWalkOnce({ walk, endedAt: 10000 }, deps)).saved).toBe(false);
    expect(await W.getWalks()).toHaveLength(1);
  });

  test('저장 레코드는 sqlite(source=navigator)에 최신순으로 쌓이고 계산 필드가 있다', async () => {
    const deps = { hasWalk: W.hasWalk, saveWalk: W.saveWalk };
    await persistWalkOnce({ walk, endedAt: 10000 }, deps);
    await persistWalkOnce({ walk: { ...walk, id: 'w2' }, endedAt: 20000 }, deps);
    const sq = require('./helpers/fakeSqlite');
    expect(sq.state.rows.map((r) => r.source)).toEqual(['navigator', 'navigator']);
    expect(fake.store.has('@nav_walks_history')).toBe(false); // 예전 AsyncStorage 키는 더 쓰지 않는다
    expect(fake.store.has('@walks_history')).toBe(false);
    const list = await W.getWalks();
    expect(list.map((x) => x.id)).toEqual(['w2', 'w1']);
    expect(list[0]).toMatchObject({ calcVersion: 2, elapsedSeconds: 20, movingSeconds: 20 });
  });

  test('추정 종료·일시정지 상태 종료가 레코드에 반영된다', async () => {
    const deps = { hasWalk: W.hasWalk, saveWalk: W.saveWalk };
    await persistWalkOnce({ walk: { ...walk, pausedAt: 6000 }, endedAt: 10000, estimated: true }, deps);
    const [rec] = await W.getWalks();
    expect(rec.endedAtEstimated).toBe(true);
    expect(rec.pauses).toEqual([{ start: 6000, end: 10000 }]);
    expect(rec.movingSeconds).toBe(6);
  });

  test('저장 오류는 던지고(임시 기록 보존) 이력은 바뀌지 않는다', async () => {
    const sq = require('./helpers/fakeSqlite');
    sq.hooks.failRun = (sql) => sql.startsWith('INSERT');
    await expect(persistWalkOnce({ walk, endedAt: 10000 }, { hasWalk: W.hasWalk, saveWalk: W.saveWalk })).rejects.toThrow();
    sq.hooks.failRun = null;
    expect(await W.getWalks()).toHaveLength(0);
  });

  test('정리 실패는 던지지 않고 ok:false, 다시 호출하면 성공(재시도)', async () => {
    let fail = true;
    const clear = jest.fn(async () => {
      if (fail) throw new Error('clear fail');
    });
    expect(await clearWalkRecord('w1', clear)).toMatchObject({ ok: false, message: 'clear fail' });
    fail = false;
    expect(await clearWalkRecord('w1', clear)).toEqual({ ok: true });
    expect(clear).toHaveBeenCalledTimes(2);
  });

  test('저장 후 정리 실패 → 같은 순서를 반복해도 이력 한 건(저장은 건너뛰고 정리만)', async () => {
    const deps = { hasWalk: W.hasWalk, saveWalk: W.saveWalk };
    await persistWalkOnce({ walk, endedAt: 10000 }, deps);
    const again = await persistWalkOnce({ walk, endedAt: 10000 }, deps);
    expect(again.saved).toBe(false);
    expect(await W.getWalks()).toHaveLength(1);
  });

  test('deleteWalk: 지정 id만 삭제', async () => {
    const deps = { hasWalk: W.hasWalk, saveWalk: W.saveWalk };
    await persistWalkOnce({ walk, endedAt: 10000 }, deps);
    await persistWalkOnce({ walk: { ...walk, id: 'w2' }, endedAt: 20000 }, deps);
    await W.deleteWalk('w1');
    expect((await W.getWalks()).map((x) => x.id)).toEqual(['w2']);
  });
});

describe('오래된 산책 복원 판정(NAV-05 후속 4)', () => {
  const { lastAliveEvidence, evaluateRestore } = require('../services/walkSession');
  const { STALE_RESTORE_MS, resolveEndedAt, buildWalkRecord } = require('../domain/track');
  const START = 1_000_000_000_000;
  const P = START + 10 * 3600 * 1000; // 프로세스 시작 시각
  const at = (ms) => ({ latitude: 37, longitude: 127, timestamp: ms, accuracy: 5 });
  const base = { id: 'w', startedAt: START, coords: [] };

  test('기준은 10분 한 곳에 정의', () => expect(STALE_RESTORE_MS).toBe(600000));

  test('오래된 증거(10분 초과): 중단 처리, 종료 시각=증거 시각, estimated=true, 실행 뒤 샘플은 잘린다', () => {
    const last = START + 60_000;
    const walk = { ...base, coords: [at(START + 1000), at(last), at(P + 5000), at(P + 9000)] };
    const r = evaluateRestore(walk, P);
    expect(r.stale).toBe(true);
    expect(r.evidenceAt).toBe(last);
    expect(r.walk.coords.map((c) => c.timestamp)).toEqual([START + 1000, last]);
    expect(resolveEndedAt(r.walk)).toEqual({ endedAt: last, estimated: true });
    const rec = buildWalkRecord({ id: 'w', coords: r.walk.coords, startedAt: START, endedAt: last, endedAtEstimated: true });
    expect(rec.elapsedSeconds).toBe(60);
    expect(rec.endedAtEstimated).toBe(true);
    expect(walk.coords).toHaveLength(4); // 원본은 수정하지 않는다
  });

  test('최근 증거(10분 이하): 이어서 기록', () => {
    const walk = { ...base, coords: [at(P - 60_000)] };
    expect(evaluateRestore(walk, P).stale).toBe(false);
  });

  test('경계: 정확히 10분은 복원, 10분+1ms는 중단', () => {
    expect(evaluateRestore({ ...base, lastAliveAt: P - STALE_RESTORE_MS }, P).stale).toBe(false);
    expect(evaluateRestore({ ...base, lastAliveAt: P - STALE_RESTORE_MS - 1 }, P).stale).toBe(true);
  });

  test('실행 직후 새 샘플만 최근이어도 오래된 증거로 판정', () => {
    const walk = { ...base, lastAliveAt: START + 5000, coords: [at(P + 1000), at(P + 3000)] };
    const r = evaluateRestore(walk, P);
    expect(r.stale).toBe(true);
    expect(r.evidenceAt).toBe(START + 5000);
    expect(r.walk.coords).toEqual([]);
  });

  test('lastAliveAt만 최근이고 샘플은 오래됨 → 복원', () => {
    const walk = { ...base, lastAliveAt: P - 1000, coords: [at(START + 1000)] };
    expect(evaluateRestore(walk, P).stale).toBe(false);
  });

  test('마지막 재개 시각이 증거에 포함된다', () => {
    const walk = { ...base, pauses: [{ start: START + 1000, end: P - 2000 }] };
    expect(lastAliveEvidence(walk, P)).toBe(P - 2000);
    expect(evaluateRestore(walk, P).stale).toBe(false);
  });

  test('증거가 없으면 startedAt', () => {
    expect(lastAliveEvidence(base, P)).toBe(START);
  });
});
