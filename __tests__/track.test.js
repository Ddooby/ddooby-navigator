import {
  MAX_ACCURACY_M,
  MAX_SPEED_KMH,
  CALC_VERSION,
  filterValidSamples,
  normalizePauses,
  splitSegments,
  filterValidSegments,
  calculateValidDistance,
  hasValidPath,
  calculateBearing,
  calculateHeading,
  calculateElapsedSeconds,
  calculateMovingSeconds,
  calculateSpeedKmh,
  resolveEndedAt,
  buildWalkRecord,
  getWalkSummary,
  getWalkMapSegments,
  QUALITY_NO_LOCATION,
  QUALITY_NO_VALID_PATH,
} from '../domain/track';
import { haversineDistance } from '../utils/distance';

// 합성 샘플: 기준점에서 북(dn m)·동(de m)으로 떨어진 위치. 실제 좌표를 쓰지 않는다.
const M_PER_DEG = 111195;
const sample = (tSec, dn, de = 0, accuracy = 5) => ({
  latitude: 37 + dn / M_PER_DEG,
  longitude: 127 + de / (M_PER_DEG * Math.cos((37 * Math.PI) / 180)),
  timestamp: tSec * 1000,
  accuracy,
});
const walkLine = (fromSec, toSec, speed = 1.2, offset = 0) => {
  const out = [];
  for (let t = fromSec; t <= toSec; t += 2) out.push(sample(t, (t - fromSec) * speed + offset));
  return out;
};

describe('유효 샘플 필터', () => {
  test('기준 상수는 승인된 값이다', () => {
    expect(MAX_ACCURACY_M).toBe(20);
    expect(MAX_SPEED_KMH).toBe(25);
    expect(CALC_VERSION).toBe(3);
  });

  test('정확도 20m 이하만 통과하고 초과·비숫자는 제외', () => {
    const out = filterValidSamples([sample(0, 0, 0, 20), sample(2, 2, 0, 20.1), sample(4, 4, 0, null), sample(6, 6, 0, 8)]);
    expect(out.map((s) => s.timestamp)).toEqual([0, 6000]);
  });

  test('직전 유효 샘플 대비 25km/h 초과 이동은 제외하고, 튄 점 다음 점은 튄 점이 아니라 직전 유효점과 비교', () => {
    const out = filterValidSamples([sample(0, 0), sample(2, 100), sample(4, 3)]);
    expect(out.map((s) => s.timestamp)).toEqual([0, 4000]); // 100m/2s=180km/h 제외, 3m/4s 통과
  });

  test('25km/h 경계: 정확히 25km/h는 통과, 약간 넘으면 제외', () => {
    const mps = 25 / 3.6;
    expect(filterValidSamples([sample(0, 0), sample(10, mps * 10 - 0.5)])).toHaveLength(2);
    expect(filterValidSamples([sample(0, 0), sample(10, mps * 10 + 1)])).toHaveLength(1);
  });

  test('시간 차 0 이하(중복·역순)는 제외', () => {
    expect(filterValidSamples([sample(5, 0), sample(5, 1), sample(4, 1)])).toHaveLength(1);
  });

  test('timestamp 없는 구 샘플은 판정 없이 통과하고 원본은 수정하지 않는다', () => {
    const old = [{ latitude: 37, longitude: 127 }, { latitude: 37.5, longitude: 127.5 }];
    const copy = JSON.parse(JSON.stringify(old));
    expect(filterValidSamples(old)).toEqual(old);
    expect(old).toEqual(copy);
  });

  test('배열이 아니거나 null 요소는 안전하게 처리', () => {
    expect(filterValidSamples(null)).toEqual([]);
    expect(filterValidSamples([null, undefined, sample(0, 0)])).toHaveLength(1);
  });
});

describe('일시정지 구간 분리와 거리', () => {
  const a = walkLine(0, 60);
  const b = walkLine(300, 360, 1.2, 400); // 일시정지 중 400m 이동한 뒤 재개
  const samples = [...a, ...b];
  const pauses = [{ start: 61000, end: 299000 }];

  test('구간 사이는 잇지 않아 거리 미가산', () => {
    const joined = calculateValidDistance(samples);
    const split = calculateValidDistance(samples, pauses);
    expect(split).toBeCloseTo(144, 0); // 72m + 72m
    expect(joined).toBeGreaterThan(split + 100);
  });

  test('일시정지 안에 늦게 도착한 샘플은 버린다', () => {
    const late = [...samples, sample(100, 50)].sort((x, y) => x.timestamp - y.timestamp);
    const flat = splitSegments(late, pauses).flat();
    expect(flat.every((s) => !(s.timestamp >= 61000 && s.timestamp < 299000))).toBe(true);
    expect(flat).toHaveLength(samples.length);
  });

  test('경계 시각: start 이상 end 미만만 일시정지 안', () => {
    const edge = [sample(61, 1), sample(299, 5)];
    const segs = splitSegments(edge, pauses);
    // start(61000)는 안(제외), end(299000)는 밖(포함)
    const flat = segs.flat().map((s) => s.timestamp);
    expect(flat).toEqual([299000]);
  });

  test('구간마다 직전 유효 샘플을 새로 시작: 경계 너머 속도 판정을 하지 않는다', () => {
    const segs = filterValidSegments(samples, pauses);
    expect(segs).toHaveLength(2);
    expect(segs[1][0].timestamp).toBe(300000);
  });

  test('normalizePauses: 잘못된 구간 제거·정렬·겹침 병합·열린 일시정지', () => {
    const n = normalizePauses([{ start: 50, end: 60 }, { start: 10, end: 20 }, { start: 15, end: 30 }, { start: 5, end: 5 }, { start: 'x', end: 1 }], undefined, undefined);
    expect(n).toEqual([{ start: 10, end: 30 }, { start: 50, end: 60 }]);
    expect(normalizePauses([], 100, 200)).toEqual([{ start: 100, end: 200 }]);
    expect(normalizePauses([], 100, undefined)[0].end).toBe(Infinity);
    expect(normalizePauses([], 300, 200)).toEqual([]);
  });

  test('유효 경로: 구간 내 유효 샘플 2개 이상이어야 한다', () => {
    expect(hasValidPath([sample(0, 0)])).toBe(false);
    expect(hasValidPath([sample(0, 0), sample(2, 2)])).toBe(true);
    expect(hasValidPath([sample(0, 0), sample(400, 5)], [{ start: 100000, end: 300000 }])).toBe(false); // 구간당 1점
  });
});

describe('시간·속도', () => {
  test('총시간은 실시각 차, 역전은 0', () => {
    expect(calculateElapsedSeconds(1000, 61000)).toBe(60);
    expect(calculateElapsedSeconds(5000, 1000)).toBe(0);
    expect(calculateElapsedSeconds(null, 1000)).toBe(0);
  });

  test('이동시간 = 총시간 − 일시정지 합(구간은 [시작,종료]로 자름)', () => {
    expect(calculateMovingSeconds(0, 3600000, [{ start: 600000, end: 1200000 }])).toBe(3000);
    expect(calculateMovingSeconds(0, 3600000, [], 3000000)).toBe(3000); // 열린 일시정지는 종료까지
    expect(calculateMovingSeconds(1000, 11000, [{ start: 0, end: 5000 }])).toBe(6); // 시작 이전 부분은 자른다
    expect(calculateMovingSeconds(0, 10000, [{ start: 2000, end: 4000 }, { start: 3000, end: 6000 }])).toBe(6); // 겹침 병합
  });

  test('평균 속도 = 거리 / 시간, 시간 0이면 0', () => {
    expect(calculateSpeedKmh(1000, 600)).toBeCloseTo(6, 5);
    expect(calculateSpeedKmh(1000, 0)).toBe(0);
  });
});

describe('종료 시각 추정 resolveEndedAt', () => {
  const base = { startedAt: 1000000, coords: [] };

  test('영속된 endedAt이 우선이고 시작 이전이면 시작으로 클램프(estimated=false)', () => {
    expect(resolveEndedAt({ ...base, endedAt: 1500000, lastAliveAt: 9e9 })).toEqual({ endedAt: 1500000, estimated: false });
    expect(resolveEndedAt({ ...base, endedAt: 900 }).endedAt).toBe(1000000);
  });

  test('하한 = max(마지막 샘플, lastAliveAt, 일시정지 시작, 마지막 재개)', () => {
    const coords = [{ timestamp: 1100000 }, { timestamp: 1200000 }];
    expect(resolveEndedAt({ ...base, coords }).endedAt).toBe(1200000);
    expect(resolveEndedAt({ ...base, coords, lastAliveAt: 1300000 }).endedAt).toBe(1300000);
    expect(resolveEndedAt({ ...base, coords, lastAliveAt: 1300000, pausedAt: 1400000 }).endedAt).toBe(1400000);
    expect(resolveEndedAt({ ...base, coords, pauses: [{ start: 1210000, end: 1610000 }] }).endedAt).toBe(1610000);
    expect(resolveEndedAt({ ...base }).estimated).toBe(true);
    expect(resolveEndedAt({ ...base }).endedAt).toBe(1000000);
  });

  test('재개 직후 중단(새 샘플·하트비트 없음)이어도 종료 시각이 마지막 재개보다 과거로 돌아가지 않는다', () => {
    const r = resolveEndedAt({ startedAt: 1000000, lastAliveAt: 1005000, pauses: [{ start: 1010000, end: 1610000 }], coords: [] });
    expect(r.endedAt).toBeGreaterThanOrEqual(1610000);
  });

  test('여러 번 재개해도 가장 늦은 end를 쓴다', () => {
    const r = resolveEndedAt({ ...base, pauses: [{ start: 1100000, end: 1200000 }, { start: 1300000, end: 1400000 }] });
    expect(r.endedAt).toBe(1400000);
  });
});

describe('저장 레코드 buildWalkRecord', () => {
  const coords = walkLine(0, 100);

  test('필드·별칭·버전', () => {
    const r = buildWalkRecord({ id: 'x', coords, startedAt: 0, endedAt: 100000 });
    expect(r.calcVersion).toBe(3);
    expect(r.distance).toBe(r.distanceMeters);
    expect(r.duration).toBe(r.elapsedSeconds);
    expect(r.elapsedSeconds).toBe(100);
    expect(r.movingSeconds).toBe(100);
    expect(r.date).toBe(new Date(100000).toISOString());
    expect(r.pauses).toBeUndefined();
    expect(r.quality).toBeUndefined();
    expect(r.endedAtEstimated).toBeUndefined();
    expect(r.distanceMeters).toBeCloseTo(120, 0);
  });

  test('일시정지: 진행 중이던 일시정지는 종료 시각에서 닫고 movingSeconds에서 뺀다', () => {
    const r = buildWalkRecord({ id: 'x', coords, startedAt: 0, endedAt: 100000, pauses: [{ start: 10000, end: 20000 }], pausedAt: 90000 });
    expect(r.pauses).toEqual([{ start: 10000, end: 20000 }, { start: 90000, end: 100000 }]);
    expect(r.movingSeconds).toBe(80);
    expect(r.elapsedSeconds).toBe(100);
  });

  test('위치 0개: no-location, 거리 0, 시간은 저장', () => {
    const r = buildWalkRecord({ id: 'x', coords: [], startedAt: 0, endedAt: 5000 });
    expect(r.quality).toBe(QUALITY_NO_LOCATION);
    expect(r.distanceMeters).toBe(0);
    expect(r.elapsedSeconds).toBe(5);
  });

  test('유효 샘플 2개 미만: no-valid-path, 원본 좌표는 그대로 저장', () => {
    const raw = [sample(0, 0, 0, 50), sample(2, 5, 0, 50)];
    const r = buildWalkRecord({ id: 'x', coords: raw, startedAt: 0, endedAt: 5000 });
    expect(r.quality).toBe(QUALITY_NO_VALID_PATH);
    expect(r.distanceMeters).toBe(0);
    expect(r.coords).toBe(raw);
  });

  test('endedAtEstimated는 true일 때만 저장', () => {
    expect(buildWalkRecord({ id: 'x', coords, startedAt: 0, endedAt: 1000, endedAtEstimated: true }).endedAtEstimated).toBe(true);
  });
});

describe('구 이력 호환(표시용 재계산, 저장값 불변)', () => {
  test('calcVersion 없고 timestamp 없는 아주 예전 기록은 저장값 그대로', () => {
    const old = { id: '1', coords: [{ latitude: 37, longitude: 127 }, { latitude: 37.001, longitude: 127 }], distance: 111, duration: 60 };
    expect(getWalkSummary(old)).toMatchObject({ distanceMeters: 111, elapsedSeconds: 60, isNew: false, recalculated: false });
    expect(getWalkMapSegments(old)).toEqual([old.coords]);
  });

  test('calcVersion 없지만 timestamp·accuracy가 있으면 표시할 때만 유효 샘플로 재계산', () => {
    const coords = walkLine(0, 100);
    const old = { id: '2', coords, distance: 9999, duration: 999 };
    const copy = JSON.stringify(old);
    const s = getWalkSummary(old);
    expect(s.recalculated).toBe(true);
    expect(s.distanceMeters).toBeCloseTo(120, 0);
    expect(s.elapsedSeconds).toBe(100);
    expect(JSON.stringify(old)).toBe(copy);
  });

  test('calcVersion 1(이동시간 없음)은 총시간이 이동시간', () => {
    const s = getWalkSummary({ calcVersion: 1, distanceMeters: 500, elapsedSeconds: 300, coords: [] });
    expect(s).toMatchObject({ distanceMeters: 500, elapsedSeconds: 300, movingSeconds: 300, isNew: true });
  });

  test('calcVersion 2 지도 구간은 저장된 pauses로 나눈다', () => {
    const coords = [...walkLine(0, 60), ...walkLine(300, 360, 1.2, 400)];
    const segs = getWalkMapSegments({ calcVersion: 2, coords, pauses: [{ start: 61000, end: 299000 }] });
    expect(segs).toHaveLength(2);
  });
});

describe('진행 방향', () => {
  test('방위각: 북 0, 동 90, 남 180, 서 270', () => {
    expect(calculateBearing(37, 127, 37.001, 127)).toBeCloseTo(0, 3);
    expect(calculateBearing(37, 127, 37, 127.001)).toBeCloseTo(90, 1);
    expect(calculateBearing(37, 127, 36.999, 127)).toBeCloseTo(180, 3);
    expect(calculateBearing(37, 127, 37, 126.999)).toBeCloseTo(270, 1);
  });

  test('최소 이동 거리(4m) 미만이면 방향 null, 이상이면 마지막 구간 기준 방향', () => {
    expect(calculateHeading([[sample(0, 0), sample(2, 1)]])).toBeNull();
    const h = calculateHeading([[sample(0, 0), sample(2, 3), sample(4, 6)]]);
    expect(h).toBeCloseTo(0, 0);
    expect(calculateHeading([])).toBeNull();
    expect(calculateHeading([[sample(0, 0)]])).toBeNull();
  });
});

describe('Haversine (utils/distance)', () => {
  test('알려진 값: 위도 1도 ≈ 111.19km, 같은 점 0', () => {
    expect(haversineDistance(0, 0, 1, 0)).toBeCloseTo(111194.9, 0);
    expect(haversineDistance(37, 127, 37, 127)).toBe(0);
  });
});
