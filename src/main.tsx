import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import './index.css'
import App from './App.tsx'
import { onAuthStateChanged } from 'firebase/auth'
import { auth } from './lib/firebase'
import { initFirestore, getCurrentUser, logout } from './lib/store'

// DB 는 로그인한 멤버만 읽을 수 있으므로, Firebase 로그인이 확인된 뒤 실시간 구독을 시작합니다.
onAuthStateChanged(auth, (u) => {
  if (u) initFirestore();
});

// PWA + FCM 서비스워커 등록 (firebase-messaging-sw.js 하나로 통합)
if ('serviceWorker' in navigator) {
  // 옛 sw.js 정리 후 FCM 서비스워커 등록
  navigator.serviceWorker.getRegistrations().then((regs) => {
    regs.forEach((reg) => {
      const url = reg.active?.scriptURL || '';
      if (url.endsWith('/sw.js')) reg.unregister();
    });
  }).catch(() => {});
  navigator.serviceWorker.register('/ojfc/firebase-messaging-sw.js').catch(() => {});
}

// 이 기기의 로그인 상태가 Firebase 로그인과 맞는지 확인한 뒤 화면을 그립니다.
// (보안 업데이트 전에 로그인해 둔 기기는 한 번 다시 로그인하게 됩니다)
auth.authStateReady().then(() => {
  const local = getCurrentUser();
  const fb = auth.currentUser;
  if (local && (!fb || fb.uid !== local.id)) logout();
  if (!local && fb) logout();
  render();
});

function render() {
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
)
}
