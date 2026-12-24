import type { DiagnosticSnapshot, OptimizationAction, OptimizationMode } from './types.js';

export function buildOptimizationCatalog(snapshot: DiagnosticSnapshot): OptimizationAction[] {
  const { platform, activeAdapter, isAdminOrRoot } = snapshot.environment;
  const fastestDns = [...snapshot.dnsResults].filter((d) => d.reachable && d.avgMs > 0).sort((a, b) => a.avgMs - b.avgMs)[0];
  const systemDns = snapshot.dnsResults.find((d) => d.isSystemDefault);
  const actions: OptimizationAction[] = [];

  if (fastestDns && (!systemDns || fastestDns.id !== systemDns.id)) {
    actions.push({
      id: 'opt_dns_fastest',
      mode: 'safe',
      title: `Cambiar DNS a ${fastestDns.name} (${fastestDns.primaryIp})`,
      description:
        platform === 'android'
          ? `Configura DNS Privado (DoT) en Android hacia ${fastestDns.name}. No requiere root.`
          : `Establece ${fastestDns.primaryIp} y ${fastestDns.secondaryIp} en "${activeAdapter.name}" con copia de seguridad previa.`,
      platformSupport: ['windows', 'android', 'linux', 'macos'],
      supportedHere: platform === 'windows' || platform === 'android',
      requiresElevation: platform === 'windows',
      riskLevel: 'bajo',
      reversible: true,
      expectedBenefit: systemDns
        ? `Reducción estimada de ${Math.max(0, Math.round(systemDns.avgMs - fastestDns.avgMs))} ms en resolución DNS.`
        : 'Resolución de nombres más rápida y confiable.',
      limitationNote:
        platform === 'android'
          ? 'Android no permite cambiar el DNS global silenciosamente sin root; se guiará hacia Ajustes de DNS Privado.'
          : !isAdminOrRoot && platform === 'windows'
            ? 'Requiere ejecutar como Administrador en Windows.'
            : undefined,
      parameterKey: 'dns.servers',
      currentValue: activeAdapter.dnsServers.join(', ') || 'Automático (DHCP)',
      recommendedValue: `${fastestDns.primaryIp}, ${fastestDns.secondaryIp}`,
    });
  }

  actions.push({
    id: 'opt_dns_flush',
    mode: 'safe',
    title: 'Limpiar caché DNS local',
    description: 'Elimina registros DNS obsoletos para evitar errores de conexión o rutas cacheadas.',
    platformSupport: ['windows', 'linux'],
    supportedHere: platform === 'windows',
    requiresElevation: false,
    riskLevel: 'bajo',
    reversible: true,
    expectedBenefit: 'Corrige resoluciones DNS desactualizadas sin riesgo.',
    limitationNote: platform === 'android' ? 'Android gestiona la caché DNS internamente.' : undefined,
    parameterKey: 'dns.cache',
    currentValue: 'Activa',
    recommendedValue: 'Limpiar caché (ipconfig /flushdns)',
  });

  actions.push({
    id: 'opt_win_tcp_tuning',
    mode: 'advanced',
    title: 'Optimizar parámetros TCP/IP (Auto-Tuning normal y RSS activo)',
    description: 'Asegura TCP Receive Window Auto-Tuning en "normal" y RSS habilitado.',
    platformSupport: ['windows'],
    supportedHere: platform === 'windows',
    requiresElevation: true,
    riskLevel: 'bajo',
    reversible: true,
    expectedBenefit: 'Mejora la estabilidad TCP bajo carga sin ajustes peligrosos.',
    limitationNote: platform === 'android' ? 'No disponible en Android sin root.' : !isAdminOrRoot ? 'Requiere permisos de Administrador en Windows.' : undefined,
    parameterKey: 'tcp.autotuning_rss',
    currentValue: 'Verificar estado actual',
    recommendedValue: 'autotuninglevel=normal, rss=enabled',
  });

  const mtuNeedsChange = Boolean(
    snapshot.mtu && snapshot.mtu.supported && snapshot.mtu.currentMtu && snapshot.mtu.optimalMtu > 0 && snapshot.mtu.optimalMtu < snapshot.mtu.currentMtu
  );

  actions.push({
    id: 'opt_mtu_optimal',
    mode: 'advanced',
    title: mtuNeedsChange ? `Ajustar MTU óptimo a ${snapshot.mtu!.optimalMtu}` : 'Verificar y ajustar MTU del adaptador',
    description: 'Evita la fragmentación de paquetes en conexiones PPPoE o VPN.',
    platformSupport: ['windows'],
    supportedHere: platform === 'windows' && mtuNeedsChange,
    requiresElevation: true,
    riskLevel: 'medio',
    reversible: true,
    expectedBenefit: mtuNeedsChange
      ? `Elimina la fragmentación detectada (${snapshot.mtu!.currentMtu} → ${snapshot.mtu!.optimalMtu}).`
      : 'Tu MTU actual ya está en un valor óptimo.',
    limitationNote: platform === 'android' ? 'Android no permite modificar el MTU sin root ni VPN local.' : undefined,
    parameterKey: 'interface.mtu',
    currentValue: snapshot.mtu?.currentMtu ? String(snapshot.mtu.currentMtu) : '1500 (estándar)',
    recommendedValue: String(snapshot.mtu?.optimalMtu ?? 1500),
  });

  actions.push({
    id: 'opt_adapter_power',
    mode: 'advanced',
    title: 'Desactivar ahorro de energía del adaptador de red',
    description: 'Evita que Windows suspenda el chip Wi-Fi o Ethernet provocando microcortes.',
    platformSupport: ['windows'],
    supportedHere: platform === 'windows',
    requiresElevation: true,
    riskLevel: 'bajo',
    reversible: true,
    expectedBenefit: 'Reduce microcortes y picos de latencia por ahorro energético.',
    limitationNote: platform === 'android' ? 'En Android puedes desactivar optimización de batería en Ajustes.' : undefined,
    parameterKey: 'adapter.power_management',
    currentValue: 'Por defecto del sistema',
    recommendedValue: 'Alto rendimiento (sin suspensión)',
  });

  actions.push({
    id: 'opt_gaming_profile',
    mode: 'gaming',
    title: 'Activar perfil de supervisión Gaming en tiempo real',
    description: 'Monitorea continuamente ping, jitter, pérdida y microcortes hacia el servidor del juego.',
    platformSupport: ['windows', 'android', 'linux', 'macos'],
    supportedHere: true,
    requiresElevation: false,
    riskLevel: 'bajo',
    reversible: true,
    expectedBenefit: 'Detecta saturación y microcortes invisibles en pruebas de velocidad convencionales.',
    parameterKey: 'gaming.monitor_profile',
    currentValue: 'Inactivo',
    recommendedValue: 'Activo',
  });

  return actions;
}

export function filterOptimizationsByMode(actions: OptimizationAction[], mode: OptimizationMode): OptimizationAction[] {
  if (mode === 'safe') return actions.filter((a) => a.mode === 'safe');
  if (mode === 'gaming') return actions.filter((a) => a.mode === 'gaming' || a.mode === 'safe');
  return actions;
}
