import {
  buildOptimizationCatalog,
  compareNetworks,
  computeLatencyStats,
  evaluateGamingSession,
  generateDiagnosticReport,
  type ComparisonEntry,
  type ComparisonResult,
  type DiagnosticReport,
  type DiagnosticSnapshot,
  type EnvironmentInfo,
  type GamingProfile,
  type GamingSessionHealth,
  type OptimizationAction,
  type OptimizationBackup,
  type OptimizationExecutionResult,
  type PingSample,
} from '@netoptimizer/core';

export interface AppStateResponse {
  history: DiagnosticSnapshot[];
  backups: OptimizationBackup[];
  comparisons: ComparisonEntry[];
  gamingProfiles: GamingProfile[];
  latestOptimizations: OptimizationAction[];
  comparisonResult: ComparisonResult;
}

interface CapacitorPlugin {
  getEnvironment?: () => Promise<EnvironmentInfo>;
  pingTcp?: (opts: { host: string; port?: number; timeoutMs?: number }) => Promise<PingSample>;
  openPrivateDnsSettings?: () => Promise<{ opened: boolean }>;
}

declare global {
  interface Window {
    netoptimizerDesktop?: {
      isElectron: boolean;
      platform: string;
      getEnvironment: () => Promise<EnvironmentInfo>;
      getState: () => Promise<AppStateResponse>;
      runDiagnostic: (options?: Record<string, unknown>) => Promise<{
        snapshot: DiagnosticSnapshot;
        optimizations: OptimizationAction[];
        report: DiagnosticReport;
      }>;
      applyOptimization: (actionId: string, confirmed: boolean) => Promise<OptimizationExecutionResult>;
      revertOptimization: (backupId: string) => Promise<OptimizationExecutionResult>;
      pingOnce: (host: string, port: number) => Promise<PingSample | null>;
    };
    Capacitor?: {
      isNativePlatform?: () => boolean;
      Plugins?: {
        NetOptimizerNative?: CapacitorPlugin;
      };
    };
  }
}

const isElectron = () => Boolean(window.netoptimizerDesktop?.isElectron);
const getAndroidNative = (): CapacitorPlugin | null => {
  if (window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.NetOptimizerNative) {
    return window.Capacitor.Plugins.NetOptimizerNative;
  }
  return null;
};

const CMP_STORAGE_KEY = 'netoptimizer_comparisons_v1';

function loadLocalComparisons(): ComparisonEntry[] {
  try {
    const raw = localStorage.getItem(CMP_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as ComparisonEntry[]) : [];
  } catch {
    return [];
  }
}

function saveLocalComparisons(entries: ComparisonEntry[]): void {
  try {
    localStorage.setItem(CMP_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore quota errors
  }
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const apiClient = {
  getState: async (): Promise<AppStateResponse> => {
    if (isElectron()) {
      const data = await window.netoptimizerDesktop!.getState();
      const localCmp = loadLocalComparisons();
      return {
        ...data,
        comparisons: localCmp,
        comparisonResult: compareNetworks(localCmp),
      };
    }
    return apiJson<AppStateResponse>('/api/state');
  },

  runDiagnostic: async (options?: {
    label?: string;
    targetHost?: string;
    pingCount?: number;
    includeSpeed?: boolean;
    includeBufferbloat?: boolean;
    includeMtu?: boolean;
  }) => {
    if (isElectron()) return window.netoptimizerDesktop!.runDiagnostic(options);
    return apiJson<{ snapshot: DiagnosticSnapshot; optimizations: OptimizationAction[]; report: DiagnosticReport }>(
      '/api/diagnose',
      { method: 'POST', body: JSON.stringify(options ?? {}) }
    );
  },

  applyOptimization: async (actionId: string, confirmed: boolean): Promise<OptimizationExecutionResult> => {
    const androidNative = getAndroidNative();
    if (androidNative && actionId === 'opt_dns_fastest' && androidNative.openPrivateDnsSettings) {
      await androidNative.openPrivateDnsSettings();
      return {
        actionId,
        success: true,
        applied: false,
        requiresManualStep: true,
        message: 'Se abrieron los Ajustes de red de Android.',
        manualInstructions: 'Selecciona "DNS Privado" y escribe one.one.one.one (Cloudflare) o dns.google (Google).',
      };
    }
    if (isElectron()) return window.netoptimizerDesktop!.applyOptimization(actionId, confirmed);
    return apiJson<OptimizationExecutionResult>('/api/optimizations/apply', {
      method: 'POST',
      body: JSON.stringify({ actionId, confirmed }),
    });
  },

  revertOptimization: async (backupId: string): Promise<OptimizationExecutionResult> => {
    if (isElectron()) return window.netoptimizerDesktop!.revertOptimization(backupId);
    return apiJson<OptimizationExecutionResult>('/api/optimizations/revert', {
      method: 'POST',
      body: JSON.stringify({ backupId }),
    });
  },

  addComparison: async (
    snapshotId: string,
    label: string,
    category: ComparisonEntry['category'],
    snapshotFallback?: DiagnosticSnapshot
  ): Promise<ComparisonResult> => {
    if (isElectron() && snapshotFallback) {
      const current = loadLocalComparisons();
      current.push({
        id: `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label: label.trim() || snapshotFallback.label,
        category,
        snapshot: snapshotFallback,
      });
      saveLocalComparisons(current);
      return compareNetworks(current);
    }
    return apiJson<ComparisonResult>('/api/comparisons', {
      method: 'POST',
      body: JSON.stringify({ snapshotId, label, category }),
    });
  },

  removeComparison: async (id: string): Promise<ComparisonResult> => {
    if (isElectron()) {
      const next = loadLocalComparisons().filter((c) => c.id !== id);
      saveLocalComparisons(next);
      return compareNetworks(next);
    }
    return apiJson<ComparisonResult>(`/api/comparisons/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  getReport: async (snapshotId?: string, baselineId?: string): Promise<DiagnosticReport> => {
    if (isElectron()) {
      const state = await window.netoptimizerDesktop!.getState();
      const target = snapshotId ? state.history.find((h) => h.id === snapshotId) : state.history[0];
      if (!target) throw new Error('No hay diagnósticos disponibles.');
      const baseline = baselineId ? state.history.find((h) => h.id === baselineId) : state.history[1] ?? null;
      return generateDiagnosticReport(target, state.backups, baseline);
    }
    const qs = new URLSearchParams();
    if (snapshotId) qs.set('snapshotId', snapshotId);
    if (baselineId) qs.set('baselineId', baselineId);
    return apiJson<DiagnosticReport>(`/api/report?${qs.toString()}`);
  },

  streamGamingPing: (
    profile: GamingProfile,
    onData: (payload: { sample: PingSample; health: GamingSessionHealth }) => void,
    onError?: (err: string) => void
  ): (() => void) => {
    // Use direct IPC/native polling on Electron or Capacitor Android
    const androidNative = getAndroidNative();
    if (isElectron() || androidNative?.pingTcp) {
      let stopped = false;
      let seq = 0;
      const samples: PingSample[] = [];
      const startedAt = Date.now();

      const loop = async () => {
        while (!stopped && seq < 120) {
          seq++;
          try {
            let sample: PingSample | null = null;
            if (isElectron()) {
              sample = await window.netoptimizerDesktop!.pingOnce(profile.targetHost, profile.targetPort);
            } else if (androidNative?.pingTcp) {
              sample = await androidNative.pingTcp({
                host: profile.targetHost,
                port: profile.targetPort,
                timeoutMs: 1800,
              });
            }
            if (sample && !stopped) {
              const normalized: PingSample = { ...sample, seq };
              samples.push(normalized);
              if (samples.length > 60) samples.shift();
              const health = evaluateGamingSession(profile, samples, startedAt);
              onData({ sample: normalized, health });
            }
          } catch {
            // keep polling gracefully
          }
          await new Promise((r) => setTimeout(r, 900));
        }
      };
      void loop();
      return () => {
        stopped = true;
      };
    }

    const qs = new URLSearchParams({
      profileId: profile.id,
      host: profile.targetHost,
      port: String(profile.targetPort),
    });
    const es = new EventSource(`/api/ping-stream?${qs.toString()}`);
    es.onmessage = (ev) => {
      try {
        onData(JSON.parse(ev.data));
      } catch {
        // ignore malformed chunk
      }
    };
    es.onerror = () => {
      onError?.('Conexión de telemetría interrumpida.');
      es.close();
    };
    return () => es.close();
  },
};

export { buildOptimizationCatalog, computeLatencyStats };
