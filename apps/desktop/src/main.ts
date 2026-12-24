import { app, BrowserWindow, ipcMain } from 'electron';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildOptimizationCatalog,
  compareNetworks,
  GAMING_PROFILES,
  generateDiagnosticReport,
  runFullDiagnostic,
  type DiagnosticSnapshot,
  type OptimizationBackup,
} from '@netoptimizer/core';
import { WindowsPlatformAdapter } from './windows-adapter.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const adapter = new WindowsPlatformAdapter();

interface StoreData {
  history: DiagnosticSnapshot[];
  backups: OptimizationBackup[];
}

function getStorePath(): string {
  return join(app.getPath('userData'), 'netoptimizer-win-state.json');
}

function loadStore(): StoreData {
  const path = getStorePath();
  if (!existsSync(path)) return { history: [], backups: [] };
  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as StoreData;
  } catch {
    return { history: [], backups: [] };
  }
}

function saveStore(data: StoreData): void {
  writeFileSync(getStorePath(), JSON.stringify(data, null, 2), 'utf-8');
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#070b14',
    title: 'NetOptimizer Ultimate',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const uiPath = join(__dirname, '..', '..', 'ui', 'dist', 'index.html');
  if (existsSync(uiPath)) {
    win.loadFile(uiPath);
  } else {
    win.loadURL('http://127.0.0.1:5173');
  }
}

app.whenReady().then(() => {
  ipcMain.handle('netopt:environment', () => adapter.getEnvironment());
  ipcMain.handle('netopt:state', () => {
    const store = loadStore();
    const latest = store.history[0] ?? null;
    return {
      ...store,
      comparisons: [],
      gamingProfiles: GAMING_PROFILES,
      latestOptimizations: latest ? buildOptimizationCatalog(latest) : [],
      comparisonResult: compareNetworks([]),
    };
  });
  ipcMain.handle('netopt:diagnose', async (_e, opts: Record<string, unknown>) => {
    const snapshot = await runFullDiagnostic(adapter, {
      targetHost: typeof opts?.targetHost === 'string' ? opts.targetHost : '1.1.1.1',
      pingCount: typeof opts?.pingCount === 'number' ? opts.pingCount : 15,
      includeSpeed: opts?.includeSpeed !== false,
      includeBufferbloat: opts?.includeBufferbloat !== false,
      includeMtu: opts?.includeMtu !== false,
    });
    const store = loadStore();
    store.history.unshift(snapshot);
    store.history = store.history.slice(0, 50);
    saveStore(store);
    return {
      snapshot,
      optimizations: buildOptimizationCatalog(snapshot),
      report: generateDiagnosticReport(snapshot, store.backups, store.history[1] ?? null),
    };
  });
  ipcMain.handle('netopt:apply', async (_e, payload: { actionId: string; confirmed: boolean }) => {
    if (!payload.confirmed) return { success: false, applied: false, message: 'Autorización requerida.' };
    const store = loadStore();
    const latest = store.history[0];
    if (!latest) return { success: false, applied: false, message: 'Ejecuta un diagnóstico primero.' };
    const action = buildOptimizationCatalog(latest).find((a) => a.id === payload.actionId);
    if (!action) return { success: false, applied: false, message: 'Acción no encontrada.' };
    const result = await adapter.applyOptimization(action);
    if (result.backup) {
      store.backups.unshift(result.backup);
      saveStore(store);
    }
    return result;
  });
  ipcMain.handle('netopt:revert', async (_e, payload: { backupId: string }) => {
    const store = loadStore();
    const backup = store.backups.find((b) => b.id === payload.backupId);
    if (!backup) return { success: false, applied: false, message: 'Copia no encontrada.' };
    const result = await adapter.revertOptimization(backup);
    if (result.success) {
      backup.reverted = true;
      backup.revertedAt = Date.now();
      saveStore(store);
    }
    return result;
  });
  ipcMain.handle('netopt:pingOnce', async (_e, payload: { host: string; port: number }) => {
    const stats = await adapter.pingTarget(payload.host, { count: 1, port: payload.port, timeoutMs: 1800 });
    return stats.samples[0] ?? null;
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
