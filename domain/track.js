import { haversineDistance, calculateTotalDistance } from '../utils/distance';

// 유효 샘플 기준 (2026-11-21 사용자 승인, SPEC 8절·PLAN 3.2). 이 값은 이 파일에서만 정의한다.
export const MAX_ACCURACY_M = 20; // 보고 정확도가 이 값 이하인 샘플만 사용
export const MAX_SPEED_KMH = 25; // 직전 유효 샘플 대비 이 속도를 넘는 이동은 GPS 오류로 본다
export const SIGNAL_TIMEOUT_MS = 30000; // 시작 후 유효 샘플을 기다리는 시간(초과 시 안내)
// 버전 이력: 2 = 일시정지(pauses)·movingSeconds 도입, 3 = 출발점 확정·재설정 규칙(NAV-06). 2 이하 기록은 저장값·옛 규칙 그대로 읽는다.
export const CALC_VERSION = 3;
// 출발점 오류 방어(2026-12-02 사용자 승인, NAV-06). 이 값은 이 파일에서만 정의한다.
// 구간의 첫 유효 샘플은 "서로 맞는"(MAX_SPEED_KMH 이하로 이어지는) 샘플이 START_CONFIRM_N개 더 이어질 때 확정한다.
export const START_CONFIRM_N = 3;
// 확정 뒤 기각된 샘플들이 서로 맞으며 RESET_CONFIRM_N개 더 이어지면 그 사슬을 새 기준으로 삼는다(점프는 거리에 넣지 않는다).
export const RESET_CONFIRM_N = 5;
// 진행 방향(bearing)을 그릴 최소 이동 거리. 이보다 적게 움직였으면 방향을 생략한다(GPS 흔들림으로 화살표가 도는 것 방지).
export const MIN_HEADING_DISTANCE_M = 4;
// 앱이 화면에 있고 서비스·권한이 확인된 산책 중에 lastAliveAt을 기록하는 간격. 추정 종료 시각 오차의 "목표"는 5초이며
// 보장값이 아니다(앱이 백그라운드·기록 지연이면 더 커질 수 있고, 그 경우에도 endedAtEstimated로 표시된다).
// 목표를 맞추려고 간격은 3초로 둔다.
export const ALIVE_HEARTBEAT_MS = 3000;
// 앱 실행 때 남아 있던 산책의 마지막 생존 증거가 실행 시각보다 이만큼 이상 오래됐으면 이어 기록하지 않고 중단 처리한다
// (2026-12-01 사용자 결정, 10분). 이 값은 이 파일에서만 정의한다.
export const STALE_RESTORE_MS = 10 * 60 * 1000;
export const QUALITY_NO_VALID_PATH = 'no-valid-path'; // 유효 샘플이 2개 미만이라 경로를 측정하지 못한 기록
export const QUALITY_NO_LOCATION = 'no-location'; // 위치 샘플이 하나도 없는 기록(시간만 저장)

// 원본 샘플 배열 → 유효 샘플 배열(원본은 수정하지 않는다).
// - timestamp 없는 샘플(구 스키마)은 accuracy·속도 판정 없이 그대로 통과한다.
// - accuracy가 숫자가 아니거나 MAX_ACCURACY_M 초과면 제외한다.
// - 속도는 "직전 유효 샘플" 기준으로 판정한다(튄 점 다음 점이 튄 점과 비교돼 버려지지 않게).
//   시간 차가 0 이하(중복·역순)면 속도를 알 수 없으므로 제외한다.
export function filterValidSamples(samples) {
  if (!Array.isArray(samples)) return [];
  const valid = [];
  let prev = null;
  for (const s of samples) {
    if (!s) continue;
    if (typeof s.timestamp !== 'number') {
      valid.push(s);
      continue;
    }
    if (typeof s.accuracy !== 'number' || !(s.accuracy <= MAX_ACCURACY_M)) continue;
    if (prev) {
      const seconds = (s.timestamp - prev.timestamp) / 1000;
      if (seconds <= 0) continue;
      const meters = haversineDistance(prev.latitude, prev.longitude, s.latitude, s.longitude);
      if ((meters * 3.6) / seconds > MAX_SPEED_KMH) continue;
    }
    valid.push(s);
    prev = s;
  }
  return valid;
}

function okPair(a, b) {
  const seconds = (b.timestamp - a.timestamp) / 1000;
  if (seconds <= 0) return false;
  return (haversineDistance(a.latitude, a.longitude, b.latitude, b.longitude) * 3.6) / seconds <= MAX_SPEED_KMH;
}

// 출발점 확정·재설정 규칙을 적용한 유효 구간들(한 구간 = 일시정지로 나뉜 덩어리의 원본 샘플).
// - 정확도 기준을 통과한 샘플을 서로 맞는 사슬로 모은다(맞지 않으면 새 사슬, 최대 3개). 사슬이 기준점+START_CONFIRM_N개가
//   되면 확정하고 그 사슬 전체(확정 전 샘플 포함)를 쓴다. 나머지 사슬은 버린다.
// - 확정 뒤 기각된 샘플이 서로 맞게 RESET_CONFIRM_N+1개가 되면 구간을 닫고 그 사슬로 새 구간을 연다(점프 미가산).
// - 한계: 속도 판정이 시간 차로 낮아지므로 수집 간격이 길면(대략 2초 이상) 기각이 이어지는 중간에 점프가 재설정(6점) 전에
//   통과해 합산될 수 있다(옛 규칙과 같거나 낫다). 시간 차 상한은 제품 결정이라 두지 않았다(NAV-06 후속 1, 사용자 결정 필요).
// - 끝까지 확정하지 못했으면 가장 긴(같으면 먼저 시작한) 사슬을 쓴다. 수집 중에는 이 값이 잠정값이다.
// - timestamp 없는 샘플이 섞인 구 데이터는 이 규칙을 적용하지 않고 filterValidSamples를 쓴다.
// 반환: { segments, confirmed }.
export function filterGuardedSamples(samples) {
  if (!Array.isArray(samples)) return { segments: [], confirmed: false };
  if (samples.some((s) => s && typeof s.timestamp !== 'number')) {
    const valid = filterValidSamples(samples);
    return { segments: valid.length ? [valid] : [], confirmed: true };
  }
  const usable = samples.filter((s) => s && typeof s.accuracy === 'number' && s.accuracy <= MAX_ACCURACY_M);
  const out = [];
  let chains = [];
  let seg = [];
  let challenger = [];
  let confirmed = false;
  for (const [index, s] of usable.entries()) {
    if (!confirmed) {
      const chain = chains.find((c) => okPair(c[c.length - 1], s));
      if (chain) {
        chain.push(s);
        chain.at = index;
        if (chain.length >= START_CONFIRM_N + 1) {
          seg = chain;
          chains = [];
          confirmed = true;
        }
      } else {
        const fresh = [s];
        fresh.at = index;
        chains.push(fresh);
        // 상한(3)을 넘으면 기존 사슬 중 가장 짧은 사슬을 버린다(같으면 가장 오래 갱신되지 않은 사슬). 방금 만든 사슬은
        // 후보에서 뺀다: 정상 시작이 길이 1일 때 바로 버려져 자라지 못하는 일을 막는다.
        if (chains.length > 3) {
          const drop = chains
            .filter((c) => c !== fresh)
            .reduce((w, c) => (c.length < w.length || (c.length === w.length && c.at < w.at) ? c : w));
          chains = chains.filter((c) => c !== drop);
        }
      }
      continue;
    }
    if (okPair(seg[seg.length - 1], s)) {
      seg.push(s);
      challenger = [];
      continue;
    }
    if (challenger.length > 0 && okPair(challenger[challenger.length - 1], s)) challenger.push(s);
    else challenger = [s];
    if (challenger.length >= RESET_CONFIRM_N + 1) {
      out.push(seg);
      seg = challenger;
      challenger = [];
    }
  }
  if (!confirmed) {
    seg = chains.reduce((best, c) => (!best || c.length > best.length ? c : best), null) ?? [];
  }
  if (seg.length > 0) out.push(seg);
  return { segments: out, confirmed: confirmed || usable.length === 0 };
}

// 일시정지 구간 목록을 닫힌 [{start,end}]로 정리한다(순수 함수).
// - pauses: 저장된 완료 구간, pausedAt: 아직 안 끝난 일시정지 시작 시각(있으면 endedAt, 없으면 무한대까지)
// - 숫자가 아니거나 end<=start인 구간은 버리고, 시작 시각 순으로 정렬해 겹치는 구간은 합친다.
export function normalizePauses(pauses, pausedAt, endedAt) {
  const list = [];
  for (const p of Array.isArray(pauses) ? pauses : []) {
    if (p && typeof p.start === 'number' && typeof p.end === 'number' && p.end > p.start) {
      list.push({ start: p.start, end: p.end });
    }
  }
  if (typeof pausedAt === 'number') {
    const end = typeof endedAt === 'number' ? endedAt : Infinity;
    if (end > pausedAt) list.push({ start: pausedAt, end });
  }
  list.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const p of list) {
    const last = merged[merged.length - 1];
    if (last && p.start <= last.end) last.end = Math.max(last.end, p.end);
    else merged.push({ ...p });
  }
  return merged;
}

// 원본 샘플을 일시정지 경계로 구간(segment)으로 나눈다. 일시정지 구간 안의 샘플(늦게 도착한 배치 포함)은 버리고,
// 경계를 넘어 이어 붙이지 않는다. timestamp 없는 구 샘플은 첫 구간에 둔다. 원본 배열은 수정하지 않는다.
export function splitSegments(samples, pauses = []) {
  if (!Array.isArray(samples)) return [];
  const closed = Array.isArray(pauses) ? pauses : [];
  const segments = Array.from({ length: closed.length + 1 }, () => []);
  for (const s of samples) {
    if (!s) continue;
    if (typeof s.timestamp !== 'number') {
      segments[0].push(s);
      continue;
    }
    let index = 0;
    let inside = false;
    for (const p of closed) {
      if (s.timestamp >= p.end) index += 1;
      else {
        inside = s.timestamp >= p.start;
        break;
      }
    }
    if (!inside) segments[index].push(s);
  }
  return segments.filter((seg) => seg.length > 0);
}

// 구간별 유효 샘플과 출발점 확정 여부(구간마다 새로 시작: 경계 넘어 속도·거리를 비교하지 않는다).
// legacy=true면 출발점 규칙 없이 옛 규칙(calcVersion 2 이하 기록의 표시·재계산용)을 쓴다.
// confirming: 마지막 일시정지 구간이 아직 확정 전이라 잠정값을 쓰는 중이다(수집 중 표시용).
export function evaluateSegments(samples, pauses = [], { legacy = false } = {}) {
  const parts = splitSegments(samples, pauses);
  const segments = [];
  let confirming = false;
  parts.forEach((part, i) => {
    if (legacy) {
      const valid = filterValidSamples(part);
      if (valid.length > 0) segments.push(valid);
      return;
    }
    const r = filterGuardedSamples(part);
    segments.push(...r.segments);
    if (i === parts.length - 1) confirming = !r.confirmed;
  });
  // 진행 중인 일시정지(끝이 없는 구간)가 있으면 수집 중이 아니므로 확인 중이 아니다.
  if (Array.isArray(pauses) && pauses.some((p) => p && p.end === Infinity)) confirming = false;
  return { segments, confirming };
}

export function filterValidSegments(samples, pauses = [], options) {
  return evaluateSegments(samples, pauses, options).segments;
}

// 구간들의 거리 합(m). 구간 사이는 잇지 않는다.
export function sumSegmentsDistance(segments) {
  return segments.reduce((sum, seg) => sum + calculateTotalDistance(seg), 0);
}

// 경로로 쓸 수 있는 구간(유효 샘플 2개 이상)이 하나라도 있는가.
export function hasValidPath(samples, pauses = [], options) {
  return filterValidSegments(samples, pauses, options).some((seg) => seg.length >= 2);
}

// 유효 샘플만으로 계산한 거리(m). Haversine은 utils/distance.js를 그대로 쓴다.
// pauses(닫힌 구간)가 있으면 구간별로 나눠 합한다. 없으면 기존과 같다.
export function calculateValidDistance(samples, pauses = [], options) {
  return sumSegmentsDistance(filterValidSegments(samples, pauses, options));
}

// 두 지점 사이 방위각(도, 0=북, 시계 방향 0~360).
export function calculateBearing(lat1, lon1, lat2, lon2) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLon = rad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(rad(lat2));
  const x =
    Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

// 마지막 구간의 마지막 유효 샘플 기준 진행 방향(도). 같은 구간 안에서 직전 최대 5개 유효 샘플 중
// MIN_HEADING_DISTANCE_M 이상 떨어진 가장 가까운 샘플과 비교하고, 없으면 null(방향 생략).
export function calculateHeading(validSegments) {
  const seg = validSegments[validSegments.length - 1];
  if (!seg || seg.length < 2) return null;
  const last = seg[seg.length - 1];
  for (let i = seg.length - 2; i >= 0 && i >= seg.length - 6; i -= 1) {
    const meters = haversineDistance(seg[i].latitude, seg[i].longitude, last.latitude, last.longitude);
    if (meters >= MIN_HEADING_DISTANCE_M) {
      return calculateBearing(seg[i].latitude, seg[i].longitude, last.latitude, last.longitude);
    }
  }
  return null;
}

// 시작/종료 시각(ms)에서 산출한 경과 시간(초). 역전된 시각은 0.
export function calculateElapsedSeconds(startedAt, endedAt) {
  if (typeof startedAt !== 'number' || typeof endedAt !== 'number') return 0;
  return Math.max(0, Math.round((endedAt - startedAt) / 1000));
}

// 이동시간(초) = 총시간 − 일시정지 합. 진행 중인 일시정지(pausedAt)는 endedAt(없으면 지금)까지로 본다.
// 일시정지 구간은 [startedAt, endedAt]로 잘라 계산한다. 시각이 숫자가 아니면 0.
export function calculateMovingSeconds(startedAt, endedAt, pauses = [], pausedAt) {
  if (typeof startedAt !== 'number' || typeof endedAt !== 'number') return 0;
  const total = Math.max(0, endedAt - startedAt);
  let paused = 0;
  for (const p of normalizePauses(pauses, pausedAt, endedAt)) {
    const start = Math.max(p.start, startedAt);
    const end = Math.min(p.end, endedAt);
    if (end > start) paused += end - start;
  }
  return Math.max(0, Math.round((total - paused) / 1000));
}

// 평균 속도(km/h) = 거리 / 경과 시간(일시정지가 있으면 이동시간). 시간이 0이면 0.
export function calculateSpeedKmh(distanceMeters, elapsedSeconds) {
  if (!(elapsedSeconds > 0)) return 0;
  return distanceMeters / 1000 / (elapsedSeconds / 3600);
}

// 저장되지 않은 산책의 종료 시각. 영속화된 endedAt(사용자 종료 요청)이 있으면 그 값을, 없으면(OS가 수집을
// 중단한 경우) max(마지막 샘플 시각, lastAliveAt, 시작 시각)을 하한 추정값으로 쓴다(estimated=true).
// lastAliveAt은 앱이 화면에 있는 동안 ALIVE_HEARTBEAT_MS마다 메타에 기록한 시각이라 샘플이 드문(정지·실내)
// 산책에서도 추정 오차를 줄인다.
export function resolveEndedAt(walk) {
  if (typeof walk.endedAt === 'number') {
    // 중단 판정(오래된 산책 복원)이 영속화한 종료 시각은 추정 표지(endedAtEstimated)를 함께 되살린다.
    return { endedAt: Math.max(walk.startedAt, walk.endedAt), estimated: walk.endedAtEstimated === true };
  }
  const last = Array.isArray(walk.coords) ? walk.coords[walk.coords.length - 1] : null;
  const lastTs = last && typeof last.timestamp === 'number' ? last.timestamp : walk.startedAt;
  const alive = typeof walk.lastAliveAt === 'number' ? walk.lastAliveAt : walk.startedAt;
  // 일시정지 중이던 산책이면 일시정지 시작 시각도 하한에 포함한다(그 뒤는 일시정지 시간으로 본다).
  const pausedAt = typeof walk.pausedAt === 'number' ? walk.pausedAt : walk.startedAt;
  // 이미 끝난 일시정지(재개 이벤트)의 마지막 end도 하한에 포함한다: 재개 직후 새 샘플·하트비트 전에 중단돼도
  // 추정 종료 시각이 영속화된 재개 시각보다 과거로 돌아가지 않는다.
  const lastResume = Array.isArray(walk.pauses)
    ? walk.pauses.reduce((max, p) => (p && typeof p.end === 'number' && p.end > max ? p.end : max), walk.startedAt)
    : walk.startedAt;
  return { endedAt: Math.max(walk.startedAt, lastTs, alive, pausedAt, lastResume), estimated: true };
}

// 추정 종료(endedAtEstimated)인 산책은 종료 시각 뒤에 들어온 샘플(앱 실행 뒤 네이티브가 이어 붙인 수집 등)을 거리·시간·경로에서
// 뺀다. 지우지 않고 trailingSamples로 따로 보존한다(원본 그대로). 추정이 아니거나 뒤 샘플이 없으면 같은 객체를 돌려준다.
// timestamp가 없는 샘플은 그대로 coords에 둔다.
export function cutWalkAtEnd(walk, endedAt, estimated) {
  if (!estimated || !Array.isArray(walk?.coords)) return walk;
  const coords = [];
  const trailing = [];
  for (const c of walk.coords) {
    if (c && typeof c.timestamp === 'number' && c.timestamp > endedAt) trailing.push(c);
    else coords.push(c);
  }
  if (trailing.length === 0) return walk;
  return { ...walk, coords, trailingSamples: trailing };
}

// 새 이력 레코드. coords는 필터 없는 원본, distance/duration은 이전 화면 호환용 별칭.
// startedAt/endedAt은 ms 숫자.
// endedAtEstimated=true: 종료 시각을 알 수 없어 마지막 샘플 시각으로 추정한 경우(하한).
// pauses/pausedAt: 일시정지 구간(완료)과 종료 시점에 진행 중이던 일시정지 시작 시각. 진행 중이던 일시정지는
// 종료 시각에서 닫아 pauses에 넣는다. 일시정지 구간 안의 샘플은 거리·경로에서 제외하고 구간 사이는 잇지 않는다.
// movingSeconds = elapsedSeconds − 일시정지 합. pauses 필드는 일시정지가 있을 때만 저장한다.
// 유효 경로 구간(유효 샘플 2개 이상)이 없으면 quality='no-valid-path'(거리 0), 원본 샘플이 0개면 'no-location'으로
// 표시하고 원본·시간은 그대로 저장한다.
export function buildWalkRecord({
  id,
  coords,
  startedAt,
  endedAt,
  endedAtEstimated = false,
  pauses = [],
  pausedAt,
  trailingSamples = [],
}) {
  const closedPauses = normalizePauses(pauses, pausedAt, endedAt);
  const distanceMeters = calculateValidDistance(coords, closedPauses);
  const elapsedSeconds = calculateElapsedSeconds(startedAt, endedAt);
  const movingSeconds = calculateMovingSeconds(startedAt, endedAt, closedPauses);
  const quality =
    coords.length === 0
      ? QUALITY_NO_LOCATION
      : !hasValidPath(coords, closedPauses)
        ? QUALITY_NO_VALID_PATH
        : null;
  return {
    id,
    date: new Date(endedAt).toISOString(),
    coords,
    distance: distanceMeters,
    duration: elapsedSeconds,
    startedAt,
    endedAt,
    elapsedSeconds,
    movingSeconds,
    distanceMeters,
    calcVersion: CALC_VERSION,
    ...(closedPauses.length > 0 ? { pauses: closedPauses } : {}),
    ...(endedAtEstimated ? { endedAtEstimated: true } : {}),
    // 추정 종료 시각 뒤에 들어와 거리·시간에서 뺀 원본 샘플(좌표). 소비자 계약: 경로·거리·통계는 coords만 쓰고
    // trailingSamples는 계산에서 뺀다(calcVersion은 올리지 않는다).
    ...(trailingSamples.length > 0 ? { trailingSamples } : {}),
    ...(quality ? { quality } : {}),
  };
}

// calcVersion이 없는 구 기록이라도 모든 샘플에 timestamp·accuracy가 있으면 표시할 때만 다시 계산한다
// (저장소 원본은 바꾸지 않는다). timestamp/accuracy가 없는 아주 예전 기록은 저장값 그대로 둔다.
function hasMeasuredSamples(coords) {
  return (
    coords.length > 0 &&
    coords.every((s) => s && typeof s.timestamp === 'number' && typeof s.accuracy === 'number')
  );
}

// 화면 표시용 요약(목록·상세 공용). 계산을 화면마다 두지 않고 여기 한 곳에서 한다.
// - 새 기록(calcVersion ≥ 1): 저장된 distanceMeters/elapsedSeconds
// - 구 기록 + timestamp·accuracy 있음: 유효 샘플 거리, 시간은 첫~마지막 샘플 timestamp 차(샘플 2개 미만이면 저장값)
// - 그 외(아주 예전 기록): 저장된 distance/duration
// recalculated=true면 저장값이 아닌 표시용 재계산 값이다.
export function getWalkSummary(walk) {
  const coords = Array.isArray(walk?.coords) ? walk.coords : [];
  if (walk && walk.calcVersion >= 1) {
    return {
      distanceMeters: walk.distanceMeters ?? walk.distance ?? 0,
      elapsedSeconds: walk.elapsedSeconds ?? walk.duration ?? 0,
      // calcVersion 2부터 저장되는 이동시간. 없으면(이전 기록) 총시간과 같다(일시정지 개념 없음).
      movingSeconds:
        typeof walk.movingSeconds === 'number'
          ? walk.movingSeconds
          : (walk.elapsedSeconds ?? walk.duration ?? 0),
      isNew: true,
      recalculated: false,
    };
  }
  if (hasMeasuredSamples(coords)) {
    const stamps = coords.map((s) => s.timestamp);
    const spanSeconds =
      coords.length >= 2 ? Math.round((Math.max(...stamps) - Math.min(...stamps)) / 1000) : null;
    return {
      distanceMeters: calculateValidDistance(coords, [], { legacy: true }), // 버전 없는 구 기록은 옛 규칙 그대로
      elapsedSeconds: spanSeconds ?? walk?.duration ?? 0,
      movingSeconds: spanSeconds ?? walk?.duration ?? 0,
      isNew: false,
      recalculated: true,
    };
  }
  return {
    distanceMeters: walk?.distance ?? 0,
    elapsedSeconds: walk?.duration ?? 0,
    movingSeconds: walk?.duration ?? 0,
    isNew: false,
    recalculated: false,
  };
}

// 지도에 그릴 구간별 좌표(Polyline마다 한 구간). 새 기록과 timestamp·accuracy 있는 구 기록은 구간별 유효 샘플
// (일시정지 경계에서 나눔), 그 외는 저장된 좌표 한 구간 그대로.
export function getWalkMapSegments(walk) {
  const coords = Array.isArray(walk?.coords) ? walk.coords : [];
  if ((walk && walk.calcVersion >= 1) || hasMeasuredSamples(coords)) {
    // calcVersion 3 미만 기록은 저장 당시의 옛 규칙으로 그려 저장된 거리와 어긋나지 않게 한다.
    return filterValidSegments(coords, normalizePauses(walk?.pauses), { legacy: !(walk?.calcVersion >= 3) });
  }
  return coords.length > 0 ? [coords] : [];
}

// 지도에 그릴 좌표를 이어 붙인 목록(출발·도착 마커용).
export function getWalkMapCoords(walk) {
  return getWalkMapSegments(walk).flat();
}
