import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildOptimizationCatalog,
  compareNetworks,
  evaluateGamingSession,
  filterOptimizationsByMode,
  GAMING_PROFILES,
  generateDiagnosticReport,
  runFullDiagnostic,
  type ComparisonEntry,
  type GamingProfile,
  type OptimizationMode,
  type PingSample,
} from '@netoptimizer/core';
import { NodePlatformAdapter } from './adapter.js';
import { JsonStore } from './storage.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.NETOPTIMIZER_DATA_DIR ?? join(__dirname, '..', 'data');
const uiDistDir = join(__dirname, '..', '..', 'ui', 'dist');

const adapter = new NodePlatformAdapter();
const store = new JsonStore(dataDir);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
}

async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString('utf-8').trim();
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

async function runCliDiagnose(): Promise<void> {
  console.log('=== NetOptimizer Ultimate — Diagnóstico en vivo ===');
  const snapshot = await runFullDiagnostic(adapter, {
    pingCount: 10,
    includeSpeed: true,
    includeBufferbloat: true,
    includeMtu: false,
    onProgress: (ev) => {
      if (!ev.sample) {
        console.log(`[${String(ev.progressPct).padStart(3, ' ')}%] ${ev.message}`);
      }
    },
  });
  store.addSnapshot(snapshot);
  const report = generateDiagnosticReport(snapshot, store.getState().backups);
  console.log('\n' + report.markdown);
}

function startServer(): void {
  const port = Number(process.env.PORT ?? 4789);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        res.end();
        return;
      }

      if (url.pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, platform: adapter.platform, version: '1.0.0' });
      }

      if (url.pathname === '/api/environment' && req.method === 'GET') {
        const env = await adapter.getEnvironment();
        return sendJson(res, 200, env);
      }

      if (url.pathname === '/api/state' && req.method === 'GET') {
        const state = store.getState();
        const latest = state.history[0] ?? null;
        return sendJson(res, 200, {
          ...state,
          gamingProfiles: GAMING_PROFILES,
          latestOptimizations: latest ? buildOptimizationCatalog(latest) : [],
          comparisonResult: compareNetworks(state.comparisons),
        });
      }

      if (url.pathname === '/api/diagnose' && req.method === 'POST') {
        const body = await readBody(req);
        const snapshot = await runFullDiagnostic(adapter, {
          label: typeof body.label === 'string' ? body.label : undefined,
          targetHost: typeof body.targetHost === 'string' ? body.targetHost : '1.1.1.1',
          pingCount: typeof body.pingCount === 'number' ? Math.min(30, Math.max(4, body.pingCount)) : 12,
          includeSpeed: body.includeSpeed !== false,
          includeBufferbloat: body.includeBufferbloat !== false,
          includeMtu: body.includeMtu !== false,
        });
        store.addSnapshot(snapshot);
        const optimizations = buildOptimizationCatalog(snapshot);
        const report = generateDiagnosticReport(snapshot, store.getState().backups, store.getState().history[1] ?? null);
        return sendJson(res, 200, { snapshot, optimizations, report });
      }

      if (url.pathname === '/api/ping-stream' && req.method === 'GET') {
        const host = url.searchParams.get('host') || '1.1.1.1';
        const portParam = Number(url.searchParams.get('port') || '443');
        const profileId = url.searchParams.get('profileId') || 'custom';
        const profile: GamingProfile =
          GAMING_PROFILES.find((p) => p.id === profileId) ?? {
            ...GAMING_PROFILES[GAMING_PROFILES.length - 1],
            targetHost: host,
            targetPort: portParam,
          };

        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });

        let closed = false;
        req.on('close', () => {
          closed = true;
        });

        const samples: PingSample[] = [];
        const startedAt = Date.now();
        let seq = 0;

        while (!closed && seq < 120) {
          seq++;
          const stats = await adapter.pingTarget(profile.targetHost, {
            count: 1,
            intervalMs: 0,
            timeoutMs: 1800,
            port: profile.targetPort,
          });
          if (stats.samples[0]) {
            const sample = { ...stats.samples[0], seq };
            samples.push(sample);
            if (samples.length > 60) samples.shift();
            const health = evaluateGamingSession(profile, samples, startedAt);
            res.write(`data: ${JSON.stringify({ sample, health })}\n\n`);
          }
          await new Promise((r) => setTimeout(r, 900));
        }
        res.end();
        return;
      }

      if (url.pathname === '/api/optimizations' && req.method === 'GET') {
        const mode = (url.searchParams.get('mode') || 'advanced') as OptimizationMode;
        const latest = store.getState().history[0];
        if (!latest) return sendJson(res, 200, { actions: [] });
        const all = buildOptimizationCatalog(latest);
        return sendJson(res, 200, { actions: filterOptimizationsByMode(all, mode) });
      }

      if (url.pathname === '/api/optimizations/apply' && req.method === 'POST') {
        const body = await readBody(req);
        const latest = store.getState().history[0];
        if (!latest) return sendJson(res, 400, { error: 'Ejecuta un diagnóstico primero.' });
        const catalog = buildOptimizationCatalog(latest);
        const action = catalog.find((a) => a.id === body.actionId);
        if (!action) return sendJson(res, 404, { error: 'Acción de optimización no encontrada.' });
        if (body.confirmed !== true) {
          return sendJson(res, 400, { error: 'Se requiere autorización explícita del usuario.' });
        }
        const result = await adapter.applyOptimization(action);
        if (result.backup) store.addBackup(result.backup);
        return sendJson(res, 200, result);
      }

      if (url.pathname === '/api/optimizations/revert' && req.method === 'POST') {
        const body = await readBody(req);
        const backup = store.getState().backups.find((b) => b.id === body.backupId);
        if (!backup) return sendJson(res, 404, { error: 'Copia de seguridad no encontrada.' });
        const result = await adapter.revertOptimization(backup);
        if (result.success) store.markBackupReverted(backup.id);
        return sendJson(res, 200, result);
      }

      if (url.pathname === '/api/comparisons' && req.method === 'POST') {
        const body = await readBody(req);
        const snapshot = store.getSnapshotById(String(body.snapshotId));
        if (!snapshot) return sendJson(res, 404, { error: 'Diagnóstico no encontrado.' });
        const entry: ComparisonEntry = {
          id: `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          label: typeof body.label === 'string' && body.label.trim() ? body.label.trim() : snapshot.label,
          category: (typeof body.category === 'string' ? body.category : 'otro') as ComparisonEntry['category'],
          snapshot,
        };
        store.addComparison(entry);
        return sendJson(res, 200, compareNetworks(store.getState().comparisons));
      }

      if (url.pathname.startsWith('/api/comparisons/') && req.method === 'DELETE') {
        const id = url.pathname.split('/').pop() ?? '';
        store.removeComparison(id);
        return sendJson(res, 200, compareNetworks(store.getState().comparisons));
      }

      if (url.pathname === '/api/report' && req.method === 'GET') {
        const snapshotId = url.searchParams.get('snapshotId');
        const baselineId = url.searchParams.get('baselineId');
        const state = store.getState();
        const target = snapshotId ? store.getSnapshotById(snapshotId) : state.history[0];
        if (!target) return sendJson(res, 404, { error: 'No hay diagnósticos disponibles.' });
        const baseline = baselineId ? store.getSnapshotById(baselineId) : state.history[1] ?? null;
        return sendJson(res, 200, generateDiagnosticReport(target, state.backups, baseline));
      }

      // Serve built UI static assets
      if (existsSync(uiDistDir)) {
        const cleanPath = url.pathname === '/' ? '/index.html' : url.pathname;
        let filePath = join(uiDistDir, cleanPath);
        if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
          filePath = join(uiDistDir, 'index.html');
        }
        const ext = extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
        res.end(readFileSync(filePath));
        return;
      }

      sendJson(res, 404, { error: 'Ruta no encontrada' });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`NetOptimizer Ultimate Server running at http://127.0.0.1:${port}`);
  });
}

if (process.argv.includes('--diagnose')) {
  runCliDiagnose().catch((e) => {
    console.error('Error en diagnóstico:', e);
    process.exit(1);
  });
} else {
  startServer();
}
