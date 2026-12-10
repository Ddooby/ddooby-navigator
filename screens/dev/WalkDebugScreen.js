// 개발 빌드 전용 "기록 시험" 화면(NAV-05). 지도·디자인 없이 기록 모듈을 실기기에서 확인한다. 출시 화면에 노출하지 않는다(App.js에서 __DEV__ 또는 빌드 시점 EXPO_PUBLIC_WALK_DEBUG=1일 때만 등록).
// 좌표는 화면·로그에 표시하지 않는다.
import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Alert, Linking } from 'react-native';
import { useWalkSessionContext } from '../../hooks/WalkSessionProvider';
import { runHistoryMigration } from '../../services/legacyImport';
import { discardConfirmation, formatTrailingSpan } from '../../services/walkSession';
import { formatDistance, formatDuration } from '../../utils/distance';

function statusText(s) {
  if (s.lostPending) return '중단 확인 중(전환 대기)';
  if (s.pending) return '저장/버리기 대기';
  if (!s.isTracking) return s.restoring ? '복원 중' : '대기';
  if (s.isPaused) return s.pausePending ? '일시정지 확인 중…' : '일시정지됨(위치 미수집)';
  if (s.acquiring) return '수집 중 · GPS 신호 찾는 중';
  return '수집 중';
}

export default function WalkDebugScreen() {
  const s = useWalkSessionContext();
  const [message, setMessage] = useState('');
  const [importText, setImportText] = useState('이력 이관: 확인 중');
  // 이력 이전·Tracker 가져오기 결과(건수만, 좌표 없음)
  useEffect(() => {
    runHistoryMigration().then((r) => {
      const f = (x) => (x.stats ? `${x.status} 읽음${x.stats.read}·넣음${x.stats.inserted}·건너뜀${x.stats.skipped}(겹침${x.stats.conflicts})·잘못됨${x.stats.invalid}·실패${x.stats.failed}` : `${x.status}${x.error ? ` (${x.error})` : ''}`);
      setImportText(`이력 이관 · 앱 내부: ${f(r.asyncStorage)} / Tracker: ${f(r.tracker)}`);
    });
  }, []);

  const run = async (fn) => {
    const result = await fn();
    if (result && result.ok === false && result.reason !== 'busy' && result.reason !== 'invalid') {
      setMessage(`${result.reason}${result.message ? `: ${result.message}` : ''}`);
      return result;
    }
    setMessage('');
    return result;
  };

  const handleStart = async () => {
    const result = await run(s.start);
    if (result?.reason === 'permission') {
      Alert.alert('위치 권한이 필요합니다', '"앱 사용 중 허용"으로 설정해 주세요.', [
        { text: '취소', style: 'cancel' },
        { text: '설정 열기', onPress: () => Linking.openSettings() },
      ]);
    }
  };

  // 종료·약한 신호 취소(버리기) 공통: 실패하면 같은 의도로 다시 시도하거나 종료를 취소(cancelStop)한다.
  const attemptStop = async (discard) => {
    const result = discard ? await s.cancelWeakSignal() : await s.stop();
    if (result && result.ok === false && result.reason !== 'busy') {
      setMessage(`${result.reason}: ${result.message ?? ''}`);
      Alert.alert('종료하지 못했습니다', result.message ?? '', [
        { text: '취소', style: 'cancel', onPress: s.cancelStop },
        { text: '다시 시도', onPress: () => attemptStop(discard) },
      ], { cancelable: false });
    }
    return result;
  };
  const handleStop = () => attemptStop(false);
  const handleCancelWeak = () => attemptStop(true);

  const pending = s.pending;
  // 뒤 구간(중단 이후 샘플)이 있으면 버리기 전에 함께 삭제됨을 확인한다. 취소하면 아무것도 지우지 않는다.
  const handleDiscardPending = () => {
    const confirm = discardConfirmation(s.pendingSummary);
    if (!confirm) return run(s.discardPending);
    Alert.alert(confirm.title, confirm.message, [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: () => run(s.discardPending) },
    ]);
    return undefined;
  };
  const canStart = !s.isTracking && !pending && !s.lostPending && !s.restoring && !s.starting;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>기록 시험 (개발 빌드 전용)</Text>
      <Text style={styles.status} testID="status">{statusText(s)}</Text>
      <Text style={styles.stat} testID="import-result">{importText}</Text>
      <View style={styles.stats}>
        <Text style={styles.stat} testID="distance">거리 {formatDistance(s.distanceMeters)}{s.startConfirming && s.isTracking ? ' (확인 중)' : ''}</Text>
        <Text style={styles.stat}>총시간 {formatDuration(s.elapsedSeconds)}</Text>
        <Text style={styles.stat}>이동시간 {formatDuration(s.movingSeconds)}</Text>
        <Text style={styles.stat}>평균 {s.speedKmh.toFixed(1)}km/h · 일시정지 {s.pauses.length}회</Text>
      </View>
      {!!message && <Text style={styles.error}>{message}</Text>}

      {s.weakSignal && (
        <View style={styles.box}>
          <Text style={styles.boxText}>GPS 신호가 약해 출발점을 잡지 못했습니다. 그대로 시작할까요?</Text>
          <View style={styles.row}>
            <Btn label="취소(버리기)" onPress={handleCancelWeak} disabled={s.busy} />
            <Btn label="그대로 시작" onPress={s.acknowledgeWeakSignal} />
          </View>
        </View>
      )}

      {pending && (
        <View style={styles.box}>
          <Text style={styles.boxText}>
            {pending.kind === 'interrupted' ? '이전 산책이 중단되었습니다. ' : '산책 종료. '}
            {pending.noLocation
              ? '위치가 기록되지 않았습니다(시간만 저장, 거리 0).'
              : pending.noValidPath
                ? '유효 경로가 없습니다(거리 0).'
                : '저장할까요?'}
            {pending.estimated ? ' 종료 시각은 추정값입니다.' : ''}
            {pending.cleanupFailed ? ` 임시 기록 정리 실패: ${pending.message ?? ''}` : ''}
          </Text>
          {s.pendingSummary && (
            <Text style={styles.boxText}>
              거리 {formatDistance(s.pendingSummary.distanceMeters)} · 총시간 {formatDuration(s.pendingSummary.elapsedSeconds)} · 이동시간{' '}
              {formatDuration(s.pendingSummary.movingSeconds)} · 일시정지 {s.pendingSummary.pauseCount}회 · 샘플 {s.pendingSummary.sampleCount}개
            </Text>
          )}
          {s.pendingSummary?.trailingCount > 0 && (
            <Text style={styles.error} testID="trailing-warning">
              뒤 구간 위치 {s.pendingSummary.trailingCount}개({formatTrailingSpan(s.pendingSummary.trailingMinutes)})는 이 기록에 포함되지 않습니다. 저장하면 보존만 되고, 버리면 함께 삭제됩니다.
            </Text>
          )}
          <View style={styles.row}>
            {pending.intent === 'discard' ? (
              <Btn label="정리 다시 시도" onPress={() => run(s.discardPending)} />
            ) : (
              <>
                <Btn label={pending.cleanupFailed ? '정리 다시 시도' : '저장'} onPress={() => run(s.savePending)} />
                <Btn label="버리기" onPress={handleDiscardPending} />
              </>
            )}
            <Btn label="나중에" onPress={s.postponePending} />
          </View>
        </View>
      )}

      <View style={styles.row}>
        <Btn label="시작" onPress={handleStart} disabled={!canStart || s.busy} />
        <Btn
          label={s.isPaused ? '다시 시작' : '일시정지'}
          onPress={() => run(s.isPaused ? s.resume : s.pause)}
          disabled={!s.isTracking || s.busy || s.lostPending}
        />
        <Btn label="종료" onPress={handleStop} onPressIn={s.markEndIntent} disabled={!s.isTracking || s.busy} />
      </View>
    </ScrollView>
  );
}

function Btn({ label, onPress, onPressIn, disabled }) {
  return (
    <TouchableOpacity style={[styles.btn, disabled && styles.btnDisabled]} onPress={onPress} onPressIn={onPressIn} disabled={disabled}>
      <Text style={styles.btnText}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, paddingTop: 56, gap: 12 },
  title: { fontSize: 18, fontWeight: '700' },
  status: { fontSize: 16, fontWeight: '600', color: '#166534' },
  stats: { gap: 4 },
  stat: { fontSize: 15, color: '#111827' },
  error: { color: '#b91c1c' },
  box: { padding: 12, borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, gap: 8 },
  boxText: { fontSize: 14, color: '#111827' },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  btn: { backgroundColor: '#22c55e', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 8 },
  btnDisabled: { backgroundColor: '#9ca3af' },
  btnText: { color: '#fff', fontWeight: '700' },
});
