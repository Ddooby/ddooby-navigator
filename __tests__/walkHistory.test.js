jest.mock('@react-native-async-storage/async-storage', () => require('./helpers/fakeAsyncStorage'));
jest.mock('expo-sqlite', () => require('./helpers/fakeSqlite'));
// File 대역: 생성 인자를 기록하고 exists/text()/delete()를 호출 기록과 함께 흉내 낸다(defaultFileOps 어댑터 시험용).
jest.mock('expo-file-system', () => {
  const fs = { exists: false, content: '', calls: [], uris: [] };
  class File {
    constructor(...parts) {
      fs.uris.push(parts);
    }
    get exists() {
      fs.calls.push('exists');
      return fs.exists;
    }
    async text() {
      fs.calls.push('text');
      return fs.content;
    }
    delete() {
      fs.calls.push('delete');
      fs.exists = false;
    }
  }
  return { File, Paths: { document: 'file:///doc' }, __fs: fs };
});

const asyncFake = require('./helpers/fakeAsyncStorage');
const sq = require('./helpers/fakeSqlite');
const W = require('../services/walkStorage');
const { __resetDbForTest, SCHEMA_VERSION } = require('../services/walkDb');
const L = require('../services/legacyImport');
const H = require('../domain/historyImport');

// 합성 데이터만 사용한다(실제 좌표 아님).
const rec = (id, startedAt, extra = {}) => ({
  id,
  date: new Date(startedAt).toISOString(),
  coords: [{ latitude: 1, longitude: 2, timestamp: startedAt, accuracy: 5 }],
  startedAt,
  endedAt: startedAt + 60000,
  calcVersion: 2,
  ...extra,
});
// CALC_VERSION 1 이하(구 형식): startedAt/endedAt 없이 date·distance·duration만 있다.
const oldRec = (id, iso) => ({ id, date: iso, coords: [], distance: 10, duration: 5 });

const fileOps = (text, removed = []) => ({
  read: async () => text,
  remove: async () => {
    removed.push(true);
  },
});

beforeEach(() => {
  asyncFake.reset();
  sq.reset();
  __resetDbForTest();
  L.__resetForTest();
});

describe('저장소(sqlite)', () => {
  test('스키마 버전은 user_version으로 관리, 다시 열어도 한 번만 만든다', async () => {
    await W.getWalks();
    expect(sq.state.version).toBe(SCHEMA_VERSION);
    expect(sq.state.tableCreated).toBe(true);
    __resetDbForTest();
    await W.getWalks();
    expect(sq.state.version).toBe(SCHEMA_VERSION);
  });

  test('앱보다 높은 버전이면 열기를 거부한다', async () => {
    sq.state.version = SCHEMA_VERSION + 1;
    await expect(W.getWalks()).rejects.toThrow();
  });

  test('저장·조회·삭제·중복 방지·최신순', async () => {
    await W.saveWalk(rec('a', 1000));
    await W.saveWalk(rec('c', 3000));
    await W.saveWalk(rec('b', 2000));
    await W.saveWalk(rec('a', 1000, { distance: 999 })); // 같은 id는 저장하지 않는다
    expect((await W.getWalks()).map((w) => w.id)).toEqual(['c', 'b', 'a']);
    expect((await W.getWalks()).find((w) => w.id === 'a').distance).toBeUndefined();
    expect(await W.hasWalk('b')).toBe(true);
    expect(await W.hasWalk('zz')).toBe(false);
    await W.deleteWalk('b');
    expect((await W.getWalks()).map((w) => w.id)).toEqual(['c', 'a']);
    expect(sq.state.rows.every((r) => r.source === 'navigator' && r.importedAt === null)).toBe(true);
  });

  test('동시 저장이 서로를 덮어쓰지 않는다(읽기-수정-쓰기 없음)', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => W.saveWalk(rec(`w${i}`, 1000 + i))));
    expect(await W.getWalks()).toHaveLength(20);
  });

  test('id 없는 산책은 저장 거부', async () => {
    await expect(W.saveWalk({ coords: [] })).rejects.toThrow();
  });
});

describe('판정(순수 함수)', () => {
  test('extractRecords 허용 형태', () => {
    const list = [rec('a', 1)];
    expect(H.extractRecords(list)).toBe(list);
    expect(H.extractRecords({ walks: list })).toBe(list);
    expect(H.extractRecords({ '@walks_history': list })).toBe(list);
    expect(H.extractRecords({ '@walks_history': JSON.stringify(list) })).toEqual(list);
    expect(H.extractRecords({ '@walks_history': '{bad' })).toBeNull();
    expect(H.extractRecords('x')).toBeNull();
    expect(H.extractRecords(null)).toBeNull();
  });

  test('recordMeta: 구 형식은 date(종료 시각)에서 duration을 빼 시작 시각을 만든다, id 없으면 null', () => {
    expect(H.recordMeta(oldRec('o', '2026-11-01T00:00:00.000Z'))).toEqual({
      id: 'o',
      startedAt: Date.parse('2026-11-01T00:00:00.000Z') - 5000, // oldRec의 duration=5초
      endedAt: null,
    });
    expect(H.recordMeta({ id: 'n', date: '2026-11-01T00:00:00.000Z' }).startedAt).toBe(Date.parse('2026-11-01T00:00:00.000Z'));
    expect(H.recordMeta({ date: 'x' })).toBeNull();
    expect(H.recordMeta({ id: 7 })).toMatchObject({ id: '7' });
  });

  test('planImport: 신규·같은 내용 중복·내용 다른 겹침·잘못된 레코드·입력 안 중복', () => {
    const existing = new Map([['a', rec('a', 1)], ['x', rec('x', 5)]]);
    const plan = H.planImport(
      [rec('a', 1), rec('x', 5, { distance: 1 }), rec('n', 2), rec('n', 2), { nope: 1 }, null],
      existing
    );
    expect(plan.toInsert.map((i) => i.id)).toEqual(['n']);
    expect(plan).toMatchObject({ read: 6, duplicates: 2, conflicts: 1, invalid: 2 });
  });

  test('verifyPresent', () => {
    expect(H.verifyPresent(['a', 'b'], ['a', 'b', 'c'])).toEqual({ ok: true, missing: 0 });
    expect(H.verifyPresent(['a', 'b'], ['a'])).toEqual({ ok: false, missing: 1 });
  });
});

describe('AsyncStorage → sqlite 이전', () => {
  const seed = (list) => asyncFake.store.set(L.LEGACY_KEY, JSON.stringify(list));

  test('정상: 넣고 검증한 뒤 키를 지운다', async () => {
    seed([rec('b', 2000), rec('a', 1000)]);
    const r = await L.migrateAsyncStorageHistory();
    expect(r.status).toBe('migrated');
    expect(r.stats).toMatchObject({ read: 2, inserted: 2, failed: 0 });
    expect(asyncFake.store.has(L.LEGACY_KEY)).toBe(false);
    expect((await W.getWalks()).map((w) => w.id)).toEqual(['b', 'a']);
    expect(sq.state.rows.every((x) => x.source === 'navigator')).toBe(true);
  });

  test('부분 실패(트랜잭션 되돌림) 뒤 키를 남기고, 재시도하면 성공', async () => {
    seed([rec('a', 1000), rec('b', 2000), rec('c', 3000)]);
    let n = 0;
    sq.hooks.failRun = (sql) => sql.startsWith('INSERT') && ++n === 2;
    const first = await L.migrateAsyncStorageHistory();
    expect(first.status).toBe('kept');
    expect(asyncFake.store.has(L.LEGACY_KEY)).toBe(true);
    expect(sq.state.rows).toHaveLength(0); // 되돌림
    sq.hooks.failRun = null;
    const second = await L.migrateAsyncStorageHistory();
    expect(second.status).toBe('migrated');
    expect(sq.state.rows).toHaveLength(3);
    expect(asyncFake.store.has(L.LEGACY_KEY)).toBe(false);
  });

  test('이미 이전된 상태(키 없음)는 아무것도 안 한다, 키가 남아 있어도 중복 없이 멱등', async () => {
    expect((await L.migrateAsyncStorageHistory()).status).toBe('none');
    seed([rec('a', 1000)]);
    await L.migrateAsyncStorageHistory();
    seed([rec('a', 1000), rec('b', 2000)]); // 다시 남은 것처럼
    const r = await L.migrateAsyncStorageHistory();
    expect(r.stats).toMatchObject({ inserted: 1, duplicates: 1 });
    expect(sq.state.rows).toHaveLength(2);
  });

  test('깨진 JSON·내용이 다른 id 겹침·잘못된 레코드는 키를 지우지 않는다', async () => {
    asyncFake.store.set(L.LEGACY_KEY, '{bad');
    expect((await L.migrateAsyncStorageHistory()).status).toBe('kept');
    expect(asyncFake.store.has(L.LEGACY_KEY)).toBe(true);
    await W.saveWalk(rec('a', 1000));
    seed([rec('a', 1000, { distance: 5 })]);
    expect((await L.migrateAsyncStorageHistory()).status).toBe('kept');
    seed([{ nope: 1 }]);
    expect((await L.migrateAsyncStorageHistory()).status).toBe('kept');
  });

  test('키 삭제 실패는 다음 실행에서 멱등하게 다시 정리된다', async () => {
    seed([rec('a', 1000)]);
    asyncFake.hooks.failRemoveFor = () => true;
    expect((await L.migrateAsyncStorageHistory()).status).toBe('kept');
    asyncFake.hooks.failRemoveFor = null;
    expect((await L.migrateAsyncStorageHistory()).status).toBe('migrated');
    expect(sq.state.rows).toHaveLength(1);
  });
});

describe('Tracker 파일 가져오기', () => {
  const tracker36 = () => [
    ...Array.from({ length: 30 }, (_, i) => rec(`t${i}`, 1_000_000 + i * 1000)),
    ...Array.from({ length: 6 }, (_, i) => oldRec(`old${i}`, `2026-10-0${i + 1}T00:00:00.000Z`)),
  ];

  test('정상 36건(CALC_VERSION 1 이하 포함): 원본 그대로 source=tracker, 파일 삭제', async () => {
    const removed = [];
    const list = tracker36();
    const r = await L.importTrackerFile(fileOps(JSON.stringify(list), removed));
    expect(r.status).toBe('imported');
    expect(r.stats).toMatchObject({ read: 36, inserted: 36, skipped: 0, failed: 0, invalid: 0 });
    expect(removed).toHaveLength(1);
    expect(sq.state.rows).toHaveLength(36);
    expect(sq.state.rows.every((x) => x.source === 'tracker' && typeof x.importedAt === 'number')).toBe(true);
    const stored = (await W.getWalks()).find((w) => w.id === 'old0');
    expect(stored).toEqual(list.find((w) => w.id === 'old0')); // 변환 없음
  });

  test('다시 가져와도 중복 없음(멱등), 파일은 다시 지운다', async () => {
    const text = JSON.stringify(tracker36());
    await L.importTrackerFile(fileOps(text));
    const removed = [];
    const r = await L.importTrackerFile(fileOps(text, removed));
    expect(r.stats).toMatchObject({ inserted: 0, duplicates: 36, skipped: 36 });
    expect(sq.state.rows).toHaveLength(36);
    expect(removed).toHaveLength(1);
  });

  test('id가 Navigator 기록과 겹치고 내용이 다르면 덮어쓰지 않고 건수만 남긴다', async () => {
    await W.saveWalk(rec('t0', 1_000_000, { distance: 123 }));
    const removed = [];
    const r = await L.importTrackerFile(fileOps(JSON.stringify(tracker36()), removed));
    expect(r.stats).toMatchObject({ inserted: 35, conflicts: 1, skipped: 1, conflictIds: ['t0'] });
    expect(r.status).toBe('kept'); // 충돌이 있으면 사람이 확인하기 전에 가져오기 사본을 지우지 않는다
    expect(removed).toHaveLength(0);
    const kept = (await W.getWalks()).find((w) => w.id === 't0');
    expect(kept.distance).toBe(123);
    expect(sq.state.rows.find((x) => x.id === 't0').source).toBe('navigator');
  });

  test('{@walks_history: 문자열} 형태도 읽는다', async () => {
    const text = JSON.stringify({ '@walks_history': JSON.stringify([rec('a', 1000)]) });
    expect((await L.importTrackerFile(fileOps(text))).stats.inserted).toBe(1);
  });

  test('파일 없음 → none, 빈 배열 → 지움, 깨진 JSON → 남김', async () => {
    expect((await L.importTrackerFile(fileOps(null))).status).toBe('none');
    const removed = [];
    expect((await L.importTrackerFile(fileOps('[]', removed))).status).toBe('imported');
    expect(removed).toHaveLength(1);
    const kept = [];
    expect((await L.importTrackerFile(fileOps('{bad', kept))).status).toBe('kept');
    expect(kept).toHaveLength(0);
  });

  test('잘못된 레코드가 있거나 읽기/삽입이 실패하면 파일을 남긴다', async () => {
    const removed = [];
    const r = await L.importTrackerFile(fileOps(JSON.stringify([rec('a', 1), { nope: 1 }]), removed));
    expect(r).toMatchObject({ status: 'kept', stats: { inserted: 1, invalid: 1 } });
    expect(removed).toHaveLength(0);
    const readFail = await L.importTrackerFile({ read: async () => { throw new Error('io'); }, remove: async () => {} });
    expect(readFail.status).toBe('kept');
    sq.reset();
    sq.hooks.failRun = (sql) => sql.startsWith('INSERT');
    const insFail = await L.importTrackerFile(fileOps(JSON.stringify([rec('z', 1)]), removed));
    expect(insFail.status).toBe('kept');
    expect(removed).toHaveLength(0);
  });
});

describe('시작 때 실행', () => {
  test('runHistoryMigration은 한 번만 실행하고 결과에 좌표가 없다', async () => {
    asyncFake.store.set(L.LEGACY_KEY, JSON.stringify([rec('a', 1000)]));
    const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const [r1, r2] = await Promise.all([L.runHistoryMigration(), L.runHistoryMigration()]);
    expect(r1).toBe(r2);
    expect(r1.asyncStorage.status).toBe('migrated');
    expect(JSON.stringify(spy.mock.calls)).not.toMatch(/latitude|longitude|coords/);
    expect(L.getLastImportResult()).toBe(r1);
    spy.mockRestore();
  });
});

describe('이관 게이트·잠금(NAV-05 후속 5b)', () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  test('대역: 독점 트랜잭션 중 메인 연결의 쓰기는 database is locked로 거부된다', async () => {
    const db = await require('../services/walkDb').getDb();
    let release;
    const hold = new Promise((r) => (release = r));
    const txn = db.withExclusiveTransactionAsync(async () => {
      await hold;
    });
    await expect(db.runAsync('DELETE FROM walks WHERE id = ?', 'x')).rejects.toThrow('database is locked');
    release();
    await txn;
    await expect(db.runAsync('DELETE FROM walks WHERE id = ?', 'x')).resolves.toBeDefined();
  });

  test('이관 중 saveWalk는 이관이 끝난 뒤에 실행되고 잠금 오류 없이 저장된다', async () => {
    asyncFake.store.set(L.LEGACY_KEY, JSON.stringify([rec('a', 1000), rec('b', 2000), rec('c', 3000)]));
    sq.hooks.beforeRun = () => sleep(15); // 이관 삽입을 느리게
    const migration = L.runHistoryMigration();
    const save = W.saveWalk(rec('new', 9000)); // 이관이 진행되는 동안 호출
    const has = W.hasWalk('a'); // 게이트 때문에 이관 뒤에 평가된다
    await Promise.all([migration, save]);
    expect(await has).toBe(true);
    expect(sq.state.rows.map((r) => r.id)).toEqual(['a', 'b', 'c', 'new']); // 저장이 이관 뒤로 정렬
    expect((await W.getWalks()).map((w) => w.id)).toEqual(['new', 'c', 'b', 'a']);
  });

  test('이관이 실패(kept)해도 게이트는 풀려 저장이 막히지 않는다', async () => {
    asyncFake.store.set(L.LEGACY_KEY, JSON.stringify([rec('a', 1000)]));
    sq.hooks.failRun = (sql) => sql.startsWith('INSERT') && sq.state.rows.length === 0 && !sq.state.failedOnce && (sq.state.failedOnce = true);
    const migration = L.runHistoryMigration();
    const save = W.saveWalk(rec('new', 9000));
    const r = await migration;
    await save;
    expect(r.asyncStorage.status).toBe('kept');
    expect(sq.state.rows.map((x) => x.id)).toEqual(['new']);
  });

  test('DB를 열 때 busy_timeout을 설정한다', async () => {
    const calls = [];
    const orig = sq.openDatabaseAsync;
    const SQLite = require('expo-sqlite');
    const spy = jest.spyOn(SQLite, 'openDatabaseAsync').mockImplementation(async () => {
      const api = await orig();
      const exec = api.execAsync;
      api.execAsync = async (src) => {
        calls.push(src);
        return exec(src);
      };
      return api;
    });
    await W.getWalks();
    expect(calls[0]).toBe('PRAGMA busy_timeout = 5000');
    spy.mockRestore();
  });
});

describe('기본 파일 어댑터(expo-file-system File)', () => {
  const fs = require('expo-file-system').__fs;
  beforeEach(() => {
    fs.exists = false;
    fs.content = '';
    fs.calls.length = 0;
    fs.uris.length = 0;
  });

  test('파일이 없으면 exists만 확인하고 none', async () => {
    expect((await L.importTrackerFile()).status).toBe('none');
    expect(fs.calls).toEqual(['exists']);
    expect(fs.uris[0]).toEqual(['file:///doc', 'import', 'tracker-walks.json']);
  });

  test('있으면 text()로 읽고 성공 뒤 delete()를 호출한다', async () => {
    fs.exists = true;
    fs.content = JSON.stringify([rec('a', 1000)]);
    const r = await L.importTrackerFile();
    expect(r.status).toBe('imported');
    expect(fs.calls).toEqual(['exists', 'text', 'delete']);
  });

  test('깨진 파일이면 delete()를 호출하지 않는다', async () => {
    fs.exists = true;
    fs.content = '{bad';
    expect((await L.importTrackerFile()).status).toBe('kept');
    expect(fs.calls).not.toContain('delete');
  });
});

describe('오류 정규화', () => {
  test('삽입 오류 메시지는 결과에 실리지 않고 종류만 남는다', async () => {
    sq.hooks.failRun = (sql) => sql.startsWith('INSERT');
    const r = await L.importTrackerFile(fileOps(JSON.stringify([rec('z', 1)])));
    expect(r.error).toBe('import:Error');
    expect(JSON.stringify(r)).not.toMatch(/fake sqlite/);
  });
});

describe('이관 게이트: 모듈 로드부터 닫힘·대기 상한(NAV-05 후속 5c)', () => {
  const freshStorage = () => {
    let mods;
    jest.isolateModules(() => {
      mods = { db: require('../services/walkDb'), W: require('../services/walkStorage'), L: require('../services/legacyImport') };
    });
    return mods;
  };
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('게이트는 모듈 로드 시점부터 닫혀 있고, 이관이 끝나면(runHistoryMigration) 풀린다', async () => {
    const { W: FW, L: FL } = freshStorage();
    let done = false;
    const save = FW.saveWalk(rec('early', 1000)).then(() => (done = true)); // 이관 호출 전의 저장
    await jest.advanceTimersByTimeAsync(5000);
    expect(done).toBe(false); // 아직 대기 중
    await FL.runHistoryMigration(); // 이관 끝 → 게이트 열림
    await save;
    expect(done).toBe(true);
    expect(sq.state.rows.map((r) => r.id)).toEqual(['early']);
  });

  test('이관을 호출하지 않아도 상한(20초)을 넘기면 경고 후 저장이 진행된다', async () => {
    const { db, W: FW } = freshStorage();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    let done = false;
    const save = FW.saveWalk(rec('late', 1000)).then(() => (done = true));
    await jest.advanceTimersByTimeAsync(db.GATE_WAIT_MAX_MS - 1);
    expect(done).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await save;
    expect(done).toBe(true);
    expect(warn).toHaveBeenCalledWith('[walkDb] migration gate timeout');
    expect(sq.state.rows.map((r) => r.id)).toEqual(['late']);
    warn.mockRestore();
  });

  test('상한을 넘기면 게이트가 영구히 열려 두 번째 호출은 기다리지 않고, 늦게 끝난 이관도 다시 닫지 않는다', async () => {
    const { db, W: FW, L: FL } = freshStorage();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const first = FW.saveWalk(rec('one', 1000));
    await jest.advanceTimersByTimeAsync(db.GATE_WAIT_MAX_MS);
    await first;
    // 두 번째 호출: 타이머를 전혀 진행하지 않아도 바로 끝난다
    await FW.saveWalk(rec('two', 2000));
    expect(await FW.hasWalk('two')).toBe(true);
    // 늦게 시작·끝난 이관이 게이트를 다시 닫지 않는다
    asyncFake.store.set(FL.LEGACY_KEY, JSON.stringify([rec('old', 500)]));
    const migration = FL.runHistoryMigration();
    await FW.saveWalk(rec('three', 3000)); // 이관이 도는 중에도 기다리지 않는다(타이머 진행 없음)
    await migration;
    await FW.saveWalk(rec('four', 4000));
    expect((await FW.getWalks()).map((w) => w.id).sort()).toEqual(['four', 'old', 'one', 'three', 'two']);
    console.warn.mockRestore();
  });

  test('상한 상수는 20초 한 곳', () => {
    expect(freshStorage().db.GATE_WAIT_MAX_MS).toBe(20000);
  });

  test('이관이 정상일 때 순서는 그대로(이관 → 저장)', async () => {
    const { W: FW, L: FL } = freshStorage();
    asyncFake.store.set(FL.LEGACY_KEY, JSON.stringify([rec('a', 1000), rec('b', 2000)]));
    sq.hooks.beforeRun = () => new Promise((r) => setTimeout(r, 15));
    const migration = FL.runHistoryMigration();
    const save = FW.saveWalk(rec('new', 9000));
    await jest.advanceTimersByTimeAsync(100);
    await Promise.all([migration, save]);
    expect(sq.state.rows.map((r) => r.id)).toEqual(['a', 'b', 'new']);
  });

  test('독점 트랜잭션 연결(txn)에도 busy_timeout을 먼저 적용한다', async () => {
    const { db } = freshStorage();
    const seen = [];
    const fakeDb = {
      withExclusiveTransactionAsync: async (task) => task({ execAsync: async (src) => seen.push(src) }),
    };
    await db.withExclusive(fakeDb, async (txn) => {
      await txn.execAsync('WORK');
    });
    expect(seen).toEqual(['PRAGMA busy_timeout = 5000', 'WORK']);
  });
});
