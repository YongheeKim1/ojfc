import { ExternalLink } from 'lucide-react';
import { openInExternalBrowser, externalBrowserName, getInAppBrowser } from '../lib/pwa';

/** 카카오톡 등 앱 안 브라우저에서 사파리/크롬으로 넘겨주는 버튼 */
export default function OpenExternalButton({ className = '' }: { className?: string }) {
  return (
    <button
      onClick={openInExternalBrowser}
      className={`w-full py-3 bg-[#1e3a5f] text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 ${className}`}
    >
      <ExternalLink size={16} />
      {externalBrowserName()}로 열기
    </button>
  );
}

/** 로그인 화면 위쪽 안내 띠 */
export function InAppBrowserBanner() {
  const where = getInAppBrowser() === 'kakao' ? '카카오톡' : '이 앱';
  return (
    <div className="w-full bg-white/10 border border-white/20 rounded-2xl px-4 py-3 mb-6 text-left">
      <p className="text-[13px] text-white font-semibold">{where} 안에서 열려 있어요</p>
      <p className="text-[11px] text-blue-200 mt-0.5 leading-relaxed">
        {externalBrowserName()}에서 열어야 홈 화면 앱 설치와 알림을 쓸 수 있습니다.
      </p>
      <button
        onClick={openInExternalBrowser}
        className="mt-2.5 w-full py-2.5 bg-white text-[#1e3a5f] rounded-xl text-sm font-bold flex items-center justify-center gap-1.5"
      >
        <ExternalLink size={15} />
        {externalBrowserName()}로 열기
      </button>
    </div>
  );
}
