// NAV-06 출발점 확정·재설정 규칙 시험. 좌표는 생활 반경과 무관한 임의 기준점에서 m 단위로 띄운 합성값이다.
import {
  START_CONFIRM_N,
  RESET_CONFIRM_N,
  CALC_VERSION,
  calculateValidDistance,
  filterValidSamples,
  evaluateSegments,
  hasValidPath,
  buildWalkRecord,
  getWalkSummary,
  getWalkMapSegments,
} from '../domain/track';

const M = 111195;
const T0 = 1_700_000_000_000;
const pt = (t, north, east = 0, acc = 8) => ({
  latitude: 10 + north / M,
  longitude: 20 + east / M,
  accuracy: acc,
  timestamp: T0 + t * 1000,
});
// 1.25m/s(4.5km/h) 북쪽 직진, 시각 t(초) 목록
const walkAt = (times, offsetN = 0, acc = 8) => times.map((t) => pt(t, offsetN + 1.25 * t, 0, acc));
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
const truth = (secs) => 1.25 * secs;

describe('상수', () => {
  test('승인된 값', () => {
    expect(START_CONFIRM_N).toBe(3);
    expect(RESET_CONFIRM_N).toBe(5);
    expect(CALC_VERSION).toBe(3);
  });
});

describe('첫 점 어긋남', () => {
  const clean = walkAt(range(1, 301));
  test.each([
    ['1,000m', [pt(0, 1000, 0, 10)]],
    ['250m', [pt(0, 200, 150, 10)]],
    ['60m', [pt(0, 60, 0, 12)]],
    ['2점이 함께 500m', [pt(0, 500, 0, 10), pt(1, 501, 0, 10)]],
    ['3점이 함께 700m', [pt(0, 700, 0, 10), pt(1, 701, 0, 10), pt(2, 702, 0, 10)]],
  ])('%s 어긋나도 실제 거리 근처, 현재 규칙은 과다', (_n, bad) => {
    const shift = bad.length;
    const samples = [...bad, ...walkAt(range(shift, 301 + shift)).slice(0)];
    const real = truth(300);
    const guarded = calculateValidDistance(samples, []);
    const legacy = calculateValidDistance(samples, [], { legacy: true });
    expect(Math.abs(guarded - real)).toBeLessThan(8);
    expect(legacy - real).toBeGreaterThan(30);
  });
  test('4점이 함께 어긋나면 재설정으로 복구하고 오차는 작다', () => {
    const bad = [0, 1, 2, 3].map((t) => pt(t, 700 + t, 0, 10));
    const samples = [...bad, ...walkAt(range(4, 305))];
    const d = calculateValidDistance(samples, []);
    expect(Math.abs(d - truth(300))).toBeLessThan(8);
    expect(evaluateSegments(samples, []).segments.length).toBe(2);
  });
  test('첫 점은 정상이고 둘째 점만 튀어도 거리 그대로', () => {
    const samples = [pt(0, 0), pt(1, 900, 0, 10), ...walkAt(range(2, 300))];
    expect(Math.abs(calculateValidDistance(samples, []) - calculateValidDistance(samples, [], { legacy: true }))).toBeLessThan(0.5);
  });
});

describe('걷던 중', () => {
  test('300m 점프 후 유지: 점프 거리는 더하지 않는다(구간 분리)', () => {
    const a = walkAt(range(0, 120));
    const b = range(120, 300).map((t) => pt(t, 1.25 * t + 300));
    const samples = [...a, ...b];
    const { segments } = evaluateSegments(samples, []);
    expect(segments.length).toBe(2);
    const d = calculateValidDistance(samples, []);
    expect(Math.abs(d - truth(299))).toBeLessThan(8);
    expect(calculateValidDistance(samples, [], { legacy: true }) - truth(299)).toBeGreaterThan(200);
  });
  test('단발 튐 1점은 기존과 같다', () => {
    const samples = walkAt(range(0, 300));
    samples[150] = pt(150, 1.25 * 150 + 400, 0, 10);
    expect(calculateValidDistance(samples, [])).toBeCloseTo(calculateValidDistance(samples, [], { legacy: true }), 3);
  });
  test('4점 연속 튐은 재설정하지 않는다(5점 미만)', () => {
    const samples = walkAt(range(0, 300));
    for (let t = 150; t < 154; t += 1) samples[t] = pt(t, 1.25 * t + 40, 30, 10);
    expect(evaluateSegments(samples, []).segments.length).toBe(1);
    expect(calculateValidDistance(samples, [])).toBeCloseTo(calculateValidDistance(samples, [], { legacy: true }), 3);
  });
});

describe('정상·약한 신호·짧은 기록', () => {
  test('정상 보행은 현재 규칙과 거리가 같다', () => {
    const samples = walkAt(range(0, 300));
    expect(calculateValidDistance(samples, [])).toBeCloseTo(calculateValidDistance(samples, [], { legacy: true }), 6);
    const jitter = range(0, 300).map((t) => pt(t, 1.4 * t + ((t * 7) % 5) - 2, ((t * 3) % 5) - 2, 15));
    expect(calculateValidDistance(jitter, [])).toBeCloseTo(calculateValidDistance(jitter, [], { legacy: true }), 6);
  });
  test('신호 약함(5초에 1점만 유효)도 같다', () => {
    const samples = walkAt(range(0, 300)).map((s, i) => (i % 5 === 0 ? s : { ...s, accuracy: 40 }));
    expect(calculateValidDistance(samples, [])).toBeCloseTo(calculateValidDistance(samples, [], { legacy: true }), 6);
    expect(calculateValidDistance(samples, [])).toBeGreaterThan(300);
  });
  test('짧은 기록(4점)과 확정 못 한 기록은 가장 긴 사슬을 쓴다', () => {
    const four = walkAt(range(0, 4));
    expect(calculateValidDistance(four, [])).toBeCloseTo(truth(3), 3);
    expect(hasValidPath(four, [])).toBe(true);
    const two = [...walkAt([0, 1]), pt(2, 900, 0, 10)];
    expect(calculateValidDistance(two, [])).toBeCloseTo(1.25, 2);
    expect(evaluateSegments(four, []).confirming).toBe(false); // 4점 = 기준+3 → 확정
    expect(evaluateSegments(two, []).confirming).toBe(true);
  });
  test('빈 입력·정확도 불량만 있으면 구간 없음', () => {
    expect(evaluateSegments([], []).segments).toEqual([]);
    expect(evaluateSegments(walkAt(range(0, 10), 0, 50), []).segments).toEqual([]);
    expect(evaluateSegments(walkAt(range(0, 10), 0, 50), []).confirming).toBe(false);
  });
  test('timestamp 없는 구 샘플이 섞이면 옛 규칙을 쓴다', () => {
    const old = [{ latitude: 10, longitude: 20, accuracy: 5 }, { latitude: 10.001, longitude: 20, accuracy: 5 }];
    expect(calculateValidDistance(old, [])).toBeCloseTo(calculateValidDistance(old, [], { legacy: true }), 6);
    expect(filterValidSamples(old).length).toBe(2);
  });
});

describe('일시정지 구간', () => {
  test('구간마다 새로 확정하고 구간 사이는 잇지 않는다', () => {
    const a = walkAt(range(0, 60));
    const b = range(100, 160).map((t) => pt(t, 1.25 * t + 500));
    const pauses = [{ start: T0 + 70000, end: T0 + 90000 }];
    const d = calculateValidDistance([...a, ...b], pauses);
    expect(d).toBeCloseTo(truth(59) + truth(59), 2);
  });
});

describe('불규칙 간격(시작 직후 수~수십 초 간격)', () => {
  // 시작 후 6, 15, 33, 41, 70초 ... 처럼 드문 샘플. 속도 기준은 시간 차로 판정해 정상 샘플은 서로 맞는다.
  const times = [0, 6, 15, 33, 41, 70, 71, 72, 73, 74, 75];
  test('첫 점이 어긋나도 확정 지연이 있을 뿐 거리 손실은 없다', () => {
    const clean = walkAt(times);
    const bad = [pt(-1, 600, 0, 10), ...clean];
    const cleanDist = calculateValidDistance(clean, []);
    expect(cleanDist).toBeCloseTo(truth(75), 2);
    expect(calculateValidDistance(bad, [])).toBeCloseTo(cleanDist, 2);
    // 확정 지연: 잘못된 점 + 정상 4점(기준+3)이 모일 때까지(15, 33초 시점 이전에는 잠정)
    expect(evaluateSegments(bad.slice(0, 3), []).confirming).toBe(true);
    expect(evaluateSegments(bad.slice(0, 5), []).confirming).toBe(false);
    expect(calculateValidDistance(bad, [], { legacy: true })).toBeGreaterThan(cleanDist + 200);
  });
  test('정상 시작은 확정 전에도 잠정 거리가 사슬 길이만큼 나온다(소급, 손실 0)', () => {
    const clean = walkAt(times);
    const live = clean.slice(0, 3);
    expect(calculateValidDistance(live, [])).toBeCloseTo(calculateValidDistance(live, [], { legacy: true }), 6);
    expect(evaluateSegments(live, []).confirming).toBe(true);
    expect(calculateValidDistance(clean, [])).toBeCloseTo(calculateValidDistance(clean, [], { legacy: true }), 6);
  });
});

describe('저장 기록 버전·보존', () => {
  const coords = walkAt(range(0, 60));
  test('새 기록은 calcVersion 3', () => {
    expect(buildWalkRecord({ id: 'a', coords, startedAt: T0, endedAt: T0 + 60000 }).calcVersion).toBe(3);
  });
  test('calcVersion 2 이하 기록은 저장된 distanceMeters를 그대로 쓴다', () => {
    for (const v of [1, 2]) {
      const s = getWalkSummary({ calcVersion: v, coords, distanceMeters: 777, elapsedSeconds: 60, movingSeconds: 60 });
      expect(s.distanceMeters).toBe(777);
      expect(s.recalculated).toBe(false);
    }
  });
  test('버전 없는 구 기록 재계산 표시는 옛 규칙 그대로', () => {
    const bad = [pt(0, 1000, 0, 10), ...walkAt(range(1, 301))];
    const s = getWalkSummary({ coords: bad });
    expect(s.recalculated).toBe(true);
    expect(s.distanceMeters).toBeCloseTo(calculateValidDistance(bad, [], { legacy: true }), 6);
  });
  test('지도 구간: calcVersion 2는 옛 규칙, 3은 새 규칙', () => {
    const bad = [pt(0, 1000, 0, 10), ...walkAt(range(1, 301))];
    const v2 = getWalkMapSegments({ calcVersion: 2, coords: bad });
    const v3 = getWalkMapSegments({ calcVersion: 3, coords: bad });
    expect(v2.flat().length).toBeLessThan(v3.flat().length); // 옛 규칙은 정상 샘플을 오래 버렸다
    expect(v3.flat().length).toBe(300);
  });
});
