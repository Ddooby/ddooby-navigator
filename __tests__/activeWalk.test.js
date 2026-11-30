jest.mock('@react-native-async-storage/async-storage', () => require('./helpers/fakeAsyncStorage'));

const fake = require('./helpers/fakeAsyncStorage');
const A = require('../services/activeWalk');

const META = '@active_walk';
const meta = () => JSON.parse(fake.store.get(META));
const smp = (t, extra = {}) => ({ latitude: 37, longitude: 127, timestamp: t, accuracy: 5, ...extra });
const sampleKeys = () => [...fake.store.keys()].filter((k) => k.startsWith('@active_walk_samples:'));

// 가짜 위치 서비스: 조회·중단 오류와 실행 상태를 주입한다.
function service({ running = false } = {}) {
  const s = {
    running,
    queryFail: 0, // 앞으로 n번의 조회가 예외
    alwaysQueryFail: false,
    stopThrows: false, // stop이 예외(상태는 바뀌지 않음)
    stopIgnored: false, // stop이 성공처럼 보이지만 계속 실행 중
    startThrows: false,
    stopCalls: 0,
    startCalls: 0,
    queryCalls: 0,
  };
  s.isServiceRunning = async () => {
    s.queryCalls += 1;
    if (s.alwaysQueryFail) throw new Error('query fail');
    if (s.queryFail > 0) {
      s.queryFail -= 1;
      throw new Error('query fail once');
    }
    return s.running;
  };
  s.stopService = async () => {
    s.stopCalls += 1;
    if (s.stopThrows) throw new Error('stop fail');
    if (!s.stopIgnored) s.running = false;
  };
  s.startService = async () => {
    s.startCalls += 1;
    if (s.startThrows) throw new Error('start fail');
    s.running = true;
  };
  return s;
}

beforeEach(() => {
  fake.reset();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('샘플 병합·배치 키', () => {
  test('mergeSamples: timestamp 중복 제거·오름차순·4필드만 남김', () => {
    const out = A.mergeSamples([smp(3), smp(1, { altitude: 9, speed: 2 })], [smp(2), smp(1), null, { latitude: 1 }]);
    expect(out.map((s) => s.timestamp)).toEqual([1, 2, 3]);
    expect(Object.keys(out[0]).sort()).toEqual(['accuracy', 'latitude', 'longitude', 'timestamp']);
  });

  test('같은 첫 timestamp 배치도 배치 id가 다르면 덮어쓰지 않고, getActiveWalk가 중복 없이 병합', async () => {
    await A.startActiveWalk({ id: 'w1', startedAt: 1000 }, [smp(1500)]);
    await A.appendActiveSamples([smp(2000), smp(3000)], 'evA');
    await A.appendActiveSamples([smp(2000), smp(4000)], 'evB'); // 같은 첫 ts
    expect(sampleKeys()).toHaveLength(3); // init + 2 batches
    const walk = await A.getActiveWalk();
    expect(walk.coords.map((s) => s.timestamp)).toEqual([1500, 2000, 3000, 4000]);
  });

  test('startedAt 이전 task 샘플은 버리고 시작 시 첫 샘플(init)은 유지', async () => {
    await A.startActiveWalk({ id: 'w1', startedAt: 1000 }, [smp(900)]);
    await A.appendActiveSamples([smp(500), smp(1100)], 'ev');
    const walk = await A.getActiveWalk();
    expect(walk.coords.map((s) => s.timestamp)).toEqual([900, 1100]);
  });

  test('메타가 없으면 늦게 온 콜백 샘플은 쓰지 않는다', async () => {
    expect(await A.appendActiveSamples([smp(2000)], 'ev')).toBeNull();
    expect(sampleKeys()).toHaveLength(0);
  });

  test('새 산책 시작은 다른 id의 고아 샘플 키를 지운다', async () => {
    await A.startActiveWalk({ id: 'old', startedAt: 1000 });
    await A.appendActiveSamples([smp(2000)], 'ev');
    await A.startActiveWalk({ id: 'new', startedAt: 5000 });
    expect(sampleKeys()).toHaveLength(0);
  });

  test('이전 형식(메타에 coords 배열)도 읽는다', async () => {
    fake.store.set(META, JSON.stringify({ id: 'w0', startedAt: 1000, coords: [smp(1500)] }));
    const walk = await A.getActiveWalk();
    expect(walk.coords).toHaveLength(1);
  });

  test('clearActiveWalk: 메타·샘플 키를 모두 지우고, 다른 산책 메타면 건드리지 않는다', async () => {
    await A.startActiveWalk({ id: 'w1', startedAt: 1000 });
    await A.appendActiveSamples([smp(2000)], 'ev');
    await A.clearActiveWalk('other');
    expect(fake.store.has(META)).toBe(true);
    await A.clearActiveWalk('w1');
    expect(fake.store.has(META)).toBe(false);
    expect(sampleKeys()).toHaveLength(0);
  });

  test('clearActiveWalk: 삭제 오류는 성공으로 취급하지 않고 던진다(재시도 가능)', async () => {
    await A.startActiveWalk({ id: 'w1', startedAt: 1000 });
    fake.hooks.failRemoveFor = (k) => k === META;
    await expect(A.clearActiveWalk('w1')).rejects.toThrow();
    fake.hooks.failRemoveFor = null;
    await A.clearActiveWalk('w1');
    expect(fake.store.has(META)).toBe(false);
  });

  test('cleanupOrphanSamples: 메타 없거나 id가 다른 샘플 키 제거', async () => {
    fake.store.set('@active_walk_samples:ghost:1:ev', '[]');
    await A.cleanupOrphanSamples();
    expect(sampleKeys()).toHaveLength(0);
  });
});

describe('종료 시각·일시정지 메타', () => {
  beforeEach(() => A.startActiveWalk({ id: 'w1', startedAt: 1000 }));

  test('markActiveWalkEnded: 첫 값을 유지하고 다른 id면 null', async () => {
    expect(await A.markActiveWalkEnded('w1', 5000)).toEqual({ endedAt: 5000, created: true });
    expect(await A.markActiveWalkEnded('w1', 9000)).toEqual({ endedAt: 5000, created: false });
    expect(await A.markActiveWalkEnded('x', 9000)).toBeNull();
  });

  test('markActiveWalkPaused: 종료된 산책은 null, 이미 일시정지면 처음 값 유지, 시작 이전 시각은 시작으로', async () => {
    expect(await A.markActiveWalkPaused('w1', 500)).toEqual({ pausedAt: 1000, created: true });
    expect(await A.markActiveWalkPaused('w1', 3000)).toEqual({ pausedAt: 1000, created: false });
    await A.clearActiveWalkPaused('w1', 1000);
    await A.markActiveWalkEnded('w1', 4000);
    expect(await A.markActiveWalkPaused('w1', 3000)).toBeNull();
  });

  test('markActiveWalkResumed: pauses로 옮기고 lastAliveAt을 재개 시각 이상으로 올림', async () => {
    await A.markActiveWalkPaused('w1', 2000);
    const r = await A.markActiveWalkResumed('w1', 7000);
    expect(r.pauses).toEqual([{ start: 2000, end: 7000 }]);
    expect(meta().pausedAt).toBeUndefined();
    expect(meta().lastAliveAt).toBe(7000);
    expect(await A.markActiveWalkResumed('w1', 8000)).toBeNull(); // 일시정지 중이 아님
  });

  test('touchActiveWalkAlive: 일시정지·종료·더 이른 시각은 쓰지 않는다', async () => {
    expect(await A.touchActiveWalkAlive('w1', 2000)).toBe(true);
    expect(await A.touchActiveWalkAlive('w1', 1500)).toBe(false);
    await A.markActiveWalkPaused('w1', 3000);
    expect(await A.touchActiveWalkAlive('w1', 4000)).toBe(false);
    expect(await A.touchActiveWalkAlive('other', 4000)).toBe(false);
  });
});

describe('ensureServiceStopped: 조회 오류를 확정으로 취급하지 않는다', () => {
  test('이미 멈춰 있으면 stop을 부르지 않는다', async () => {
    const s = service({ running: false });
    expect(await A.ensureServiceStopped(s)).toEqual({ status: 'stopped' });
    expect(s.stopCalls).toBe(0);
  });

  test('실행 중이면 멈추고 재조회로 확인', async () => {
    const s = service({ running: true });
    expect((await A.ensureServiceStopped(s)).status).toBe('stopped');
    expect(s.stopCalls).toBe(1);
  });

  test('첫 조회만 실패해도 stop을 시도하고 재조회로 확인', async () => {
    const s = service({ running: true });
    s.queryFail = 1;
    expect((await A.ensureServiceStopped(s)).status).toBe('stopped');
    expect(s.stopCalls).toBe(1);
  });

  test('조회가 계속 실패하면 unknown(중단 시도는 했다)', async () => {
    const s = service({ running: true });
    s.alwaysQueryFail = true;
    expect((await A.ensureServiceStopped(s)).status).toBe('unknown');
    expect(s.stopCalls).toBe(1);
  });

  test('stop이 예외여도 실제로 멈춰 있으면 stopped, 계속 실행 중이면 running', async () => {
    const a = service({ running: true });
    a.stopThrows = false;
    a.stopService = async () => {
      a.running = false;
      throw new Error('threw but stopped');
    };
    expect((await A.ensureServiceStopped(a)).status).toBe('stopped');
    const b = service({ running: true });
    b.stopThrows = true;
    expect((await A.ensureServiceStopped(b)).status).toBe('running');
  });
});

describe('pauseCollection', () => {
  beforeEach(() => A.startActiveWalk({ id: 'w1', startedAt: 1000 }));

  test('정상: 요청 시각 영속화 + 중단 확인', async () => {
    const s = service({ running: true });
    const r = await A.pauseCollection({ walkId: 'w1', at: 5000, ...s });
    expect(r).toEqual({ ok: true, pausedAt: 5000, confirmed: true });
    expect(meta().pausedAt).toBe(5000);
    expect(s.running).toBe(false);
  });

  test('일시정지 시각은 서비스 중단 전에 메타에 쓰인다', async () => {
    const s = service({ running: true });
    let metaAtStop = null;
    const stop = s.stopService;
    s.stopService = async () => {
      metaAtStop = meta().pausedAt;
      return stop();
    };
    await A.pauseCollection({ walkId: 'w1', at: 5000, ...s });
    expect(metaAtStop).toBe(5000);
  });

  test('첫 조회만 실패: stop을 시도해 즉시 확인', async () => {
    const s = service({ running: true });
    s.queryFail = 1;
    const r = await A.pauseCollection({ walkId: 'w1', at: 5000, ...s });
    expect(r).toMatchObject({ ok: true, confirmed: true });
    expect(s.stopCalls).toBe(1);
  });

  test('조회가 계속 실패: 요청은 유지하고 확인 대기(confirmed=false), 회복 후 retryPauseStop이 사용자 입력 없이 확인', async () => {
    const s = service({ running: true });
    s.alwaysQueryFail = true;
    const r = await A.pauseCollection({ walkId: 'w1', at: 5000, ...s });
    expect(r).toEqual({ ok: true, pausedAt: 5000, confirmed: false });
    expect(meta().pausedAt).toBe(5000);
    s.alwaysQueryFail = false;
    s.running = true;
    expect((await A.retryPauseStop({ walkId: 'w1', ...s })).status).toBe('stopped');
    expect(s.running).toBe(false);
    expect(meta().pausedAt).toBe(5000); // 요청 시각 보존
  });

  test('계속 실행 중이 확인되면 stop-failed로 새 일시정지 요청을 되돌린다', async () => {
    const s = service({ running: true });
    s.stopIgnored = true;
    const r = await A.pauseCollection({ walkId: 'w1', at: 5000, ...s });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('stop-failed');
    expect(meta().pausedAt).toBeUndefined();
  });

  test('되돌리는 쓰기까지 실패하면 rollback-failed로 pausedAt이 남았음을 알린다(숨기지 않음)', async () => {
    const s = service({ running: true });
    s.stopIgnored = true;
    fake.hooks.failSetFor = (k, v) => k === META && !('pausedAt' in JSON.parse(v));
    const r = await A.pauseCollection({ walkId: 'w1', at: 5000, ...s });
    expect(r).toMatchObject({ ok: false, reason: 'rollback-failed', pausedAt: 5000 });
    expect(meta().pausedAt).toBe(5000);
    // 회복 후 같은 재시도 루프로 정리 → 종료·저장 시 pauses와 일치
    fake.hooks.failSetFor = null;
    s.stopIgnored = false;
    expect((await A.retryPauseStop({ walkId: 'w1', ...s })).status).toBe('stopped');
  });

  test('이미 일시정지 요청이 있던 산책이 계속 실행 중이면 롤백하지 않고 확인 대기', async () => {
    await A.markActiveWalkPaused('w1', 3000);
    const s = service({ running: true });
    s.stopIgnored = true;
    const r = await A.pauseCollection({ walkId: 'w1', at: 5000, ...s });
    expect(r).toEqual({ ok: true, pausedAt: 3000, confirmed: false });
    expect(meta().pausedAt).toBe(3000);
  });

  test('메타 쓰기 실패 → pause-failed(서비스는 그대로), 종료된 산책·다른 id → invalid', async () => {
    const s = service({ running: true });
    fake.hooks.failSetFor = (k) => k === META;
    expect((await A.pauseCollection({ walkId: 'w1', at: 5000, ...s })).reason).toBe('pause-failed');
    expect(s.running).toBe(true);
    fake.hooks.failSetFor = null;
    expect((await A.pauseCollection({ walkId: 'zzz', at: 5000, ...s })).reason).toBe('invalid');
    await A.markActiveWalkEnded('w1', 6000);
    expect((await A.pauseCollection({ walkId: 'w1', at: 7000, ...s })).reason).toBe('invalid');
  });
});

describe('retryPauseStop id 가드', () => {
  test('다른 산책 id·종료·일시정지 해제는 stale이며 서비스를 건드리지 않는다', async () => {
    await A.startActiveWalk({ id: 'w1', startedAt: 1000 });
    const s = service({ running: true });
    expect((await A.retryPauseStop({ walkId: 'w1', ...s })).status).toBe('stale'); // 일시정지 아님
    await A.markActiveWalkPaused('w1', 3000);
    expect((await A.retryPauseStop({ walkId: 'other', ...s })).status).toBe('stale');
    expect(s.stopCalls).toBe(0);
    await A.markActiveWalkEnded('w1', 4000);
    expect((await A.retryPauseStop({ walkId: 'w1', ...s })).status).toBe('stale');
    await A.clearActiveWalk('w1');
    await A.startActiveWalk({ id: 'w2', startedAt: 9000 });
    expect((await A.retryPauseStop({ walkId: 'w1', ...s })).status).toBe('stale'); // 이전 산책 재시도가 새 산책에 작용하지 않음
    expect(s.stopCalls).toBe(0);
    expect(s.running).toBe(true);
  });

  test('메타 조회 오류는 pending(확정 아님), 계속 실행 중이면 pending', async () => {
    await A.startActiveWalk({ id: 'w1', startedAt: 1000 });
    await A.markActiveWalkPaused('w1', 3000);
    const s = service({ running: true });
    fake.hooks.failGetFor = (k) => k === META;
    expect((await A.retryPauseStop({ walkId: 'w1', ...s })).status).toBe('pending');
    fake.hooks.failGetFor = null;
    s.stopIgnored = true;
    expect((await A.retryPauseStop({ walkId: 'w1', ...s })).status).toBe('pending');
  });

  test('이미 멈춰 있으면 stop 호출 없이 확인', async () => {
    await A.startActiveWalk({ id: 'w1', startedAt: 1000 });
    await A.markActiveWalkPaused('w1', 3000);
    const s = service({ running: false });
    expect((await A.retryPauseStop({ walkId: 'w1', ...s })).status).toBe('stopped');
    expect(s.stopCalls).toBe(0);
  });
});

describe('resumeCollection', () => {
  beforeEach(async () => {
    await A.startActiveWalk({ id: 'w1', startedAt: 1000 });
    await A.markActiveWalkPaused('w1', 2000);
  });

  test('정상: 서비스 시작 후 pauses로 이동', async () => {
    const s = service({ running: false });
    const r = await A.resumeCollection({ walkId: 'w1', at: 9000, ...s });
    expect(r).toEqual({ ok: true, pauses: [{ start: 2000, end: 9000 }] });
    expect(s.running).toBe(true);
  });

  test('일시정지 중이 아니면 서비스를 시작하지 않는다', async () => {
    await A.markActiveWalkResumed('w1', 3000);
    const s = service();
    const r = await A.resumeCollection({ walkId: 'w1', at: 9000, ...s });
    expect(r.reason).toBe('invalid');
    expect(s.startCalls).toBe(0);
  });

  test('서비스 시작 실패: 일시정지 유지, 롤백 중단 결과(stopStatus) 반환', async () => {
    const s = service();
    s.startThrows = true;
    const r = await A.resumeCollection({ walkId: 'w1', at: 9000, ...s });
    expect(r).toMatchObject({ ok: false, reason: 'start-failed', stopStatus: 'stopped' });
    expect(meta().pausedAt).toBe(2000);
  });

  test('메타 갱신 실패 + 롤백 stop 실패 → stopStatus running(호출자는 확인 대기), 회복 후 중단', async () => {
    const s = service();
    s.stopIgnored = true;
    fake.hooks.failSetFor = (k, v) => k === META && !('pausedAt' in JSON.parse(v));
    const r = await A.resumeCollection({ walkId: 'w1', at: 9000, ...s });
    expect(r).toMatchObject({ ok: false, reason: 'resume-failed', stopStatus: 'running' });
    expect(meta().pausedAt).toBe(2000);
    fake.hooks.failSetFor = null;
    s.stopIgnored = false;
    expect((await A.retryPauseStop({ walkId: 'w1', ...s })).status).toBe('stopped');
  });

  test('롤백 중 조회까지 계속 실패하면 stopStatus unknown', async () => {
    const s = service();
    s.startThrows = true;
    s.alwaysQueryFail = true;
    const r = await A.resumeCollection({ walkId: 'w1', at: 9000, ...s });
    expect(r.stopStatus).toBe('unknown');
  });
});

describe('finishCollection', () => {
  beforeEach(() => A.startActiveWalk({ id: 'w1', startedAt: 1000 }, [smp(1500)]));

  test('정상: 종료 시각 선영속화, 서비스 중단, 마지막 샘플까지 읽음', async () => {
    const s = service({ running: true });
    await A.appendActiveSamples([smp(2000)], 'ev');
    const r = await A.finishCollection({ walkId: 'w1', endedAt: 5000, ...s });
    expect(r.ok).toBe(true);
    expect(r.walk.endedAt).toBe(5000);
    expect(r.walk.coords).toHaveLength(2);
    expect(s.running).toBe(false);
  });

  test('재시도 시 처음 종료 시각을 유지', async () => {
    const s = service({ running: true });
    await A.finishCollection({ walkId: 'w1', endedAt: 5000, ...s });
    const r = await A.finishCollection({ walkId: 'w1', endedAt: 9000, ...s });
    expect(r.walk.endedAt).toBe(5000);
  });

  test('계속 실행 중이 확인되면 stop-failed이고 이번에 쓴 종료 시각만 지운다', async () => {
    const s = service({ running: true });
    s.stopThrows = true; // 실제 stopAndVerify는 멈추지 못하면 throw한다
    const r = await A.finishCollection({ walkId: 'w1', endedAt: 5000, ...s });
    expect(r).toMatchObject({ ok: false, reason: 'stop-failed' });
    expect(meta().endedAt).toBeUndefined();
  });

  test('조회 오류는 "멈춤"으로도 "실행 중"으로도 단정하지 않는다: stop-unconfirmed, 종료 시각 보존', async () => {
    const s = service({ running: true });
    s.alwaysQueryFail = true;
    const r = await A.finishCollection({ walkId: 'w1', endedAt: 5000, ...s });
    expect(r.reason).toBe('stop-unconfirmed');
    expect(meta().endedAt).toBe(5000);
  });

  test('stop이 예외여도 서비스가 멈춰 있으면 읽기로 진행', async () => {
    const s = service({ running: true });
    s.stopService = async () => {
      s.running = false;
      throw new Error('threw but stopped');
    };
    expect((await A.finishCollection({ walkId: 'w1', endedAt: 5000, ...s })).ok).toBe(true);
  });

  test('종료 시각 쓰기 실패: 서비스를 건드리지 않고 stop-failed', async () => {
    const s = service({ running: true });
    fake.hooks.failSetFor = (k) => k === META;
    const r = await A.finishCollection({ walkId: 'w1', endedAt: 5000, ...s });
    expect(r.reason).toBe('stop-failed');
    expect(s.stopCalls).toBe(0);
  });

  test('일시정지 중 종료(서비스 꺼짐): pausedAt이 읽힌 산책에 남아 있어 저장 시 종료 시각까지 일시정지로 닫힌다', async () => {
    await A.markActiveWalkPaused('w1', 3000);
    const s = service({ running: false });
    const r = await A.finishCollection({ walkId: 'w1', endedAt: 8000, ...s });
    expect(r.walk).toMatchObject({ pausedAt: 3000, endedAt: 8000 });
    expect(s.stopCalls).toBe(0);
  });
});

describe('하트비트', () => {
  const probes = (over = {}) => ({
    isServiceRunning: async () => true,
    hasPermission: async () => true,
    ...over,
  });
  beforeEach(() => A.startActiveWalk({ id: 'w1', startedAt: 1000 }));

  test('서비스·권한이 확인되면 lastAliveAt 기록', async () => {
    const r = await A.heartbeatStep({ walkId: 'w1', ...probes(), cleanupService: async () => {}, now: () => 4000 });
    expect(r.status).toBe('alive');
    expect(meta().lastAliveAt).toBe(4000);
  });

  test('조회 예외는 unknown: 기록·중단·전환 없음(수집 지속이 기본)', async () => {
    const cleanup = jest.fn();
    const r = await A.heartbeatStep({ walkId: 'w1', ...probes({ isServiceRunning: async () => { throw new Error('x'); } }), cleanupService: cleanup, now: () => 4000 });
    expect(r.status).toBe('unknown');
    expect(meta().lastAliveAt).toBeUndefined();
    expect(cleanup).not.toHaveBeenCalled();
    const p = await A.heartbeatStep({ walkId: 'w1', ...probes({ hasPermission: async () => { throw new Error('x'); } }), cleanupService: cleanup });
    expect(p.status).toBe('unknown');
  });

  test('서비스 중단이 확인되면 lost: 정리하고 임시 기록을 읽어 돌려주며 lastAliveAt은 쓰지 않는다', async () => {
    const cleanup = jest.fn(async () => {});
    const onLost = jest.fn();
    const r = await A.heartbeatStep({ walkId: 'w1', ...probes({ isServiceRunning: async () => false }), cleanupService: cleanup, onLostDetected: onLost, now: () => 4000 });
    expect(r.status).toBe('lost');
    expect(r.walk.id).toBe('w1');
    expect(onLost).toHaveBeenCalledWith('w1');
    expect(meta().lastAliveAt).toBeUndefined();
  });

  test('권한 없음(granted 아님)도 lost', async () => {
    const r = await A.heartbeatStep({ walkId: 'w1', ...probes({ hasPermission: async () => false }), cleanupService: async () => {} });
    expect(r.status).toBe('lost');
  });

  test('lost 후 읽기 실패는 lost-pending, 재시도는 같은 id에만 작용하고 다른 산책이면 lost-stale(정리 없음)', async () => {
    const cleanup = jest.fn(async () => {});
    fake.hooks.failGetFor = (k) => k === META;
    const pending = await A.heartbeatStep({ walkId: 'w1', ...probes({ isServiceRunning: async () => false }), cleanupService: cleanup });
    expect(pending.status).toBe('lost-pending');
    fake.hooks.failGetFor = null;
    await A.clearActiveWalk('w1');
    await A.startActiveWalk({ id: 'w2', startedAt: 9000 });
    cleanup.mockClear();
    const stale = await A.heartbeatStep({ lostPending: true, lostWalkId: 'w1', walkId: 'w1', ...probes(), cleanupService: cleanup });
    expect(stale.status).toBe('lost-stale');
    expect(cleanup).not.toHaveBeenCalled();
  });

  test('일시정지 중에는 서비스·권한을 조회하지 않고 lost로 판정하지 않는다', async () => {
    const isServiceRunning = jest.fn(async () => false);
    const r = await A.heartbeatStep({ walkId: 'w1', paused: true, isServiceRunning, hasPermission: async () => true, cleanupService: async () => {} });
    expect(r.status).toBe('paused');
    expect(isServiceRunning).not.toHaveBeenCalled();
  });
});
