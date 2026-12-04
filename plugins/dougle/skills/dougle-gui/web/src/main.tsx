import { createRoot } from 'react-dom/client';
import { App } from './App';
import { captureToken } from './lib/api';
import './app.css';

captureToken();
createRoot(document.getElementById('root') as HTMLElement).render(<App />);
