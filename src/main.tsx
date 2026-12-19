import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import {initPWAInstallListeners} from './hooks/usePWAInstall.ts';
import App from './App.tsx';
import './index.css';

initPWAInstallListeners();
if (import.meta.env.PROD) {
  registerSW({immediate: true});
} else if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then(async (regs) => {
      await Promise.all(
        regs
          .filter((r) => r.active?.scriptURL.includes('dev-sw.js') || r.waiting?.scriptURL.includes('dev-sw.js'))
          .map((r) => r.unregister())
      );
      await navigator.serviceWorker.register('/sw.js', {scope: '/'});
    })
    .catch(() => {});
}

createRoot(document.getElementById('root')!).render(<App />);
