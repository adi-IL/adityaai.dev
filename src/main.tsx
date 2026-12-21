import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';
import App from './App.tsx';
import { initWebVitals } from './lib/vitals.ts';
import './index.css';

document.getElementById('prerendered-content')?.remove();
document.querySelectorAll('script[data-prerender-ld]').forEach((el) => el.remove());

initWebVitals();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HelmetProvider>
      <App />
    </HelmetProvider>
  </StrictMode>,
);
