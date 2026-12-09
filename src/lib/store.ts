import { db, PUSH_WORKER_URL } from './firebase';
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot,
  query, orderBy, deleteField
} from 'firebase/firestore';
import { Member, Guest, Match, Position, Announcement, Feedback, Tactic, DuesMonth, DuesExpense } from './types';
import { computeAllStats, slotRate, pairRate, slotLinkWeight } from './stats';

// ──────────────────────────────────────────
// 로컬 캐시 (동기 접근용) + Firestore 동기화
// ──────────────────────────────────────────

let membersCache: Member[] = [];
let guestsCache: Guest[] = [];
let matchesCache: Match[] = [];
let announcementsCache: Announcement[] = [];
let feedbacksCache: Feedback[] = [];
let tacticsCache: Tactic[] = [];
let duesCache: DuesMonth[] = [];
let initialized = false;

type Listener = () => void;
const listeners: Set<Listener> = new Set();

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function notify() {
  listeners.forEach(fn => fn());
}

// Firestore 실시간 구독 시작
export function initFirestore() {
  if (initialized) return;
  initialized = true;

  // Members
  const membersRef = collection(db, 'members');
  onSnapshot(query(membersRef, orderBy('createdAt', 'asc')), (snap) => {
    membersCache = snap.docs.map(d => ({ id: d.id, ...d.data() } as Member));
    notify();
  });

  // Guests
  const guestsRef = collection(db, 'guests');
  onSnapshot(query(guestsRef, orderBy('createdAt', 'asc')), (snap) => {
    guestsCache = snap.docs.map(d => ({ id: d.id, ...d.data() } as Guest));
    notify();
  });

  // Matches
  const matchesRef = collection(db, 'matches');
  onSnapshot(query(matchesRef, orderBy('date', 'desc')), (snap) => {
    matchesCache = snap.docs.map(d => ({ id: d.id, ...d.data() } as Match));
    notify();
  });

  // Announcements (전체 공지)
  const annRef = collection(db, 'announcements');
  onSnapshot(query(annRef, orderBy('createdAt', 'desc')), (snap) => {
    announcementsCache = snap.docs.map(d => ({ id: d.id, ...d.data() } as Announcement));
    notify();
  });

  // Feedbacks (개별 편지)
  const fbRef = collection(db, 'feedbacks');
  onSnapshot(query(fbRef, orderBy('createdAt', 'desc')), (snap) => {
    feedbacksCache = snap.docs.map(d => ({ id: d.id, ...d.data() } as Feedback));
    notify();
  });

  // Tactics (전술 보드)
  const tcRef = collection(db, 'tactics');
  onSnapshot(query(tcRef, orderBy('updatedAt', 'desc')), (snap) => {
    tacticsCache = snap.docs.map(d => ({ id: d.id, ...d.data() } as Tactic));
    notify();
  });

  // Dues (회비 장부)
  const duesRef = collection(db, 'dues');
  onSnapshot(duesRef, (snap) => {
    duesCache = snap.docs.map(d => ({ ...d.data(), id: d.id } as DuesMonth))
      .sort((a, b) => b.id.localeCompare(a.id));
    notify();
  });
}

// 초기 데이터 로드 (한 번만)
export async function loadInitialData() {
  const [membersSnap, guestsSnap, matchesSnap] = await Promise.all([
    getDocs(query(collection(db, 'members'), orderBy('createdAt', 'asc'))),
    getDocs(query(collection(db, 'guests'), orderBy('createdAt', 'asc'))),
    getDocs(query(collection(db, 'matches'), orderBy('date', 'desc'))),
  ]);
  membersCache = membersSnap.docs.map(d => ({ id: d.id, ...d.data() } as Member));
  guestsCache = guestsSnap.docs.map(d => ({ id: d.id, ...d.data() } as Guest));
  matchesCache = matchesSnap.docs.map(d => ({ id: d.id, ...d.data() } as Match));
}

function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// 알림이 필요한 문서를 저장한 직후 즉시 푸시 서버를 깨웁니다.
// 알림은 부가 기능이라 실패해도 저장 흐름을 막지 않습니다.
// text/plain 으로 보내면 CORS 사전 요청 없이 바로 전달됩니다.
function pokePush(col: 'matches' | 'announcements' | 'feedbacks', id: string) {
  if (!PUSH_WORKER_URL) return;
  fetch(`${PUSH_WORKER_URL}/poke`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ col, id }),
    keepalive: true,
  }).catch(() => {});
}

// Firestore 쓰기 에러 알림
async function safeWrite<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    console.error('Firestore 에러:', err);
    alert('저장에 실패했습니다. 네트워크를 확인해주세요.');
    throw err;
  }
}

// ──────────────────────────────────────────
// Current user (로컬만 - 기기별 로그인)
// ──────────────────────────────────────────

export function getCurrentUser(): Member | null {
  try {
    const raw = localStorage.getItem('ojifc_currentUser');
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

const SESSION_TIMEOUT = 30 * 24 * 60 * 60 * 1000; // 30일

export function setCurrentUser(member: Member) {
  localStorage.setItem('ojifc_currentUser', JSON.stringify(member));
  localStorage.setItem('ojifc_lastActivity', Date.now().toString());
}

export function refreshActivity() {
  localStorage.setItem('ojifc_lastActivity', Date.now().toString());
}

export function isSessionExpired(): boolean {
  const last = localStorage.getItem('ojifc_lastActivity');
  if (!last) return true;
  return Date.now() - Number(last) > SESSION_TIMEOUT;
}

export function logout() {
  localStorage.removeItem('ojifc_currentUser');
  localStorage.removeItem('ojifc_lastActivity');
  // Firebase 로그인도 해제 → 실시간 구독이 권한 오류로 끊기므로 다음 로그인 때 새로 시작
  import('./auth').then(({ signOutAuth }) => signOutAuth());
  initialized = false;
}

// 홈 화면 앱으로 열었으면 설치 기록 (하루 한 번만 저장)
export async function markInstalled(platform: string) {
  const me = getCurrentUser();
  if (!me) return;
  const key = 'ojifc_installMarked';
  try {
    if (Date.now() - Number(localStorage.getItem(key) || 0) < 24 * 60 * 60 * 1000) return;
    await updateDoc(doc(db, 'members', me.id), { installedAt: Date.now(), installPlatform: platform });
    localStorage.setItem(key, Date.now().toString());
  } catch (err) {
    console.error('설치 기록 실패:', err);
  }
}

// ──────────────────────────────────────────
// FCM 푸시 토큰 저장 (pushTokens/{token})
// ──────────────────────────────────────────
export async function savePushToken(token: string, memberId: string, memberName: string) {
  try {
    await setDoc(doc(db, 'pushTokens', token), {
      token,
      memberId,
      memberName,
      updatedAt: Date.now(),
    });
  } catch (err) {
    console.error('푸시 토큰 저장 실패:', err);
  }
}

// ──────────────────────────────────────────
// 권한 체크: admin (DB에서 role 필드 직접 수정) / guest (기본)
// ──────────────────────────────────────────
function currentRole(): string | undefined {
  const user = getCurrentUser();
  if (!user) return undefined;
  const latest = membersCache.find(m => m.id === user.id);
  return latest?.role ?? user.role;
}

export function isAdmin(): boolean {
  // 감독(coach)은 admin 권한 포함
  const role = currentRole();
  return role === 'admin' || role === 'coach';
}

export function isCoach(): boolean {
  // admin도 감독 기능(공지·편지) 사용 가능
  const role = currentRole();
  return role === 'coach' || role === 'admin';
}

// ──────────────────────────────────────────
// 감독: 전체 공지 (announcements) / 개별 편지 (feedbacks)
// ──────────────────────────────────────────
export function getAnnouncements(): Announcement[] {
  return announcementsCache;
}

export async function saveAnnouncement(content: string, authorName: string): Promise<void> {
  if (!isCoach()) return;
  const id = genId();
  await safeWrite(() => setDoc(doc(db, 'announcements', id), {
    id, content: content.trim(), authorName, createdAt: Date.now(),
  }));
  pokePush('announcements', id);
}

export async function deleteAnnouncement(id: string): Promise<void> {
  if (!isCoach()) return;
  await safeWrite(() => deleteDoc(doc(db, 'announcements', id)));
}

export function getFeedbacks(): Feedback[] {
  return feedbacksCache;
}

// 특정 멤버가 받은 편지
export function getFeedbacksForMember(memberId: string): Feedback[] {
  return feedbacksCache.filter(f => f.memberId === memberId);
}

export async function saveFeedback(
  memberId: string, memberName: string, content: string, authorName: string,
  matchId?: string, matchTitle?: string
): Promise<void> {
  if (!isCoach()) return;
  const id = genId();
  const payload: Record<string, unknown> = {
    id, memberId, memberName, content: content.trim(), authorName, createdAt: Date.now(),
  };
  if (matchId) { payload.matchId = matchId; payload.matchTitle = matchTitle || ''; }
  await safeWrite(() => setDoc(doc(db, 'feedbacks', id), payload));
  pokePush('feedbacks', id);
}

export async function deleteFeedback(id: string): Promise<void> {
  if (!isCoach()) return;
  await safeWrite(() => deleteDoc(doc(db, 'feedbacks', id)));
}

// ──────────────────────────────────────────
// 전술 보드 (tactics) — 열람 전체, 작성/수정/삭제는 감독만
// ──────────────────────────────────────────
export function getTactics(): Tactic[] {
  return tacticsCache;
}

export async function saveTactic(t: Omit<Tactic, 'id' | 'createdAt' | 'updatedAt'>): Promise<Tactic | null> {
  if (!isCoach()) return null;
  const now = Date.now();
  const tactic: Tactic = { ...t, id: genId(), createdAt: now, updatedAt: now };
  await safeWrite(() => setDoc(doc(db, 'tactics', tactic.id), tactic));
  return tactic;
}

export async function updateTactic(id: string, updates: Partial<Tactic>) {
  if (!isCoach()) return;
  await safeWrite(() => updateDoc(doc(db, 'tactics', id), { ...updates, updatedAt: Date.now() } as unknown as Record<string, never>));
}

export async function deleteTactic(id: string) {
  if (!isCoach()) return;
  await safeWrite(() => deleteDoc(doc(db, 'tactics', id)));
}

// ──────────────────────────────────────────
// 회비 (dues) — 열람 전체, 수정은 admin만
// ──────────────────────────────────────────
export function getDuesAll(): DuesMonth[] {
  return duesCache;
}

export function getDuesMonth(monthKey: string): DuesMonth | null {
  return duesCache.find(d => d.id === monthKey) ?? null;
}

/** 해당 월 장부가 없으면 생성 */
export async function ensureDuesMonth(monthKey: string, amount = 0): Promise<void> {
  if (!isAdmin()) return;
  if (duesCache.some(d => d.id === monthKey)) return;
  await safeWrite(() => setDoc(doc(db, 'dues', monthKey), {
    id: monthKey, amount, paid: {}, exempt: [], memo: {}, expenses: [], updatedAt: Date.now(),
  }));
}

export async function setDuesAmount(monthKey: string, amount: number): Promise<void> {
  if (!isAdmin()) return;
  await safeWrite(() => setDoc(doc(db, 'dues', monthKey), {
    id: monthKey, amount, updatedAt: Date.now(),
  }, { merge: true }));
}

/** 납부 표시/해제 */
export async function setDuesPaid(monthKey: string, memberId: string, paid: boolean): Promise<void> {
  if (!isAdmin()) return;
  const cur = getDuesMonth(monthKey);
  const next = { ...(cur?.paid || {}) };
  if (paid) next[memberId] = Date.now(); else delete next[memberId];
  await safeWrite(() => setDoc(doc(db, 'dues', monthKey), {
    id: monthKey, paid: next, updatedAt: Date.now(),
  }, { merge: true }));
}

/** 면제 토글 */
export async function setDuesExempt(monthKey: string, memberId: string, exempt: boolean): Promise<void> {
  if (!isAdmin()) return;
  const cur = getDuesMonth(monthKey);
  const list = new Set(cur?.exempt || []);
  if (exempt) list.add(memberId); else list.delete(memberId);
  await safeWrite(() => setDoc(doc(db, 'dues', monthKey), {
    id: monthKey, exempt: Array.from(list), updatedAt: Date.now(),
  }, { merge: true }));
}

export async function setDuesMemo(monthKey: string, memberId: string, memo: string): Promise<void> {
  if (!isAdmin()) return;
  const cur = getDuesMonth(monthKey);
  const next = { ...(cur?.memo || {}) };
  if (memo.trim()) next[memberId] = memo.trim(); else delete next[memberId];
  await safeWrite(() => setDoc(doc(db, 'dues', monthKey), {
    id: monthKey, memo: next, updatedAt: Date.now(),
  }, { merge: true }));
}

export async function addDuesExpense(monthKey: string, label: string, amount: number): Promise<void> {
  if (!isAdmin()) return;
  const cur = getDuesMonth(monthKey);
  const item: DuesExpense = { id: genId(), label: label.trim(), amount, date: Date.now() };
  await safeWrite(() => setDoc(doc(db, 'dues', monthKey), {
    id: monthKey, expenses: [...(cur?.expenses || []), item], updatedAt: Date.now(),
  }, { merge: true }));
}

export async function deleteDuesExpense(monthKey: string, expenseId: string): Promise<void> {
  if (!isAdmin()) return;
  const cur = getDuesMonth(monthKey);
  await safeWrite(() => setDoc(doc(db, 'dues', monthKey), {
    id: monthKey, expenses: (cur?.expenses || []).filter(e => e.id !== expenseId), updatedAt: Date.now(),
  }, { merge: true }));
}

// ──────────────────────────────────────────
// Members (Firestore)
// ──────────────────────────────────────────

export function getMembers(): Member[] {
  return membersCache;
}

export async function updateMember(id: string, updates: Partial<Member>) {
  const before = membersCache.find(m => m.id === id);
  await safeWrite(() => updateDoc(doc(db, 'members', id), updates as Record<string, never>));
  // 이름이 바뀌면 로그인 색인도 옮김
  if (before && updates.name && updates.name !== before.name) {
    const { moveLoginName } = await import('./auth');
    await moveLoginName(before.name, updates.name, before.authEmail).catch(err => console.error(err));
  }
}

/** 멤버 ID → 프로필 사진 (없으면 null) */
export function getMemberAvatar(id: string): string | null {
  return membersCache.find(m => m.id === id)?.avatar ?? null;
}

/**
 * 내 프로필 사진 저장 (small 이 null 이면 삭제).
 * 작은 사진은 멤버 정보에, 크게 보기용은 avatars/{멤버ID} 에 따로 둡니다.
 */
export async function setMyAvatar(small: string | null, large?: string): Promise<void> {
  const me = getCurrentUser();
  if (!me) return;
  if (small && large) {
    await safeWrite(() => setDoc(doc(db, 'avatars', me.id), { data: large, updatedAt: Date.now() }));
  } else if (!small) {
    await safeWrite(() => deleteDoc(doc(db, 'avatars', me.id)));
  }
  await safeWrite(() => updateDoc(doc(db, 'members', me.id), {
    avatar: small ?? deleteField(),
  } as unknown as Record<string, never>));
}

/** 크게 보기용 프로필 사진 (없으면 null) — 사진을 눌렀을 때만 읽습니다 */
export async function fetchAvatarLarge(memberId: string): Promise<string | null> {
  const snap = await getDoc(doc(db, 'avatars', memberId));
  return snap.exists() ? (snap.data().data as string) : null;
}

export async function deleteMember(id: string) {
  const before = membersCache.find(m => m.id === id);
  await deleteDoc(doc(db, 'members', id));
  if (before) {
    const { dropLoginName } = await import('./auth');
    await dropLoginName(before.name, before.authEmail).catch(err => console.error(err));
  }
}

// ──────────────────────────────────────────
// Guests (Firestore)
// ──────────────────────────────────────────

export function getGuests(): Guest[] {
  return guestsCache;
}

export function getGuestsByMatch(matchId: string): Guest[] {
  // 직접 매칭
  const direct = guestsCache.filter(g => g.matchId === matchId);
  if (direct.length > 0) return direct;

  // 같은 날짜 매치의 용병도 포함 (매치가 삭제/변경된 경우)
  const match = matchesCache.find(m => m.id === matchId);
  if (!match) return [];
  const matchDate = new Date(match.date).toDateString();
  const sameDateMatchIds = matchesCache
    .filter(m => new Date(m.date).toDateString() === matchDate)
    .map(m => m.id);
  return guestsCache.filter(g => sameDateMatchIds.includes(g.matchId));
}

export async function saveGuest(guest: { name: string; phone: string; positions: Position[]; matchId: string }): Promise<Guest> {
  const newGuest: Guest = {
    id: 'guest_' + genId(),
    name: guest.name,
    phone: guest.phone,
    positions: guest.positions,
    matchId: guest.matchId,
    ratings: [],
    createdAt: Date.now(),
  };
  await setDoc(doc(db, 'guests', newGuest.id), newGuest);
  return newGuest;
}

export async function addGuestRating(guestId: string, score: number, comment: string) {
  const guest = guestsCache.find(g => g.id === guestId);
  if (guest) {
    const ratings = [...guest.ratings, { score, comment, date: Date.now() }];
    await updateDoc(doc(db, 'guests', guestId), { ratings });
  }
}

export async function updateGuest(id: string, updates: Partial<Guest>) {
  await updateDoc(doc(db, 'guests', id), updates as Record<string, never>);
}

export async function deleteGuest(id: string) {
  await deleteDoc(doc(db, 'guests', id));
}

// 용병 메모 저장 (admin 전용)
export async function setGuestMemo(guestId: string, memo: string) {
  if (!isAdmin()) return;
  await safeWrite(() => updateDoc(doc(db, 'guests', guestId), { memo } as unknown as Record<string, never>));
}

// 특정 매치의 용병 일괄 삭제 (admin 전용) → 삭제된 개수 반환
export async function deleteGuestsByMatch(matchId: string): Promise<number> {
  if (!isAdmin()) return 0;
  const targets = guestsCache.filter(g => g.matchId === matchId);
  await safeWrite(() => Promise.all(
    targets.map(g => deleteDoc(doc(db, 'guests', g.id)))
  ));
  return targets.length;
}

// ──────────────────────────────────────────
// Matches (Firestore)
// ──────────────────────────────────────────

export function getMatches(): Match[] {
  return matchesCache;
}

export async function saveMatch(match: Omit<Match, 'id'>): Promise<Match> {
  const newMatch: Match = { ...match, id: genId() };
  await safeWrite(() => setDoc(doc(db, 'matches', newMatch.id), newMatch));
  pokePush('matches', newMatch.id);
  return newMatch;
}

export async function updateMatch(id: string, updates: Partial<Match>) {
  await safeWrite(() => updateDoc(doc(db, 'matches', id), updates as Record<string, never>));
  if (updates.status) pokePush('matches', id); // 라인업·투표·종료 전환만 알림 대상
}

export async function deleteMatch(id: string) {
  await deleteDoc(doc(db, 'matches', id));
}

export async function toggleAttendance(matchId: string, memberId: string) {
  const match = matchesCache.find(m => m.id === matchId);
  if (!match) return;
  const attendees = match.attendees || [];
  const isAttending = attendees.includes(memberId);
  const newAttendees = isAttending
    ? attendees.filter(id => id !== memberId)
    : [...attendees, memberId];
  // attendance 맵도 동기화
  const attendance = { ...(match.attendance || {}) };
  if (isAttending) {
    delete attendance[memberId];
  } else {
    attendance[memberId] = 'in';
  }
  await safeWrite(() => updateDoc(doc(db, 'matches', matchId), {
    attendees: newAttendees,
    attendance,
  } as unknown as Record<string, never>));
}

// 참석/불참/미정 설정
export async function setAttendance(
  matchId: string,
  memberId: string,
  status: 'in' | 'out' | 'maybe' | null
) {
  const match = matchesCache.find(m => m.id === matchId);
  if (!match) return;
  const attendance = { ...(match.attendance || {}) };
  if (status === null) {
    delete attendance[memberId];
  } else {
    attendance[memberId] = status;
  }
  // attendees는 'in' 상태만 동기화
  const attendees = (match.attendees || []).filter(id => id !== memberId);
  if (status === 'in') attendees.push(memberId);
  await safeWrite(() => updateDoc(doc(db, 'matches', matchId), {
    attendance,
    attendees,
  } as unknown as Record<string, never>));
}

// ──────────────────────────────────────────
// Formation & Lineup (로컬 로직 - 변경 없음)
// ──────────────────────────────────────────

export interface FormationSlot {
  id: string;
  label: string;
  x: number;
  y: number;
}

export const FORMATIONS: Record<string, FormationSlot[]> = {
  '4-3-3': [
    { id: 'GK', label: 'GK', x: 50, y: 92 },
    { id: 'LB', label: 'LB', x: 15, y: 75 },
    { id: 'CB1', label: 'CB', x: 38, y: 78 },
    { id: 'CB2', label: 'CB', x: 62, y: 78 },
    { id: 'RB', label: 'RB', x: 85, y: 75 },
    { id: 'CM1', label: 'CM', x: 30, y: 55 },
    { id: 'CM2', label: 'CM', x: 50, y: 50 },
    { id: 'CM3', label: 'CM', x: 70, y: 55 },
    { id: 'LW', label: 'LW', x: 15, y: 28 },
    { id: 'ST', label: 'ST', x: 50, y: 22 },
    { id: 'RW', label: 'RW', x: 85, y: 28 },
  ],
  '4-4-2': [
    { id: 'GK', label: 'GK', x: 50, y: 92 },
    { id: 'LB', label: 'LB', x: 15, y: 75 },
    { id: 'CB1', label: 'CB', x: 38, y: 78 },
    { id: 'CB2', label: 'CB', x: 62, y: 78 },
    { id: 'RB', label: 'RB', x: 85, y: 75 },
    { id: 'LM', label: 'LM', x: 15, y: 52 },
    { id: 'CM1', label: 'CM', x: 38, y: 55 },
    { id: 'CM2', label: 'CM', x: 62, y: 55 },
    { id: 'RM', label: 'RM', x: 85, y: 52 },
    { id: 'ST1', label: 'ST', x: 38, y: 25 },
    { id: 'ST2', label: 'ST', x: 62, y: 25 },
  ],
  '3-5-2': [
    { id: 'GK', label: 'GK', x: 50, y: 92 },
    { id: 'CB1', label: 'CB', x: 25, y: 78 },
    { id: 'CB2', label: 'CB', x: 50, y: 80 },
    { id: 'CB3', label: 'CB', x: 75, y: 78 },
    { id: 'LM', label: 'LM', x: 10, y: 52 },
    { id: 'CM1', label: 'CM', x: 30, y: 58 },
    { id: 'CAM', label: 'CAM', x: 50, y: 45 },
    { id: 'CM2', label: 'CM', x: 70, y: 58 },
    { id: 'RM', label: 'RM', x: 90, y: 52 },
    { id: 'ST1', label: 'ST', x: 38, y: 25 },
    { id: 'ST2', label: 'ST', x: 62, y: 25 },
  ],
  '4-2-3-1': [
    { id: 'GK', label: 'GK', x: 50, y: 92 },
    { id: 'LB', label: 'LB', x: 15, y: 75 },
    { id: 'CB1', label: 'CB', x: 38, y: 78 },
    { id: 'CB2', label: 'CB', x: 62, y: 78 },
    { id: 'RB', label: 'RB', x: 85, y: 75 },
    { id: 'CDM1', label: 'CDM', x: 38, y: 60 },
    { id: 'CDM2', label: 'CDM', x: 62, y: 60 },
    { id: 'LW', label: 'LW', x: 18, y: 38 },
    { id: 'CAM', label: 'CAM', x: 50, y: 42 },
    { id: 'RW', label: 'RW', x: 82, y: 38 },
    { id: 'ST', label: 'ST', x: 50, y: 22 },
  ],
};

// ──────────────────────────────────────────
// 인원수별 포메이션
//
// 조기축구는 모인 인원에 따라 11 vs 11, 10 vs 10, 8 vs 8 로 바뀝니다.
// 위 4개(11명)는 손으로 좌표를 맞춰둔 것이고, 나머지 인원수는
// 포메이션 이름("4-3-2")에서 줄 구성을 읽어 좌표를 계산합니다.
// ──────────────────────────────────────────

// 한 줄에 k명을 가로로 고르게 배치
function lineX(k: number): number[] {
  if (k <= 1) return [50];
  const margin = k === 2 ? 38 : k === 3 ? 22 : k === 4 ? 15 : 10;
  const step = (100 - margin * 2) / (k - 1);
  return Array.from({ length: k }, (_, i) => Math.round(margin + step * i));
}

// 줄 번호 → 세로 위치 (수비 78 → 공격 22)
function lineY(index: number, lines: number): number {
  if (lines <= 1) return 50;
  return Math.round(78 - (index * (78 - 22)) / (lines - 1));
}

function defLabels(k: number): string[] {
  if (k <= 3) return Array(k).fill('CB');
  if (k === 4) return ['LB', 'CB', 'CB', 'RB'];
  return ['LB', 'CB', 'CB', 'CB', 'RB'];
}

function midLabels(k: number, attacking: boolean): string[] {
  const core = attacking ? 'CAM' : 'CM';
  if (k === 1) return [core];
  if (k === 2) return [core, core];
  if (k === 3) return ['LM', core, 'RM'];
  if (k === 4) return ['LM', 'CM', 'CM', 'RM'];
  return ['LM', 'CM', core, 'CM', 'RM'];
}

function fwdLabels(k: number): string[] {
  if (k === 1) return ['ST'];
  if (k === 2) return ['ST', 'ST'];
  if (k === 3) return ['LW', 'ST', 'RW'];
  return ['LW', 'ST', 'ST', 'RW'];
}

// "4-3-2" → GK + 수비 4 + 미드 3 + 공격 2
function buildFormation(name: string): FormationSlot[] {
  const lines = name.split('-').map(Number).filter(n => Number.isFinite(n) && n > 0);
  const slots: FormationSlot[] = [{ id: 'GK', label: 'GK', x: 50, y: 92 }];
  const counter: Record<string, number> = {};

  lines.forEach((k, li) => {
    const isLast = li === lines.length - 1;
    const midCount = lines.length - 2; // 수비/공격을 뺀 미드 줄 수
    const labels = li === 0
      ? defLabels(k)
      : isLast
        ? fwdLabels(k)
        // 미드가 두 줄이면 뒤쪽은 수비형(CDM), 앞쪽은 공격형(CAM)
        : midLabels(k, midCount > 1 && li === lines.length - 2);

    const xs = lineX(k);
    const y = lineY(li, lines.length);
    labels.forEach((label, i) => {
      counter[label] = (counter[label] || 0) + 1;
      slots.push({ id: `${label}${counter[label]}`, label, x: xs[i], y });
    });
  });

  return slots;
}

// 인원수(골키퍼 포함) → 쓸 수 있는 포메이션 이름
export const FORMATIONS_BY_SIZE: Record<number, string[]> = {
  11: ['4-3-3', '4-4-2', '3-5-2', '4-2-3-1', '4-5-1', '3-4-3'],
  10: ['4-3-2', '3-4-2', '4-4-1', '3-3-3'],
  9: ['3-3-2', '4-3-1', '3-2-3'],
  8: ['3-2-2', '2-3-2', '3-3-1'],
  7: ['2-3-1', '3-2-1', '2-2-2'],
  6: ['2-2-1', '1-2-2'],
};

export const TEAM_SIZES = [11, 10, 9, 8, 7, 6];

// 손으로 맞춰둔 11명 포메이션은 그대로 두고, 나머지만 계산해서 채웁니다.
for (const names of Object.values(FORMATIONS_BY_SIZE)) {
  for (const name of names) {
    if (!FORMATIONS[name]) FORMATIONS[name] = buildFormation(name);
  }
}

/** 포메이션 이름 → 한 팀 인원수 (GK 포함) */
export function getFormationSize(formation: string): number {
  return (FORMATIONS[formation] || FORMATIONS['4-2-3-1']).length;
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 포지션 그룹: 같은 그룹 안에서만 배치 가능
const POSITION_GROUPS: Record<string, string[]> = {
  'GK': ['GK'],
  'DF': ['RB', 'LB', 'CB'],
  'MF': ['CAM', 'CDM', 'CM', 'LM', 'RM'],
  'FW': ['LW', 'RW', 'ST', 'CF'],
};

// 슬롯의 그룹 찾기
function getSlotGroup(slotLabel: string): string[] {
  for (const positions of Object.values(POSITION_GROUPS)) {
    if (positions.includes(slotLabel)) return positions;
  }
  return [];
}

// 카테고리 값을 실제 포지션으로 확장 (이전 데이터 호환)
const CATEGORY_TO_POSITIONS: Record<string, string[]> = {
  'GK': ['GK'],
  'DF': ['RB', 'LB', 'CB'],
  'MF': ['CAM', 'CDM', 'CM', 'LM', 'RM'],
  'FW': ['LW', 'RW', 'ST', 'CF'],
};

// 선수의 선호 포지션을 확장 (FW → [LW, RW, ST, CF] 포함)
function expandPositions(positions: Position[]): string[] {
  const expanded = new Set<string>();
  for (const pos of positions) {
    expanded.add(pos);
    // 카테고리 값이면 해당 그룹의 모든 포지션 추가
    if (CATEGORY_TO_POSITIONS[pos]) {
      CATEGORY_TO_POSITIONS[pos].forEach(p => expanded.add(p));
    }
  }
  return Array.from(expanded);
}

// 선수의 선호 포지션이 해당 그룹에 속하는지
function playerMatchesGroup(playerPositions: Position[], group: string[]): boolean {
  const expanded = expandPositions(playerPositions);
  return expanded.some(pos => group.includes(pos));
}

export function getPlayerInfo(id: string): { name: string; positions: Position[] } | null {
  const member = membersCache.find(m => m.id === id);
  if (member) return { name: member.name, positions: member.positions || [] };
  const guest = guestsCache.find(g => g.id === id);
  if (guest) return { name: guest.name + ' (용병)', positions: guest.positions || [] };
  return null;
}

export function autoAssignLineup(
  playerIds: string[],
  formation: string
): Record<string, string> {
  const slots = FORMATIONS[formation] || FORMATIONS['4-2-3-1'];
  const players = shuffle(playerIds.map(id => {
    const info = getPlayerInfo(id);
    return info ? { id, ...info } : null;
  }).filter(Boolean) as { id: string; name: string; positions: Position[] }[]);

  const assignment: Record<string, string> = {};
  const used = new Set<string>();

  // Pass 1: 정확 매치 (선호 포지션 = 슬롯 포지션, 카테고리 확장 포함)
  for (const slot of slots) {
    const exact = players.find(p => !used.has(p.id) && expandPositions(p.positions).includes(slot.label));
    if (exact) { assignment[slot.id] = exact.id; used.add(exact.id); }
  }

  // Pass 2: 같은 그룹 내 매치 (GK/수비/미드/공격)
  for (const slot of slots) {
    if (assignment[slot.id]) continue;
    const group = getSlotGroup(slot.label);
    const match = players.find(p => !used.has(p.id) && playerMatchesGroup(p.positions, group));
    if (match) { assignment[slot.id] = match.id; used.add(match.id); }
  }

  // Pass 3 없음: 그룹 밖 배치 금지. 빈 슬롯은 빈 채로 유지.
  return assignment;
}

/**
 * 스마트 배치: 그룹 제약(희망 라인)은 그대로 지키면서,
 * 쿼터별 결과에서 뽑은 "그 자리 승률" + "같이 뛴 선수와의 시너지"로 최적 조합을 찾습니다.
 * 기록이 없는 선수는 중립(0.5)으로 취급되어 불이익이 없습니다.
 */
export function autoAssignLineupSmart(
  playerIds: string[],
  formation: string,
  matches: Match[]
): Record<string, string> {
  const slots = FORMATIONS[formation] || FORMATIONS['4-2-3-1'];
  const players = playerIds.map(id => {
    const info = getPlayerInfo(id);
    return info ? { id, positions: info.positions } : null;
  }).filter(Boolean) as { id: string; positions: Position[] }[];

  const statsMap = computeAllStats(players.map(p => p.id), matches);

  // 슬롯별 배치 가능 후보 (그룹 제약)
  const eligible = new Map<string, { id: string; exact: boolean }[]>();
  for (const slot of slots) {
    const group = getSlotGroup(slot.label);
    const list = players
      .filter(p => playerMatchesGroup(p.positions, group))
      .map(p => ({ id: p.id, exact: expandPositions(p.positions).includes(slot.label) }));
    eligible.set(slot.id, list);
  }

  const assignment: Record<string, string> = {};
  const used = new Set<string>();

  // 후보가 적은(제약이 강한) 슬롯부터 채워야 빈자리가 덜 생깁니다.
  const order = [...slots].sort(
    (a, b) => (eligible.get(a.id)?.length ?? 0) - (eligible.get(b.id)?.length ?? 0)
  );

  for (const slot of order) {
    const cands = (eligible.get(slot.id) || []).filter(c => !used.has(c.id));
    if (cands.length === 0) continue;

    let best = cands[0];
    let bestScore = -Infinity;

    for (const c of cands) {
      const st = statsMap.get(c.id);
      const posScore = slotRate(st, slot.label);
      // 시너지: 이미 배치된 선수들과의 케미를 "피치상 거리"로 가중 평균
      // (윙어는 같은 측면 풀백·공격수와의 케미가 크게, 반대편 수비수는 거의 0으로 반영)
      let wSum = 0, sSum = 0;
      for (const [placedSlotId, pid] of Object.entries(assignment)) {
        const w = slotLinkWeight(formation, slot.id, placedSlotId);
        if (w <= 0) continue;
        sSum += w * pairRate(st, pid);
        wSum += w;
      }
      const synergy = wSum > 0 ? sSum / wSum : 0.5;
      // 자리 적합도 위주 + 시너지 보조 + 선호 포지션 정확 일치 보너스
      const score = posScore * 0.6 + synergy * 0.25 + (c.exact ? 0.15 : 0);
      if (score > bestScore) { bestScore = score; best = c; }
    }

    assignment[slot.id] = best.id;
    used.add(best.id);
  }

  return assignment;
}

export function generateQuarterLineups(
  playerIds: string[],
  formation: string,
  smart = false
): { playing: Record<string, string>; resting: string[] }[] {
  const total = playerIds.length;
  const teamSize = getFormationSize(formation); // 11 vs 11 일 수도, 10 vs 10 일 수도 있음
  // smart=true면 지난 쿼터 결과 기반 최적 배치, 아니면 기존 랜덤 배치
  const assign = (ids: string[]) =>
    smart ? autoAssignLineupSmart(ids, formation, matchesCache) : autoAssignLineup(ids, formation);

  // 한 팀 인원 이하: 전원 출전, 배치 못 하면 휴식
  if (total <= teamSize) {
    return [0, 1, 2, 3].map(() => {
      const playing = assign(playerIds);
      const assignedIds = new Set(Object.values(playing));
      const resting = playerIds.filter(id => !assignedIds.has(id));
      return { playing, resting };
    });
  }

  // 초과 인원: 쿼터별로 teamSize 명만 필드 + 나머지 휴식, 공평 분배
  const minQ = (total * 3 <= teamSize * 4) ? 3 : 2; // 최소 출전 쿼터

  const playCounts: Record<string, number> = {};
  playerIds.forEach(id => { playCounts[id] = 0; });

  const quarterAssignments: string[][] = [[], [], [], []];

  // Greedy: 출전 적은 선수 우선
  for (let qi = 0; qi < 4; qi++) {
    const sorted = shuffle([...playerIds]).sort((a, b) => playCounts[a] - playCounts[b]);
    const selected = sorted.slice(0, teamSize);
    quarterAssignments[qi] = selected;
    selected.forEach(id => { playCounts[id]++; });
  }

  // 보정: 최소 쿼터 미달 선수 수정
  for (const pid of playerIds) {
    while (playCounts[pid] < minQ) {
      const missingQ = [0, 1, 2, 3].find(qi => !quarterAssignments[qi].includes(pid));
      if (missingQ === undefined) break;
      const overPlayed = [...quarterAssignments[missingQ]]
        .sort((a, b) => playCounts[b] - playCounts[a]);
      const swapTarget = overPlayed.find(id => playCounts[id] > minQ);
      if (!swapTarget) break;
      const idx = quarterAssignments[missingQ].indexOf(swapTarget);
      quarterAssignments[missingQ][idx] = pid;
      playCounts[pid]++;
      playCounts[swapTarget]--;
    }
  }

  // 포지션 배치: 선택된 11명 → 배치, 나머지 전부 휴식
  return quarterAssignments.map(selected => {
    const playing = assign(selected);
    // 필드에 배치된 선수 ID
    const assignedIds = new Set(Object.values(playing));
    // 필드에 안 들어간 모든 선수 = 휴식 (선택됐지만 그룹 불일치 + 아예 선택 안 된 선수)
    const resting = playerIds.filter(id => !assignedIds.has(id));
    return { playing, resting };
  });
}
