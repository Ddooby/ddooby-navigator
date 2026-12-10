// 화면 디자인 토큰(NAV-01a). 디자인 B(보라) 시안 PNG(assets/screens-src/b-*.png)에서 눈으로 읽은 값이다.
// 강조 #4C3B72, 배경 #FBF9F4는 확정 값이고 나머지는 시안 근사치 — 디자인 토큰 파일이 확보되면 이 한 곳만 고친다.
export const colors = {
  accent: '#4C3B72',
  background: '#FBF9F4',
  surface: '#FFFFFF',
  surfaceTint: '#EDEAF5', // 보라 카드 배경
  border: '#D4D0E0',
  text: '#23213A',
  textMuted: '#5B5870',
  mapBackground: '#EDEFEE',
  track: '#DBD7E5', // 진행도 막대 바탕
  walked: '#8E80B0', // 지나온 구간(코스 선보다 옅게)
  danger: '#B3261E',
  onAccent: '#FFFFFF',
};

export const radius = { card: 24, button: 28, chip: 20 };
export const spacing = { screen: 24, gap: 16 };

// 글자 크기(시안 1080px 폭 기준 → dp 환산 근사)
export const font = {
  title: 30,
  display: 40,
  heading: 18,
  body: 15,
  caption: 13,
  big: 44,
};
