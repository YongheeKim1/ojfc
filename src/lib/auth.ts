// 로그인 (Firebase 인증)
//  - 멤버는 지금처럼 "이름 + 비밀번호(PIN)" 로 로그인합니다.
//  - 내부적으로는 멤버마다 Firebase 계정(가짜 이메일 + PIN 기반 비밀번호)이 있고,
//    DB 에는 비밀번호를 저장하지 않습니다.
//  - 로그인 전에는 DB 를 읽을 수 없으므로, 이름 → 로그인 이메일 목록만 loginIndex 에 공개해 둡니다.
import { initializeApp, deleteApp } from 'firebase/app';
import {
  getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut,
} from 'firebase/auth';
import { doc, getDoc, setDoc, arrayUnion, arrayRemove } from 'firebase/firestore';
import { auth, db, firebaseConfig } from './firebase';
import type { Member, Position } from './types';

const EMAIL_DOMAIN = 'ojifc.local';

/** Firebase 는 비밀번호가 6자 이상이어야 해서 PIN 앞에 고정 문자열을 붙입니다 */
export function authPassword(pin: string): string {
  return `ojfc-${pin}`;
}

function newLoginEmail(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}@${EMAIL_DOMAIN}`;
}

/** loginIndex 문서 ID (이름에 / 가 들어가도 안전하게) */
export function nameKey(name: string): string {
  return encodeURIComponent(name.trim());
}

async function addToIndex(name: string, email: string) {
  await setDoc(doc(db, 'loginIndex', nameKey(name)), { emails: arrayUnion(email) }, { merge: true });
}

async function removeFromIndex(name: string, email: string) {
  await setDoc(doc(db, 'loginIndex', nameKey(name)), { emails: arrayRemove(email) }, { merge: true });
}

function isWrongPassword(err: unknown): boolean {
  const code = (err as { code?: string })?.code ?? '';
  return code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found';
}

export class LoginError extends Error {}

/** 이름 + PIN 으로 로그인 → 멤버 정보 */
export async function loginWithPin(name: string, pin: string): Promise<Member> {
  const idx = await getDoc(doc(db, 'loginIndex', nameKey(name)));
  const emails: string[] = idx.exists() ? (idx.data().emails ?? []) : [];
  if (emails.length === 0) throw new LoginError('등록되지 않은 이름입니다');

  // 같은 이름이 여러 명이면 PIN 이 맞는 사람으로 로그인됩니다
  for (const email of emails) {
    try {
      const cred = await signInWithEmailAndPassword(auth, email, authPassword(pin));
      const snap = await getDoc(doc(db, 'members', cred.user.uid));
      if (!snap.exists()) {
        await signOut(auth);
        continue; // 삭제된 멤버
      }
      return { ...(snap.data() as Member), id: snap.id };
    } catch (err) {
      if (isWrongPassword(err)) continue;
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/too-many-requests') throw new LoginError('시도가 너무 많습니다. 잠시 후 다시 해주세요');
      if (code === 'auth/network-request-failed') throw new LoginError('네트워크를 확인해주세요');
      throw err;
    }
  }
  throw new LoginError('비밀번호가 일치하지 않습니다');
}

/** 새로 등록 (본인) → 계정 생성 + 멤버 저장 + 로그인 */
export async function registerSelf(name: string, positions: Position[], pin: string): Promise<Member> {
  const email = newLoginEmail();
  const cred = await createUserWithEmailAndPassword(auth, email, authPassword(pin));
  const member: Member = {
    id: cred.user.uid,
    name: name.trim(),
    positions,
    pomCount: 0,
    createdAt: Date.now(),
    authEmail: email,
  };
  await setDoc(doc(db, 'members', member.id), member);
  await addToIndex(member.name, email);
  return member;
}

/**
 * 관리자가 다른 멤버를 추가 (초기 PIN 지정).
 * 관리자 본인의 로그인이 풀리지 않도록 별도 인스턴스로 계정을 만듭니다.
 */
export async function createMemberAccount(name: string, positions: Position[], pin: string): Promise<Member> {
  const email = newLoginEmail();
  const tmp = initializeApp(firebaseConfig, `add-${Date.now()}`);
  let uid: string;
  try {
    const tmpAuth = getAuth(tmp);
    const cred = await createUserWithEmailAndPassword(tmpAuth, email, authPassword(pin));
    uid = cred.user.uid;
    await signOut(tmpAuth);
  } finally {
    await deleteApp(tmp);
  }
  const member: Member = {
    id: uid,
    name: name.trim(),
    positions,
    pomCount: 0,
    createdAt: Date.now(),
    authEmail: email,
  };
  await setDoc(doc(db, 'members', member.id), member);
  await addToIndex(member.name, email);
  return member;
}

/** 이름이 바뀌면 로그인 색인도 옮깁니다 */
export async function moveLoginName(oldName: string, newName: string, email?: string) {
  if (!email || oldName.trim() === newName.trim()) return;
  await addToIndex(newName, email);
  await removeFromIndex(oldName, email);
}

/** 멤버 삭제 시 로그인 색인에서 제거 */
export async function dropLoginName(name: string, email?: string) {
  if (!email) return;
  await removeFromIndex(name, email);
}

export async function signOutAuth() {
  await signOut(auth).catch(() => {});
}

/** PIN 오류 메시지 (등록 시) */
export function registerErrorMessage(err: unknown): string {
  if (err instanceof LoginError) return err.message;
  const code = (err as { code?: string })?.code ?? '';
  if (code === 'auth/weak-password') return '비밀번호가 너무 짧습니다';
  if (code === 'auth/network-request-failed') return '네트워크를 확인해주세요';
  if (code === 'auth/operation-not-allowed') return '로그인 설정이 아직 준비되지 않았습니다. 관리자에게 알려주세요';
  return '처리하지 못했습니다. 다시 시도해주세요';
}
