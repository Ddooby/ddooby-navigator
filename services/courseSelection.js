// 산책 중인 코스 id를 로컬에 보관한다(NAV-01a). 앱을 다시 열어 수집이 복원됐을 때 어떤 코스였는지 찾기 위한 값이다.
// 코스 좌표는 저장하지 않고 id만 저장한다(좌표는 courseSource가 돌려준다). 실패해도 산책 기록에는 영향이 없다.
import AsyncStorage from '@react-native-async-storage/async-storage';

const SELECTED_KEY = '@nav_selected_course_id';
const INTRO_KEY = '@nav_intro_seen';

export async function saveSelectedCourseId(id) {
  try {
    await AsyncStorage.setItem(SELECTED_KEY, String(id));
  } catch {
    // 무시
  }
}
export async function loadSelectedCourseId() {
  try {
    return await AsyncStorage.getItem(SELECTED_KEY);
  } catch {
    return null;
  }
}
export async function clearSelectedCourseId() {
  try {
    await AsyncStorage.removeItem(SELECTED_KEY);
  } catch {
    // 무시
  }
}
// 첫 사용 안내를 이미 봤는지. 읽기 실패 시 "봤다"로 보아 화면을 막지 않는다.
export async function hasSeenIntro() {
  try {
    return (await AsyncStorage.getItem(INTRO_KEY)) === '1';
  } catch {
    return true;
  }
}
export async function markIntroSeen() {
  try {
    await AsyncStorage.setItem(INTRO_KEY, '1');
  } catch {
    // 무시
  }
}
