import type { BufferbloatGrade, LatencyStats, PingSample, StabilityRating } from './types.js';

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function percentile(sortedValues: number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  if (sortedValues.length === 1) return sortedValues[0];
  const idx = (p / 100) * (sortedValues.length - 1);
  const lower = Math.floor(idx);
  const upper = Math.ceil(idx);
  if (lower === upper) return sortedValues[lower];
  const weight = idx - lower;
  return sortedValues[lower] * (1 - weight) + sortedValues[upper] * weight;
}

/**
 * Computes RFC 3550 interarrival jitter from consecutive latency samples.
 * J_i = J_{i-1} + (|D(i-1, i)| - J_{i-1}) / 16
 */
export function computeRfc3550Jitter(values: number[]): number {
  if (values.length < 2) return 0;
  let jitter = 0;
  for (let i = 1; i < values.length; i++) {
    const diff = Math.abs(values[i] - values[i - 1]);
    jitter = jitter + (diff - jitter) / 16;
  }
  return round2(jitter);
}

export function computeStdDev(values: number[], mean: number): number {
  if (values.length < 2) return 0;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  return round2(Math.sqrt(variance));
}

export function computeLatencyStats(target: string, samples: PingSample[]): LatencyStats {
  const sent = samples.length;
  const valid = samples.map((s) => s.latencyMs).filter((v): v is number => v !== null && Number.isFinite(v) && v >= 0);
  const received = valid.length;
  const lost = Math.max(0, sent - received);
  const packetLossPct = sent > 0 ? round2((lost / sent) * 100) : 0;

  if (received === 0) {
    return {
      target,
      sent,
      received: 0,
      lost,
      packetLossPct,
      minMs: 0,
      maxMs: 0,
      avgMs: 0,
      medianMs: 0,
      p95Ms: 0,
      jitterMs: 0,
      stdDevMs: 0,
      microcuts: sent > 0 ? 1 : 0,
      spikes: 0,
      samples,
    };
  }

  const sorted = [...valid].sort((a, b) => a - b);
  const minMs = round2(sorted[0]);
  const maxMs = round2(sorted[sorted.length - 1]);
  const avgMs = round2(valid.reduce((acc, v) => acc + v, 0) / valid.length);
  const medianMs = round2(percentile(sorted, 50));
  const p95Ms = round2(percentile(sorted, 95));
  const jitterMs = computeRfc3550Jitter(valid);
  const stdDevMs = computeStdDev(valid, avgMs);

  // Detect spikes (> 2x median and > +35ms above median)
  const spikeThreshold = Math.max(medianMs * 2, medianMs + 35);
  let spikes = 0;
  for (const v of valid) {
    if (v > spikeThreshold) spikes++;
  }

  // Detect microcuts: consecutive packet drops or sudden severe freezes (>300ms when baseline <100ms)
  let microcuts = 0;
  let consecutiveLosses = 0;
  for (const s of samples) {
    if (s.latencyMs === null) {
      consecutiveLosses++;
      if (consecutiveLosses === 2) {
        microcuts++;
      }
    } else {
      if (consecutiveLosses === 1 && medianMs > 0 && s.latencyMs > medianMs + 120) {
        microcuts++;
      } else if (medianMs < 100 && s.latencyMs > 300) {
        microcuts++;
      }
      consecutiveLosses = 0;
    }
  }

  return {
    target,
    sent,
    received,
    lost,
    packetLossPct,
    minMs,
    maxMs,
    avgMs,
    medianMs,
    p95Ms,
    jitterMs,
    stdDevMs,
    microcuts,
    spikes,
    samples,
  };
}

export function gradeBufferbloat(worstDeltaMs: number): { grade: BufferbloatGrade; explanation: string } {
  if (worstDeltaMs <= 5) {
    return {
      grade: 'A+',
      explanation: 'Excelente control de colas. La latencia casi no sube bajo carga máxima.',
    };
  }
  if (worstDeltaMs <= 30) {
    return {
      grade: 'A',
      explanation: 'Bufferbloat mínimo. La conexión sigue siendo muy estable para juegos y videollamadas.',
    };
  }
  if (worstDeltaMs <= 60) {
    return {
      grade: 'B',
      explanation: 'Bufferbloat leve. Puede haber pequeños aumentos de ping durante descargas o subidas pesadas.',
    };
  }
  if (worstDeltaMs <= 150) {
    return {
      grade: 'C',
      explanation: 'Bufferbloat moderado. Jugar mientras otros dispositivos usan la red provocará tirones de ping.',
    };
  }
  if (worstDeltaMs <= 300) {
    return {
      grade: 'D',
      explanation: 'Bufferbloat alto. El router o el módem acumula demasiados paquetes en cola bajo carga.',
    };
  }
  return {
    grade: 'F',
    explanation: 'Bufferbloat severo. Las descargas o subidas saturan por completo la respuesta de la red.',
  };
}

export function computeStabilityScore(params: {
  internetLatency: LatencyStats;
  gatewayLatency?: LatencyStats | null;
  bufferbloatWorstDeltaMs?: number | null;
  wifiSignalPct?: number | null;
}): { score: number; rating: StabilityRating } {
  let score = 100;
  const { internetLatency, gatewayLatency, bufferbloatWorstDeltaMs, wifiSignalPct } = params;

  // Latency penalty (gentle because ISP distance is not always fixable)
  if (internetLatency.received === 0) {
    return { score: 0, rating: 'critica' };
  }
  if (internetLatency.avgMs > 30) {
    score -= Math.min(20, (internetLatency.avgMs - 30) * 0.18);
  }

  // Jitter penalty (high priority)
  if (internetLatency.jitterMs > 3) {
    score -= Math.min(25, (internetLatency.jitterMs - 3) * 1.1);
  }

  // Packet loss penalty (highest priority)
  score -= Math.min(35, internetLatency.packetLossPct * 6.5);

  // Microcuts penalty
  score -= Math.min(20, internetLatency.microcuts * 7);

  // Gateway instability penalty (local network problem)
  if (gatewayLatency && gatewayLatency.received > 0) {
    if (gatewayLatency.avgMs > 8) score -= Math.min(12, (gatewayLatency.avgMs - 8) * 0.6);
    score -= Math.min(15, gatewayLatency.packetLossPct * 5);
  }

  // Bufferbloat penalty
  if (bufferbloatWorstDeltaMs !== null && bufferbloatWorstDeltaMs !== undefined) {
    if (bufferbloatWorstDeltaMs > 30) {
      score -= Math.min(18, (bufferbloatWorstDeltaMs - 30) * 0.08);
    }
  }

  // Weak Wi-Fi signal penalty
  if (wifiSignalPct !== null && wifiSignalPct !== undefined && wifiSignalPct < 60) {
    score -= Math.min(10, (60 - wifiSignalPct) * 0.25);
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  let rating: StabilityRating = 'critica';
  if (finalScore >= 90) rating = 'excelente';
  else if (finalScore >= 75) rating = 'buena';
  else if (finalScore >= 55) rating = 'regular';
  else if (finalScore >= 35) rating = 'inestable';

  return { score: finalScore, rating };
}

export function rssiToPercent(rssiDbm: number): number {
  if (rssiDbm >= -50) return 100;
  if (rssiDbm <= -100) return 0;
  return Math.round(2 * (rssiDbm + 100));
}

export function frequencyToChannel(freqMhz: number): { band: '2.4GHz' | '5GHz' | '6GHz' | 'unknown'; channel?: number } {
  if (freqMhz >= 2412 && freqMhz <= 2484) {
    if (freqMhz === 2484) return { band: '2.4GHz', channel: 14 };
    return { band: '2.4GHz', channel: Math.round((freqMhz - 2407) / 5) };
  }
  if (freqMhz >= 5170 && freqMhz <= 5895) {
    return { band: '5GHz', channel: Math.round((freqMhz - 5000) / 5) };
  }
  if (freqMhz >= 5925 && freqMhz <= 7125) {
    return { band: '6GHz', channel: Math.round((freqMhz - 5950) / 5) };
  }
  return { band: 'unknown' };
}
