import { computeLatencyStats } from './math.js';
import type { GamingProfile, GamingSessionHealth, PingSample } from './types.js';

export function evaluateGamingSession(
  profile: GamingProfile,
  samples: PingSample[],
  startedAt: number
): GamingSessionHealth {
  const stats = computeLatencyStats(profile.targetHost, samples);
  const alerts: string[] = [];

  const highPing = stats.received > 0 && stats.avgMs > profile.maxAcceptablePingMs;
  const highJitter = stats.jitterMs > profile.maxAcceptableJitterMs;
  const highLoss = stats.packetLossPct > profile.maxAcceptableLossPct;
  const microcutDetected = stats.microcuts > 0;
  const congestionDetected = stats.spikes >= 2 || (stats.p95Ms > stats.medianMs + 45 && stats.medianMs > 0);
  const nonSpeedtestIssueDetected = highJitter || highLoss || microcutDetected || stats.spikes >= 2;

  if (stats.received === 0 && stats.sent > 0) {
    alerts.push(`Sin respuesta del servidor ${profile.targetHost}. Verifica tu conexión.`);
  }
  if (highPing) {
    alerts.push(`Ping elevado (${stats.avgMs} ms > objetivo ${profile.maxAcceptablePingMs} ms para ${profile.name}).`);
  }
  if (highJitter) {
    alerts.push(`Jitter excesivo (${stats.jitterMs} ms > máximo ${profile.maxAcceptableJitterMs} ms).`);
  }
  if (highLoss) {
    alerts.push(`Pérdida de paquetes (${stats.packetLossPct}% > tolerancia ${profile.maxAcceptableLossPct}%).`);
  }
  if (microcutDetected) {
    alerts.push(`Se detectaron ${stats.microcuts} microcorte(s) durante la sesión.`);
  }
  if (congestionDetected) {
    alerts.push('Congestión o picos de cola detectados (p95 muy por encima de la mediana).');
  }

  let status: GamingSessionHealth['status'] = 'optimo';
  if (stats.received === 0 && stats.sent > 0) status = 'critico';
  else if (highLoss || microcutDetected || stats.jitterMs > profile.maxAcceptableJitterMs * 2) status = 'critico';
  else if (highJitter || congestionDetected || stats.avgMs > profile.maxAcceptablePingMs * 1.4) status = 'alerta';
  else if (highPing) status = 'aceptable';

  return {
    profile,
    stats,
    status,
    alerts,
    congestionDetected,
    microcutDetected,
    nonSpeedtestIssueDetected,
    startedAt,
    updatedAt: Date.now(),
  };
}
