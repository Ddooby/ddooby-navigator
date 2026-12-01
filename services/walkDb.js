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
}
