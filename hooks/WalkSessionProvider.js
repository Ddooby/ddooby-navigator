// 산책 기록 세션을 앱 최상위에서 단일 인스턴스로 유지한다(NAV-05 리뷰 지적 4).
// 하트비트·표시 갱신·pending·endRequest·약한 신호·busy는 이 Provider의 수명을 따르고, 화면은 구독만 한다.
// 화면이 언마운트·재마운트돼도 상태와 하트비트가 끊기지 않는다.
import React, { createContext, useContext } from 'react';
import useWalkSession from './useWalkSession';

const WalkSessionContext = createContext(null);

export function WalkSessionProvider({ children }) {
  const session = useWalkSession();
  return <WalkSessionContext.Provider value={session}>{children}</WalkSessionContext.Provider>;
}

// 화면에서 쓰는 훅. Provider 밖에서 부르면 두 번째 인스턴스가 생기지 않도록 오류로 막는다.
export function useWalkSessionContext() {
  const session = useContext(WalkSessionContext);
  if (!session) throw new Error('useWalkSessionContext는 WalkSessionProvider 안에서만 쓸 수 있습니다.');
  return session;
}
