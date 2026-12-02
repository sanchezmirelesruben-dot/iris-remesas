import { createRoot } from 'react-dom/client';
import App from './App.jsx';
// Inter ships inside the bundle (latin subset covers Spanish): inside the Polkadot App the sandbox lets the app
// reach nothing but the Host, so a font from Google Fonts would never load.
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/inter/latin-800.css';
import './styles.css';
import { applyTheme, savedTheme } from './theme.js';
import { startI18n } from './i18n.js';

applyTheme(savedTheme()); // browser bar color for the saved or system theme
startI18n(); // English on: translates what React draws (src/i18n.js)

const root = document.getElementById('root');
// Inside the Polkadot App there is no console: show the crash instead of a black screen.
createRoot(root, {
  onUncaughtError: (e) => {
    root.innerHTML = '<pre style="white-space:pre-wrap;padding:16px;color:#fff;background:#600"></pre>';
    root.firstChild.textContent = `Error (build ${__BUILD__}):\n${e?.stack ?? e}`;
  },
}).render(<App />);
