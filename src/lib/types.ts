export type Position =
  | 'GK'
  | 'CB' | 'LB' | 'RB'
  | 'CDM' | 'CM' | 'CAM' | 'LM' | 'RM'
  | 'LW' | 'RW' | 'ST' | 'CF';

export const POSITIONS: { value: Position; label: string; category: string }[] = [
  { value: 'GK', label: '골키퍼', category: 'GK' },
  { value: 'CB', label: '센터백', category: 'DF' },
  { value: 'LB', label: '왼쪽 풀백', category: 'DF' },
  { value: 'RB', label: '오른쪽 풀백', category: 'DF' },
  { value: 'CDM', label: '수비형 미드필더', category: 'MF' },
  { value: 'CM', label: '중앙 미드필더', category: 'MF' },
  { value: 'CAM', label: '공격형 미드필더', category: 'MF' },
  { value: 'LM', label: '왼쪽 미드필더', category: 'MF' },
  { value: 'RM', label: '오른쪽 미드필더', category: 'MF' },
  { value: 'LW', label: '왼쪽 윙', category: 'FW' },
  { value: 'RW', label: '오른쪽 윙', category: 'FW' },
  { value: 'ST', label: '스트라이커', category: 'FW' },
  { value: 'CF', label: '센터 포워드', category: 'FW' },
];

export function getPositionColor(pos: Position): string {
  const p = POSITIONS.find(p => p.value === pos);
  if (!p) return 'bg-gray-100 text-gray-700';
  switch (p.category) {
    case 'GK': return 'bg-yellow-100 text-yellow-800';
    case 'DF': return 'bg-blue-100 text-blue-800';
    case 'MF': return 'bg-green-100 text-green-800';
    case 'FW': return 'bg-red-100 text-red-800';
    default: return 'bg-gray-100 text-gray-700';
  }
}

export interface Member {
  id: string;
  name: string;
  password?: string; // (옛 방식) 이제 DB 에 두지 않고 Firebase 인증이 보관합니다
  authEmail?: string; // 로그인용 내부 계정 (Firebase 인증)
  positions: Position[]; // 선호 포지션 (다중 선택)
  pomCount: number;
  role?: 'admin' | 'coach'; // DB에서만 직접 설정. 없으면 guest. coach=감독(admin 권한 포함 + 공지/편지).
  createdAt: number;
  installedAt?: number;     // 홈 화면 앱으로 마지막으로 연 때
  installPlatform?: string; // ios / android / desktop
  avatar?: string;          // 프로필 사진 (160px JPEG data URL, 약 10KB)
}

// 전술 보드: 컷(장면)들의 연속. 재생 시 컷 사이를 애니메이션으로 이동.
export interface TacticMarker {
  id: string;
  label: string;          // 마커에 표시할 글자 (GK, LCB, 공 ...)
  x: number;              // 시작 위치 0~100 (%)
  y: number;
  kind?: 'player' | 'ball' | 'opponent';
  to?: { x: number; y: number }; // 이 장면에서의 이동 목표 (재생 시 여기로 움직임)
  name?: string;          // 매치와 연결됐을 때 그 자리 선수 이름
}

export interface TacticArrow {
  x1: number; y1: number; x2: number; y2: number; // 0~100 (%)
}

export interface TacticCut {
  markers: TacticMarker[];
  arrows: TacticArrow[];
  note: string;           // 컷 설명 (시청자가 읽을 짧은 글)
  formation?: string;          // 우리 팀 포메이션 (선택 표시용)
  oppFormation?: string | null; // 상대팀 포메이션 (없으면 상대팀 없음)
}

export interface Tactic {
  id: string;
  title: string;
  cuts: TacticCut[];
  matchId?: string | null; // 연결된 매치 — 1번 장면의 우리 팀이 이 매치 라인업을 따라갑니다
  quarter?: number;        // 연결된 매치에서 볼 쿼터 (0~3)
  authorName: string;
  createdAt: number;
  updatedAt: number;
}

// 회비: 월 단위 장부 (문서 id = 'YYYY-MM')
export interface DuesExpense {
  id: string;
  label: string;   // 지출 내역 (구장비, 공, 조끼 ...)
  amount: number;
  date: number;
}

export interface DuesMonth {
  id: string;                        // 'YYYY-MM'
  amount: number;                    // 1인당 회비
  paid: Record<string, number>;      // memberId -> 납부 시각
  exempt: string[];                  // 면제 memberId
  memo?: Record<string, string>;     // memberId -> 메모 (admin 전용)
  expenses?: DuesExpense[];          // 지출 내역
  updatedAt: number;
}

// 감독의 전체 공지
export interface Announcement {
  id: string;
  content: string;
  authorName: string; // 작성한 감독 이름
  createdAt: number;
}

// 감독이 개인에게 보내는 편지(피드백)
export interface Feedback {
  id: string;
  memberId: string;   // 받는 사람
  memberName: string; // 받는 사람 이름 (표시용)
  content: string;
  authorName: string; // 작성한 감독 이름
  matchId?: string;   // 어떤 매치에 대한 피드백인지 (선택)
  matchTitle?: string;
  createdAt: number;
}

// 용병: 특정 매치에만 참여하는 선수
export interface Guest {
  id: string;
  name: string;
  phone: string;
  positions: Position[]; // 선호 포지션 (다중 선택)
  matchId: string; // 참여하는 매치 ID
  ratings: GuestRating[];
  memo?: string; // 관리자 전용 메모 (admin만 읽기/쓰기)
  createdAt: number;
}

export interface GuestRating {
  score: number;
  comment: string;
  date: number;
}

// 쿼터별 경기 결과 (승률/시너지 분석의 기초 데이터)
export interface QuarterResult {
  quarter: 1 | 2 | 3 | 4;
  us: number;   // 우리 팀 득점
  them: number; // 상대 팀 득점
}

// 쿼터별 라인업: 11명 출전 + 나머지 휴식
export interface QuarterLineup {
  quarter: 1 | 2 | 3 | 4;
  playing: Record<string, string>; // positionSlot -> memberId or guestId (11명)
  resting: string[]; // 휴식 멤버/용병 IDs
  // 전술판에서 자유 이동한 슬롯의 좌표 (%). 없으면 포메이션 기본 좌표 사용.
  slotPos?: Record<string, { x: number; y: number }>;
}

export interface GoalRecord {
  playerId: string;
  quarter: number;
}

export interface Match {
  id: string;
  title: string;
  date: number;
  location: string;
  formation: string;
  quarters: QuarterLineup[];
  scoreA: number;
  scoreB: number;
  opponentName: string; // B팀 이름 (빈값이면 "상대팀")
  goals: GoalRecord[]; // 골 기록
  pomId: string | null; // 대표 POM (하위 호환)
  pomIds?: string[];    // 공동 POM (동률 2표 이상이면 여러 명)
  voters: string[];
  votes: Record<string, string>;
  quarterResults?: QuarterResult[]; // 쿼터별 결과 (승률 분석용)
  attendees: string[]; // 참석 확인한 멤버 IDs (구 버전 호환)
  attendance?: Record<string, 'in' | 'out' | 'maybe'>; // memberId → 참/불/미정
  votingStartedAt?: number; // 투표 시작 시간 (= 경기 종료 시각)
  kickoffAt?: number;       // 킥오프 시각 (활동 기록 시간대 계산용)
  status: 'scheduled' | 'lineup' | 'playing' | 'voting' | 'done';
}

// ──────────────────────────────────────────
// 사진첩
//
// Firebase Cloud Storage 는 유료(Blaze) 전환이 필요해서 쓰지 않습니다.
// 대신 이미지를 줄여서 Firestore 문서에 직접 담습니다.
// 문서 하나는 1MB 를 넘을 수 없어서 원본은 따로 저장하고,
// 목록에는 작은 썸네일만 실어 보냅니다.
// ──────────────────────────────────────────

/** 사진 목록용 문서 (photos/{id}) — 썸네일만 포함해 가볍게 */
export interface Photo {
  id: string;
  caption?: string;
  uploaderId: string;
  uploaderName: string;
  createdAt: number;
  thumb: string;        // 작은 미리보기 (data URL)
  width: number;        // 원본 비율 (그리드 레이아웃용)
  height: number;
  bytes: number;        // 썸네일 + 원본 합계 (용량 계산용)
  commentCount?: number;
}

/** 원본 이미지 (photoData/{id}) — 사진을 열 때만 불러옵니다 */
export interface PhotoData {
  id: string;
  data: string;         // data URL
}

/** 댓글 (photos/{id}/comments/{commentId}) */
export interface PhotoComment {
  id: string;
  photoId: string;
  memberId: string;
  name: string;
  text: string;
  createdAt: number;
  likes?: string[];     // 좋아요 누른 멤버 ID
}

/** 경기별 활동 기록 (activities/{매치ID}_{멤버ID}) */
export interface Activity {
  id: string;
  matchId: string;
  memberId: string;
  memberName: string;
  distanceKm?: number;
  activeKcal?: number;
  avgHr?: number;
  maxHr?: number;
  steps?: number;
  source: 'ios' | 'android' | 'manual';
  updatedAt: number;
}
