// 산책 이력 sqlite 연결과 스키마. PRAGMA user_version으로 버전을 관리한다(현재 1).
// 열 구성: id(PK) · startedAt · endedAt · source('navigator'|'tracker') · record(레코드 JSON 원본) · importedAt(가져온 시각, 앱에서 만든 기록은 NULL).
import * as SQLite from 'expo-sqlite';

export const DB_NAME = 'ddooby-walks.db';
export const SCHEMA_VERSION = 1;

const MIGRATIONS = {
  1: `
    CREATE TABLE IF NOT EXISTS walks (
      id TEXT PRIMARY KEY NOT NULL,
      startedAt INTEGER,
      endedAt INTEGER,
      source TEXT NOT NULL,
      record TEXT NOT NULL,
      importedAt INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_walks_startedAt ON walks (startedAt);
  `,
};

let dbPromise = null;

// 이관 완료 게이트: 이관(독점 트랜잭션)과 saveWalk 등이 같은 DB에 동시에 쓰면 expo-sqlite가 'database is locked'로 중단하므로,
// walkStorage의 모든 함수가 이 게이트를 기다린다. 게이트는 모듈 로드 시점부터 닫혀 있다(앱 시작 직후 이관이 호출되기 전의
// 저장·조회도 이관 뒤로 정렬되게). legacyImport.runHistoryMigration이 끝나면(성공·kept·실패 모두) 반드시 연다.
// 이관을 한 번도 호출하지 않는 경로가 영원히 막히지 않도록 대기에는 상한이 있다(GATE_WAIT_MAX_MS, 넘기면 경고 후 진행).
export const GATE_WAIT_MAX_MS = 20000;
const BUSY_TIMEOUT_MS = 5000;

let gate = { open: false, promise: null, resolve: () => {}, timedOut: false };
function closeGate() {
  gate.promise = new Promise((resolve) => {
    gate.resolve = resolve;
  });
  gate.open = false;
  gate.timedOut = false;
}
closeGate();

// 이미 닫혀 있으면(모듈 로드 시) 그 게이트를 그대로 쓴다: 이미 기다리는 호출이 있어도 같은 약속이 풀린다.
export function beginMigrationGate() {
  // 대기 상한을 넘겨 영구히 열린 뒤에는 다시 닫지 않는다(늦게 시작·끝난 이관이 저장을 다시 막지 않게).
  if (gate.open && !gate.timedOut) closeGate();
}

export function endMigrationGate() {
  gate.open = true;
  gate.resolve();
}

// 이관 완료(또는 상한)를 기다린 뒤 DB를 돌려준다(walkStorage 전용).
export async function getReadyDb() {
  if (!gate.open) {
    let timer;
    const timedOut = await Promise.race([
      gate.promise.then(() => false),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(true), GATE_WAIT_MAX_MS);
      }),
    ]);
    clearTimeout(timer);
    if (timedOut) {
      console.warn('[walkDb] migration gate timeout'); // 종류만, 이관은 계속 돈다
      // 영구 개방: 이후 호출은 다시 기다리지 않는다(첫 호출만 20초를 기다린다).
      gate.timedOut = true;
      endMigrationGate();
    }
  }
  return getDb();
}

// 독점 트랜잭션: 별도 연결(txn)에도 busy_timeout을 적용한 뒤 작업을 실행한다.
export function withExclusive(db, task) {
  return db.withExclusiveTransactionAsync(async (txn) => {
    await txn.execAsync(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    return task(txn);
  });
}

async function migrate(db) {
  const row = await db.getFirstAsync('PRAGMA user_version');
  let version = row?.user_version ?? 0;
  if (version > SCHEMA_VERSION) throw new Error(`이력 DB 버전(${version})이 앱보다 높습니다.`);
  while (version < SCHEMA_VERSION) {
    const next = version + 1;
    // 버전 올림까지 한 트랜잭션: 중간에 끊겨도 반쯤 만든 상태로 버전만 오르지 않는다.
    await withExclusive(db, async (txn) => {
      await txn.execAsync(MIGRATIONS[next]);
      await txn.execAsync(`PRAGMA user_version = ${next}`);
    });
    version = next;
  }
}

// 열기 실패 시 다음 호출이 다시 시도하도록 캐시를 비운다.
export function getDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      // 잠금 충돌 시 즉시 실패하지 않고 최대 5초 기다린다. WAL은 쓰지 않는다: 앱 쓰기는 게이트로 이관과 겹치지 않고,
      // 남는 동시 쓰기자가 없으며 읽기 병행 요구도 없어 저널 모드를 바꿀 이유가 없다.
      await db.execAsync(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
      await migrate(db);
      return db;
    })().catch((e) => {
      dbPromise = null;
      throw e;
    });
  }
  return dbPromise;
}

// 시험용: 캐시 초기화.
export function __resetDbForTest() {
  dbPromise = null;
  endMigrationGate(); // 시험 격리: 열린 상태로 시작(이관을 호출하는 시험은 runHistoryMigration이 다시 닫는다)
}
