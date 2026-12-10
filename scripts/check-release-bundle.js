#!/usr/bin/env node
// 릴리스 점검(NAV-05): 개발용 기록 시험 화면이 배포물에 없는지 확인한다.
//   node scripts/check-release-bundle.js            환경·.env*·새로 내보낸 번들 검사
//   node scripts/check-release-bundle.js <APK 경로>  위 검사 + APK 안 assets/index.android.bundle 검사(최종 방어선)
// 1) 이 셸에 EXPO_PUBLIC_WALK_DEBUG가 설정돼 있으면 실패(배포 빌드와 같은 셸에서 실행해야 의미가 있다).
// 2) .env* 파일에 EXPO_PUBLIC_WALK_DEBUG가 없어야 한다.
// 3) 변수 없이 --clear로 내보낸 번들과(주어졌다면) APK 안 번들에 'WalkDebug'가 0건이어야 한다.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
// 한글 문자열은 minify 때 \uXXXX로 바뀌어 검사할 수 없으므로 라우트·컴포넌트 이름(영문)만 본다.
// 'FakeCourseDev'는 services/dev/fakeCourses.js의 표식 문자열(가짜 순환 코스, NAV-01a)이다.
const FORBIDDEN = ['WalkDebug', 'FakeCourseDev'];
let tmp = null;
const fail = (msg) => {
  console.error(`실패: ${msg}`);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(1);
};

if (process.env.EXPO_PUBLIC_WALK_DEBUG !== undefined) {
  fail('이 셸에 EXPO_PUBLIC_WALK_DEBUG가 설정돼 있습니다. 배포 빌드 셸에서는 unset 하세요(`unset EXPO_PUBLIC_WALK_DEBUG`).');
}
for (const f of fs.readdirSync(root).filter((n) => n.startsWith('.env'))) {
  if (/EXPO_PUBLIC_WALK_DEBUG/.test(fs.readFileSync(path.join(root, f), 'utf8'))) fail(`${f}에 EXPO_PUBLIC_WALK_DEBUG가 있습니다. 명령행에서만 지정하세요.`);
}

const checkText = (label, text) => {
  for (const s of FORBIDDEN) if (text.includes(s)) fail(`${label}에 '${s}'가 있습니다.`);
};

tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nav-release-check-'));
// 바이트코드를 만들지 않고 내보내 문자열을 직접 검사한다(--clear로 Metro 변환 캐시를 쓰지 않는다).
const r = spawnSync('npx', ['expo', 'export', '--clear', '--platform', 'android', '--no-bytecode', '--output-dir', tmp], { cwd: root, stdio: 'inherit' });
if (r.status !== 0) fail('expo export 실패');
const jsDir = path.join(tmp, '_expo', 'static', 'js', 'android');
const files = fs.existsSync(jsDir) ? fs.readdirSync(jsDir).filter((n) => n.endsWith('.js')) : [];
if (files.length === 0) fail('검사할 번들(.js)을 찾지 못했습니다.');
for (const f of files) checkText(`번들 ${f}`, fs.readFileSync(path.join(jsDir, f), 'utf8'));
let summary = `번들 ${files.length}개`;

const apk = process.argv[2];
if (apk) {
  if (!fs.existsSync(apk)) fail(`산출물이 없습니다: ${apk}`);
  // APK는 zip이다. Hermes 바이트코드에도 문자열 리터럴은 남으므로 latin1로 읽어 바이트 그대로 검사한다.
  const u = spawnSync('unzip', ['-p', apk, 'assets/index.android.bundle'], { maxBuffer: 256 * 1024 * 1024 });
  if (u.status !== 0 || !u.stdout || u.stdout.length === 0) fail(`${apk}에서 assets/index.android.bundle을 읽지 못했습니다(AAB는 지원하지 않습니다).`);
  checkText(`APK ${path.basename(apk)}의 index.android.bundle`, u.stdout.toString('latin1'));
  summary += `, APK 번들 1개`;
}

fs.rmSync(tmp, { recursive: true, force: true });
tmp = null;
console.log(`통과: ${summary}에서 ${FORBIDDEN.join(', ')} 0건`);
