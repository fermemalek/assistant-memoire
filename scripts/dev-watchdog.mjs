import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');

let child = null;
let shuttingDown = false;

function startVite() {
  if (shuttingDown) return;

  console.log(`[watchdog] Démarrage du serveur Vite sur http://127.0.0.1:5173/ ...`);
  child = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', '5173', '--strictPort'], {
    cwd: rootDir,
    stdio: 'inherit',
  });

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.warn(
      `[watchdog] Serveur arrêté (code=${code ?? 'null'}, signal=${signal ?? 'none'}). Redémarrage automatique dans 1.5s...`,
    );
    setTimeout(startVite, 1500);
  });

  child.on('error', (err) => {
    if (shuttingDown) return;
    console.error(`[watchdog] Erreur de lancement:`, err.message);
    setTimeout(startVite, 2000);
  });
}

process.on('SIGINT', () => {
  shuttingDown = true;
  if (child) child.kill();
  process.exit(0);
});

process.on('SIGTERM', () => {
  shuttingDown = true;
  if (child) child.kill();
  process.exit(0);
});

startVite();
