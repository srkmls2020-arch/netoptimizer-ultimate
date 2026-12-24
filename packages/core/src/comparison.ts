import { round2 } from './math.js';
import type { ComparisonEntry, ComparisonResult } from './types.js';

export function compareNetworks(entries: ComparisonEntry[]): ComparisonResult {
  if (entries.length === 0) {
    return { entries: [], bestLatencyId: '', bestJitterId: '', bestLossId: '', bestStabilityId: '', deltaSummary: [] };
  }

  const reachable = entries.filter((e) => e.snapshot.internetLatency.received > 0);
  const pool = reachable.length > 0 ? reachable : entries;

  const bestLatency = [...pool].sort((a, b) => a.snapshot.internetLatency.avgMs - b.snapshot.internetLatency.avgMs)[0];
  const bestJitter = [...pool].sort((a, b) => a.snapshot.internetLatency.jitterMs - b.snapshot.internetLatency.jitterMs)[0];
  const bestLoss = [...pool].sort((a, b) => a.snapshot.internetLatency.packetLossPct - b.snapshot.internetLatency.packetLossPct)[0];
  const bestStability = [...entries].sort((a, b) => b.snapshot.stabilityScore - a.snapshot.stabilityScore)[0];

  const deltaSummary: ComparisonResult['deltaSummary'] = [];

  if (entries.length >= 2) {
    const base = entries[0].snapshot;
    const cand = entries[entries.length - 1].snapshot;

    const pingDiff = round2(cand.internetLatency.avgMs - base.internetLatency.avgMs);
    deltaSummary.push({ metric: 'Ping promedio (ms)', baseline: base.internetLatency.avgMs, candidate: cand.internetLatency.avgMs, change: `${pingDiff > 0 ? '+' : ''}${pingDiff} ms`, improved: pingDiff < 0 });

    const jitterDiff = round2(cand.internetLatency.jitterMs - base.internetLatency.jitterMs);
    deltaSummary.push({ metric: 'Jitter (ms)', baseline: base.internetLatency.jitterMs, candidate: cand.internetLatency.jitterMs, change: `${jitterDiff > 0 ? '+' : ''}${jitterDiff} ms`, improved: jitterDiff < 0 });

    const lossDiff = round2(cand.internetLatency.packetLossPct - base.internetLatency.packetLossPct);
    deltaSummary.push({ metric: 'Pérdida de paquetes (%)', baseline: base.internetLatency.packetLossPct, candidate: cand.internetLatency.packetLossPct, change: `${lossDiff > 0 ? '+' : ''}${lossDiff}%`, improved: lossDiff < 0 });

    const scoreDiff = cand.stabilityScore - base.stabilityScore;
    deltaSummary.push({ metric: 'Estabilidad (0-100)', baseline: base.stabilityScore, candidate: cand.stabilityScore, change: `${scoreDiff > 0 ? '+' : ''}${scoreDiff} pts`, improved: scoreDiff > 0 });
  }

  return {
    entries,
    bestLatencyId: bestLatency.id,
    bestJitterId: bestJitter.id,
    bestLossId: bestLoss.id,
    bestStabilityId: bestStability.id,
    deltaSummary,
  };
}
