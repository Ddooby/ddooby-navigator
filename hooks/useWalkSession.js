// 산책 기록 세션 훅(NAV-05). Tracker의 useLocation 흐름(hooks/useWalkCollector.js) 위에, Tracker에서 HomeScreen에만 있던
// 필수 동작을 올려 화면이 상태 표시와 버튼만 하게 한다:
//   - 3초 하트비트 루프(앱이 화면에 있을 때만, 일시정지 확인 재시도 포함)
//   - 첫 종료 요청 시각 보존(재시도·실패 취소에도 같은 값)
//   - 저장 멱등성(hasWalk)·임시 기록 정리 재시도(clearActiveWalk)
//   - 시작 후 30초 안에 유효 샘플이 없을 때의 약한 신호 상태
//   - 서비스가 중단된 채 남은 이전 산책의 저장/버리기 상태(종료 시각 하한 추정 resolveEndedAt)
// 규칙 판단은 services/walkSession.js(순수 함수, 자동 시험)에 있다.
import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { AppState } from 'react-native';
import useWalkCollector from './useWalkCollector';
import { clearActiveWalk } from '../services/activeWalk';
import { saveWalk, hasWalk } from '../services/walkStorage';
import {
  ALIVE_HEARTBEAT_MS,
  calculateElapsedSeconds,
  calculateMovingSeconds,
  calculateSpeedKmh,
  sumSegmentsDistance,
  buildWalkRecord,
  cutWalkAtEnd,
} from '../domain/track';
import {
  shouldRunHeartbeat,
  nextEndRequest,
  endRequestAfterCancel,
  signalRemainingMs,
  describeWalkForPrompt,
  resolveInterruptedWalk,
  emptyWalkAt,
  persistWalkOnce,
  clearWalkRecord,
  summarizeTrailing,
} from '../services/walkSession';

// pending(저장/버리기 대기): { walk, endedAt, estimated, kind: 'finished' | 'interrupted', noLocation, noValidPath,
//   cleanupFailed, message? } | null
// 액션 반환(화면은 메시지 표시만): { ok: true, ... } | { ok: false, reason, message? }
export default function useWalkSession() {
  const collector = useWalkCollector();
  const {
    isTracking,
    isPaused,
    pausePending,
    pausedAt,
    pauses,
    startedAt,
    segments,
    lostPending,
    acquiring,
    interruptedWalk,
    heartbeat,
    startTracking,
    pauseTracking,
    resumeTracking,
    stopTracking,
    resetTracking,
  } = collector;

  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const setBusyFlag = useCallback((value) => {
    busyRef.current = value;
    setBusy(value);
  }, []);

  // 첫 종료 요청 시각: 저장/버리기로 끝나거나 종료를 취소하면 비운다. 서비스 중단이 확정되면 hook이 메타에 영속화한다.
  const endRequestRef = useRef(null);
  const lastStopFailureRef = useRef(null);
  const lastStopDiscardRef = useRef(false);
  const [pending, setPending] = useState(null);
  // 약한 신호 안내는 "안내를 띄운 산책(startedAt)"과 같고 아직 신호를 찾는 중일 때만 보인다(파생값).
  const [weakSignalFor, setWeakSignalFor] = useState(null);
  const weakSignal = !!startedAt && weakSignalFor === startedAt && acquiring;
  const weakSignalShownForRef = useRef(null);
  const [now, setNow] = useState(() => Date.now());

  // 화면 시간 = now - startedAt. now는 표시용 1초 갱신이고, 잠금·백그라운드에서 돌아오면 즉시 갱신한다.
  useEffect(() => {
    if (!isTracking || !startedAt) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNow(Date.now());
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [isTracking, startedAt]);

  // 하트비트 루프: 앱이 화면에 있는 동안 ALIVE_HEARTBEAT_MS마다 그리고 화면 복귀 즉시 서비스·권한을 확인하고
  // lastAliveAt을 기록한다. 일시정지 확인 대기(pausePending)·lost 전환 재시도(lostPending) 중에도 돈다.
  useEffect(() => {
    if (!shouldRunHeartbeat({ isTracking, isPaused, pausePending, lostPending })) return undefined;
    let timer = null;
    const stopTimer = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const beat = () => {
      heartbeat().then(
        (status) => {
          if (status === 'lost') stopTimer();
        },
        () => {}
      );
    };
    const startTimer = () => {
      if (timer) return;
      beat();
      timer = setInterval(beat, ALIVE_HEARTBEAT_MS);
    };
    if (AppState.currentState === 'active') startTimer();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') startTimer();
      else stopTimer();
    });
    return () => {
      stopTimer();
      sub.remove();
    };
  }, [isTracking, isPaused, pausePending, lostPending, heartbeat]);

  // 시작 후 30초 안에 유효 샘플(accuracy ≤ 20m)이 없으면 약한 신호 상태를 켠다(산책당 한 번).
  useEffect(() => {
    if (!acquiring || !startedAt || weakSignalShownForRef.current === startedAt) return undefined;
    const show = () => {
      weakSignalShownForRef.current = startedAt;
      setWeakSignalFor(startedAt);
    };
    const remaining = signalRemainingMs(startedAt, Date.now());
    if (remaining <= 0) {
      show();
      return undefined;
    }
    const id = setTimeout(show, remaining);
    return () => clearTimeout(id);
  }, [acquiring, startedAt]);

  // 저장/버리기 대기 상태를 만든다. 저장은 끝났는데 임시 기록만 남은 경우는 다시 묻지 않고 정리만 한다.
  const preparePending = useCallback(
    async (walkIn, endedAt, estimated, kind) => {
      // 추정 종료 시각 뒤 샘플(앱 실행 뒤 이어 붙은 수집 등)은 거리·시간에서 빼고 trailingSamples로 따로 보존한다.
      const walk = cutWalkAtEnd(walkIn, endedAt, estimated);
      setBusyFlag(true);
      try {
        if (await hasWalk(walk.id)) {
          const cleared = await clearWalkRecord(walk.id, clearActiveWalk);
          if (cleared.ok) {
            endRequestRef.current = null;
            resetTracking();
            setBusyFlag(false);
            return { ok: true, alreadySaved: true };
          }
          setPending({ walk, endedAt, estimated, kind, ...describeWalkForPrompt(walk, endedAt), cleanupFailed: true, message: cleared.message });
          return { ok: true, alreadySaved: true, cleanupFailed: true };
        }
      } catch {
        // 이력 조회 실패는 무시하고 저장/버리기를 묻는다.
      }
      setPending({ walk, endedAt, estimated, kind, ...describeWalkForPrompt(walk, endedAt), cleanupFailed: false });
      return { ok: true };
    },
    [resetTracking, setBusyFlag]
  );

  // 서비스가 중단된 채 남은 이전 산책 → 저장/버리기 대기
  useEffect(() => {
    if (!interruptedWalk) return;
    const { endedAt, estimated } = resolveInterruptedWalk(interruptedWalk);
    preparePending(interruptedWalk, endedAt, estimated, 'interrupted');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interruptedWalk]);

  const start = useCallback(async () => {
    // 중단 전환(임시 기록 읽기)이 끝나기 전에는 새 산책을 시작하지 않는다.
    if (busyRef.current || lostPending || pending) return { ok: false, reason: 'busy' };
    // 권한 대화·서비스 시작 중에는 다른 시작·종료·일시정지를 막는다.
    setBusyFlag(true);
    setStarting(true);
    let result;
    try {
      result = await startTracking();
      if (!result.ok && result.reason === 'pending-walk') {
        const { endedAt, estimated } = resolveInterruptedWalk(result.walk);
        await preparePending(result.walk, endedAt, estimated, 'interrupted'); // busy는 pending이 닫힐 때 풀린다
      }
    } catch (e) {
      result = { ok: false, reason: 'start-failed', message: e?.message ?? String(e) };
    } finally {
      setStarting(false);
      if (!(result && !result.ok && result.reason === 'pending-walk')) setBusyFlag(false);
    }
    return result;
  }, [setBusyFlag, lostPending, pending, startTracking, preparePending]);

  const pause = useCallback(async () => {
    if (busyRef.current || lostPending || !isTracking || isPaused) return { ok: false, reason: 'invalid' };
    setBusyFlag(true);
    try {
      return await pauseTracking(Date.now());
    } catch (e) {
      return { ok: false, reason: 'pause-failed', message: e?.message ?? String(e) };
    } finally {
      setBusyFlag(false);
    }
  }, [lostPending, isTracking, isPaused, pauseTracking, setBusyFlag]);

  const resume = useCallback(async () => {
    if (busyRef.current || lostPending || !isTracking || !isPaused) return { ok: false, reason: 'invalid' };
    setBusyFlag(true);
    try {
      return await resumeTracking(Date.now());
    } catch (e) {
      return { ok: false, reason: 'resume-failed', message: e?.message ?? String(e) };
    } finally {
      setBusyFlag(false);
    }
  }, [lostPending, isTracking, isPaused, resumeTracking, setBusyFlag]);

  // 정리 후 세션 초기화(저장/버리기 완료). 정리에 실패하면 pending을 유지하고 cleanupFailed로 알린다.
  const finishWalk = useCallback(
    async (walk, context) => {
      const cleared = await clearWalkRecord(walk.id, clearActiveWalk);
      if (!cleared.ok) {
        setPending({ ...context, cleanupFailed: true, message: cleared.message });
        setBusyFlag(false);
        return { ok: false, reason: 'cleanup-failed', message: cleared.message };
      }
      endRequestRef.current = null;
      setPending(null);
      resetTracking();
      setBusyFlag(false);
      return { ok: true };
    },
    [resetTracking, setBusyFlag]
  );

  // 종료. discard=true면 저장 여부를 묻지 않고 기록을 버린다("신호가 약합니다" → 취소).
  // 실패하면 { ok:false, reason: 'stop-failed' | 'stop-unconfirmed' | 'read-failed', message }: 호출자는 stop()을 다시 부르거나
  // cancelStop()으로 종료를 취소한다(요청 시각은 보존).
  const stop = useCallback(
    async ({ discard = false } = {}) => {
      if (busyRef.current) return { ok: false, reason: 'busy' };
      setBusyFlag(true);
      // 실패한 종료와 다른 의도(버리기↔일반 종료)로 다시 종료하면 이전 요청 시각을 이어 쓰지 않는다.
      if (lastStopFailureRef.current && lastStopDiscardRef.current !== discard) {
        endRequestRef.current = endRequestAfterCancel(endRequestRef.current, lastStopFailureRef.current);
      }
      lastStopDiscardRef.current = discard;
      endRequestRef.current = nextEndRequest(endRequestRef.current, Date.now());
      const endedAt = endRequestRef.current;

      let result;
      try {
        result = await stopTracking(endedAt);
      } catch (e) {
        result = { ok: false, reason: 'stop-failed', message: e?.message ?? String(e) };
      }
      if (!result.ok) {
        lastStopFailureRef.current = result.reason;
        setBusyFlag(false);
        return { ok: false, reason: result.reason, message: result.message };
      }
      lastStopFailureRef.current = null;

      const walk = result.walk ?? emptyWalkAt(endedAt);
      if (discard) {
        const done = await finishWalk(walk, { walk, endedAt, estimated: false, kind: 'finished', intent: 'discard', ...describeWalkForPrompt(walk, endedAt) });
        return done.ok ? { ok: true, discarded: true } : done;
      }
      // 영속화된 종료 시각(재시도 시 처음 값)을 우선 사용한다.
      return preparePending(walk, walk.endedAt ?? endedAt, false, 'finished');
    },
    [stopTracking, finishWalk, preparePending, setBusyFlag]
  );

  // 종료 실패 뒤 사용자가 취소: 수집 중임이 확인된 경우만 요청 시각을 비운다.
  const cancelStop = useCallback(() => {
    endRequestRef.current = endRequestAfterCancel(endRequestRef.current, lastStopFailureRef.current);
    lastStopFailureRef.current = null;
    setBusyFlag(false);
  }, [setBusyFlag]);

  // 저장 → 임시 기록 정리. 저장이 실패하면 임시 기록을 보존한다. 정리만 실패한 경우 다시 부르면 정리만 재시도한다(멱등).
  const savePending = useCallback(async () => {
    if (!pending) return { ok: false, reason: 'invalid' };
    // 버리기 의도로 끝낸 산책은 정리 실패 뒤에도 저장하지 않는다(정리만 다시 시도).
    if (pending.intent === 'discard') return { ok: false, reason: 'discard-only', message: '버리기로 종료한 기록은 저장할 수 없습니다.' };
    setBusyFlag(true);
    try {
      await persistWalkOnce(pending, { hasWalk, saveWalk });
    } catch (e) {
      setBusyFlag(false);
      return { ok: false, reason: 'save-failed', message: e?.message ?? '산책 기록을 저장하지 못했습니다.' };
    }
    return finishWalk(pending.walk, pending);
  }, [pending, finishWalk, setBusyFlag]);

  const discardPending = useCallback(async () => {
    if (!pending) return { ok: false, reason: 'invalid' };
    setBusyFlag(true);
    return finishWalk(pending.walk, pending);
  }, [pending, finishWalk, setBusyFlag]);

  // "나중에": 기록을 남긴 채 닫는다(다음 시작 때 pending-walk 경로로 다시 묻는다).
  const postponePending = useCallback(() => {
    setPending(null);
    setBusyFlag(false);
  }, [setBusyFlag]);

  // 종료 버튼을 누르는 순간(onPressIn) 호출: 서비스 확인 후 lastAliveAt만 기록한다(전환 없음). 보조 수단이며 실패는 무시한다.
  const markEndIntent = useCallback(() => {
    if (!isTracking) return;
    heartbeat({ transition: false }).catch(() => {});
  }, [isTracking, heartbeat]);

  const acknowledgeWeakSignal = useCallback(() => setWeakSignalFor(null), []);
  // 취소(버리기). 일반 종료와 같은 결과 계약: 실패하면 안내를 그대로 두고 { ok:false, reason, message }를 돌려주며,
  // 호출자는 cancelWeakSignal()을 다시 부르거나 cancelStop()으로 종료를 취소한다. 성공하면 산책이 초기화되어 안내가 사라진다.
  const cancelWeakSignal = useCallback(() => stop({ discard: true }), [stop]);

  // 저장/버리기 대기 중인 산책의 요약(저장될 값과 같은 계산).
  const pendingSummary = useMemo(() => {
    if (!pending) return null;
    const r = buildWalkRecord({
      id: pending.walk.id,
      coords: pending.walk.coords,
      startedAt: pending.walk.startedAt,
      endedAt: pending.endedAt,
      endedAtEstimated: pending.estimated,
      pauses: pending.walk.pauses,
      pausedAt: pending.walk.pausedAt,
    });
    return { distanceMeters: r.distanceMeters, elapsedSeconds: r.elapsedSeconds, movingSeconds: r.movingSeconds, pauseCount: (r.pauses ?? []).length, sampleCount: pending.walk.coords.length, ...summarizeTrailing(pending.walk) };
  }, [pending]);

  const distanceMeters = sumSegmentsDistance(segments);
  const elapsedSeconds = isTracking && startedAt ? calculateElapsedSeconds(startedAt, now) : 0;
  const movingSeconds =
    isTracking && startedAt ? calculateMovingSeconds(startedAt, now, pauses, pausedAt ?? undefined) : 0;
  const speedKmh = calculateSpeedKmh(distanceMeters, movingSeconds);

  return {
    // 상태
    isTracking,
    isPaused,
    pausePending,
    acquiring,
    lostPending,
    restoring: collector.restoring,
    busy,
    starting,
    weakSignal,
    pending,
    pendingSummary,
    startedAt,
    pausedAt,
    pauses,
    // 표시값
    currentLocation: collector.currentLocation,
    heading: collector.heading,
    segments,
    startConfirming: collector.startConfirming,
    validCoords: collector.validCoords,
    distanceMeters,
    elapsedSeconds,
    movingSeconds,
    speedKmh,
    // 액션
    start,
    pause,
    resume,
    stop,
    cancelStop,
    markEndIntent,
    savePending,
    discardPending,
    postponePending,
    acknowledgeWeakSignal,
    cancelWeakSignal,
  };
}
