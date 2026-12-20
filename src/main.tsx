import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

async function start() {
  // In a plain browser (design preview), sample data stands in for the main process.
  if (import.meta.env.DEV && !window.electronAPI) {
    (await import('./dev/mock-api')).installMockApi();
  }
  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

start();
