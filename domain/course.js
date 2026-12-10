// 코스 모양과 순수 계산(NAV-01a). 좌표 데이터는 이 파일에 두지 않는다(코스는 services/courseSource가 돌려준다).
//
// 코스: { id, minutes: 15 | 30, points: [{latitude, longitude}...], lengthMeters, start: {latitude, longitude}, verified, name? }
//   - points는 닫힌 순환(처음과 끝이 가깝다), start는 points[0]이다.
//   - verified는 현장에서 확인한 코스인지 여부다. 확인되지 않은 코스는 화면에서 확인된 것처럼 말하지 않는다.
//
// 진행도·남은 거리는 코스 위 최근접점 기반의 "표시용 근사치"다. 도착·완료 판정에는 쓰지 않는다(NAV-02 범위).
import { haversineDistance, distanceToSegment } from '../utils/distance';

export const COURSE_MINUTES = [15, 30];
// 순환으로 인정하는 처음-끝 거리(GPS 오차를 고려한 잠정값).
export const CLOSE_LOOP_TOLERANCE_M = 30;
// 잠정 기본 보행 속도(km/h). SPEC은 "기본 보행 속도와 보수적 여유, 구체 기준은 검증 후 확정"이라 했고, 디자인 시안(15분 0.9km)과 맞췄다.
// 확정 전 값이므로 화면은 예상 시간을 단정하지 않는다("약", "예상").
export const DEFAULT_WALK_SPEED_KMH = 3.6;
// 최근접점 탐색 창: 직전 진행 위치보다 뒤로 BACK, 앞으로 AHEAD 안의 구간만 먼저 본다(출발점=도착점이라 처음/끝이 뒤바뀌는 것을 막는다).
const WINDOW_BACK_M = 50;
const WINDOW_AHEAD_M = 400;
// 창 안 최근접점이 이보다 멀면 코스를 벗어난 것으로 보고 전체에서 다시 찾는다.
const WINDOW_MAX_OFF_M = 60;

const isFiniteNumber = (n) => typeof n === 'number' && Number.isFinite(n);
export const isValidPoint = (p) =>
  !!p && isFiniteNumber(p.latitude) && isFiniteNumber(p.longitude) && Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180;

export function polylineLength(points) {
  let sum = 0;
  for (let i = 1; i < points.length; i++) {
    sum += haversineDistance(points[i - 1].latitude, points[i - 1].longitude, points[i].latitude, points[i].longitude);
  }
  return sum;
}

export function isClosedLoop(points, toleranceM = CLOSE_LOOP_TOLERANCE_M) {
  if (!Array.isArray(points) || points.length < 4) return false;
  const a = points[0];
  const b = points[points.length - 1];
  return haversineDistance(a.latitude, a.longitude, b.latitude, b.longitude) <= toleranceM;
}

// 예상 소요 시간(초). 길이 ÷ 속도. 속도가 올바르지 않으면 기본 속도를 쓴다.
export function estimateDurationSeconds(lengthMeters, speedKmh = DEFAULT_WALK_SPEED_KMH) {
  const v = isFiniteNumber(speedKmh) && speedKmh > 0 ? speedKmh : DEFAULT_WALK_SPEED_KMH;
  if (!isFiniteNumber(lengthMeters) || lengthMeters <= 0) return 0;
  return Math.round((lengthMeters / 1000 / v) * 3600);
}

// 예상 복귀 시각(ms). 출발 시각 + 남은 예상 시간.
export const expectedReturnAt = (fromMs, remainingSeconds) => fromMs + remainingSeconds * 1000;

// 코스 만들기: 길이와 출발점을 points에서 계산한다.
export function makeCourse({ id, minutes, points, verified = false, name }) {
  return { id, minutes, points, lengthMeters: polylineLength(points), start: points[0], verified, ...(name ? { name } : {}) };
}

// 검증: { ok, errors: string[] }. 잘못된 코스는 화면에 올리지 않는다.
export function validateCourse(course) {
  const errors = [];
  if (!course || typeof course !== 'object') return { ok: false, errors: ['코스가 없습니다'] };
  if (typeof course.id !== 'string' || !course.id) errors.push('id가 없습니다');
  if (!COURSE_MINUTES.includes(course.minutes)) errors.push('minutes는 15 또는 30이어야 합니다');
  const pts = course.points;
  if (!Array.isArray(pts) || pts.length < 4) errors.push('점이 4개 이상이어야 합니다');
  else if (!pts.every(isValidPoint)) errors.push('올바르지 않은 좌표가 있습니다');
  else {
    if (!isClosedLoop(pts)) errors.push('닫힌 순환이 아닙니다');
    const len = polylineLength(pts);
    if (!isFiniteNumber(course.lengthMeters) || course.lengthMeters <= 0) errors.push('lengthMeters가 올바르지 않습니다');
    else if (Math.abs(course.lengthMeters - len) > Math.max(5, len * 0.01)) errors.push('lengthMeters가 점 목록의 길이와 다릅니다');
    if (!isValidPoint(course.start) || haversineDistance(course.start.latitude, course.start.longitude, pts[0].latitude, pts[0].longitude) > CLOSE_LOOP_TOLERANCE_M) {
      errors.push('start가 첫 점과 맞지 않습니다');
    }
  }
  if (typeof course.verified !== 'boolean') errors.push('verified가 없습니다');
  return { ok: errors.length === 0, errors };
}

// 코스 위 최근접점 기반 진행 위치. 반환: { progressMeters, offMeters } — 표시용 근사치.
//   prevProgressMeters: 직전 값(없으면 0). 출발점 근처에서 코스의 처음과 끝이 뒤바뀌지 않도록 이 값 근처 구간을 먼저 본다.
export function progressAlongCourse(point, points, prevProgressMeters = 0) {
  if (!isValidPoint(point) || !Array.isArray(points) || points.length < 2) return { progressMeters: 0, offMeters: Infinity };
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + haversineDistance(points[i - 1].latitude, points[i - 1].longitude, points[i].latitude, points[i].longitude));
  }
  const search = (lo, hi) => {
    let best = { off: Infinity, progress: 0 };
    for (let i = 1; i < points.length; i++) {
      if (cum[i] < lo || cum[i - 1] > hi) continue;
      const a = points[i - 1];
      const b = points[i];
      const off = distanceToSegment(point, a, b);
      if (off < best.off) {
        // 선분 안 위치는 a와의 거리 비율로 근사한다.
        const da = haversineDistance(point.latitude, point.longitude, a.latitude, a.longitude);
        const segLen = cum[i] - cum[i - 1];
        const along = segLen > 0 ? Math.min(segLen, Math.sqrt(Math.max(0, da * da - off * off))) : 0;
        best = { off, progress: cum[i - 1] + along };
      }
    }
    return best;
  };
  const prev = isFiniteNumber(prevProgressMeters) ? prevProgressMeters : 0;
  let best = search(prev - WINDOW_BACK_M, prev + WINDOW_AHEAD_M);
  if (best.off > WINDOW_MAX_OFF_M) {
    const all = search(-Infinity, Infinity);
    if (all.off < best.off) best = all;
  }
  return { progressMeters: best.progress, offMeters: best.off };
}

// 진행도(0~1)와 남은 거리(m) — 표시용.
export function courseProgress(point, course, prevProgressMeters = 0) {
  const total = course?.lengthMeters ?? 0;
  const { progressMeters, offMeters } = progressAlongCourse(point, course?.points ?? [], prevProgressMeters);
  const clamped = Math.max(0, Math.min(total, progressMeters));
  return { progressMeters: clamped, ratio: total > 0 ? clamped / total : 0, remainingMeters: Math.max(0, total - clamped), offMeters };
}

// "HH:MM"(기기 현지 시각, 24시간). 예상 복귀 시각 표시용.
export function formatClock(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
