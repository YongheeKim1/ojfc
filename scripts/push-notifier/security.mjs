/**
 * 오지FC 보안 설정 (GitHub Actions '보안 설정' 워크플로에서 수동 실행)
 *
 *   STEP=check     현재 상태 점검 (아무것도 바꾸지 않음)
 *   STEP=accounts  이메일/비밀번호 로그인 켜기 + 기존 멤버를 Firebase 로그인 계정으로 옮기기
 *   STEP=rules     firestore.rules 배포 (DB 잠금)
 *   STEP=strip     DB 에 남은 비밀번호(PIN) 칸 삭제 — 새 로그인이 잘 되는 것을 확인한 뒤에
 *   STEP=unlock    비상 복구: DB 를 다시 열어둠 (예전 상태)
 *
 * 저장소가 공개라 실행 기록도 공개됩니다 → PIN·이름은 절대 출력하지 않고 개수만 출력합니다.
 */
import admin from 'firebase-admin';
import { readFileSync } from 'node:fs';

const PROJECT = 'azfc-a460e';
const EMAIL_DOMAIN = 'ojifc.local';
const authPassword = (pin) => `ojfc-${pin}`;
const nameKey = (name) => encodeURIComponent(String(name).trim());

const svc = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || 'null');
if (!svc) { console.error('FIREBASE_SERVICE_ACCOUNT 시크릿이 없습니다.'); process.exit(1); }
const cred = admin.credential.cert(svc);
admin.initializeApp({ credential: cred });
const db = admin.firestore();
const auth = admin.auth();

async function toolkit(method, path, body) {
  const { access_token } = await cred.getAccessToken();
  const res = await fetch(`https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}${path}`, {
    method,
    headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, json: text ? JSON.parse(text) : {} };
}

async function emailLoginEnabled() {
  const r = await toolkit('GET', '/config');
  if (!r.ok) return { enabled: false, why: `${r.status} ${r.json?.error?.message ?? ''}` };
  return { enabled: !!r.json?.signIn?.email?.enabled && r.json?.signIn?.email?.passwordRequired !== false };
}

async function enableEmailLogin() {
  const r = await toolkit('PATCH', '/config?updateMask=signIn.email.enabled,signIn.email.passwordRequired', {
    signIn: { email: { enabled: true, passwordRequired: true } },
  });
  if (!r.ok) throw new Error(`이메일 로그인 켜기 실패: ${r.status} ${r.json?.error?.message ?? ''}`);
}

async function check() {
  const snap = await db.collection('members').get();
  let withPin = 0, migrated = 0, noPin = 0;
  snap.forEach(d => {
    if (d.get('password')) withPin++; else noPin++;
    if (d.get('authEmail')) migrated++;
  });
  const idx = await db.collection('loginIndex').get();
  const login = await emailLoginEnabled();
  console.log(`멤버 ${snap.size}명 | DB에 PIN 남아있음 ${withPin} | PIN 없음 ${noPin} | 로그인 계정 연결됨 ${migrated}`);
  console.log(`loginIndex ${idx.size}개 | 이메일 로그인 ${login.enabled ? '켜짐' : '꺼짐'} ${login.why ?? ''}`);
}

async function accounts() {
  if (!(await emailLoginEnabled()).enabled) {
    await enableEmailLogin();
    console.log('이메일/비밀번호 로그인을 켰습니다.');
  }
  const snap = await db.collection('members').get();
  let created = 0, updated = 0, skipped = 0, failed = 0;
  for (const d of snap.docs) {
    const pin = d.get('password');
    const name = d.get('name');
    if (!pin || !name) { skipped++; continue; }
    const email = d.get('authEmail') || `${d.id}@${EMAIL_DOMAIN}`;
    try {
      try {
        await auth.createUser({ uid: d.id, email, password: authPassword(pin) });
        created++;
      } catch (e) {
        if (e.code !== 'auth/uid-already-exists' && e.code !== 'auth/email-already-exists') throw e;
        await auth.updateUser(d.id, { email, password: authPassword(pin) });
        updated++;
      }
      await d.ref.update({ authEmail: email });
      await db.collection('loginIndex').doc(nameKey(name))
        .set({ emails: admin.firestore.FieldValue.arrayUnion(email) }, { merge: true });
    } catch (e) {
      failed++;
      console.error(`멤버 1명 실패: ${e.code ?? e.message}`);
    }
  }
  console.log(`계정 생성 ${created} | 갱신 ${updated} | PIN 없어 건너뜀 ${skipped} | 실패 ${failed}`);
  if (failed) process.exit(1);
}

async function deployRules(source) {
  const ruleset = await admin.securityRules().releaseFirestoreRulesetFromSource(source);
  console.log(`규칙 배포 완료 (${ruleset.name})`);
}

const API_KEY = 'AIzaSyB4D5SF3is411Wirbf67tLFVEc3AQmUINo';

// 실제 앱과 같은 방식으로 로그인이 되는지 확인
async function canSignIn(email, pin) {
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: authPassword(pin), returnSecureToken: false }),
  });
  return res.ok;
}

async function strip() {
  const snap = await db.collection('members').get();
  let n = 0, kept = 0;
  for (const d of snap.docs) {
    const pin = d.get('password');
    if (pin === undefined) continue;
    const email = d.get('authEmail');
    // 새 로그인이 실제로 되는 멤버만 PIN 삭제 (안 되면 남겨둠)
    if (!email || !pin || !(await canSignIn(email, pin))) { kept++; continue; }
    await d.ref.update({ password: admin.firestore.FieldValue.delete() });
    n++;
  }
  console.log(`로그인 확인 후 DB 에서 PIN ${n}개 삭제 | 확인 실패로 남겨둠 ${kept}`);
}

// 보안 점검용 테스트 계정(zz 로 시작하는 이름) 정리
async function cleanupTest() {
  const snap = await db.collection('members').get();
  let n = 0;
  for (const d of snap.docs) {
    const name = String(d.get('name') ?? '');
    if (!name.startsWith('zz')) continue;
    await auth.deleteUser(d.id).catch(() => {});
    await db.collection('loginIndex').doc(nameKey(name)).delete();
    await db.collection('avatars').doc(d.id).delete().catch(() => {});
    await d.ref.delete();
    n++;
  }
  console.log(`테스트 계정 ${n}개 삭제`);
}

// 관리자 지정 (이름으로, 동명이인이면 중단)
async function grantAdmin(name) {
  if (!name) throw new Error('이름(name)을 입력하세요');
  const snap = await db.collection('members').where('name', '==', name.trim()).get();
  if (snap.size !== 1) throw new Error(`해당 이름의 멤버가 ${snap.size}명이라 중단합니다`);
  const d = snap.docs[0];
  if (d.get('role') === 'admin' || d.get('role') === 'coach') { console.log('이미 관리자입니다'); return; }
  await d.ref.update({ role: 'admin' });
  console.log('관리자로 지정했습니다');
}

// 알림 등록 현황 (개수만 출력)
async function pushStats() {
  const [tokens, members] = await Promise.all([db.collection('pushTokens').get(), db.collection('members').get()]);
  const ids = new Set(members.docs.map(d => d.id));
  const byMember = new Map();
  const now = Date.now();
  let recent = 0;
  tokens.forEach(d => {
    const m = d.get('memberId') || '';
    byMember.set(m, (byMember.get(m) || 0) + 1);
    if (now - (d.get('updatedAt') || 0) < 14 * 86400000) recent++;
  });
  const reg = [...byMember.keys()].filter(id => ids.has(id)).length;
  console.log(`알림 등록 기기 ${tokens.size}대 | 등록한 멤버 ${reg}/${members.size}명 | 최근 2주 안에 앱을 연 기기 ${recent}대`);
}

const step = process.env.STEP || 'check';
console.log(`단계: ${step}`);
if (step === 'check') await check();
else if (step === 'accounts') { await accounts(); await check(); }
else if (step === 'rules') await deployRules(readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'));
else if (step === 'strip') { await strip(); await cleanupTest(); await check(); }
else if (step === 'push-stats') await pushStats();
else if (step === 'grant-admin') await grantAdmin(process.env.TARGET_NAME);
else if (step === 'unlock') {
  await deployRules(`rules_version = '2';
service cloud.firestore { match /databases/{database}/documents { match /{document=**} { allow read, write: if true; } } }`);
}
else { console.error('알 수 없는 단계'); process.exit(1); }
