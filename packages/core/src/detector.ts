import type { DetectedIssue, DiagnosticSnapshot, Severity } from './types.js';

const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

export function detectIssues(snapshot: Omit<DiagnosticSnapshot, 'issues'>): DetectedIssue[] {
  const issues: DetectedIssue[] = [];
  const { environment, gatewayLatency, internetLatency, dnsResults, bufferbloat, mtu, connectionChanges } = snapshot;
  const wifi = environment.activeAdapter.wifi;

  if (internetLatency.packetLossPct > 0) {
    const isLocalLoss = gatewayLatency ? gatewayLatency.packetLossPct >= internetLatency.packetLossPct * 0.5 && gatewayLatency.packetLossPct > 0 : false;
    const severity: Severity =
      internetLatency.packetLossPct >= 5 ? 'critical' : internetLatency.packetLossPct >= 2 ? 'high' : 'medium';

    issues.push({
      id: 'issue_packet_loss',
      category: isLocalLoss ? 'router_instability' : 'packet_loss',
      title: `Pérdida de paquetes detectada (${internetLatency.packetLossPct}%)`,
      severity,
      summary: isLocalLoss
        ? 'Se pierden paquetes desde el primer salto (tu router/Wi-Fi). El problema es mayormente local.'
        : 'Los paquetes se pierden después de salir de tu red local (posible problema del ISP o ruta externa).',
      possibleCauses: isLocalLoss
        ? ['Señal Wi-Fi débil o con interferencias.', 'Cable Ethernet defectuoso o puerto flojo.', 'Saturación de CPU/memoria en el router.']
        : ['Congestión o ruido en la línea del proveedor (ISP).', 'Enrutamiento inestable hacia el servidor destino.', 'Saturación de ancho de banda en la red doméstica.'],
      recommendedActions: isLocalLoss
        ? ['Conecta por cable Ethernet o acércate al router (banda 5 GHz).', 'Reinicia el router si lleva muchos días encendido.', 'Verifica cableado y drivers del adaptador.']
        : ['Compara con otro servidor para confirmar si es la ruta o el ISP.', 'Si la pérdida supera 2% de forma sostenida, reporta al ISP con horario y evidencia.', 'Evita descargas o subidas simultáneas durante sesiones online.'],
      isFixableLocally: isLocalLoss,
      evidence: { internetLossPct: internetLatency.packetLossPct, gatewayLossPct: gatewayLatency?.packetLossPct ?? null, lostPackets: internetLatency.lost, sentPackets: internetLatency.sent },
    });
  }

  if (internetLatency.microcuts > 0 || connectionChanges > 0) {
    issues.push({
      id: 'issue_microcuts',
      category: 'microcuts',
      title: `Microcortes detectados (${internetLatency.microcuts} eventos, ${connectionChanges} cambios de red)`,
      severity: internetLatency.microcuts >= 3 || connectionChanges >= 2 ? 'high' : 'medium',
      summary: 'Se detectaron interrupciones breves consecutivas o congelamientos severos que causan expulsiones o tirones en juegos.',
      possibleCauses: ['Cambio automático entre bandas 2.4 GHz y 5 GHz.', 'Ahorro de energía del adaptador Wi-Fi/Ethernet.', 'Interferencias puntuales o reinicio del enlace del módem.'],
      recommendedActions: ['En Windows, desactiva el ahorro de energía del adaptador.', 'Separa los nombres SSID de 2.4 GHz y 5 GHz en el router.', 'Monitorea en Modo Gaming para registrar los horarios exactos.'],
      isFixableLocally: true,
      evidence: { microcuts: internetLatency.microcuts, connectionChanges, maxLatencyMs: internetLatency.maxMs },
    });
  }

  if (gatewayLatency && gatewayLatency.received > 0 && (gatewayLatency.avgMs > 12 || gatewayLatency.jitterMs > 8)) {
    issues.push({
      id: 'issue_local_latency',
      category: 'local_latency',
      title: `Latencia local elevada hacia el gateway (${gatewayLatency.avgMs} ms, jitter ${gatewayLatency.jitterMs} ms)`,
      severity: gatewayLatency.avgMs > 35 ? 'high' : 'medium',
      summary: 'La conexión entre tu dispositivo y el router es lenta o irregular. En Ethernet o buen Wi-Fi debería rondar 1–5 ms.',
      possibleCauses: ['Congestión del canal Wi-Fi por redes vecinas.', 'Distancia excesiva o paredes entre el equipo y el router.', 'Router sobrecargado por tráfico LAN.'],
      recommendedActions: ['Cambia a 5 GHz o utiliza cable Ethernet.', 'Cambia el canal Wi-Fi del router a uno menos saturado (1, 6 u 11 en 2.4 GHz).', 'Comprueba si otro equipo sube archivos en segundo plano.'],
      isFixableLocally: true,
      evidence: { gatewayAvgMs: gatewayLatency.avgMs, gatewayMaxMs: gatewayLatency.maxMs, gatewayJitterMs: gatewayLatency.jitterMs },
    });
  }

  if (wifi) {
    if (wifi.band === '2.4GHz') {
      issues.push({
        id: 'issue_wifi_24ghz',
        category: 'wifi_congestion',
        title: 'Conectado a banda Wi-Fi de 2.4 GHz',
        severity: gatewayLatency && gatewayLatency.avgMs > 10 ? 'medium' : 'low',
        summary: 'La banda de 2.4 GHz suele estar saturada por redes vecinas, Bluetooth y electrodomésticos.',
        possibleCauses: ['El dispositivo se conectó al SSID 2.4 GHz por defecto.', 'Distancia elevada respecto a la red 5 GHz.'],
        recommendedActions: ['Si tu router y dispositivo soportan 5 GHz y estás cerca, cambia a 5 GHz.', 'Usa Network Comparison para medir la mejora real entre 2.4 GHz y 5 GHz.'],
        isFixableLocally: true,
        evidence: { band: wifi.band, channel: wifi.channel ?? null, frequencyMhz: wifi.frequencyMhz ?? null },
      });
    }
    if (typeof wifi.signalPct === 'number' && wifi.signalPct < 55) {
      issues.push({
        id: 'issue_wifi_interference',
        category: 'wifi_interference',
        title: `Señal Wi-Fi débil (${wifi.signalPct}%${wifi.rssiDbm !== undefined ? `, ${wifi.rssiDbm} dBm` : ''})`,
        severity: wifi.signalPct < 35 ? 'high' : 'medium',
        summary: 'Una señal inalámbrica baja aumenta las retransmisiones, el jitter y los microcortes.',
        possibleCauses: ['Obstáculos físicos (paredes, metal) entre router y dispositivo.', 'Mala ubicación del router.'],
        recommendedActions: ['Acércate al router o usa punto de acceso / cable Ethernet.', 'Ubica el router en una zona alta y despejada.'],
        isFixableLocally: true,
        evidence: { signalPct: wifi.signalPct, rssiDbm: wifi.rssiDbm ?? null, linkSpeedMbps: wifi.linkSpeedMbps ?? null },
      });
    }
  }

  if (bufferbloat) {
    if (bufferbloat.downloadDeltaMs >= 60) {
      issues.push({
        id: 'issue_download_saturation',
        category: 'download_saturation',
        title: `Saturación de descarga / Bufferbloat (+${bufferbloat.downloadDeltaMs} ms bajo descarga)`,
        severity: bufferbloat.downloadDeltaMs >= 150 ? 'high' : 'medium',
        summary: 'Al saturar la descarga, las colas del router retienen paquetes pequeños y elevan el ping.',
        possibleCauses: ['Falta de gestión de colas (SQM / CAKE / FQ-CoDel) en el router.', 'Descargas pesadas o streaming 4K en segundo plano.'],
        recommendedActions: ['Activa QoS o SQM en el router limitando al ~90–95% del ancho de banda.', 'Pausa descargas mientras juegas.'],
        isFixableLocally: true,
        evidence: { idleMs: bufferbloat.idleLatencyMs, downloadLoadedMs: bufferbloat.downloadLoadedLatencyMs, downloadDeltaMs: bufferbloat.downloadDeltaMs, grade: bufferbloat.grade },
      });
    }
    if (bufferbloat.uploadDeltaMs >= 60) {
      issues.push({
        id: 'issue_upload_saturation',
        category: 'upload_saturation',
        title: `Saturación de subida / Bufferbloat (+${bufferbloat.uploadDeltaMs} ms bajo subida)`,
        severity: bufferbloat.uploadDeltaMs >= 150 ? 'high' : 'medium',
        summary: 'Una subida saturada retrasa los paquetes ACK y dispara el ping en juegos online.',
        possibleCauses: ['Subidas en la nube (OneDrive, Google Drive, fotos).', 'Streams o llamadas con alto bitrate.', 'Falta de QoS/SQM en el router.'],
        recommendedActions: ['Pausa sincronizaciones en la nube antes de jugar.', 'Configura QoS/SQM en el router priorizando tráfico interactivo.'],
        isFixableLocally: true,
        evidence: { idleMs: bufferbloat.idleLatencyMs, uploadLoadedMs: bufferbloat.uploadLoadedLatencyMs, uploadDeltaMs: bufferbloat.uploadDeltaMs, grade: bufferbloat.grade },
      });
    }
  }

  if (dnsResults.length > 0) {
    const systemDns = dnsResults.find((d) => d.isSystemDefault && d.reachable);
    const fastestDns = [...dnsResults].filter((d) => d.reachable && d.avgMs > 0).sort((a, b) => a.avgMs - b.avgMs)[0];

    if (systemDns && fastestDns && fastestDns.id !== systemDns.id && systemDns.avgMs - fastestDns.avgMs >= 15) {
      issues.push({
        id: 'issue_dns_slow',
        category: 'dns',
        title: `DNS actual más lento (${systemDns.avgMs} ms vs ${fastestDns.name}: ${fastestDns.avgMs} ms)`,
        severity: systemDns.avgMs > 120 ? 'medium' : 'low',
        summary: 'Cambiar de DNS acelera la resolución de nombres e inicio de conexiones, aunque no reduce el ping en ruta ya establecida.',
        possibleCauses: ['El DNS del proveedor está sobrecargado o lejos geográficamente.'],
        recommendedActions: [`Configura ${fastestDns.name} (${fastestDns.primaryIp} / ${fastestDns.secondaryIp}) desde el Optimizador.`],
        isFixableLocally: true,
        evidence: { systemDnsMs: systemDns.avgMs, fastestDnsName: fastestDns.name, fastestDnsMs: fastestDns.avgMs, fastestDnsIp: fastestDns.primaryIp },
      });
    }
  }

  if (mtu && mtu.supported && mtu.currentMtu && mtu.optimalMtu > 0 && mtu.optimalMtu < mtu.currentMtu) {
    issues.push({
      id: 'issue_mtu_fragmentation',
      category: 'mtu',
      title: `Posible fragmentación de MTU (actual ${mtu.currentMtu}, óptimo ${mtu.optimalMtu})`,
      severity: 'medium',
      summary: 'Paquetes mayores al MTU efectivo de la ruta se fragmentan o descartan.',
      possibleCauses: ['Conexión PPPoE (MTU típico 1492) o VPN con encapsulación adicional.'],
      recommendedActions: [`Ajusta el MTU a ${mtu.optimalMtu} en Windows de forma reversible.`],
      isFixableLocally: environment.platform === 'windows',
      evidence: { currentMtu: mtu.currentMtu, optimalMtu: mtu.optimalMtu },
    });
  }

  if (internetLatency.received > 2 && internetLatency.jitterMs > 10) {
    issues.push({
      id: 'issue_gaming_jitter',
      category: 'gaming_jitter',
      title: `Jitter elevado para juegos online (${internetLatency.jitterMs} ms)`,
      severity: internetLatency.jitterMs > 25 ? 'high' : 'medium',
      summary: 'Las variaciones rápidas en la latencia generan sensación de lag y desincronización.',
      possibleCauses: ['Interferencias Wi-Fi o congestión local.', 'Bufferbloat por otros dispositivos.', 'Inestabilidad en el ISP.'],
      recommendedActions: ['Prioriza cable Ethernet o banda 5 GHz.', 'Activa el Modo Gaming para vigilar picos.', 'Revisa procesos que consumen ancho de banda.'],
      isFixableLocally: gatewayLatency ? gatewayLatency.jitterMs > 5 : true,
      evidence: { jitterMs: internetLatency.jitterMs, p95Ms: internetLatency.p95Ms, avgMs: internetLatency.avgMs, spikes: internetLatency.spikes },
    });
  }

  if (internetLatency.received > 0 && internetLatency.avgMs > 95 && (!gatewayLatency || gatewayLatency.avgMs <= 10)) {
    issues.push({
      id: 'issue_isp_external',
      category: 'isp_external',
      title: `Latencia alta de origen externo / ISP (${internetLatency.avgMs} ms)`,
      severity: internetLatency.avgMs > 160 ? 'high' : 'medium',
      summary: 'Tu red local responde bien, pero la latencia hacia Internet es alta. Ningún optimizador local puede reducir la distancia física ni la ruta del proveedor.',
      possibleCauses: ['Distancia geográfica al servidor destino.', 'Ruta subóptima o congestión en el ISP.', 'Conexión móvil o VPN activa.'],
      recommendedActions: ['Elige una región de servidor más cercana.', 'Desactiva VPNs si buscas menor ping.', 'Compara redes en Network Comparison.'],
      isFixableLocally: false,
      evidence: { internetAvgMs: internetLatency.avgMs, gatewayAvgMs: gatewayLatency?.avgMs ?? null },
    });
  }

  return issues.sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]);
}
