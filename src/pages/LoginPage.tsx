import { useState, useEffect } from 'react';
import { LogIn, UserPlus, Users, ArrowLeft, Lock } from 'lucide-react';
import { getCurrentUser, setCurrentUser } from '../lib/store';
import { InAppBrowserBanner } from '../components/OpenExternalButton';
import { needsExternalBrowser } from '../lib/pwa';
import { loginWithPin, registerSelf, registerErrorMessage, LoginError } from '../lib/auth';
import { POSITIONS, Position, getPositionColor } from '../lib/types';
import type { Member } from '../lib/types';

const CATEGORY_LABELS: Record<string, string> = {
  GK: 'GK',
  DF: '수비',
  MF: '미드필드',
  FW: '공격',
};

const CATEGORIES = ['GK', 'DF', 'MF', 'FW'];

type Screen = 'welcome' | 'main' | 'register' | 'existing';

export default function LoginPage({ onLogin }: { onLogin: () => void }) {
  const [screen, setScreen] = useState<Screen>('main');
  const [name, setName] = useState('');
  const [password, setPassword] = useState(() => localStorage.getItem('ojifc_savedPw') || '');
  const [selectedPositions, setSelectedPositions] = useState<Position[]>([]);
  const [busy, setBusy] = useState(false);
  const [registerError, setRegisterError] = useState('');
  const [currentUser, setCurrentUserState] = useState<Member | null>(null);
  const [loginName, setLoginName] = useState(() => localStorage.getItem('ojifc_savedName') || '');
  const [loginError, setLoginError] = useState('');
  const [rememberMe, setRememberMe] = useState(() => !!localStorage.getItem('ojifc_savedName'));

  useEffect(() => {
    const user = getCurrentUser();
    setCurrentUserState(user);
    if (user) setScreen('welcome');
  }, []);

  const togglePosition = (pos: Position) => {
    setSelectedPositions(prev =>
      prev.includes(pos) ? prev.filter(p => p !== pos) : [...prev, pos]
    );
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || selectedPositions.length === 0 || password.trim().length < 4 || busy) return;
    setRegisterError('');
    setBusy(true);
    try {
      const member = await registerSelf(name.trim(), selectedPositions, password.trim());
      setCurrentUser(member);
      onLogin();
    } catch (err) {
      console.error(err);
      setRegisterError(registerErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleExistingLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    const trimmedName = loginName.trim();
    if (!trimmedName || !password.trim() || busy) return;
    setBusy(true);
    let member: Member;
    try {
      member = await loginWithPin(trimmedName, password);
    } catch (err) {
      console.error(err);
      setLoginError(err instanceof LoginError ? err.message : '로그인하지 못했습니다. 다시 시도해주세요');
      return;
    } finally {
      setBusy(false);
    }
    if (rememberMe) {
      localStorage.setItem('ojifc_savedName', trimmedName);
      localStorage.setItem('ojifc_savedPw', password);
    } else {
      localStorage.removeItem('ojifc_savedName');
      localStorage.removeItem('ojifc_savedPw');
    }
    setCurrentUser(member);
    onLogin();
  };

  const handleWelcomeBack = () => {
    onLogin();
  };

  // Welcome back screen (returning user)
  if (screen === 'welcome' && currentUser) {
    const positions = currentUser.positions ?? [];
    return (
      <div className="min-h-screen bg-[#1e3a5f] flex flex-col items-center justify-center px-6">
        <div className="w-full max-w-sm flex flex-col items-center">
          <img src={import.meta.env.BASE_URL + 'logo.png'} alt="AUZI F.C." className="w-32 h-32 mb-6 drop-shadow-lg" />
          <h1 className="text-3xl font-extrabold text-white tracking-tight mb-1">오지FC</h1>
          <p className="text-sm text-blue-200 mb-8">AUZI F.C. | SINCE 2026</p>

          <div className="bg-white/10 backdrop-blur rounded-2xl p-6 w-full text-center mb-6">
            <p className="text-blue-200 text-sm mb-1">돌아오신 것을 환영합니다!</p>
            <p className="text-2xl font-bold text-white">{currentUser.name}</p>
            <div className="flex flex-wrap justify-center gap-1.5 mt-2">
              {positions.map(pos => (
                <span key={pos} className={`px-2.5 py-1 rounded-full text-xs font-bold ${getPositionColor(pos)}`}>
                  {pos}
                </span>
              ))}
            </div>
          </div>

          <button
            onClick={handleWelcomeBack}
            className="w-full py-3.5 bg-[#16a34a] hover:bg-green-600 active:bg-green-700 text-white rounded-xl text-base font-bold transition-colors flex items-center justify-center gap-2 shadow-lg shadow-green-900/30"
          >
            <LogIn className="w-5 h-5" />
            입장하기
          </button>

          <button
            onClick={() => {
              setCurrentUserState(null);
              setScreen('main');
            }}
            className="mt-3 text-sm text-blue-300 hover:text-white transition-colors"
          >
            다른 계정으로 로그인
          </button>
        </div>
      </div>
    );
  }

  // Main screen: two buttons
  if (screen === 'main') {
    return (
      <div className="min-h-screen bg-[#1e3a5f] flex flex-col items-center justify-center px-6">
        <div className="w-full max-w-sm flex flex-col items-center">
          <img src={import.meta.env.BASE_URL + 'logo.png'} alt="AUZI F.C." className="w-32 h-32 mb-6 drop-shadow-lg" />
          <h1 className="text-3xl font-extrabold text-white tracking-tight mb-1">오지FC</h1>
          <p className="text-sm text-blue-200 mb-10">AUZI F.C. | SINCE 2026</p>

          {needsExternalBrowser() && <InAppBrowserBanner />}

          <button
            onClick={() => setScreen('register')}
            className="w-full py-4 bg-[#16a34a] hover:bg-green-600 active:bg-green-700 text-white rounded-xl text-base font-bold transition-colors flex items-center justify-center gap-2 shadow-lg shadow-green-900/30 mb-3"
          >
            <UserPlus className="w-5 h-5" />
            새로 등록
          </button>

          <button
            onClick={() => setScreen('existing')}
            className="w-full py-4 bg-white/10 hover:bg-white/20 active:bg-white/25 text-white rounded-xl text-base font-bold transition-colors flex items-center justify-center gap-2 border border-white/20"
          >
            <Users className="w-5 h-5" />
            기존 회원 입장
          </button>
        </div>
      </div>
    );
  }

  // Existing member login (이름 + 비밀번호 폼)
  if (screen === 'existing') {
    return (
      <div className="min-h-screen bg-[#1e3a5f] flex flex-col items-center justify-center px-6">
        <div className="w-full max-w-sm flex flex-col items-center">
          <img src={import.meta.env.BASE_URL + 'logo.png'} alt="AUZI F.C." className="w-24 h-24 mb-5 drop-shadow-lg" />
          <h1 className="text-2xl font-extrabold text-white tracking-tight mb-1">기존 회원 입장</h1>
          <p className="text-sm text-blue-200 mb-6">이름과 비밀번호를 입력하세요</p>

          <form onSubmit={handleExistingLogin} className="w-full space-y-3" autoComplete="on">
            <div>
              <input
                type="text"
                name="username"
                autoComplete="username"
                value={loginName}
                onChange={e => { setLoginName(e.target.value); setLoginError(''); }}
                placeholder="이름"
                maxLength={10}
                className="w-full px-4 py-3.5 bg-white/10 border border-white/20 rounded-xl text-sm text-white placeholder-blue-300/50 outline-none focus:ring-2 focus:ring-[#16a34a]/50 focus:border-[#16a34a] transition"
                autoFocus
              />
            </div>

            <div className="relative">
              <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-blue-300/50" />
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                value={password}
                onChange={e => { setPassword(e.target.value); setLoginError(''); }}
                placeholder="비밀번호"
                className="w-full pl-11 pr-4 py-3.5 bg-white/10 border border-white/20 rounded-xl text-sm text-white placeholder-blue-300/50 outline-none focus:ring-2 focus:ring-[#16a34a]/50 focus:border-[#16a34a] transition"
              />
            </div>

            <label className="flex items-center gap-2 cursor-pointer py-1">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={e => setRememberMe(e.target.checked)}
                className="w-4 h-4 rounded border-white/30 bg-white/10 text-[#16a34a] focus:ring-[#16a34a]/50"
              />
              <span className="text-xs text-blue-200">로그인 정보 저장</span>
            </label>

            {loginError && (
              <p className="text-red-400 text-xs font-medium text-center">{loginError}</p>
            )}

            <button
              type="submit"
              disabled={!loginName.trim() || !password.trim() || busy}
              className="w-full py-3.5 bg-[#16a34a] hover:bg-green-600 active:bg-green-700 text-white rounded-xl text-base font-bold transition-colors flex items-center justify-center gap-2 shadow-lg shadow-green-900/30 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <LogIn className="w-5 h-5" />
              입장하기
            </button>

            <button
              type="button"
              onClick={() => { setScreen('main'); setLoginName(''); setPassword(''); setLoginError(''); }}
              className="w-full flex items-center justify-center gap-1 text-sm text-blue-300 hover:text-white transition-colors py-2"
            >
              <ArrowLeft className="w-4 h-4" />
              돌아가기
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Registration screen
  return (
    <div className="min-h-screen bg-[#1e3a5f] flex flex-col items-center px-6 py-12">
      <div className="w-full max-w-sm flex flex-col items-center">
        <img src={import.meta.env.BASE_URL + 'logo.png'} alt="AUZI F.C." className="w-20 h-20 mb-4 drop-shadow-lg" />
        <h1 className="text-2xl font-extrabold text-white tracking-tight mb-1">새 멤버 등록</h1>
        <p className="text-sm text-blue-200 mb-6">오지FC에 오신 것을 환영합니다!</p>

        <form onSubmit={handleRegister} className="w-full bg-white/10 backdrop-blur rounded-2xl p-5 mb-4">
          <div className="space-y-3">
            {/* Name */}
            <div>
              <label className="block text-xs text-blue-200 mb-1.5 font-medium">이름</label>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="이름을 입력하세요"
                maxLength={10}
                className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-xl text-sm text-white placeholder-blue-300/50 outline-none focus:ring-2 focus:ring-[#16a34a]/50 focus:border-[#16a34a] transition"
              />
            </div>

            {/* Password */}
            <div>
              <label className="block text-xs text-blue-200 mb-1.5 font-medium">비밀번호</label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="비밀번호 (4자리 이상)"
                className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-xl text-sm text-white placeholder-blue-300/50 outline-none focus:ring-2 focus:ring-[#16a34a]/50 focus:border-[#16a34a] transition"
              />
            </div>

            {/* Position selection */}
            <div>
              <label className="block text-xs text-blue-200 mb-1.5 font-medium">선호 포지션 (복수 선택)</label>
              <div className="space-y-2">
                {CATEGORIES.map(cat => (
                  <div key={cat}>
                    <p className="text-[10px] text-blue-300 font-semibold mb-1">{CATEGORY_LABELS[cat]}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {POSITIONS.filter(p => p.category === cat).map(p => {
                        const isSelected = selectedPositions.includes(p.value);
                        return (
                          <label
                            key={p.value}
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-[#16a34a]/40 border border-[#16a34a] text-white'
                                : 'bg-white/5 border border-white/10 text-blue-200 hover:bg-white/10'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => togglePosition(p.value)}
                              className="sr-only"
                            />
                            <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center flex-shrink-0 ${
                              isSelected ? 'bg-[#16a34a] border-[#16a34a]' : 'border-white/30'
                            }`}>
                              {isSelected && (
                                <svg className="w-2.5 h-2.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                </svg>
                              )}
                            </span>
                            {p.value}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              {selectedPositions.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {selectedPositions.map(pos => (
                    <span key={pos} className={`px-2.5 py-1 rounded-full text-xs font-bold ${getPositionColor(pos)}`}>
                      {pos}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {registerError && (
              <p className="text-red-400 text-xs font-medium text-center mb-2">{registerError}</p>
            )}
            <button
              type="submit"
              disabled={!name.trim() || selectedPositions.length === 0 || password.trim().length < 4 || busy}
              className="w-full py-3.5 bg-[#16a34a] hover:bg-green-600 active:bg-green-700 text-white rounded-xl text-base font-bold transition-colors flex items-center justify-center gap-2 shadow-lg shadow-green-900/30 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <UserPlus className="w-5 h-5" />
              등록하기
            </button>
          </div>
        </form>

        <button
          onClick={() => setScreen('main')}
          className="flex items-center justify-center gap-1 text-sm text-blue-300 hover:text-white transition-colors py-2"
        >
          <ArrowLeft className="w-4 h-4" />
          돌아가기
        </button>
      </div>
    </div>
  );
}
