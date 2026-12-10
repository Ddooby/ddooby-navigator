// 코스 모양·순수 계산 시험(NAV-01a). 좌표는 모두 가상(적도 부근의 임의 값)이다.
import {
  polylineLength, isClosedLoop, estimateDurationSeconds, validateCourse, makeCourse, progressAlongCourse, courseProgress,
  DEFAULT_WALK_SPEED_KMH, CLOSE_LOOP_TOLERANCE_M, expectedReturnAt,
} from '../domain/course';

const M = 1 / 111195; // 위도 1m
// 한 변 200m 정사각형(가상 좌표): 둘레 800m, 닫힘
const sq = (n = 200) => [
  { latitude: 0, longitude: 0 }, { latitude: n * M, longitude: 0 }, { latitude: n * M, longitude: n * M }, { latitude: 0, longitude: n * M }, { latitude: 0, longitude: 0 },
];
const course = (over = {}) => makeCourse({ id: 'c1', minutes: 15, points: sq(), ...over });

describe('길이·순환·예상 시간', () => {
  test('정사각형 둘레는 약 800m', () => {
    expect(polylineLength(sq())).toBeGreaterThan(795);
    expect(polylineLength(sq())).toBeLessThan(805);
    expect(polylineLength([])).toBe(0);
  });
  test('닫힌 순환 판정', () => {
    expect(isClosedLoop(sq())).toBe(true);
    expect(isClosedLoop(sq().slice(0, 4))).toBe(false); // 끝이 출발점에서 200m
    expect(isClosedLoop(sq().slice(0, 3))).toBe(false); // 점 부족
    const almost = sq();
    almost[4] = { latitude: (CLOSE_LOOP_TOLERANCE_M - 2) * M, longitude: 0 };
    expect(isClosedLoop(almost)).toBe(true);
  });
  test('예상 시간: 길이÷기본 속도, 잘못된 입력은 0/기본값', () => {
    expect(estimateDurationSeconds(900)).toBe(Math.round((0.9 / DEFAULT_WALK_SPEED_KMH) * 3600)); // 900m → 15분
    expect(estimateDurationSeconds(900)).toBe(900);
    expect(estimateDurationSeconds(1800, 4.5)).toBe(1440);
    expect(estimateDurationSeconds(900, 0)).toBe(900);
    expect(estimateDurationSeconds(-1)).toBe(0);
    expect(estimateDurationSeconds(NaN)).toBe(0);
  });
  test('예상 복귀 시각', () => {
    expect(expectedReturnAt(1000, 60)).toBe(61000);
  });
});

describe('validateCourse', () => {
  test('올바른 코스는 통과, makeCourse는 길이·출발점을 채운다', () => {
    const c = course();
    expect(validateCourse(c)).toEqual({ ok: true, errors: [] });
    expect(c.start).toEqual(c.points[0]);
    expect(c.verified).toBe(false);
  });
  test.each([
    ['minutes', { minutes: 20 }],
    ['id', { id: '' }],
    ['점 부족', { points: sq().slice(0, 3) }],
    ['닫히지 않음', { points: sq().slice(0, 4) }],
    ['verified 누락', { verified: undefined }],
    ['길이 불일치', { lengthMeters: 5000 }],
    ['좌표 오류', { points: [{ latitude: NaN, longitude: 0 }, ...sq().slice(1)] }],
  ])('잘못된 코스: %s', (_n, over) => {
    expect(validateCourse({ ...course(), ...over }).ok).toBe(false);
  });
  test('null·비객체', () => {
    expect(validateCourse(null).ok).toBe(false);
    expect(validateCourse('x').ok).toBe(false);
  });
});

describe('진행도(표시용 근사)', () => {
  const pts = sq();
  test('출발점은 0, 한 변을 지나면 약 25%', () => {
    const c = course();
    expect(courseProgress(pts[0], c).ratio).toBeLessThan(0.02);
    const mid = { latitude: 100 * M, longitude: 0 }; // 첫 변 중간
    expect(courseProgress(mid, c).progressMeters).toBeGreaterThan(95);
    expect(courseProgress(mid, c).progressMeters).toBeLessThan(105);
    expect(courseProgress(pts[1], c).ratio).toBeCloseTo(0.25, 1);
    expect(courseProgress(pts[2], c).remainingMeters).toBeGreaterThan(395);
  });
  test('출발점 근처에서 처음/끝이 뒤바뀌지 않는다: 직전 값이 작으면 0%, 직전 값이 끝 가까우면 100%', () => {
    const c = course();
    expect(courseProgress(pts[0], c, 0).ratio).toBeLessThan(0.02);
    const nearEnd = courseProgress({ latitude: 5 * M, longitude: 0 }, c, 790);
    expect(nearEnd.ratio).toBeGreaterThan(0.95);
  });
  test('끝 구간 위 출발점 3m 앞 + 직전값 0 → 0%(창 앞쪽 한계가 처음/끝 혼동을 막는다)', () => {
    const c = course();
    const justBeforeEnd = { latitude: 0, longitude: 3 * M }; // 마지막 변 위, 도착점까지 3m
    expect(courseProgress(justBeforeEnd, c, 0).ratio).toBeLessThan(0.02);
    expect(courseProgress(justBeforeEnd, c, 790).ratio).toBeGreaterThan(0.98); // 직전값이 끝 근처면 100%에 가깝다
  });
  test('코스에서 멀어지면 offMeters가 크고 값은 0~길이 안', () => {
    const c = course();
    const far = courseProgress({ latitude: 0, longitude: -500 * M }, c, 0);
    expect(far.offMeters).toBeGreaterThan(400);
    expect(far.progressMeters).toBeGreaterThanOrEqual(0);
    expect(far.progressMeters).toBeLessThanOrEqual(c.lengthMeters);
  });
  test('코스·점이 비정상이어도 크래시하지 않는다', () => {
    expect(progressAlongCourse(null, pts)).toEqual({ progressMeters: 0, offMeters: Infinity });
    expect(courseProgress(pts[0], null).ratio).toBe(0);
    expect(courseProgress(pts[0], { points: [], lengthMeters: 0 }).remainingMeters).toBe(0);
  });
});
