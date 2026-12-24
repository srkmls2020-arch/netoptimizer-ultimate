import { round2 } from './math.js';
import type { DiagnosticReport, DiagnosticSnapshot, OptimizationBackup } from './types.js';

export function generateDiagnosticReport(
  snapshot: DiagnosticSnapshot,
  appliedOptimizations: OptimizationBackup[],
  baselineSnapshot?: DiagnosticSnapshot | null
): DiagnosticReport {
  const beforeAfter = baselineSnapshot
    ? {
        beforeLabel: baselineSnapshot.label,
        afterLabel: snapshot.label,
        pingDeltaMs: round2(snapshot.internetLatency.avgMs - baselineSnapshot.internetLatency.avgMs),
        jitterDeltaMs: round2(snapshot.internetLatency.jitterMs - baselineSnapshot.internetLatency.jitterMs),
        lossDeltaPct: round2(snapshot.internetLatency.packetLossPct - baselineSnapshot.internetLatency.packetLossPct),
        stabilityDelta: snapshot.stabilityScore - baselineSnapshot.stabilityScore,
      }
    : undefined;

  const activeBackups = appliedOptimizations.filter((b) => !b.reverted);

  const lines: string[] = [
    `# Informe Inteligente — NetOptimizer Ultimate`,
    ``,
    `- **Fecha:** ${new Date(snapshot.timestamp).toLocaleString('es-ES')}`,
    `- **Plataforma:** ${snapshot.environment.platform} (${snapshot.environment.osVersion})`,
    `- **Adaptador activo:** ${snapshot.environment.activeAdapter.name} (${snapshot.environment.activeAdapter.type})`,
    `- **Puntaje de estabilidad:** **${snapshot.stabilityScore}/100** (${snapshot.stabilityRating.toUpperCase()})`,
    ``,
    `## Resumen de métricas medidas`,
    `| Métrica | Valor |`,
    `| --- | --- |`,
    `| Ping Internet (mín / prom / máx) | ${snapshot.internetLatency.minMs} / ${snapshot.internetLatency.avgMs} / ${snapshot.internetLatency.maxMs} ms |`,
    `| Jitter (RFC 3550) | ${snapshot.internetLatency.jitterMs} ms |`,
    `| Pérdida de paquetes | ${snapshot.internetLatency.packetLossPct}% (${snapshot.internetLatency.lost}/${snapshot.internetLatency.sent}) |`,
    `| Microcortes detectados | ${snapshot.internetLatency.microcuts} |`,
  ];

  if (snapshot.gatewayLatency) {
    lines.push(`| Latencia Gateway (${snapshot.gatewayLatency.target}) | ${snapshot.gatewayLatency.avgMs} ms (jitter ${snapshot.gatewayLatency.jitterMs} ms) |`);
  }
  if (snapshot.speed) {
    lines.push(`| Descarga / Subida | ${snapshot.speed.downloadMbps} Mbps / ${snapshot.speed.uploadMbps} Mbps |`);
  }
  if (snapshot.bufferbloat) {
    lines.push(`| Bufferbloat | Grado **${snapshot.bufferbloat.grade}** (+${snapshot.bufferbloat.downloadDeltaMs} ms DL / +${snapshot.bufferbloat.uploadDeltaMs} ms UL) |`);
  }
  if (snapshot.mtu && snapshot.mtu.supported) {
    lines.push(`| MTU óptimo / actual | ${snapshot.mtu.optimalMtu} / ${snapshot.mtu.currentMtu ?? 'N/D'} |`);
  }

  lines.push(``, `## Problemas detectados (${snapshot.issues.length})`);
  if (snapshot.issues.length === 0) {
    lines.push(`No se detectaron problemas relevantes en esta prueba.`);
  } else {
    for (const issue of snapshot.issues) {
      lines.push(
        ``,
        `### [${issue.severity.toUpperCase()}] ${issue.title}`,
        `${issue.summary}`,
        `- **Corregible localmente:** ${issue.isFixableLocally ? 'Sí' : 'No / Parcial'}`,
        `- **Posibles causas:** ${issue.possibleCauses.join(' · ')}`,
        `- **Recomendaciones:** ${issue.recommendedActions.join(' · ')}`
      );
    }
  }

  if (activeBackups.length > 0) {
    lines.push(``, `## Optimizaciones aplicadas (reversibles)`);
    for (const b of activeBackups) {
      lines.push(`- **${b.actionTitle}**: \`${b.previousValue}\` → \`${b.appliedValue}\``);
    }
  }

  if (beforeAfter) {
    lines.push(
      ``,
      `## Comparación Antes vs Después`,
      `- **Base:** ${beforeAfter.beforeLabel} → **Actual:** ${beforeAfter.afterLabel}`,
      `- **Ping:** ${beforeAfter.pingDeltaMs > 0 ? '+' : ''}${beforeAfter.pingDeltaMs} ms`,
      `- **Jitter:** ${beforeAfter.jitterDeltaMs > 0 ? '+' : ''}${beforeAfter.jitterDeltaMs} ms`,
      `- **Pérdida:** ${beforeAfter.lossDeltaPct > 0 ? '+' : ''}${beforeAfter.lossDeltaPct}%`,
      `- **Estabilidad:** ${beforeAfter.stabilityDelta > 0 ? '+' : ''}${beforeAfter.stabilityDelta} pts`
    );
  }

  const headline =
    snapshot.issues.length === 0
      ? `Conexión ${snapshot.stabilityRating} (${snapshot.stabilityScore}/100) sin incidencias críticas.`
      : `${snapshot.issues.length} problema(s) detectado(s) — Estabilidad ${snapshot.stabilityScore}/100 (${snapshot.stabilityRating}).`;

  return {
    id: `rep_${snapshot.id}`,
    generatedAt: Date.now(),
    snapshotId: snapshot.id,
    headline,
    overallScore: snapshot.stabilityScore,
    overallRating: snapshot.stabilityRating,
    issues: snapshot.issues,
    appliedOptimizations: activeBackups,
    beforeAfter,
    limitations: snapshot.environment.limitations,
    markdown: lines.join('\n'),
  };
}
