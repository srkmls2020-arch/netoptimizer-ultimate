import { detectIssues } from './detector.js';
import { computeStabilityScore } from './math.js';
import type {
  DiagnosticProgressEvent,
  DiagnosticSnapshot,
  PlatformAdapter,
} from './types.js';

export interface FullDiagnosticOptions {
  label?: string;
  targetHost?: string;
  pingCount?: number;
  includeSpeed?: boolean;
  includeBufferbloat?: boolean;
  includeMtu?: boolean;
  includeProcesses?: boolean;
  onProgress?: (event: DiagnosticProgressEvent) => void;
}

export async function runFullDiagnostic(
  adapter: PlatformAdapter,
  options: FullDiagnosticOptions = {}
): Promise<DiagnosticSnapshot> {
  const startedAt = Date.now();
  const targetHost = options.targetHost ?? '1.1.1.1';
  const pingCount = options.pingCount ?? 15;
  const emit = options.onProgress ?? (() => {});

  emit({ stage: 'environment', progressPct: 5, message: 'Inspeccionando adaptadores y entorno de red...' });
  const environment = await adapter.getEnvironment();

  let gatewayLatency = null;
  if (environment.activeAdapter.gateway) {
    emit({
      stage: 'gateway_ping',
      progressPct: 15,
      message: `Midiendo latencia local hacia el gateway (${environment.activeAdapter.gateway})...`,
    });
    gatewayLatency = await adapter.pingTarget(
      environment.activeAdapter.gateway,
      { count: Math.min(8, pingCount), intervalMs: 180, timeoutMs: 1200 },
      (sample) => emit({ stage: 'gateway_ping', progressPct: 20, message: 'Midiendo gateway...', sample })
    );
  }

  emit({ stage: 'internet_ping', progressPct: 30, message: `Midiendo ping, jitter y pérdida hacia ${targetHost}...` });
  const internetLatency = await adapter.pingTarget(
    targetHost,
    { count: pingCount, intervalMs: 200, timeoutMs: 2000, port: 443 },
    (sample) => emit({ stage: 'internet_ping', progressPct: 42, message: `Ping a ${targetHost}...`, sample })
  );

  emit({ stage: 'dns', progressPct: 55, message: 'Comparando rendimiento de servidores DNS...' });
  const dnsResults = await adapter.benchmarkDns('www.cloudflare.com');

  let speed = null;
  if (options.includeSpeed !== false) {
    emit({ stage: 'speed', progressPct: 68, message: 'Midiendo velocidad real de descarga y subida...' });
    speed = await adapter.measureSpeed();
  }

  let bufferbloat = null;
  if (options.includeBufferbloat !== false && internetLatency.received > 0) {
    emit({ stage: 'bufferbloat', progressPct: 82, message: 'Midiendo latencia bajo carga (Bufferbloat)...' });
    bufferbloat = await adapter.measureBufferbloat(internetLatency.medianMs || internetLatency.avgMs);
  }

  let mtu = null;
  if (options.includeMtu !== false) {
    emit({ stage: 'mtu', progressPct: 90, message: 'Analizando MTU óptimo de la ruta...' });
    mtu = await adapter.detectMtu(targetHost);
  }

  let topProcesses: DiagnosticSnapshot['topProcesses'] = [];
  if (options.includeProcesses !== false) {
    emit({ stage: 'processes', progressPct: 94, message: 'Verificando procesos con actividad de red...' });
    topProcesses = await adapter.getTopProcesses();
  }

  emit({ stage: 'analysis', progressPct: 98, message: 'Analizando problemas y calculando estabilidad...' });

  const { score, rating } = computeStabilityScore({
    internetLatency,
    gatewayLatency,
    bufferbloatWorstDeltaMs: bufferbloat?.worstDeltaMs ?? null,
    wifiSignalPct: environment.activeAdapter.wifi?.signalPct ?? null,
  });

  const baseSnapshot: Omit<DiagnosticSnapshot, 'issues'> = {
    id: `diag_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    label: options.label ?? `Diagnóstico ${new Date().toLocaleTimeString('es-ES')}`,
    timestamp: Date.now(),
    environment,
    gatewayLatency,
    internetLatency,
    dnsResults,
    speed,
    bufferbloat,
    mtu,
    topProcesses,
    stabilityScore: score,
    stabilityRating: rating,
    connectionChanges: 0,
    durationMs: Date.now() - startedAt,
  };

  const issues = detectIssues(baseSnapshot);
  const fullSnapshot: DiagnosticSnapshot = { ...baseSnapshot, issues };

  emit({ stage: 'done', progressPct: 100, message: 'Diagnóstico completado.' });
  return fullSnapshot;
}
