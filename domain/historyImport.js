// 이력 이전·가져오기 판정(순수 함수). sqlite·파일·AsyncStorage와 무관하게 "무엇을 넣고 무엇을 건너뛰는가"만 정한다.
// 레코드는 변환하지 않는다(원본 그대로 저장). 필드가 없는 구 형식(CALC_VERSION 1 이하)도 id만 있으면 받는다.
// 좌표·주소는 결과 객체에 담지 않는다(건수와 id만).

export const SOURCE_NAVIGATOR = 'navigator';
export const SOURCE_TRACKER = 'tracker';

// 파싱된 JSON → 레코드 배열 | null. 허용 형태: 배열, { walks: [...] },
// { "@walks_history": 배열 | JSON 문자열 }(Tracker AsyncStorage 값을 그대로 꺼낸 경우).
export function extractRecords(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object') {
    if (Array.isArray(parsed.walks)) return parsed.walks;
    const v = parsed['@walks_history'];
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') {
      try {
        const inner = JSON.parse(v);
        if (Array.isArray(inner)) return inner;
      } catch {
        return null;
      }
    }
  }
  return null;
}

// 목록 정렬·조회용 열 값. id가 없으면 null(잘못된 레코드). 시작 시각은 startedAt, 없으면 date에서 구한다.
// 주의: 이 프로젝트에서 date(ISO)는 **종료 시각**이다(buildWalkRecord: new Date(endedAt)). 그래서 구 형식은
// date − duration(초)으로 시작 시각을 보정하고, duration이 없으면 date를 그대로 쓴다. 그것도 없으면 null.
export function recordMeta(rec) {
  if (!rec || typeof rec !== 'object') return null;
  const id = typeof rec.id === 'string' && rec.id !== '' ? rec.id : typeof rec.id === 'number' ? String(rec.id) : null;
  if (id === null) return null;
  const parsedDate = typeof rec.date === 'string' ? Date.parse(rec.date) : NaN;
  const durationMs = typeof rec.duration === 'number' && rec.duration > 0 ? rec.duration * 1000 : 0;
  const startedAt =
    typeof rec.startedAt === 'number' ? rec.startedAt : Number.isNaN(parsedDate) ? null : parsedDate - durationMs;
  const endedAt = typeof rec.endedAt === 'number' ? rec.endedAt : null;
  return { id, startedAt, endedAt };
}

export function sameRecord(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameRecord(a[k], b[k]));
}

// records: 가져올 원본 레코드, existing: Map(id → 이미 저장된 레코드 객체).
// 반환: { read, toInsert:[{id,startedAt,endedAt,record}], duplicates, conflicts, invalid }
//   duplicates: 같은 id·같은 내용(건너뜀), conflicts: 같은 id인데 내용이 다름(덮어쓰지 않고 건너뜀, conflictIds는 그 id 목록 — 좌표 없음),
//   invalid: id 없음 등.
export function planImport(records, existing) {
  const seen = new Map(existing);
  const toInsert = [];
  let duplicates = 0;
  let conflicts = 0;
  const conflictIds = [];
  let invalid = 0;
  for (const rec of records) {
    const meta = recordMeta(rec);
    if (!meta) {
      invalid += 1;
      continue;
    }
    if (seen.has(meta.id)) {
      if (sameRecord(seen.get(meta.id), rec)) duplicates += 1;
      else {
        conflicts += 1;
        conflictIds.push(meta.id);
      }
      continue;
    }
    seen.set(meta.id, rec);
    toInsert.push({ ...meta, record: rec });
  }
  return { read: records.length, toInsert, duplicates, conflicts, conflictIds, invalid };
}

// 넣은 뒤 검증: 가져오기 대상(넣은 것 + 이미 같은 내용으로 있던 것)의 id가 모두 저장소에 있는가.
export function verifyPresent(expectedIds, presentIds) {
  const present = new Set(presentIds);
  const missing = expectedIds.filter((id) => !present.has(id));
  return { ok: missing.length === 0, missing: missing.length };
}

// 로그·화면에 남기는 통계(좌표 없음).
export function toStats(plan, { inserted, failed }) {
  return {
    read: plan.read,
    inserted,
    skipped: plan.duplicates + plan.conflicts,
    duplicates: plan.duplicates,
    conflicts: plan.conflicts,
    conflictIds: plan.conflictIds,
    invalid: plan.invalid,
    failed,
  };
}
