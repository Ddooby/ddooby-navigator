// 새 흐름 화면의 공용 조각(NAV-01a). 값은 ui/theme.js에서만 가져온다.
import React from 'react';
import { View, Text, Image, TouchableOpacity, StyleSheet } from 'react-native';
import { colors, radius, font } from '../ui/theme';

export function PrimaryButton({ label, onPress, disabled, onPressIn, testID }) {
  return (
    <TouchableOpacity testID={testID} style={[styles.primary, disabled && styles.disabled]} onPress={onPress} onPressIn={onPressIn} disabled={disabled}>
      <Text style={styles.primaryText}>{label}</Text>
    </TouchableOpacity>
  );
}

export function SecondaryButton({ label, onPress, disabled, onPressIn, testID }) {
  return (
    <TouchableOpacity testID={testID} style={[styles.secondary, disabled && styles.disabled]} onPress={onPress} onPressIn={onPressIn} disabled={disabled}>
      <Text style={styles.secondaryText}>{label}</Text>
    </TouchableOpacity>
  );
}

// 상태 화면(첫 사용·권한 거부·정확도 낮음·중단 발견): 일러스트 + 제목 + 설명 + 아래에 버튼들(children).
export function StateView({ image, title, body, children, testID }) {
  return (
    <View style={styles.state} testID={testID}>
      {image ? <Image source={image} style={styles.stateImage} resizeMode="contain" /> : null}
      <Text style={styles.stateTitle}>{title}</Text>
      {body ? <Text style={styles.stateBody}>{body}</Text> : null}
      <View style={styles.stateActions}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  primary: { backgroundColor: colors.accent, borderRadius: radius.button, paddingVertical: 18, alignItems: 'center' },
  primaryText: { color: colors.onAccent, fontSize: font.heading, fontWeight: '700' },
  secondary: { backgroundColor: colors.surface, borderRadius: radius.button, borderWidth: 1, borderColor: colors.border, paddingVertical: 18, alignItems: 'center' },
  secondaryText: { color: colors.text, fontSize: font.heading, fontWeight: '700' },
  disabled: { opacity: 0.45 },
  state: { alignItems: 'center', gap: 12, paddingVertical: 8 },
  stateImage: { width: 200, height: 200 },
  stateTitle: { fontSize: 22, fontWeight: '800', color: colors.text, textAlign: 'center' },
  stateBody: { fontSize: font.body, color: colors.textMuted, textAlign: 'center', lineHeight: 22 },
  stateActions: { alignSelf: 'stretch', gap: 10, marginTop: 8 },
});
