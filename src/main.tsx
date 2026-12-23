import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { scheduleVisit } from './visits';
import './style.css';
import './workbench.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.MODE === 'production') scheduleVisit();
