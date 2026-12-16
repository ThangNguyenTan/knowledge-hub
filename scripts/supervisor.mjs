import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const dataDir = path.join(repoRoot, 'data');
const pidFile = path.join(dataDir, 'service.pid');
const logFile = path.join(dataDir, 'service.log');
const port = Number(process.env.WEB_PORT ?? 4810);

fs.mkdirSync(dataDir, { recursive: true });

function appendLog(line) {
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 2 * 1024 * 1024) {
      fs.writeFileSync(logFile, `[${new Date().toISOString()}] [supervisor] Log rotated\n`, 'utf8');
    }
    fs.appendFileSync(logFile, line, 'utf8');
  } catch {
    // Ignore log write errors
  }
}

let shuttingDown = false;
let child = null;

function writePidFile(childPid) {
  const payload = {
    supervisorPid: process.pid,
    childPid,
    port,
    startedAt: new Date().toISOString(),
  };
  fs.writeFileSync(pidFile, JSON.stringify(payload, null, 2), 'utf8');
}

function startChild() {
  if (shuttingDown) return;

  appendLog(`[${new Date().toISOString()}] [supervisor] Starting TodayBrief server on port ${port}\n`);
  child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts', '--serve-ui'], {
    cwd: repoRoot,
    env: { ...process.env, TODAYBRIEF_SERVE_UI: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  if (child.pid) {
    writePidFile(child.pid);
  }

  child.stdout?.on('data', (chunk) => {
    const text = chunk.toString();
    appendLog(`[${new Date().toISOString()}] ${text}`);
  });

  child.stderr?.on('data', (chunk) => {
    const text = chunk.toString();
    appendLog(`[${new Date().toISOString()}] [ERR] ${text}`);
  });

  child.on('exit', (code, signal) => {
    appendLog(
      `[${new Date().toISOString()}] [supervisor] Child exited (code=${code}, signal=${signal})\n`,
    );
    child = null;
    if (!shuttingDown) {
      setTimeout(startChild, 3000);
    }
  });
}

function shutdown() {
  shuttingDown = true;
  appendLog(`[${new Date().toISOString()}] [supervisor] Stopping TodayBrief\n`);
  if (child && !child.killed) {
    child.kill('SIGTERM');
  }
  try {
    if (fs.existsSync(pidFile)) fs.unlinkSync(pidFile);
  } catch {
    // Ignore cleanup errors
  }
  setTimeout(() => process.exit(0), 1000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

startChild();
