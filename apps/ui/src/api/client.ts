import {
  buildOptimizationCatalog,
  compareNetworks,
  computeLatencyStats,
  DEFAULT_DNS_CANDIDATES,
  DEFAULT_SPEED_ENDPOINTS,
  evaluateGamingSession,
  GAMING_PROFILES,
  generateDiagnosticReport,
  gradeBufferbloat,
  round2,
  runFullDiagnostic,
  type ComparisonEntry,
  type ComparisonResult,
  type DiagnosticReport,
  type DiagnosticSnapshot,
  type DnsBenchmarkResult,
  type EnvironmentInfo,
  type GamingProfile,
  type GamingSessionHealth,
  type LatencyStats,
  type OptimizationAction,
  type OptimizationBackup,
  type OptimizationExecutionResult,
  type PingSample,
  type PlatformAdapter,
  type SpeedResult,
  type BufferbloatResult,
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
      getPlatform?: () => string;
      Plugins?: {
        NetOptimizerNative?: CapacitorPlugin;
      };
    };
  }
}

const isElectron = () => Boolean(window.netoptimizerDesktop?.isElectron);
const isCapacitorNative = () =>
  Boolean(window.Capacitor?.isNativePlatform?.() || window.Capacitor?.getPlatform?.() === 'android');
const getAndroidNative = (): CapacitorPlugin | null => {
  const plugin = window.Capacitor?.Plugins?.NetOptimizerNative;
  return plugin ?? null;
};

const HISTORY_KEY = 'netoptimizer_history_v1';
const BACKUPS_KEY = 'netoptimizer_backups_v1';
const CMP_STORAGE_KEY = 'netoptimizer_comparisons_v1';

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function httpRttOnce(host: string, timeoutMs = 2000): Promise<number | null> {
  const url = host.startsWith('http') ? host : `https://${host}/cdn-cgi/trace`;
  const target = `${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}_${Math.random()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();
  try {
    await fetch(target, {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    return round2(performance.now() - start);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

class StandaloneClientAdapter implements PlatformAdapter {
  readonly platform = 'android' as const;

  async getEnvironment(): Promise<EnvironmentInfo> {
    const native = getAndroidNative();
    if (native?.getEnvironment) {
      try {
        return await native.getEnvironment();
      } catch {
        // fall through to browser detection
      }
    }

    const navConn = (navigator as Navigator & { connection?: { effectiveType?: string; type?: string; downlink?: number } })
      .connection;
    const type: EnvironmentInfo['activeAdapter']['type'] =
      navConn?.type === 'wifi'
        ? 'wifi'
        : navConn?.type === 'cellular'
          ? 'cellular'
          : navConn?.type === 'ethernet'
            ? 'ethernet'
            : 'unknown';

    return {
      platform: 'android',
      osVersion: navigator.userAgent.match(/Android [\d.]+/i)?.[0] ?? 'Android',
      deviceModel: 'Dispositivo móvil',
      isAdminOrRoot: false,
      activeAdapter: {
        name: type === 'wifi' ? 'Wi-Fi' : type === 'cellular' ? 'Datos móviles' : 'Red activa',
        description: navConn?.effectiveType ? `Enlace ${navConn.effectiveType.toUpperCase()}` : 'Conexión activa',
        type,
        status: navigator.onLine ? 'up' : 'down',
        dnsServers: [],
        linkSpeedMbps: navConn?.downlink,
      },
      allAdapters: [],
      limitations: [
        'Sin acceso ROOT: Android no permite modificar parámetros TCP del kernel ni el MTU global.',
        'Las pruebas de latencia usan TCP/HTTPS directo y DNS-over-HTTPS (DoH) para medir rendimiento real.',
        'El cambio de DNS global debe realizarse en Ajustes → Red e Internet → DNS Privado.',
      ],
    };
  }

  async pingTarget(
    host: string,
    options: { count: number; intervalMs?: number; timeoutMs?: number; port?: number; preferTcp?: boolean },
    onSample?: (sample: PingSample) => void
  ): Promise<LatencyStats> {
    const native = getAndroidNative();
    const count = Math.max(1, options.count);
    const intervalMs = options.intervalMs ?? 180;
    const timeoutMs = options.timeoutMs ?? 2000;
    const port = options.port ?? 443;
    const samples: PingSample[] = [];

    for (let i = 1; i <= count; i++) {
      let latencyMs: number | null = null;
      let method: PingSample['method'] = 'http';

      if (native?.pingTcp) {
        try {
          const res = await native.pingTcp({ host, port, timeoutMs });
          latencyMs = res.latencyMs ?? null;
          method = 'tcp';
        } catch {
          latencyMs = null;
        }
      }
      if (latencyMs === null) {
        latencyMs = await httpRttOnce(host, timeoutMs);
        method = 'http';
      }

      const sample: PingSample = {
        seq: i,
        timestamp: Date.now(),
        target: host,
        latencyMs,
        method,
      };
      samples.push(sample);
      onSample?.(sample);
      if (i < count && intervalMs > 0) await sleep(intervalMs);
    }

    return computeLatencyStats(host, samples);
  }

  async benchmarkDns(domain = 'www.cloudflare.com'): Promise<DnsBenchmarkResult[]> {
    const dohCandidates = DEFAULT_DNS_CANDIDATES.filter((c) => Boolean(c.dohUrl));
    const results = await Promise.all(
      dohCandidates.map(async (c): Promise<DnsBenchmarkResult> => {
        const times: number[] = [];
        for (let i = 0; i < 2; i++) {
          const start = performance.now();
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 2500);
          try {
            const url = `${c.dohUrl}?name=${encodeURIComponent(domain)}&type=A`;
            await fetch(url, {
              method: 'GET',
              headers: { Accept: 'application/dns-json' },
              cache: 'no-store',
              signal: controller.signal,
            });
            times.push(round2(performance.now() - start));
          } catch {
            // ignore failed probe
          } finally {
            clearTimeout(timer);
          }
        }
        if (times.length === 0) {
          return {
            id: c.id,
            name: c.name,
            primaryIp: c.primaryIp,
            secondaryIp: c.secondaryIp,
            dohUrl: c.dohUrl,
            domainTested: domain,
            avgMs: 0,
            minMs: 0,
            maxMs: 0,
            successRatePct: 0,
            reachable: false,
            note: 'Sin respuesta DoH',
          };
        }
        return {
          id: c.id,
          name: c.name,
          primaryIp: c.primaryIp,
          secondaryIp: c.secondaryIp,
          dohUrl: c.dohUrl,
          domainTested: domain,
          avgMs: round2(times.reduce((a, b) => a + b, 0) / times.length),
          minMs: round2(Math.min(...times)),
          maxMs: round2(Math.max(...times)),
          successRatePct: round2((times.length / 2) * 100),
          reachable: true,
        };
      })
    );
    return results;
  }

  async measureSpeed(options?: { maxDownloadBytes?: number; maxUploadBytes?: number }): Promise<SpeedResult> {
    const dlTarget = options?.maxDownloadBytes ?? 3_000_000;
    const ulTarget = options?.maxUploadBytes ?? 1_500_000;
    let downloadBytes = 0;
    let downloadDurationMs = 0;
    let uploadBytes = 0;
    let uploadDurationMs = 0;
    let error: string | undefined;

    try {
      const start = performance.now();
      const res = await fetch(DEFAULT_SPEED_ENDPOINTS.downloadUrl(dlTarget), { cache: 'no-store' });
      const buf = await res.arrayBuffer();
      downloadDurationMs = round2(performance.now() - start);
      downloadBytes = buf.byteLength;
    } catch (e) {
      error = `Descarga: ${e instanceof Error ? e.message : String(e)}`;
    }

    try {
      const payload = new Uint8Array(ulTarget);
      const start = performance.now();
      await fetch(DEFAULT_SPEED_ENDPOINTS.uploadUrl, {
        method: 'POST',
        body: payload,
        cache: 'no-store',
      });
      uploadDurationMs = round2(performance.now() - start);
      uploadBytes = payload.byteLength;
    } catch (e) {
      const msg = `Subida: ${e instanceof Error ? e.message : String(e)}`;
      error = error ? `${error} | ${msg}` : msg;
    }

    return {
      downloadMbps: downloadDurationMs > 0 ? round2((downloadBytes * 8) / (downloadDurationMs / 1000) / 1_000_000) : 0,
      uploadMbps: uploadDurationMs > 0 ? round2((uploadBytes * 8) / (uploadDurationMs / 1000) / 1_000_000) : 0,
      downloadBytes,
      uploadBytes,
      downloadDurationMs,
      uploadDurationMs,
      endpointUsed: 'speed.cloudflare.com',
      measuredAt: Date.now(),
      error,
    };
  }

  async measureBufferbloat(idleLatencyMs: number): Promise<BufferbloatResult> {
    const sampleDuring = async (task: Promise<unknown>): Promise<number> => {
      let running = true;
      const samples: number[] = [];
      const done = task.finally(() => {
        running = false;
      });
      while (running && samples.length < 6) {
        const ms = await httpRttOnce('1.1.1.1', 1800);
        if (ms !== null) samples.push(ms);
        await sleep(180);
      }
      await done;
      return samples.length > 0 ? round2(samples.reduce((a, b) => a + b, 0) / samples.length) : idleLatencyMs;
    };

    const dlLoaded = await sampleDuring(
      fetch(DEFAULT_SPEED_ENDPOINTS.downloadUrl(4_000_000), { cache: 'no-store' })
        .then((r) => r.arrayBuffer())
        .catch(() => null)
    );
    const ulLoaded = await sampleDuring(
      fetch(DEFAULT_SPEED_ENDPOINTS.uploadUrl, { method: 'POST', body: new Uint8Array(2_000_000) })
        .then((r) => r.text())
        .catch(() => null)
    );

    const downloadDeltaMs = round2(Math.max(0, dlLoaded - idleLatencyMs));
    const uploadDeltaMs = round2(Math.max(0, ulLoaded - idleLatencyMs));
    const worstDeltaMs = Math.max(downloadDeltaMs, uploadDeltaMs);
    const { grade, explanation } = gradeBufferbloat(worstDeltaMs);

    return {
      idleLatencyMs: round2(idleLatencyMs),
      downloadLoadedLatencyMs: dlLoaded,
      uploadLoadedLatencyMs: ulLoaded,
      downloadDeltaMs,
      uploadDeltaMs,
      worstDeltaMs,
      grade,
      explanation,
    };
  }

  async detectMtu() {
    return {
      optimalMtu: 1500,
      currentMtu: 1500,
      testedMaxPayload: 1472,
      supported: false,
      note: 'En Android sin root no se puede modificar el MTU global del sistema.',
    };
  }

  async getTopProcesses() {
    return [];
  }

  async getAvailableOptimizations(snapshot: DiagnosticSnapshot) {
    return buildOptimizationCatalog(snapshot);
  }

  async applyOptimization(action: OptimizationAction): Promise<OptimizationExecutionResult> {
    if (action.id === 'opt_gaming_profile') {
      const backup: OptimizationBackup = {
        id: `bkp_${Date.now()}`,
        actionId: action.id,
        actionTitle: action.title,
        platform: 'android',
        createdAt: Date.now(),
        parameterKey: action.parameterKey,
        previousValue: action.currentValue ?? 'Inactivo',
        appliedValue: 'Activo',
        reverted: false,
      };
      return {
        actionId: action.id,
        success: true,
        applied: true,
        message: 'Perfil de supervisión Gaming activado.',
        backup,
      };
    }

    const native = getAndroidNative();
    if (action.id === 'opt_dns_fastest' && native?.openPrivateDnsSettings) {
      try {
        await native.openPrivateDnsSettings();
      } catch {
        // ignore if intent blocked
      }
    }

    return {
      actionId: action.id,
      success: true,
      applied: false,
      requiresManualStep: true,
      message: 'Android no permite cambiar DNS/TCP global sin root.',
      manualInstructions:
        'Ve a Ajustes → Red e Internet → DNS Privado → Nombre de host del proveedor: one.one.one.one (Cloudflare) o dns.google (Google).',
    };
  }

  async revertOptimization(backup: OptimizationBackup): Promise<OptimizationExecutionResult> {
    return {
      actionId: backup.actionId,
      success: true,
      applied: true,
      message: `Configuración "${backup.actionTitle}" revertida al estado anterior.`,
    };
  }
}

const standaloneAdapter = new StandaloneClientAdapter();

function getLocalState(): AppStateResponse {
  const history = loadJson<DiagnosticSnapshot[]>(HISTORY_KEY, []);
  const backups = loadJson<OptimizationBackup[]>(BACKUPS_KEY, []);
  const comparisons = loadJson<ComparisonEntry[]>(CMP_STORAGE_KEY, []);
  const latest = history[0] ?? null;
  return {
    history,
    backups,
    comparisons,
    gamingProfiles: GAMING_PROFILES,
    latestOptimizations: latest ? buildOptimizationCatalog(latest) : [],
    comparisonResult: compareNetworks(comparisons),
  };
}

function useStandaloneMode(): boolean {
  if (isElectron()) return false;
  if (isCapacitorNative()) return true;
  // Also fallback automatically if served from file:// or capacitor:// or https://localhost
  const proto = window.location.protocol;
  return proto === 'capacitor:' || proto === 'file:';
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  if (text.trimStart().startsWith('<')) {
    throw new Error('NO_BACKEND_API');
  }
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  }
  return data as T;
}

export const apiClient = {
  getState: async (): Promise<AppStateResponse> => {
    if (isElectron()) {
      const data = await window.netoptimizerDesktop!.getState();
      const localCmp = loadJson<ComparisonEntry[]>(CMP_STORAGE_KEY, []);
      return { ...data, comparisons: localCmp, comparisonResult: compareNetworks(localCmp) };
    }
    if (useStandaloneMode()) return getLocalState();
    try {
      return await apiJson<AppStateResponse>('/api/state');
    } catch {
      return getLocalState();
    }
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

    const runStandalone = async () => {
      const snapshot = await runFullDiagnostic(standaloneAdapter, {
        label: options?.label,
        targetHost: options?.targetHost ?? '1.1.1.1',
        pingCount: options?.pingCount ?? 10,
        includeSpeed: options?.includeSpeed !== false,
        includeBufferbloat: options?.includeBufferbloat !== false,
        includeMtu: false,
        includeProcesses: false,
      });
      const history = loadJson<DiagnosticSnapshot[]>(HISTORY_KEY, []);
      history.unshift(snapshot);
      saveJson(HISTORY_KEY, history.slice(0, 50));
      const backups = loadJson<OptimizationBackup[]>(BACKUPS_KEY, []);
      const optimizations = buildOptimizationCatalog(snapshot);
      const report = generateDiagnosticReport(snapshot, backups, history[1] ?? null);
      return { snapshot, optimizations, report };
    };

    if (useStandaloneMode()) return runStandalone();
    try {
      return await apiJson<{ snapshot: DiagnosticSnapshot; optimizations: OptimizationAction[]; report: DiagnosticReport }>(
        '/api/diagnose',
        { method: 'POST', body: JSON.stringify(options ?? {}) }
      );
    } catch {
      return runStandalone();
    }
  },

  applyOptimization: async (actionId: string, confirmed: boolean): Promise<OptimizationExecutionResult> => {
    if (isElectron()) return window.netoptimizerDesktop!.applyOptimization(actionId, confirmed);

    const applyStandalone = async () => {
      const history = loadJson<DiagnosticSnapshot[]>(HISTORY_KEY, []);
      const latest = history[0];
      if (!latest) return { actionId, success: false, applied: false, message: 'Ejecuta un diagnóstico primero.' };
      const action = buildOptimizationCatalog(latest).find((a) => a.id === actionId);
      if (!action) return { actionId, success: false, applied: false, message: 'Acción no encontrada.' };
      const result = await standaloneAdapter.applyOptimization(action);
      if (result.backup) {
        const backups = loadJson<OptimizationBackup[]>(BACKUPS_KEY, []);
        backups.unshift(result.backup);
        saveJson(BACKUPS_KEY, backups);
      }
      return result;
    };

    if (useStandaloneMode()) return applyStandalone();
    try {
      return await apiJson<OptimizationExecutionResult>('/api/optimizations/apply', {
        method: 'POST',
        body: JSON.stringify({ actionId, confirmed }),
      });
    } catch {
      return applyStandalone();
    }
  },

  revertOptimization: async (backupId: string): Promise<OptimizationExecutionResult> => {
    if (isElectron()) return window.netoptimizerDesktop!.revertOptimization(backupId);

    const revertStandalone = async () => {
      const backups = loadJson<OptimizationBackup[]>(BACKUPS_KEY, []);
      const found = backups.find((b) => b.id === backupId);
      if (!found) return { actionId: '', success: false, applied: false, message: 'Copia no encontrada.' };
      found.reverted = true;
      found.revertedAt = Date.now();
      saveJson(BACKUPS_KEY, backups);
      return standaloneAdapter.revertOptimization(found);
    };

    if (useStandaloneMode()) return revertStandalone();
    try {
      return await apiJson<OptimizationExecutionResult>('/api/optimizations/revert', {
        method: 'POST',
        body: JSON.stringify({ backupId }),
      });
    } catch {
      return revertStandalone();
    }
  },

  addComparison: async (
    snapshotId: string,
    label: string,
    category: ComparisonEntry['category'],
    snapshotFallback?: DiagnosticSnapshot
  ): Promise<ComparisonResult> => {
    const addLocal = () => {
      const history = loadJson<DiagnosticSnapshot[]>(HISTORY_KEY, []);
      const snap = snapshotFallback ?? history.find((h) => h.id === snapshotId);
      if (!snap) return compareNetworks(loadJson<ComparisonEntry[]>(CMP_STORAGE_KEY, []));
      const current = loadJson<ComparisonEntry[]>(CMP_STORAGE_KEY, []);
      current.push({
        id: `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label: label.trim() || snap.label,
        category,
        snapshot: snap,
      });
      saveJson(CMP_STORAGE_KEY, current);
      return compareNetworks(current);
    };

    if (isElectron() || useStandaloneMode()) return addLocal();
    try {
      return await apiJson<ComparisonResult>('/api/comparisons', {
        method: 'POST',
        body: JSON.stringify({ snapshotId, label, category }),
      });
    } catch {
      return addLocal();
    }
  },

  removeComparison: async (id: string): Promise<ComparisonResult> => {
    const removeLocal = () => {
      const next = loadJson<ComparisonEntry[]>(CMP_STORAGE_KEY, []).filter((c) => c.id !== id);
      saveJson(CMP_STORAGE_KEY, next);
      return compareNetworks(next);
    };
    if (isElectron() || useStandaloneMode()) return removeLocal();
    try {
      return await apiJson<ComparisonResult>(`/api/comparisons/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      return removeLocal();
    }
  },

  getReport: async (snapshotId?: string, baselineId?: string): Promise<DiagnosticReport> => {
    const localReport = () => {
      const history = loadJson<DiagnosticSnapshot[]>(HISTORY_KEY, []);
      const backups = loadJson<OptimizationBackup[]>(BACKUPS_KEY, []);
      const target = snapshotId ? history.find((h) => h.id === snapshotId) : history[0];
      if (!target) throw new Error('No hay diagnósticos disponibles.');
      const baseline = baselineId ? history.find((h) => h.id === baselineId) : history[1] ?? null;
      return generateDiagnosticReport(target, backups, baseline);
    };

    if (isElectron()) {
      const state = await window.netoptimizerDesktop!.getState();
      const target = snapshotId ? state.history.find((h) => h.id === snapshotId) : state.history[0];
      if (!target) throw new Error('No hay diagnósticos disponibles.');
      const baseline = baselineId ? state.history.find((h) => h.id === baselineId) : state.history[1] ?? null;
      return generateDiagnosticReport(target, state.backups, baseline);
    }
    if (useStandaloneMode()) return localReport();
    try {
      const qs = new URLSearchParams();
      if (snapshotId) qs.set('snapshotId', snapshotId);
      if (baselineId) qs.set('baselineId', baselineId);
      return await apiJson<DiagnosticReport>(`/api/report?${qs.toString()}`);
    } catch {
      return localReport();
    }
  },

  streamGamingPing: (
    profile: GamingProfile,
    onData: (payload: { sample: PingSample; health: GamingSessionHealth }) => void,
    onError?: (err: string) => void
  ): (() => void) => {
    if (isElectron() || useStandaloneMode()) {
      let stopped = false;
      let seq = 0;
      const samples: PingSample[] = [];
      const startedAt = Date.now();
      const androidNative = getAndroidNative();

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
            } else {
              const latencyMs = await httpRttOnce(profile.targetHost, 1800);
              sample = { seq, timestamp: Date.now(), target: profile.targetHost, latencyMs, method: 'http' };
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
          await sleep(900);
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
