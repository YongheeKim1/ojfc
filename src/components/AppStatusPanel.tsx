import { useEffect, useState } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { Smartphone, Bell, ChevronDown } from 'lucide-react';
import { db } from '../lib/firebase';
import type { Member } from '../lib/types';

/**
 * 관리자 전용: 멤버별 앱 설치·알림 현황.
 *  - 설치: 홈 화면 앱으로 연 적이 있으면 기록됨 (installedAt)
 *  - 알림: 알림 토큰이 등록된 기기가 있으면 켜짐
 */
export default function AppStatusPanel({ members }: { members: Member[] }) {
  const [open, setOpen] = useState(false);
  const [pushIds, setPushIds] = useState<Set<string> | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!open || pushIds) return;
    getDocs(collection(db, 'pushTokens'))
      .then(snap => setPushIds(new Set(snap.docs.map(d => d.get('memberId') as string))))
      .catch(() => setError(true));
  }, [open, pushIds]);

  const rows = members.map(m => ({
    m,
    installed: !!m.installedAt,
    push: pushIds?.has(m.id) ?? false,
  }));
  const installedN = rows.filter(r => r.installed).length;
  const pushN = rows.filter(r => r.push).length;
  // 아직 안 한 사람이 위로
  rows.sort((a, b) => Number(a.installed && a.push) - Number(b.installed && b.push) || a.m.name.localeCompare(b.m.name));

  return (
    <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
      <button onClick={() => setOpen(o => !o)} className="w-full flex items-center justify-between px-5 py-3.5">
        <span className="text-sm font-bold text-gray-700">앱 설치·알림 현황</span>
        <span className="flex items-center gap-2 text-xs text-gray-500">
          {pushIds && <>설치 {installedN} · 알림 {pushN} / {members.length}명</>}
          <ChevronDown size={16} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
      {open && (
        <div className="px-5 pb-4">
          {error ? (
            <p className="text-xs text-red-500 py-2">불러오지 못했습니다</p>
          ) : !pushIds ? (
            <p className="text-xs text-gray-400 py-2">불러오는 중…</p>
          ) : (
            <>
              <div className="divide-y divide-gray-50">
                {rows.map(({ m, installed, push }) => (
                  <div key={m.id} className="flex items-center justify-between py-2">
                    <span className="text-sm text-gray-800">{m.name}</span>
                    <span className="flex gap-1.5">
                      <span className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${installed ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-400'}`}>
                        <Smartphone size={11} /> {installed ? '설치' : '미확인'}
                      </span>
                      <span className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${push ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-400'}`}>
                        <Bell size={11} /> {push ? '알림' : '꺼짐'}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-[10px] text-gray-400 mt-2 leading-relaxed">
                설치는 홈 화면 앱으로 한 번 이상 열면 표시됩니다 (이 기능 추가 이후부터 기록).
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
