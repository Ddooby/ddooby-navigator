// 이력 이전·가져오기(앱 시작 때 한 번):
//  1) 예전 AsyncStorage '@nav_walks_history' → sqlite (source='navigator'). 건수를 검증한 뒤에만 키를 지운다.
//  2) 문서 폴더 import/tracker-walks.json(Tracker 이력, 원본 JSON 배열) → sqlite (source='tracker'). 성공하면 파일을 지운다.
// 레코드는 변환하지 않고 원본 그대로 넣는다. 같은 id는 다시 넣지 않고(멱등), 내용이 다른 같은 id는 덮어쓰지 않고 건수로만 남긴다.
// 로그·결과에는 건수만 담는다(좌표 없음).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import { getDb, beginMigrationGate, endMigrationGate } from './walkDb';
import {
  SOURCE_NAVIGATOR,
  SOURCE_TRACKER,
  extractRecords,
  planImport,
  toStats,
  verifyPresent,
} from '../domain/historyImport';

export const LEGACY_KEY = '@nav_walks_history';
// 오류는 종류만 남긴다(메시지에 레코드 내용이 섞일 수 있어 결과·로그에 싣지 않는다).
const errorKind = (stage, e) => `${stage}:${e?.name ?? 'Error'}`;

export const TRACKER_IMPORT_PATH = ['import', 'tracker-walks.json'];

async function loadExisting(db) {
  const rows = await db.getAllAsync('SELECT id, record FROM walks');
  const map = new Map();
  for (const r of rows) map.set(r.id, JSON.parse(r.record));
  return map;
}

// 계획대로 한 트랜잭션에 넣는다(중간 실패 시 전부 되돌림).
async function insertPlan(db, plan, source, importedAt) {
  if (plan.toInsert.length === 0) return 0;
  let inserted = 0;
  await db.withExclusiveTransactionAsync(async (txn) => {
    for (const item of plan.toInsert) {
      const res = await txn.runAsync(
        'INSERT OR IGNORE INTO walks (id, startedAt, endedAt, source, record, importedAt) VALUES (?, ?, ?, ?, ?, ?)',
        item.id,
        item.startedAt,
        item.endedAt,
        source,
        JSON.stringify(item.record),
        importedAt
      );
      inserted += res?.changes ?? 0;
    }
  });
  return inserted;
}

// 공통: 레코드 배열을 계획·삽입·검증한다. 반환 { stats, verified }.
export async function importRecords(db, records, source, now = Date.now()) {
  const existing = await loadExisting(db);
  const plan = planImport(records, existing);
  const inserted = await insertPlan(db, plan, source, now);
  // 검증: 넣은 것 + 이미 같은 내용으로 있던 것이 모두 저장소에 있는가(충돌·잘못된 레코드는 대상이 아님).
  const present = await db.getAllAsync('SELECT id FROM walks');
  const expected = plan.toInsert.map((i) => i.id);
  const check = verifyPresent(expected, present.map((r) => r.id));
  const failed = plan.toInsert.length - inserted + check.missing;
  return { stats: toStats(plan, { inserted, failed }), verified: check.ok && inserted === plan.toInsert.length };
}

// 1) AsyncStorage → sqlite. 반환 { status: 'none'|'migrated'|'kept', stats? , error? }
export async function migrateAsyncStorageHistory(storage = AsyncStorage) {
  let raw;
  try {
    raw = await storage.getItem(LEGACY_KEY);
  } catch (e) {
    return { status: 'kept', error: errorKind('read', e) };
  }
  if (raw == null) return { status: 'none' };
  let records;
  try {
    records = extractRecords(JSON.parse(raw));
  } catch {
    records = null;
  }
  if (!records) return { status: 'kept', error: 'parse' }; // 깨진 값은 지우지 않는다
  try {
    const db = await getDb();
    const { stats, verified } = await importRecords(db, records, SOURCE_NAVIGATOR);
    // 잘못된 레코드·충돌이 있으면 지우지 않는다(사람이 확인할 수 있게 남긴다).
    if (!verified || stats.invalid > 0 || stats.conflicts > 0) return { status: 'kept', stats };
    await storage.removeItem(LEGACY_KEY);
    return { status: 'migrated', stats };
  } catch (e) {
    return { status: 'kept', error: errorKind('import', e) };
  }
}

// 2) Tracker 파일 → sqlite. 반환 { status: 'none'|'imported'|'kept', stats?, error? }
// fileOps는 시험용 주입 지점(기본은 expo-file-system).
const defaultFileOps = {
  async read() {
    const file = new File(Paths.document, ...TRACKER_IMPORT_PATH);
    if (!file.exists) return null;
    return file.text();
  },
  async remove() {
    new File(Paths.document, ...TRACKER_IMPORT_PATH).delete();
  },
};

export async function importTrackerFile(fileOps = defaultFileOps) {
  let text;
  try {
    text = await fileOps.read();
  } catch (e) {
    return { status: 'kept', error: errorKind('read', e) };
  }
  if (text == null) return { status: 'none' };
  let records;
  try {
    records = extractRecords(JSON.parse(text));
  } catch {
    records = null;
  }
  if (!records) return { status: 'kept', error: 'parse' }; // 깨진 파일은 지우지 않는다
  try {
    const db = await getDb();
    const { stats, verified } = await importRecords(db, records, SOURCE_TRACKER);
    // 충돌(같은 id·다른 내용)도 파일을 남긴다: 사람이 확인하기 전에 사본을 잃지 않는다(AsyncStorage 이전과 같은 정책).
    if (!verified || stats.invalid > 0 || stats.conflicts > 0) return { status: 'kept', stats };
    await fileOps.remove();
    return { status: 'imported', stats };
  } catch (e) {
    return { status: 'kept', error: errorKind('import', e) };
  }
}

let runPromise = null;
let lastResult = null;

// 앱 시작 때 한 번 호출(여러 번 불려도 한 번만 실행). 항상 resolve한다(실패는 결과에 담긴다).
export function runHistoryMigration() {
  if (!runPromise) {
    beginMigrationGate(); // walkStorage의 저장·조회는 이관이 끝날 때까지(실패·kept 포함) 기다린다
    runPromise = (async () => {
      try {
        const asyncStorage = await migrateAsyncStorageHistory();
        const tracker = await importTrackerFile();
        lastResult = { asyncStorage, tracker };
        console.log('[historyImport]', JSON.stringify(lastResult)); // 건수·충돌 id만, 좌표 없음
        return lastResult;
      } finally {
        endMigrationGate();
      }
    })();
  }
  return runPromise;
}

export const getLastImportResult = () => lastResult;

export function __resetForTest() {
  runPromise = null;
  lastResult = null;
}
