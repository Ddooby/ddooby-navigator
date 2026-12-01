// 산책 이력 저장소(expo-sqlite). 공개 API(saveWalk/getWalks/deleteWalk/hasWalk)는 AsyncStorage 시절과 같다.
// 모든 함수는 이관(legacyImport)이 끝난 뒤 실행된다(walkDb 게이트). 이관이 실패해도 게이트는 풀린다.
// 읽기-수정-쓰기를 하지 않는다: 저장은 INSERT OR IGNORE 한 문장, 삭제도 한 문장이라 동시 호출이 서로의 기록을 덮어쓰지 않는다.
import { getReadyDb as getDb } from './walkDb';
import { SOURCE_NAVIGATOR, recordMeta } from '../domain/historyImport';

// 같은 id가 이미 있으면 저장하지 않는다(무시). 반환값 없음(기존과 동일).
// 레코드의 trailingSamples(추정 종료 뒤 보존 샘플)는 그대로 저장하되, 소비자는 경로·거리·통계에 coords만 쓴다.
export async function saveWalk(walk) {
  const meta = recordMeta(walk);
  if (!meta) throw new Error('저장할 산책에 id가 없습니다.');
  const db = await getDb();
  await db.runAsync(
    'INSERT OR IGNORE INTO walks (id, startedAt, endedAt, source, record, importedAt) VALUES (?, ?, ?, ?, ?, ?)',
    meta.id,
    meta.startedAt,
    meta.endedAt,
    SOURCE_NAVIGATOR,
    JSON.stringify(walk),
    null
  );
}

// 최신순(시작 시각 내림차순, 같으면 나중에 넣은 것 먼저).
export async function getWalks() {
  const db = await getDb();
  const rows = await db.getAllAsync('SELECT record FROM walks ORDER BY startedAt DESC, rowid DESC');
  return rows.map((r) => JSON.parse(r.record));
}

export async function deleteWalk(id) {
  const db = await getDb();
  await db.runAsync('DELETE FROM walks WHERE id = ?', String(id));
}

// 같은 id의 산책이 이미 이력에 있는지 (중복 저장 방지용)
export async function hasWalk(id) {
  const db = await getDb();
  const row = await db.getFirstAsync('SELECT 1 AS found FROM walks WHERE id = ?', String(id));
  return row != null;
}
