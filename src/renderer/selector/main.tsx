import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../shared.css';
import { SelectorApp } from './SelectorApp';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SelectorApp />
  </StrictMode>
);
