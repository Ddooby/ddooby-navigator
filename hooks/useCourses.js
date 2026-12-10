// 코스 목록을 한 번 불러온다(NAV-01a). { courses, loading }. 실패·빈 목록은 courses=[]로 돌려 "코스 준비 중"을 보여 준다.
import { useEffect, useState } from 'react';
import { listCourses } from '../services/courseSource';

export default function useCourses() {
  const [state, setState] = useState({ courses: [], loading: true });
  useEffect(() => {
    let alive = true;
    listCourses().then(
      (courses) => alive && setState({ courses: Array.isArray(courses) ? courses : [], loading: false }),
      () => alive && setState({ courses: [], loading: false })
    );
    return () => {
      alive = false;
    };
  }, []);
  return state;
}
