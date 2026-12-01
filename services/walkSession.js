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

// 앱 실행 때 남아 있던 진행 중 산책(일시정지 아님, 종료 시각 없음)의 마지막 생존 증거 시각(ms).
// processStartedAt 이후에 네이티브가 새로 수집한 샘플은 이전 산책이 살아 있었다는 증거가 아니므로 제외한다.
export function lastAliveEvidence(walk, processStartedAt) {
  const lastResume = Array.isArray(walk.pauses)
    ? walk.pauses.reduce((max, p) => (p && typeof p.end === 'number' && p.end > max ? p.end : max), walk.startedAt)
    : walk.startedAt;
  let evidence = Math.max(walk.startedAt, lastResume, typeof walk.lastAliveAt === 'number' ? walk.lastAliveAt : walk.startedAt);
  for (const c of Array.isArray(walk.coords) ? walk.coords : []) {
    if (c && typeof c.timestamp === 'number' && c.timestamp <= processStartedAt && c.timestamp > evidence) {
      evidence = c.timestamp;
    }
  }
  return evidence;
}

// 복원 판정(순수 함수). 공백이 STALE_RESTORE_MS를 넘으면 { stale: true, walk }: walk는 생존 증거 시각 이후 샘플을 잘라낸
// 사본이라 resolveInterruptedWalk가 종료 시각을 증거 시각(estimated=true)으로 계산하고, 저장 거리·시간에 실행 뒤 샘플이
// 들어가지 않는다. 임시 기록 원본(AsyncStorage)은 건드리지 않는다. 10분 이하면 { stale: false }.
export function evaluateRestore(walk, processStartedAt, staleMs = STALE_RESTORE_MS) {
  const evidenceAt = lastAliveEvidence(walk, processStartedAt);
  if (processStartedAt - evidenceAt <= staleMs) return { stale: false, evidenceAt };
  const coords = (Array.isArray(walk.coords) ? walk.coords : []).filter(
    (c) => !(c && typeof c.timestamp === 'number' && c.timestamp > evidenceAt)
  );
  return { stale: true, evidenceAt, walk: { ...walk, coords } };
}
