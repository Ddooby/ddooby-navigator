// 산책 중 화면(NAV-01a, 디자인 B b-03). 진행도·남은 거리는 코스 위 최근접점 기반의 표시용 근사치이고,
// 도착·완료 판정은 하지 않는다(NAV-02 범위, 출발지 반경으로 완료를 판정하지 않는다).
// 이 화면은 위치를 직접 요청하지 않는다. 현재 위치는 세션(수집 훅)이 주는 값만 쓰므로 일시정지 중 앱 내 위치 요청은 없다.
// 단서: 이는 릴리스 빌드 기준이다. EXPO_PUBLIC_WALK_DEBUG=1 빌드의 가짜 코스(services/dev/fakeCourses)는 처음 한 번 위치를 요청한다(이후 캐시).
// 알려진 한계(리뷰 낮음 2): 진행도의 전체 탐색 폴백은 왕복형(가는 길·오는 길이 가까운) 코스에서 반대편 다리로 건너뛸 수 있다. 실제 코스 모양을 본 뒤 NAV-01 후속에서 정한다.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, Alert, StyleSheet } from 'react-native';
import { useWalkSessionContext } from '../hooks/WalkSessionProvider';
import { courseProgress, estimateDurationSeconds, expectedReturnAt, formatClock } from '../domain/course';
import { loadSelectedCourseId, clearSelectedCourseId } from '../services/courseSelection';
import { listCourses } from '../services/courseSource';
import { formatDistance, formatDuration } from '../utils/distance';
import CourseMap from '../components/CourseMap';
import PendingPanel from '../components/PendingPanel';
import { StateView, PrimaryButton, SecondaryButton } from '../components/ui';
import { colors, radius, font, spacing } from '../ui/theme';

const lowAccuracyImage = require('../assets/states-src/b-03-low-accuracy-r1.png');
const OFF_COURSE_NOTE_M = 60;

export default function WalkingScreen({ navigation, route }) {
  const s = useWalkSessionContext();
  const [course, setCourse] = useState(route?.params?.course ?? null);
  const [message, setMessage] = useState('');
  const seenTracking = useRef(false);
  // 직전 진행값. 처음(복원 포함)에는 0이 아니라 걸은 거리(코스 길이로 상한)로 시드한다 — 출발점=도착점이라 0에서 시작하면
  // 끝 근처에서 재개한 산책이 0%로 보인다(NAV-01a 리뷰 중간 1).
  const prevProgress = useRef(null);
  // 종료 뒤 사용자가 고른 결과: 'saved' | 'discarded' | 'postponed' | null. 저장 성공일 때만 완료 문구를 띄우고, "나중에"는 코스 id를 남긴다.
  const outcomeRef = useRef(null);

  // 앱을 다시 열어 복원된 산책이면 코스 id로 코스를 찾는다(못 찾으면 코스 없이 기록만 보여 준다).
  useEffect(() => {
    if (course) return undefined;
    let alive = true;
    (async () => {
      const id = await loadSelectedCourseId();
      if (!id) return;
      const found = (await listCourses()).find((c) => c.id === id);
      if (alive && found) setCourse(found);
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [course]);

  // 산책이 끝나고 저장/버리기까지 정리되면 처음 화면으로. 시작 직후 isTracking 반영 전에 돌아가지 않게 한 번 수집 중이었던 뒤에만.
  useEffect(() => {
    if (s.isTracking) seenTracking.current = true;
    else if (seenTracking.current && !s.pending && !s.lostPending && !s.restoring && !s.starting && !s.busy) {
      if (outcomeRef.current !== 'postponed') clearSelectedCourseId();
      navigation.replace('Home', { saved: outcomeRef.current === 'saved' });
    }
  }, [s.isTracking, s.pending, s.lostPending, s.restoring, s.starting, s.busy, navigation]);

  const prog = useMemo(() => {
    if (!course || !s.currentLocation) return null;
    const prev = prevProgress.current ?? Math.min(s.distanceMeters ?? 0, course.lengthMeters);
    return courseProgress(s.currentLocation, course, prev);
    // distanceMeters는 시드에만 쓰므로 의존성에서 뺀다(위치가 바뀔 때만 계산).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [course, s.currentLocation]);
  useEffect(() => {
    if (prog) prevProgress.current = prog.progressMeters;
  }, [prog]);

  const attemptStop = async (discard) => {
    const r = discard ? await s.cancelWeakSignal() : await s.stop();
    if (r && r.ok === false && r.reason !== 'busy') {
      setMessage(`${r.message ?? r.reason}`);
      Alert.alert('종료하지 못했어요', r.message ?? '', [
        { text: '취소', style: 'cancel', onPress: s.cancelStop },
        { text: '다시 시도', onPress: () => attemptStop(discard) },
      ], { cancelable: false });
    } else setMessage('');
    return r;
  };

  // PendingPanel에는 결과를 기록하는 래퍼를 넘긴다(저장 성공/버리기 성공/나중에).
  const panelSession = {
    ...s,
    savePending: async () => {
      const r = await s.savePending();
      if (r?.ok) outcomeRef.current = 'saved';
      return r;
    },
    discardPending: async () => {
      const r = await s.discardPending();
      if (r?.ok) outcomeRef.current = 'discarded';
      return r;
    },
    postponePending: () => {
      outcomeRef.current = 'postponed';
      s.postponePending();
    },
  };

  if (s.pending) {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.container}>
        <PendingPanel session={panelSession} />
      </ScrollView>
    );
  }

  if (s.weakSignal) {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.container}>
        <StateView testID="low-accuracy" image={lowAccuracyImage} title="위치 신호가 약해요" body="출발 위치를 아직 잡지 못했어요. 하늘이 트인 곳에서 잠시 기다리거나 그대로 시작할 수 있어요.">
          <PrimaryButton label="그대로 시작" onPress={s.acknowledgeWeakSignal} />
          <SecondaryButton label="취소(기록 버리기)" onPress={() => attemptStop(true)} disabled={s.busy} />
        </StateView>
      </ScrollView>
    );
  }

  const remainingMeters = prog ? prog.remainingMeters : course?.lengthMeters ?? 0;
  const remainingSec = estimateDurationSeconds(remainingMeters);
  const returnAt = expectedReturnAt(Date.now(), remainingSec);
  const percent = prog ? Math.round(prog.ratio * 100) : 0;
  const confirming = s.startConfirming && s.isTracking && !s.isPaused;
  const status = s.lostPending ? '산책 상태를 확인하고 있어요…' : s.isPaused ? (s.pausePending ? '일시정지 확인 중…' : '일시정지됨 · 위치를 기록하지 않아요') : s.acquiring ? '위치 신호 찾는 중' : '위치 신호 수신 중';

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.container}>
      <Text style={styles.header}>산책 중</Text>
      {course ? (
        <View style={styles.mapBox}>
          <CourseMap
            points={course.points}
            start={course.start}
            current={s.currentLocation ? { ...s.currentLocation, heading: s.heading ?? 0 } : null}
            walked={s.segments}
            style={styles.map}
          />
        </View>
      ) : (
        <Text style={styles.muted} testID="no-course-info">코스 정보를 찾지 못해 기록만 이어 가요.</Text>
      )}
      <View style={styles.card}>
        <Text style={styles.cardLabel}>남은 복귀 예상 시간</Text>
        <Text style={styles.big} testID="remaining">{course ? `약 ${Math.max(0, Math.round(remainingSec / 60))}분` : '-'}</Text>
        {course && <Text style={styles.cardSub}>예상 복귀 {formatClock(returnAt)} · 참고용이에요</Text>}
        <View style={styles.chip}><Text style={styles.chipText} testID="status">{status}</Text></View>
        {course && (
          <>
            <View style={styles.rowBetween}>
              <Text style={styles.cardLabel}>코스 진행도</Text>
              <Text style={styles.cardLabel} testID="percent">{percent}%</Text>
            </View>
            <View style={styles.track}><View style={[styles.fill, { width: `${percent}%` }]} /></View>
            {prog && prog.offMeters > OFF_COURSE_NOTE_M && <Text style={styles.cardSub} testID="off-course">코스에서 떨어져 있어요. 진행도는 참고용이에요.</Text>}
          </>
        )}
        <Text style={styles.stat} testID="distance">걸은 거리 {formatDistance(s.distanceMeters)}{confirming ? ' (확인 중)' : ''}</Text>
        {course && <Text style={styles.stat}>남은 거리 약 {formatDistance(remainingMeters)}</Text>}
        <Text style={styles.stat}>경과 {formatDuration(s.elapsedSeconds)} · 이동 {formatDuration(s.movingSeconds)}</Text>
      </View>
      {!!message && <Text style={styles.error}>{message}</Text>}
      <SecondaryButton
        testID="pause-resume"
        label={s.isPaused ? '다시 시작' : '일시정지'}
        onPress={async () => {
          const r = await (s.isPaused ? s.resume : s.pause)();
          if (r && r.ok === false && r.reason !== 'busy' && r.reason !== 'invalid') setMessage(r.message ?? r.reason);
          else setMessage('');
        }}
        disabled={!s.isTracking || s.busy || s.lostPending}
      />
      <PrimaryButton testID="end" label="산책 종료" onPress={() => attemptStop(false)} onPressIn={s.markEndIntent} disabled={!s.isTracking || s.busy} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  container: { padding: spacing.screen, paddingTop: 56, gap: 12, paddingBottom: 24 },
  header: { fontSize: font.heading, fontWeight: '700', color: colors.text },
  mapBox: { height: 300, borderRadius: radius.card, overflow: 'hidden', backgroundColor: colors.mapBackground },
  map: { flex: 1 },
  muted: { color: colors.textMuted },
  card: { backgroundColor: colors.surfaceTint, borderRadius: radius.card, padding: 20, gap: 6 },
  cardLabel: { fontSize: font.heading, fontWeight: '700', color: colors.text },
  big: { fontSize: font.big, fontWeight: '800', color: colors.text },
  cardSub: { fontSize: font.caption, color: colors.textMuted },
  chip: { alignSelf: 'flex-start', backgroundColor: colors.surface, borderRadius: radius.chip, paddingHorizontal: 14, paddingVertical: 8, marginVertical: 4 },
  chipText: { fontSize: font.body, fontWeight: '700', color: colors.text },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  track: { height: 12, borderRadius: 6, backgroundColor: colors.track, overflow: 'hidden' },
  fill: { height: 12, borderRadius: 6, backgroundColor: colors.accent },
  stat: { fontSize: font.body, color: colors.text },
  error: { color: colors.danger, fontSize: font.body },
});
