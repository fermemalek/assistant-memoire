import React from 'react';
import ReactDOM from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import App from './App';
import { installAmTestSeed } from './testOnlyAmSeed';
import { installAmNotificationTest } from './testOnlyAmNotifications';
import './index.css';

if (!Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').catch(() => {
      // Ignore si bloqué en mode navigation privée
    });
  });
}

// TEST SQLite backup: no settings popup during SAF instrumentation; native permissions not simulated.
if (Capacitor.isNativePlatform()) {
  installAmTestSeed();
  installAmNotificationTest();
  localStorage.setItem('assistant_memoire_exact_alarm_asked_v1','true');
  localStorage.setItem('assistant_memoire_battery_exemption_asked_v1','true');
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
