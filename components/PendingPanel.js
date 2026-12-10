// 저장/버리기 대기(종료 직후·중단된 산책 발견) 패널(NAV-01a). 결과 화면(NAV-02/NAV-12)은 아직 없어 간단한 자리표시다.
// 뒤 구간(중단 이후 샘플)이 있으면 버리기 전에 삭제 확인을 반드시 거친다(NAV-01 완료 기준).
import React, { useState } from 'react';
import { View, Text, Alert, StyleSheet } from 'react-native';
import { discardConfirmation, formatTrailingSpan } from '../services/walkSession';
import { formatDistance, formatDuration } from '../utils/distance';
import { StateView, PrimaryButton, SecondaryButton } from './ui';
import { colors, font } from '../ui/theme';

const interruptedImage = require('../assets/states-src/b-04-interrupted-r1.png');

export default function PendingPanel({ session: s }) {
  const [message, setMessage] = useState('');
  const pending = s.pending;
  if (!pending) return null;
  const sum = s.pendingSummary;

  const run = async (fn) => {
    const r = await fn();
    setMessage(r && r.ok === false && r.reason !== 'busy' && r.reason !== 'invalid' ? `${r.message ?? r.reason}` : '');
    return r;
  };
  const onDiscard = () => {
    const confirm = discardConfirmation(sum);
    if (!confirm) return run(s.discardPending);
    Alert.alert(confirm.title, confirm.message, [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: () => run(s.discardPending) },
    ]);
    return undefined;
  };

  const interrupted = pending.kind === 'interrupted';
  const lead = pending.noLocation
    ? '위치가 기록되지 않았어요(시간만 저장, 거리 0).'
    : pending.noValidPath
      ? '유효한 경로가 없어요(거리 0).'
      : '이 기록을 저장할까요?';
  return (
    <StateView testID="pending-panel" image={interrupted ? interruptedImage : null} title={interrupted ? '이전 산책이 중단됐어요' : '산책을 마쳤어요'} body={`${lead}${pending.estimated ? ' 종료 시각은 추정값이에요.' : ''}`}>
      {sum && (
        <Text style={styles.summary} testID="pending-summary">
          거리 {formatDistance(sum.distanceMeters)} · 총시간 {formatDuration(sum.elapsedSeconds)} · 이동시간 {formatDuration(sum.movingSeconds)}
        </Text>
      )}
      {sum?.trailingCount > 0 && (
        <Text style={styles.warn} testID="trailing-warning">
          뒤 구간 위치 {sum.trailingCount}개({formatTrailingSpan(sum.trailingMinutes)})는 이 기록에 포함되지 않아요. 저장하면 보존만 되고, 버리면 함께 삭제돼요.
        </Text>
      )}
      {pending.cleanupFailed && <Text style={styles.warn}>임시 기록 정리에 실패했어요. {pending.message ?? ''}</Text>}
      {!!message && <Text style={styles.warn}>{message}</Text>}
      {pending.intent === 'discard' ? (
        <PrimaryButton label="정리 다시 시도" onPress={() => run(s.discardPending)} disabled={s.busy} />
      ) : (
        <>
          <PrimaryButton testID="pending-save" label={pending.cleanupFailed ? '정리 다시 시도' : '저장'} onPress={() => run(s.savePending)} disabled={s.busy} />
          <SecondaryButton testID="pending-discard" label="버리기" onPress={onDiscard} disabled={s.busy} />
        </>
      )}
      <SecondaryButton testID="pending-later" label="나중에" onPress={s.postponePending} />
    </StateView>
  );
}

const styles = StyleSheet.create({
  summary: { fontSize: font.body, color: colors.text, textAlign: 'center' },
  warn: { fontSize: font.caption, color: colors.danger, textAlign: 'center', lineHeight: 19 },
});
