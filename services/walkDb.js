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
// walkStorage의 모든 함수가 이 게이트를 기다린다. 이관이 시작되지 않았으면 열려 있다. 이관이 실패·kept로 끝나도 반드시 푼다
// (이관 실패가 저장을 막으면 안 된다). legacyImport가 begin/end를 호출한다(순환 import를 피하려고 이 파일에 둔다).
let gate = Promise.resolve();
let openGate = () => {};

export function beginMigrationGate() {
  gate = new Promise((resolve) => {
    openGate = resolve;
  });
}

export function endMigrationGate() {
  openGate();
}

// 이관 완료를 기다린 뒤 DB를 돌려준다(walkStorage 전용).
export async function getReadyDb() {
  await gate;
  return getDb();
}

async function migrate(db) {
  const row = await db.getFirstAsync('PRAGMA user_version');
  let version = row?.user_version ?? 0;
  if (version > SCHEMA_VERSION) throw new Error(`이력 DB 버전(${version})이 앱보다 높습니다.`);
  while (version < SCHEMA_VERSION) {
    const next = version + 1;
    // 버전 올림까지 한 트랜잭션: 중간에 끊겨도 반쯤 만든 상태로 버전만 오르지 않는다.
    await db.withExclusiveTransactionAsync(async (txn) => {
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
      await db.execAsync('PRAGMA busy_timeout = 5000');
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
  gate = Promise.resolve();
  openGate = () => {};
}
