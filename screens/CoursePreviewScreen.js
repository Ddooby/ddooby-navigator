// 코스 미리보기(NAV-01a, 디자인 B b-02): 지도, 예상 소요·예상 복귀 시각, 시작. 위치 권한 거부 상태도 여기서 보인다.
// 이 화면은 위치를 구독하지 않는다(코스 선과 출발점만 그린다). 위치 수집은 시작 뒤 수집 훅만 한다.
import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, Linking, StyleSheet } from 'react-native';
import { useWalkSessionContext } from '../hooks/WalkSessionProvider';
import { estimateDurationSeconds, expectedReturnAt, formatClock } from '../domain/course';
import { saveSelectedCourseId } from '../services/courseSelection';
import CourseMap from '../components/CourseMap';
import { StateView, PrimaryButton, SecondaryButton } from '../components/ui';
import { colors, radius, font, spacing } from '../ui/theme';

const deniedImage = require('../assets/states-src/b-02-permission-denied-r1.png');

export default function CoursePreviewScreen({ navigation, route }) {
  const s = useWalkSessionContext();
  const course = route?.params?.course;
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState('');

  if (!course) {
    return (
      <View style={styles.root}>
        <StateView testID="no-course" title="코스를 찾지 못했어요" body="처음 화면에서 코스를 다시 골라 주세요.">
          <PrimaryButton label="처음으로" onPress={() => navigation.navigate('Home')} />
        </StateView>
      </View>
    );
  }

  const handleStart = async () => {
    setError('');
    const r = await s.start();
    if (r?.ok) {
      await saveSelectedCourseId(course.id);
      navigation.replace('Walking', { course });
    } else if (r?.reason === 'permission') {
      setDenied(true);
    } else if (r?.reason === 'busy' || r?.reason === 'pending-walk') {
      setError('이전 산책 기록을 먼저 정리해 주세요.');
      navigation.navigate('Home');
    } else if (r) {
      setError(r.message ?? '산책을 시작하지 못했어요. 다시 시도해 주세요.');
    }
  };

  if (denied) {
    return (
      <View style={styles.root}>
        <StateView testID="permission-denied" image={deniedImage} title="위치 권한이 필요해요" body={'산책 기록을 위해 "앱 사용 중 허용"이 필요해요. 설정에서 바꿔 주세요.'}>
          <PrimaryButton label="설정 열기" onPress={() => Linking.openSettings()} />
          <SecondaryButton label="다시 시도" onPress={() => setDenied(false)} />
        </StateView>
      </View>
    );
  }

  const durationSec = estimateDurationSeconds(course.lengthMeters);
  const returnAt = expectedReturnAt(Date.now(), durationSec);
  const canStart = !s.busy && !s.starting && !s.isTracking && !s.pending && !s.lostPending && !s.restoring;
  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity testID="back" style={styles.back} onPress={() => navigation.goBack()}>
          <Text style={styles.backText}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>코스 미리보기</Text>
      </View>
      <Text style={styles.title}>{course.minutes}분 {course.verified ? '평지 순환' : '순환 (시험용)'}</Text>
      <Text style={styles.sub}>{(course.lengthMeters / 1000).toFixed(1)} km</Text>
      {!course.verified && <Text style={styles.note} testID="unverified-note">현장에서 확인한 코스가 아니에요. 시험용이에요.</Text>}
      <View style={styles.mapBox}>
        <CourseMap points={course.points} start={course.start} interactive={false} style={styles.map} />
      </View>
      <View style={styles.card}>
        <Text style={styles.cardLabel}>예상 복귀 시간</Text>
        <Text style={styles.clock} testID="return-clock">{formatClock(returnAt)}</Text>
        <Text style={styles.cardSub}>지금 출발하면 약 {Math.round(durationSec / 60)}분 걸려요. 걷는 속도에 따라 달라질 수 있어요.</Text>
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}
      <PrimaryButton testID="start" label="출발" onPress={handleStart} disabled={!canStart} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background, padding: spacing.screen, paddingTop: 56 },
  container: { gap: 12, paddingBottom: 24 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  back: { width: 48, height: 48, borderRadius: 16, backgroundColor: colors.surfaceTint, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 30, color: colors.text, marginTop: -4 },
  headerTitle: { fontSize: font.heading, fontWeight: '700', color: colors.text },
  title: { fontSize: font.title, fontWeight: '800', color: colors.text, marginTop: 8 },
  sub: { fontSize: font.body, color: colors.textMuted },
  note: { fontSize: font.caption, color: colors.danger },
  mapBox: { height: 280, borderRadius: radius.card, overflow: 'hidden', backgroundColor: colors.mapBackground },
  map: { flex: 1 },
  card: { backgroundColor: colors.surfaceTint, borderRadius: radius.card, padding: 20, gap: 4 },
  cardLabel: { fontSize: font.heading, fontWeight: '700', color: colors.text },
  clock: { fontSize: 44, fontWeight: '800', color: colors.text },
  cardSub: { fontSize: font.caption, color: colors.textMuted },
  error: { color: colors.danger, fontSize: font.body },
});
