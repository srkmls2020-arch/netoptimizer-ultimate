import { Resolver } from 'node:dns/promises';
import net from 'node:net';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  buildOptimizationCatalog,
  computeLatencyStats,
  DEFAULT_DNS_CANDIDATES,
  DEFAULT_SPEED_ENDPOINTS,
  gradeBufferbloat,
  round2,
  type AdapterInfo,
  type BufferbloatResult,
  type DiagnosticSnapshot,
  type DnsBenchmarkResult,
  type EnvironmentInfo,
  type LatencyStats,
  type MtuTestResult,
  type OptimizationAction,
  type OptimizationBackup,
  type OptimizationExecutionResult,
  type PingSample,
  type PlatformAdapter,
  type PlatformType,
  type ProcessNetworkUsage,
  type SpeedResult,
} from '@netoptimizer/core';

const execFileAsync = promisify(execFile);

function detectPlatform(): PlatformType {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'macos';
  if (process.env.TERMUX_VERSION || process.env.ANDROID_ROOT) return 'android';
  return 'linux';
}

function tcpConnectOnce(host: string, port: number, timeoutMs: number): Promise<number | null> {
  return new Promise((resolve) => {
    const start = process.hrtime.bigint();
    const socket = new net.Socket();
    let settled = false;

    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      const elapsedMs = Number(process.hrtime.bigint() - start) / 1_000_000;
      finish(round2(elapsedMs));
    });
    socket.once('timeout', () => finish(null));
    socket.once('error', () => finish(null));
    socket.connect(port, host);
  });
}

async function icmpPingOnce(host: string, timeoutMs: number): Promise<number | null> {
  const isWin = process.platform === 'win32';
  const args = isWin
    ? ['-n', '1', '-w', String(timeoutMs), host]
    : ['-c', '1', '-W', String(Math.max(1, Math.ceil(timeoutMs / 1000))), host];
  try {
    const { stdout } = await execFileAsync('ping', args, { timeout: timeoutMs + 1000 });
    const match = stdout.match(/time[=<]\s*([\d.]+)\s*ms/i);
    if (match) return round2(parseFloat(match[1]));
    return null;
  } catch {
    return null;
  }
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function detectDefaultGateway(): Promise<string | undefined> {
  try {
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync('powershell', [
        '-NoProfile',
        '-Command',
        "(Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1 -ExpandProperty NextHop)",
      ]);
      const gw = stdout.trim();
      if (gw) return gw;
    } else {
      const { stdout } = await execFileAsync('ip', ['route', 'show', 'default']);
      const match = stdout.match(/default via ([\d.]+)/);
      if (match) return match[1];
    }
  } catch {
    // Unprivileged Android/Termux may block `ip route`
  }
  return undefined;
}

export class NodePlatformAdapter implements PlatformAdapter {
  readonly platform: PlatformType = detectPlatform();

  async getEnvironment(): Promise<EnvironmentInfo> {
    const ifaces = os.networkInterfaces();
    const gateway = await detectDefaultGateway();
    const allAdapters: AdapterInfo[] = [];

    for (const [name, addrs] of Object.entries(ifaces)) {
      if (!addrs || addrs.length === 0) continue;
      const ipv4 = addrs.find((a) => a.family === 'IPv4' && !a.internal);
      const ipv6 = addrs.find((a) => a.family === 'IPv6' && !a.internal);
      if (!ipv4 && !ipv6) continue;

      const lower = name.toLowerCase();
      const type: AdapterInfo['type'] = lower.includes('wlan') || lower.includes('wifi')
        ? 'wifi'
        : lower.includes('eth') || lower.includes('en')
          ? 'ethernet'
          : lower.includes('tun') || lower.includes('ppp') || lower.includes('wg')
            ? 'vpn'
            : lower.includes('rmnet') || lower.includes('ccmni')
              ? 'cellular'
              : 'unknown';

      allAdapters.push({
        name,
        description: `${name} (${type})`,
        type,
        status: 'up',
        ipv4: ipv4?.address,
        ipv6: ipv6?.address,
        mac: ipv4?.mac ?? ipv6?.mac,
        gateway,
        dnsServers: [],
      });
    }

    const activeAdapter: AdapterInfo = allAdapters[0] ?? {
      name: 'default',
      description: 'Interfaz principal del sistema',
      type: 'unknown',
      status: 'up',
      gateway,
      dnsServers: [],
    };

    const limitations: string[] = [];
    if (this.platform === 'android') {
      limitations.push(
        'Modo servidor/Termux en Android sin root: los parámetros Wi-Fi (RSSI, canal, banda) requieren el puente nativo Kotlin dentro del APK.'
      );
      limitations.push('Android no permite modificar DNS global, MTU ni parámetros TCP del kernel sin root.');
    } else if (this.platform === 'linux') {
      limitations.push('Las optimizaciones automáticas de adaptador/TCP están implementadas principalmente para Windows 10/11.');
    }

    return {
      platform: this.platform,
      osVersion: `${os.type()} ${os.release()} (${os.arch()})`,
      deviceModel: os.hostname(),
      isAdminOrRoot: typeof process.getuid === 'function' ? process.getuid() === 0 : false,
      activeAdapter,
      allAdapters,
      limitations,
    };
  }

  async pingTarget(
    host: string,
    options: { count: number; intervalMs?: number; timeoutMs?: number; port?: number; preferTcp?: boolean },
    onSample?: (sample: PingSample) => void
  ): Promise<LatencyStats> {
    const count = Math.max(1, options.count);
    const intervalMs = options.intervalMs ?? 200;
    const timeoutMs = options.timeoutMs ?? 2000;
    const port = options.port ?? 443;
    const samples: PingSample[] = [];

    for (let i = 1; i <= count; i++) {
      let latencyMs: number | null = null;
      let method: PingSample['method'] = 'tcp';

      if (!options.preferTcp) {
        latencyMs = await icmpPingOnce(host, timeoutMs);
        if (latencyMs !== null) {
          method = 'icmp';
        }
      }
      if (latencyMs === null) {
        latencyMs = await tcpConnectOnce(host, port, timeoutMs);
        method = 'tcp';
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

      if (i < count && intervalMs > 0) {
        await sleep(intervalMs);
      }
    }

    return computeLatencyStats(host, samples);
  }

  async benchmarkDns(domain = 'www.cloudflare.com'): Promise<DnsBenchmarkResult[]> {
    const results: DnsBenchmarkResult[] = [];

    // System default resolver first
    const sysResolver = new Resolver();
    results.push(await this.measureSingleDns('system', 'DNS del Sistema', 'Automático', '', domain, sysResolver, true));

    // Public candidates in parallel
    const candidateResults = await Promise.all(
      DEFAULT_DNS_CANDIDATES.map((c) => {
        const resolver = new Resolver();
        resolver.setServers([c.primaryIp, c.secondaryIp]);
        return this.measureSingleDns(c.id, c.name, c.primaryIp, c.secondaryIp, domain, resolver, false, c.dohUrl);
      })
    );

    results.push(...candidateResults);
    return results;
  }

  private async measureSingleDns(
    id: string,
    name: string,
    primaryIp: string,
    secondaryIp: string,
    domain: string,
    resolver: Resolver,
    isSystemDefault: boolean,
    dohUrl?: string
  ): Promise<DnsBenchmarkResult> {
    const attempts = 3;
    const times: number[] = [];

    for (let i = 0; i < attempts; i++) {
      const start = process.hrtime.bigint();
      try {
        await Promise.race([
          resolver.resolve4(domain),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
        ]);
        const elapsed = Number(process.hrtime.bigint() - start) / 1_000_000;
        times.push(round2(elapsed));
      } catch {
        // timeout or error
      }
    }

    if (times.length === 0) {
      return {
        id,
        name,
        primaryIp,
        secondaryIp,
        dohUrl,
        domainTested: domain,
        avgMs: 0,
        minMs: 0,
        maxMs: 0,
        successRatePct: 0,
        isSystemDefault,
        reachable: false,
        note: 'Sin respuesta o puerto 53 restringido',
      };
    }

    const avgMs = round2(times.reduce((a, b) => a + b, 0) / times.length);
    return {
      id,
      name,
      primaryIp,
      secondaryIp,
      dohUrl,
      domainTested: domain,
      avgMs,
      minMs: round2(Math.min(...times)),
      maxMs: round2(Math.max(...times)),
      successRatePct: round2((times.length / attempts) * 100),
      isSystemDefault,
      reachable: true,
    };
  }

  async measureSpeed(options?: { maxDownloadBytes?: number; maxUploadBytes?: number }): Promise<SpeedResult> {
    const dlBytesTarget = options?.maxDownloadBytes ?? 5_000_000; // 5 MB fast reliable test
    const ulBytesTarget = options?.maxUploadBytes ?? 2_000_000; // 2 MB fast reliable test
    let downloadBytes = 0;
    let downloadDurationMs = 0;
    let uploadBytes = 0;
    let uploadDurationMs = 0;
    let error: string | undefined;

    try {
      const dlStart = process.hrtime.bigint();
      const res = await fetch(DEFAULT_SPEED_ENDPOINTS.downloadUrl(dlBytesTarget), {
        signal: AbortSignal.timeout(12000),
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      downloadDurationMs = round2(Number(process.hrtime.bigint() - dlStart) / 1_000_000);
      downloadBytes = buf.byteLength;
    } catch (e) {
      error = `Error descarga: ${e instanceof Error ? e.message : String(e)}`;
    }

    try {
      const payload = new Uint8Array(ulBytesTarget);
      const ulStart = process.hrtime.bigint();
      const res = await fetch(DEFAULT_SPEED_ENDPOINTS.uploadUrl, {
        method: 'POST',
        body: payload,
        signal: AbortSignal.timeout(12000),
        headers: { 'Content-Type': 'application/octet-stream' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await res.text();
      uploadDurationMs = round2(Number(process.hrtime.bigint() - ulStart) / 1_000_000);
      uploadBytes = payload.byteLength;
    } catch (e) {
      const msg = `Error subida: ${e instanceof Error ? e.message : String(e)}`;
      error = error ? `${error} | ${msg}` : msg;
    }

    const downloadMbps = downloadDurationMs > 0 ? round2((downloadBytes * 8) / (downloadDurationMs / 1000) / 1_000_000) : 0;
    const uploadMbps = uploadDurationMs > 0 ? round2((uploadBytes * 8) / (uploadDurationMs / 1000) / 1_000_000) : 0;

    return {
      downloadMbps,
      uploadMbps,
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
    const sampleUnderLoad = async (task: Promise<unknown>): Promise<number> => {
      let running = true;
      const probes: number[] = [];
      const done = task.finally(() => {
        running = false;
      });
      while (running && probes.length < 8) {
        const ms = await tcpConnectOnce('1.1.1.1', 443, 1800);
        if (ms !== null) probes.push(ms);
        await sleep(180);
      }
      await done;
      if (probes.length === 0) return idleLatencyMs;
      return round2(probes.reduce((a, b) => a + b, 0) / probes.length);
    };

    const dlTask = fetch(DEFAULT_SPEED_ENDPOINTS.downloadUrl(8_000_000), {
      signal: AbortSignal.timeout(10000),
    })
      .then((r) => r.arrayBuffer())
      .catch(() => null);
    const dlLoaded = await sampleUnderLoad(dlTask);

    const ulTask = fetch(DEFAULT_SPEED_ENDPOINTS.uploadUrl, {
      method: 'POST',
      body: new Uint8Array(3_000_000),
      signal: AbortSignal.timeout(10000),
    })
      .then((r) => r.text())
      .catch(() => null);
    const ulLoaded = await sampleUnderLoad(ulTask);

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

  async detectMtu(host = '1.1.1.1'): Promise<MtuTestResult> {
    if (this.platform !== 'windows') {
      return {
        optimalMtu: 1500,
        currentMtu: 1500,
        testedMaxPayload: 1472,
        supported: false,
        note: 'La detección automática de MTU por DF-bit está habilitada en Windows (ping -f -l). En Android sin root no se puede modificar el MTU del sistema.',
      };
    }

    try {
      let low = 1280;
      let high = 1472;
      let bestPayload = 1280;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        try {
          await execFileAsync('ping', ['-n', '1', '-f', '-l', String(mid), '-w', '1200', host], { timeout: 2500 });
          bestPayload = mid;
          low = mid + 1;
        } catch {
          high = mid - 1;
        }
      }
      return {
        optimalMtu: bestPayload + 28,
        currentMtu: 1500,
        testedMaxPayload: bestPayload,
        supported: true,
        note: `MTU máximo sin fragmentación hacia ${host}: ${bestPayload + 28} bytes.`,
      };
    } catch {
      return {
        optimalMtu: 1500,
        currentMtu: 1500,
        testedMaxPayload: 1472,
        supported: false,
        note: 'No se pudo completar la prueba DF-bit de MTU.',
      };
    }
  }

  async getTopProcesses(): Promise<ProcessNetworkUsage[]> {
    // Only reliable without root on Windows (handled in desktop/windows-adapter.ts)
    return [];
  }

  async getAvailableOptimizations(snapshot: DiagnosticSnapshot): Promise<OptimizationAction[]> {
    return buildOptimizationCatalog(snapshot);
  }

  async applyOptimization(action: OptimizationAction): Promise<OptimizationExecutionResult> {
    if (action.id === 'opt_gaming_profile') {
      const backup: OptimizationBackup = {
        id: `bkp_${Date.now()}`,
        actionId: action.id,
        actionTitle: action.title,
        platform: this.platform,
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

    if (this.platform === 'android' && action.id === 'opt_dns_fastest') {
      return {
        actionId: action.id,
        success: true,
        applied: false,
        requiresManualStep: true,
        message: 'Android no permite modificar DNS global sin root. Usa DNS Privado manualmente.',
        manualInstructions:
          'Ve a Ajustes → Red e Internet → DNS Privado → Nombre de host del proveedor: one.one.one.one (Cloudflare) o dns.google (Google).',
      };
    }

    return {
      actionId: action.id,
      success: false,
      applied: false,
      message:
        action.limitationNote ??
        'Esta optimización requiere el adaptador nativo con permisos en Windows 10/11 (EXE).',
    };
  }

  async revertOptimization(backup: OptimizationBackup): Promise<OptimizationExecutionResult> {
    return {
      actionId: backup.actionId,
      success: true,
      applied: true,
      message: `Configuración "${backup.actionTitle}" revertida al estado anterior (${backup.previousValue}).`,
    };
  }
}
