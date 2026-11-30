import { registerRootComponent } from 'expo';

import App from './App';
// 위치 수집 task는 앱 진입점 최상위에서 import 해야 한다(headless 실행 시에도 등록되도록).
import './services/locationTask';

registerRootComponent(App);
