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
    expect(list[0]).toMatchObject({ calcVersion: 3, elapsedSeconds: 20, movingSeconds: 20 });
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

describe('오래된 산책 복원 판정: 연속성(NAV-05 후속 4b)', () => {
  const { evaluateRestore, restoreStaleWalk, persistWalkOnce: persist } = require('../services/walkSession');
  const { STALE_RESTORE_MS, resolveEndedAt, buildWalkRecord, cutWalkAtEnd } = require('../domain/track');
  const A = require('../services/activeWalk');
  const START = 1_000_000_000_000;
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const NOW = START + 7 * HOUR;
  const at = (ms) => ({ latitude: 1, longitude: 2, timestamp: ms, accuracy: 5 });
  const base = { id: 'w', startedAt: START, coords: [] };

  beforeEach(() => {
    fake.reset();
    require('./helpers/fakeSqlite').reset();
  });

  test('기준은 10분 한 곳에 정의', () => expect(STALE_RESTORE_MS).toBe(600000));

  test('실행 직전(P-1.5초) 샘플이 있어도 6시간 공백을 잡는다', () => {
    const walk = { ...base, lastAliveAt: START + 5000, coords: [at(START + 2000), at(NOW - 1500), at(NOW - 500)] };
    expect(evaluateRestore(walk, NOW)).toEqual({ stale: true, endedAt: START + 5000 });
  });

  test('실행 직후 새 샘플만 최근이어도 잡는다', () => {
    const walk = { ...base, coords: [at(START + 1000), at(NOW + 1000), at(NOW + 3000)] };
    expect(evaluateRestore(walk, NOW + 3500)).toEqual({ stale: true, endedAt: START + 1000 });
  });

  test('중간에 10분 넘는 정지가 있으면 첫 공백에서 끊는다(뒤 샘플은 호출자가 보존)', () => {
    const walk = {
      ...base,
      coords: [at(START + 1000), at(START + 60 * 1000), at(START + 60 * 1000 + 30 * MIN), at(START + 31 * MIN)],
    };
    expect(evaluateRestore(walk, START + 32 * MIN)).toEqual({ stale: true, endedAt: START + 60 * 1000 });
  });

  test('마지막 증거부터 지금까지의 간격도 판정한다', () => {
    const walk = { ...base, coords: [at(START + 1000), at(START + 2000)] };
    expect(evaluateRestore(walk, START + 2000 + STALE_RESTORE_MS)).toEqual({ stale: false });
    expect(evaluateRestore(walk, START + 2000 + STALE_RESTORE_MS + 1)).toEqual({ stale: true, endedAt: START + 2000 });
  });

  test('경계: 간격 정확히 10분은 복원, 10분+1ms는 중단', () => {
    const ok = { ...base, coords: [at(START), at(START + STALE_RESTORE_MS)] };
    const bad = { ...base, coords: [at(START), at(START + STALE_RESTORE_MS + 1)] };
    expect(evaluateRestore(ok, START + STALE_RESTORE_MS)).toEqual({ stale: false });
    expect(evaluateRestore(bad, START + STALE_RESTORE_MS + 1)).toEqual({ stale: true, endedAt: START });
  });

  test('lastAliveAt만 최근이고 샘플은 오래됨 → 복원, 단 startedAt~lastAliveAt 사이 공백이 크면 중단', () => {
    expect(evaluateRestore({ ...base, lastAliveAt: NOW - 1000, startedAt: NOW - 5 * MIN, coords: [] }, NOW)).toEqual({
      stale: false,
    });
    expect(evaluateRestore({ ...base, lastAliveAt: NOW - 1000, coords: [at(START + 1000)] }, NOW)).toEqual({
      stale: true,
      endedAt: START + 1000,
    });
  });

  test('일시정지 구간 안의 긴 간격은 공백이 아니다', () => {
    const walk = {
      ...base,
      pauses: [{ start: START + 60 * 1000, end: START + 60 * 1000 + 2 * HOUR }],
      coords: [at(START + 1000), at(START + 50 * 1000), at(START + 2 * HOUR + 70 * 1000)],
    };
    expect(evaluateRestore(walk, START + 2 * HOUR + 80 * 1000)).toEqual({ stale: false });
  });

  test('일시정지 시작 직전 샘플이 10분 넘게 앞서도 일시정지 시각이 증거라 공백은 그 앞만 센다', () => {
    const walk = { ...base, pauses: [{ start: START + 30 * MIN, end: START + 3 * HOUR }], coords: [at(START + 1000)] };
    // START+1s ~ pause start(START+30min) 29분 59초 → 공백
    expect(evaluateRestore(walk, START + 3 * HOUR + 1000)).toEqual({ stale: true, endedAt: START + 1000 });
  });

  test('restoreStaleWalk 순서: 저장 → 서비스 정리 → 전환, 정리가 확인되지 않으면 cleanup-pending', async () => {
    const log = [];
    const markEnded = async (id, endedAt, opts) => {
      log.push(['mark', id, endedAt, opts.estimated]);
      return { endedAt, created: true };
    };
    const ok = await restoreStaleWalk({
      walk: base,
      endedAt: START + 5,
      markEnded,
      cleanupService: async () => (log.push(['cleanup']), true),
    });
    expect(log).toEqual([['mark', 'w', START + 5, true], ['cleanup']]);
    expect(ok).toMatchObject({ outcome: 'interrupted', walk: { endedAt: START + 5, endedAtEstimated: true } });
    const pending = await restoreStaleWalk({ walk: base, endedAt: START + 5, markEnded, cleanupService: async () => false });
    expect(pending.outcome).toBe('cleanup-pending');
    const warned = [];
    const markFail = await restoreStaleWalk({
      walk: base,
      endedAt: START + 5,
      markEnded: async () => {
        throw new Error('disk');
      },
      cleanupService: async () => true,
      onWarn: (e) => warned.push(e.message),
    });
    expect(markFail.outcome).toBe('interrupted');
    expect(warned).toEqual(['disk']);
  });

  test('"나중에" 뒤 재조회해도 같은 종료 시각·추정 표지·같은 절단이 나온다', async () => {
    await A.startActiveWalk({ id: 'w', startedAt: START }, [at(START + 1000)]);
    await A.appendActiveSamples([at(START + 2000)], 'b1');
    await A.appendActiveSamples([at(NOW + 1000), at(NOW + 3000)], 'b2'); // 실행 뒤 이어 붙은 수집
    const first = await A.getActiveWalk();
    const verdict = evaluateRestore(first, NOW + 3500);
    expect(verdict).toEqual({ stale: true, endedAt: START + 2000 });
    await A.markActiveWalkEnded('w', verdict.endedAt, { estimated: true });
    const again = await A.getActiveWalk(); // 다음 실행의 !running 분기가 읽는 값
    expect(again).toMatchObject({ endedAt: START + 2000, endedAtEstimated: true });
    const { endedAt, estimated } = resolveInterruptedWalk(again);
    expect({ endedAt, estimated }).toEqual({ endedAt: START + 2000, estimated: true });
    const cut = cutWalkAtEnd(again, endedAt, estimated);
    expect(cut.coords.map((c) => c.timestamp)).toEqual([START + 1000, START + 2000]);
    expect(cut.trailingSamples.map((c) => c.timestamp)).toEqual([NOW + 1000, NOW + 3000]);
    // 저장 레코드: 거리·시간은 절단 기준, 뒤 샘플은 trailingSamples로 보존, sqlite record에도 들어간다
    await persist({ walk: cut, endedAt, estimated }, { hasWalk: W.hasWalk, saveWalk: W.saveWalk });
    const [rec] = await W.getWalks();
    expect(rec).toMatchObject({ endedAt: START + 2000, endedAtEstimated: true, elapsedSeconds: 2 });
    expect(rec.coords).toHaveLength(2);
    expect(rec.trailingSamples).toHaveLength(2);
    expect(JSON.parse(require('./helpers/fakeSqlite').state.rows[0].record).trailingSamples).toHaveLength(2);
  });

  test('사용자 종료 시각(추정 아님)은 샘플을 자르지 않고 trailingSamples도 없다', () => {
    const walk = { ...base, endedAt: START + 5000, coords: [at(START + 1000), at(START + 9000)] };
    expect(resolveEndedAt(walk)).toEqual({ endedAt: START + 5000, estimated: false });
    expect(cutWalkAtEnd(walk, START + 5000, false)).toBe(walk);
    expect(buildWalkRecord({ id: 'w', coords: walk.coords, startedAt: START, endedAt: START + 5000 })).not.toHaveProperty(
      'trailingSamples'
    );
  });

  test('markActiveWalkEnded 기본 호출은 추정 표지를 쓰지 않고, 종료 취소(clearActiveWalkEnded)는 표지도 지운다', async () => {
    await A.startActiveWalk({ id: 'w', startedAt: START }, []);
    await A.markActiveWalkEnded('w', START + 10);
    expect((await A.getActiveWalk()).endedAtEstimated).toBeUndefined();
    await A.clearActiveWalkEnded('w');
    await A.markActiveWalkEnded('w', START + 20, { estimated: true });
    expect((await A.getActiveWalk()).endedAtEstimated).toBe(true);
    await A.clearActiveWalkEnded('w');
    const w = await A.getActiveWalk();
    expect(w.endedAt).toBeUndefined();
    expect(w.endedAtEstimated).toBeUndefined();
  });
});
