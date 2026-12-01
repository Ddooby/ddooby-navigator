#!/usr/bin/env node
// 릴리스 번들 점검(NAV-05): 개발용 기록 시험 화면이 배포 번들에 없는지 확인한다.
// 1) .env* 파일에 EXPO_PUBLIC_WALK_DEBUG가 없어야 한다.  2) 변수 없이 Metro 캐시를 지우고 내보낸 번들에 'WalkDebug' 문자열이 0건이어야 한다.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
// 한글 문자열은 minify 때 \uXXXX로 바뀌어 검사할 수 없으므로 라우트·컴포넌트 이름(영문)만 본다.
const FORBIDDEN = ['WalkDebug'];
const fail = (msg) => {
  console.error(`실패: ${msg}`);
  process.exit(1);
};

for (const f of fs.readdirSync(root).filter((n) => n.startsWith('.env'))) {
  if (/EXPO_PUBLIC_WALK_DEBUG/.test(fs.readFileSync(path.join(root, f), 'utf8'))) fail(`${f}에 EXPO_PUBLIC_WALK_DEBUG가 있습니다. 명령행에서만 지정하세요.`);
}

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'nav-release-check-'));
const env = { ...process.env };
delete env.EXPO_PUBLIC_WALK_DEBUG;
// 바이트코드를 만들지 않고 내보내 문자열을 직접 검사한다(--clear로 Metro 변환 캐시를 쓰지 않는다).
const r = spawnSync('npx', ['expo', 'export', '--clear', '--platform', 'android', '--no-bytecode', '--output-dir', out], { cwd: root, env, stdio: 'inherit' });
if (r.status !== 0) fail('expo export 실패');

const jsDir = path.join(out, '_expo', 'static', 'js', 'android');
const files = fs.existsSync(jsDir) ? fs.readdirSync(jsDir).filter((n) => n.endsWith('.js')) : [];
if (files.length === 0) fail('검사할 번들(.js)을 찾지 못했습니다.');
for (const f of files) {
  const text = fs.readFileSync(path.join(jsDir, f), 'utf8');
  for (const s of FORBIDDEN) if (text.includes(s)) fail(`번들 ${f}에 '${s}'가 있습니다.`);
}
fs.rmSync(out, { recursive: true, force: true });
console.log(`통과: 번들 ${files.length}개에서 ${FORBIDDEN.join(', ')} 0건`);
