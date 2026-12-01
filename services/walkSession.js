// 산책 세션 규칙 중 화면·React와 무관한 부분(Tracker HomeScreen에만 있던 동작을 순수 함수로 분리).
// hooks/useWalkSession.js가 이 함수들을 사용하며, 같은 규칙을 __tests__/walkSession.test.js가 검증한다.
import { SIGNAL_TIMEOUT_MS, STALE_RESTORE_MS, buildWalkRecord, hasValidPath, normalizePauses, resolveEndedAt } from '../domain/track';

// 하트비트 루프를 돌려야 하는가. 일시정지 중에는 서비스가 꺼져 있는 것이 정상이라 서비스 확인(lost 판정)을 하지 않는다.
// 다만 일시정지 요청 뒤 중단을 아직 확인하지 못한 동안(pausePending)과 lost 전환 재시도(lostPending)는 계속 돈다.
export function shouldRunHeartbeat({ isTracking, isPaused, pausePending, lostPending }) {
  if (!isTracking && !lostPending) return false;
  if (isPaused && !pausePending && !lostPending) return false;
  return true;
}

// 첫 종료 요청 시각은 재시도·중단 처리 지연과 무관하게 보존한다.
export function nextEndRequest(current, now) {
  return typeof current === 'number' ? current : now;
}

// 종료 실패 뒤 취소할 때: 서비스가 계속 수집 중임이 확인된 경우(stop-failed)만 요청 시각을 비운다.
// 이미 멈춘 뒤 읽기가 실패했거나(read-failed) 중단 여부를 확인하지 못한 경우(stop-unconfirmed)는 시각을 보존한다.
export function endRequestAfterCancel(current, failureReason) {
  return failureReason === 'stop-failed' ? null : current;
}

// 시작 후 유효 샘플을 기다린 남은 시간(ms). 0 이하면 약한 신호 안내를 띄운다.
export function signalRemainingMs(startedAt, now, timeoutMs = SIGNAL_TIMEOUT_MS) {
  return timeoutMs - (now - startedAt);
}

// 위치가 하나도 없거나 유효 경로가 없는 산책은 자동으로 지우지 않고 사용자가 고르게 한다(원본·시간은 그대로 저장).
export function describeWalkForPrompt(walk, endedAt) {
  const coords = Array.isArray(walk?.coords) ? walk.coords : [];
  const noLocation = coords.length === 0;
  const noValidPath =
    noLocation || !hasValidPath(coords, normalizePauses(walk?.pauses, walk?.pausedAt, endedAt));
  return { noLocation, noValidPath };
}

// 서비스가 중단된 채 남은 이전 산책의 종료 시각(영속 값 우선, 없으면 하한 추정).
export function resolveInterruptedWalk(walk) {
  const { endedAt, estimated } = resolveEndedAt(walk);
  return { endedAt, estimated };
}

// 종료 요청에 응답할 임시 기록이 없을 때(드문 경우)의 빈 산책.
export function emptyWalkAt(endedAt) {
  return { id: String(endedAt), startedAt: endedAt, coords: [] };
}

// 같은 id가 이미 이력에 있으면 다시 저장하지 않는다(저장 직후 종료된 경우). 반환 { saved }. 저장 오류는 throw한다.
// 좌표는 필터 없는 원본, 거리·시간은 유효 샘플·실제 시작/종료 시각으로 계산한다(buildWalkRecord).
export async function persistWalkOnce({ walk, endedAt, estimated = false }, { hasWalk, saveWalk }) {
  if (await hasWalk(walk.id)) return { saved: false };
  await saveWalk(
    buildWalkRecord({
      id: walk.id,
      coords: walk.coords,
      startedAt: walk.startedAt,
      endedAt,
      endedAtEstimated: estimated,
      pauses: walk.pauses,
      trailingSamples: walk.trailingSamples,
      pausedAt: walk.pausedAt, // 일시정지 상태로 종료했으면 종료 시각까지 일시정지로 본다
    })
  );
  return { saved: true };
}

// 임시 기록 정리. 실패하면 던지지 않고 { ok:false }로 알려 호출자가 같은 id로 다시 시도하게 한다.
export async function clearWalkRecord(walkId, clearActiveWalk) {
  try {
    await clearActiveWalk(walkId);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e?.message ?? '임시 기록을 정리하지 못했습니다.' };
  }
}

// 앱 실행 때 남아 있던 진행 중 산책(일시정지 아님, 종료 시각 없음)의 연속성 판정(순수 함수).
// startedAt·일시정지 시작/재개 시각·lastAliveAt·샘플 timestamp를 시간순으로 놓고, 인접 간격(일시정지 구간 제외)이
// staleMs를 넘는 "첫 지점"을 중단 지점으로 본다. 마지막 증거부터 now까지의 간격도 같은 기준이다.
// 앱 실행 직전·직후에 네이티브가 이어 붙인 샘플이 있어도 그 앞의 공백이 그대로 잡힌다(프로세스 시작 시각에 의존하지 않는다).
// 반환: { stale:false } | { stale:true, endedAt }(endedAt = 중단 직전 증거 시각, 이 뒤 샘플은 호출자가 따로 보존).
export function evaluateRestore(walk, now, staleMs = STALE_RESTORE_MS) {
  const pauseList = normalizePauses(walk.pauses, undefined, undefined);
  const points = [walk.startedAt];
  if (typeof walk.lastAliveAt === 'number') points.push(walk.lastAliveAt);
  for (const p of pauseList) points.push(p.start, p.end);
  for (const c of Array.isArray(walk.coords) ? walk.coords : []) {
    if (c && typeof c.timestamp === 'number' && c.timestamp >= walk.startedAt) points.push(c.timestamp);
  }
  points.sort((a, b) => a - b);
  const pausedWithin = (a, b) => {
    let sum = 0;
    for (const p of pauseList) sum += Math.max(0, Math.min(p.end, b) - Math.max(p.start, a));
    return sum;
  };
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (b - a - pausedWithin(a, b) > staleMs) return { stale: true, endedAt: a };
  }
  const last = points[points.length - 1];
  if (now - last - pausedWithin(last, now) > staleMs) return { stale: true, endedAt: last };
  return { stale: false };
}

// 오래된 산책 중단 처리 순서: ① 판정 결과(종료 시각·추정 표지)를 임시 기록에 저장 → ② 서비스 정리 → ③ 중단 산책 전환.
// 저장을 먼저 하므로 정리 도중 앱이 죽거나 "나중에"를 눌러도 다음 실행이 같은 종료 시각·추정 표지로 이어진다.
// 저장이 실패해도 메모리 사본으로 이어 가고(경고), 정리가 확인되지 않으면 outcome='cleanup-pending'으로 호출자가 재시도하게 한다.
// markEnded(id, endedAt, { estimated }) → { endedAt } | null, cleanupService() → 중단 확인 여부.
export async function restoreStaleWalk({ walk, endedAt, markEnded, cleanupService, onWarn = () => {} }) {
  let persisted = endedAt;
  try {
    const marked = await markEnded(walk.id, endedAt, { estimated: true });
    if (marked && typeof marked.endedAt === 'number') persisted = marked.endedAt;
  } catch (e) {
    onWarn(e);
  }
  const stopped = await cleanupService();
  return {
    outcome: stopped ? 'interrupted' : 'cleanup-pending',
    walk: { ...walk, endedAt: persisted, endedAtEstimated: true },
  };
}

// 뒤 구간(추정 종료 시각 뒤에 들어와 거리·시간에서 뺀 샘플) 요약: 건수와 뒤 샘플의 첫~마지막 timestamp 간격(분, 반올림).
// 종료 시각~뒤 구간 사이의 공백(예: 6시간)은 세지 않는다. 샘플이 1개거나 1분 미만이면 trailingMinutes=0(화면은 "1분 미만").
// 좌표는 담지 않는다. 중단 안내와 "버리기" 확인에 쓴다.
export function summarizeTrailing(walk) {
  const list = Array.isArray(walk?.trailingSamples) ? walk.trailingSamples : [];
  if (list.length === 0) return { trailingCount: 0, trailingMinutes: 0 };
  const times = list.filter((c) => c && typeof c.timestamp === 'number').map((c) => c.timestamp);
  const span = times.length > 1 ? Math.max(...times) - Math.min(...times) : 0;
  return { trailingCount: list.length, trailingMinutes: Math.round(span / 60000) };
}

// 뒤 구간 시간 표현: 1분 미만이면 "1분 미만", 아니면 "약 N분".
export const formatTrailingSpan = (minutes) => (minutes >= 1 ? `약 ${minutes}분` : '1분 미만');

// "버리기" 전 확인 문구. 뒤 구간이 없으면 null(확인 없이 기존 흐름). 뒤 구간은 따로 저장하지 않고 함께 삭제된다(사용자 결정).
export function discardConfirmation(summary) {
  if (!summary || !(summary.trailingCount > 0)) return null;
  return {
    title: '뒤 구간도 함께 삭제됩니다',
    message: `중단 이후 위치 ${summary.trailingCount}개(${formatTrailingSpan(summary.trailingMinutes)})가 기록에서 빠져 있습니다. 버리면 이 구간도 함께 삭제되며 다시 복구할 수 없습니다.`,
  };
}
