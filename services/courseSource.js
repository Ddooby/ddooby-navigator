// 코스 목록을 돌려주는 인터페이스(NAV-01a). 화면은 이 함수만 안다.
//   - 기본(배포 포함): 빈 목록 → 화면이 "코스 준비 중"을 보여 준다. 현장 확인 코스를 가져오는 방식은 사용자 승인 전이라 구현하지 않았다.
//   - EXPO_PUBLIC_WALK_DEBUG=1 빌드만: 현재 위치를 중심으로 실행 시 만든 가짜 순환 코스 2개(verified=false).
// 가짜 코스 모듈은 변수가 1일 때만 require한다(배포 번들에서 제거, WORKFLOW 9절 점검 대상).
import { validateCourse } from '../domain/course';

const fake = process.env.EXPO_PUBLIC_WALK_DEBUG === '1' ? require('./dev/fakeCourses') : null;

// 가짜 코스는 앱 세션 동안 한 번만 만들어 캐시한다(복원·재진입 때도 같은 모양, 위치 요청도 한 번). 실패·빈 결과는 캐시하지 않는다.
let fakeCache = null;

// 항상 배열을 돌려준다(실패·잘못된 코스는 제외). 화면은 빈 배열이면 "코스 준비 중"을 보인다.
export async function listCourses() {
  if (!fake) return [];
  try {
    if (fakeCache) return fakeCache;
    const courses = (await fake.buildFakeCourses()).filter((c) => validateCourse(c).ok);
    if (courses.length > 0) fakeCache = courses;
    return courses;
  } catch {
    return [];
  }
}
