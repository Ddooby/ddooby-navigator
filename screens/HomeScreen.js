// 첫 화면: 시간(15/30분) 선택(NAV-01a, 디자인 B b-01). 코스가 없으면 "코스 준비 중", 처음이면 안내, 중단된 산책이 있으면 저장/버리기.
// 릴리스 빌드에서는 위치 요청을 하지 않는다(코스 목록만 본다). 시험용(WALK_DEBUG) 빌드는 가짜 코스를 만들 때 처음 한 번 요청한다. 수집 중이면 산책 화면으로 보낸다.
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, StyleSheet } from 'react-native';
import { useWalkSessionContext } from '../hooks/WalkSessionProvider';
import useCourses from '../hooks/useCourses';
import { hasSeenIntro, markIntroSeen } from '../services/courseSelection';
import PendingPanel from '../components/PendingPanel';
import { StateView, PrimaryButton } from '../components/ui';
import { colors, radius, font, spacing } from '../ui/theme';

const flagImage = require('../assets/states-src/b-01-first-use-r1.png');

export default function HomeScreen({ navigation, route }) {
  const s = useWalkSessionContext();
  const { courses, loading } = useCourses();
  const [intro, setIntro] = useState(false);

  useEffect(() => {
    let alive = true;
    hasSeenIntro().then((seen) => alive && setIntro(!seen));
    return () => {
      alive = false;
    };
  }, []);

  // 수집 중(앱을 다시 열어 복원된 경우 포함)이면 산책 화면으로.
  useEffect(() => {
    if (s.isTracking && !s.restoring && navigation.isFocused?.() !== false) navigation.navigate('Walking');
  }, [s.isTracking, s.restoring, navigation]);

  let body;
  if (s.restoring) {
    body = <ActivityIndicator color={colors.accent} />;
  } else if (s.pending) {
    body = <PendingPanel session={s} />;
  } else if (s.lostPending) {
    body = <Text style={styles.muted}>산책 상태를 확인하고 있어요…</Text>;
  } else if (intro) {
    body = (
      <StateView
        testID="intro"
        image={flagImage}
        title="처음이에요"
        body={'15분 또는 30분 순환 코스를 골라 걸어 보세요. 출발한 곳으로 돌아오는 길이에요.\n예상 시간은 걷는 속도에 따라 달라지고, 길 상태와 안전은 직접 살펴 주세요.'}
      >
        <PrimaryButton
          label="시작하기"
          onPress={() => {
            markIntroSeen();
            setIntro(false);
          }}
        />
      </StateView>
    );
  } else if (loading) {
    body = <ActivityIndicator color={colors.accent} />;
  } else if (courses.length === 0) {
    body = <StateView testID="no-courses" image={flagImage} title="코스 준비 중" body="아직 걸을 수 있는 코스가 없어요. 코스가 준비되면 여기에서 고를 수 있어요." />;
  } else {
    body = (
      <View style={styles.cards} testID="course-list">
        {courses.map((c, i) => (
          <TouchableOpacity
            key={c.id}
            testID={`course-${c.minutes}`}
            style={[styles.card, i === 0 && styles.cardFirst]}
            onPress={() => navigation.navigate('CoursePreview', { course: c })}
          >
            <View style={styles.cardText}>
              <Text style={styles.minutes}>{c.minutes}분</Text>
              <Text style={styles.kind}>{c.verified ? '평지 순환' : '순환 · 시험용 코스'}</Text>
              <Text style={styles.meta}>{(c.lengthMeters / 1000).toFixed(1)} km</Text>
            </View>
            <View style={styles.chevron}>
              <Text style={styles.chevronText}>›</Text>
            </View>
          </TouchableOpacity>
        ))}
      </View>
    );
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.container}>
      <Text style={styles.brand}>뚜비</Text>
      <Text style={styles.title}>점심 산책</Text>
      <Text style={styles.sub}>쓸 수 있는 시간에 맞춰 골라요.</Text>
      {route?.params?.saved ? <Text style={styles.notice} testID="saved-notice">기록을 마쳤어요.</Text> : null}
      <View style={styles.body}>{body}</View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  container: { padding: spacing.screen, paddingTop: 56, gap: 8 },
  brand: { fontSize: font.heading, fontWeight: '700', color: colors.text },
  title: { fontSize: font.display, fontWeight: '800', color: colors.text, marginTop: 24 },
  sub: { fontSize: font.body, color: colors.textMuted },
  notice: { fontSize: font.body, color: colors.accent, marginTop: 8 },
  body: { marginTop: 24 },
  muted: { color: colors.textMuted, textAlign: 'center' },
  cards: { gap: spacing.gap },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, padding: 22 },
  cardFirst: { backgroundColor: colors.surfaceTint },
  cardText: { flex: 1, gap: 4 },
  minutes: { fontSize: font.big, fontWeight: '800', color: colors.text },
  kind: { fontSize: font.heading, fontWeight: '700', color: colors.text },
  meta: { fontSize: font.body, color: colors.textMuted, marginTop: 6 },
  chevron: { width: 52, height: 52, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  chevronText: { fontSize: 30, color: colors.accent, marginTop: -4 },
});
