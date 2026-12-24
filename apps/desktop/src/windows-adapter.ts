import { execFile } from 'node:child_process';
import { Resolver } from 'node:dns/promises';
import net from 'node:net';
import os from 'node:os';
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
  type ProcessNetworkUsage,
  type SpeedResult,
  type WifiInfo,
} from '@netoptimizer/core';

const execFileAsync = promisify(execFile);

async function runPowerShell(script: string, timeoutMs = 15000): Promise<string> {
  const { stdout } = await execFileAsync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { timeout: timeoutMs }
  );
  return stdout.trim();
}

function tcpConnectOnce(host: string, port: number, timeoutMs: number): Promise<number | null> {
  return new Promise((resolve) => {
    const start = process.hrtime.bigint();
    const socket = new net.Socket();
    let settled = false;
    const finish = (v: number | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(v);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(round2(Number(process.hrtime.bigint() - start) / 1_000_000)));
    socket.once('timeout', () => finish(null));
    socket.once('error', () => finish(null));
    socket.connect(port, host);
  });
}

async function isWindowsAdmin(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    const out = await runPowerShell(
      '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'
    );
    return out.toLowerCase() === 'true';
  } catch {
    return false;
  }
}

async function getWifiDetailsWin(): Promise<WifiInfo | undefined> {
  try {
    const { stdout } = await execFileAsync('netsh', ['wlan', 'show', 'interfaces'], { timeout: 5000 });
    const get = (label: string) => stdout.match(new RegExp(`^\\s*${label}\\s*:\\s*(.+)$`, 'mi'))?.[1]?.trim();
    const ssid = get('SSID');
    if (!ssid) return undefined;
    const signalStr = get('Signal');
    const channelStr = get('Channel');
    const rxStr = get('Receive rate \\(Mbps\\)');
    const txStr = get('Transmit rate \\(Mbps\\)');
    const radioType = get('Radio type');
    const channel = channelStr ? parseInt(channelStr, 10) : undefined;
    const band: WifiInfo['band'] = channel ? (channel <= 14 ? '2.4GHz' : '5GHz') : 'unknown';

    return {
      ssid,
      bssid: get('BSSID'),
      signalPct: signalStr ? parseInt(signalStr.replace('%', ''), 10) : undefined,
      channel,
      band,
      rxSpeedMbps: rxStr ? parseFloat(rxStr) : undefined,
      txSpeedMbps: txStr ? parseFloat(txStr) : undefined,
      linkSpeedMbps: rxStr ? parseFloat(rxStr) : undefined,
      standard: radioType,
      security: get('Authentication'),
    };
  } catch {
    return undefined;
  }
}

export class WindowsPlatformAdapter implements PlatformAdapter {
  readonly platform = 'windows' as const;

  async getEnvironment(): Promise<EnvironmentInfo> {
    const isAdmin = await isWindowsAdmin();
    const wifi = await getWifiDetailsWin();
    let allAdapters: AdapterInfo[] = [];
    let activeAdapter: AdapterInfo = {
      name: 'Ethernet / Wi-Fi',
      description: 'Adaptador principal de Windows',
      type: wifi ? 'wifi' : 'unknown',
      status: 'up',
      dnsServers: [],
      wifi,
    };

    try {
      const json = await runPowerShell(`
        Get-NetAdapter | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
          $cfg = Get-NetIPConfiguration -InterfaceIndex $_.ifIndex -ErrorAction SilentlyContinue
          $ipif = Get-NetIPInterface -InterfaceIndex $_.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue
          [PSCustomObject]@{
            name = $_.Name
            description = $_.InterfaceDescription
            mac = $_.MacAddress
            linkSpeed = $_.LinkSpeed
            driverVersion = $_.DriverVersion
            driverDate = if ($_.DriverDate) { $_.DriverDate.ToString('yyyy-MM-dd') } else { $null }
            mediaType = $_.MediaType
            gateway = $cfg.IPv4DefaultGateway.NextHop
            ipv4 = ($cfg.IPv4Address | Select-Object -First 1).IPAddress
            dns = @($cfg.DNSServer.ServerAddresses)
            mtu = $ipif.NlMtu
          }
        } | ConvertTo-Json -Depth 4
      `);
      if (json) {
        const parsed = JSON.parse(json);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        allAdapters = list.map((item: Record<string, unknown>) => {
          const desc = String(item.description ?? '');
          const isWifi = /wi-?fi|wireless|802\.11/i.test(desc) || /wi-?fi/i.test(String(item.name ?? ''));
          const speedMatch = String(item.linkSpeed ?? '').match(/([\d.]+)\s*(Gbps|Mbps)/i);
          const linkSpeedMbps = speedMatch
            ? parseFloat(speedMatch[1]) * (speedMatch[2].toLowerCase() === 'gbps' ? 1000 : 1)
            : undefined;
          return {
            name: String(item.name ?? ''),
            description: desc,
            type: isWifi ? 'wifi' : 'ethernet',
            status: 'up',
            ipv4: item.ipv4 ? String(item.ipv4) : undefined,
            mac: item.mac ? String(item.mac) : undefined,
            gateway: item.gateway ? String(item.gateway) : undefined,
            dnsServers: Array.isArray(item.dns) ? item.dns.map(String) : [],
            mtu: typeof item.mtu === 'number' ? item.mtu : undefined,
            driverVersion: item.driverVersion ? String(item.driverVersion) : undefined,
            driverDate: item.driverDate ? String(item.driverDate) : undefined,
            linkSpeedMbps,
            wifi: isWifi ? wifi : undefined,
          };
        });
        if (allAdapters.length > 0) {
          activeAdapter = allAdapters.find((a) => a.gateway) ?? allAdapters[0];
        }
      }
    } catch {
      // fallback if PowerShell restricted
    }

    const limitations: string[] = [];
    if (!isAdmin) {
      limitations.push(
        'Ejecutando sin permisos de Administrador: el diagnóstico funciona al 100%, pero las optimizaciones de DNS, MTU y TCP requieren elevación.'
      );
    }

    return {
      platform: 'windows',
      osVersion: `${os.type()} ${os.release()} (${os.arch()})`,
      deviceModel: os.hostname(),
      isAdminOrRoot: isAdmin,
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
      let method: PingSample['method'] = 'icmp';
      if (!options.preferTcp) {
        try {
          const { stdout } = await execFileAsync('ping', ['-n', '1', '-w', String(timeoutMs), host], {
            timeout: timeoutMs + 1000,
          });
          const match = stdout.match(/(?:time|tiempo)[=<]\s*([\d.]+)\s*ms/i);
          if (match) latencyMs = round2(parseFloat(match[1]));
        } catch {
          latencyMs = null;
        }
      }
      if (latencyMs === null) {
        latencyMs = await tcpConnectOnce(host, port, timeoutMs);
        method = 'tcp';
      }
      const sample: PingSample = { seq: i, timestamp: Date.now(), target: host, latencyMs, method };
      samples.push(sample);
      onSample?.(sample);
      if (i < count && intervalMs > 0) await new Promise((r) => setTimeout(r, intervalMs));
    }
    return computeLatencyStats(host, samples);
  }

  async benchmarkDns(domain = 'www.cloudflare.com'): Promise<DnsBenchmarkResult[]> {
    const results: DnsBenchmarkResult[] = [];
    const testOne = async (
      id: string,
      name: string,
      primaryIp: string,
      secondaryIp: string,
      resolver: Resolver,
      isSystemDefault: boolean
    ): Promise<DnsBenchmarkResult> => {
      const times: number[] = [];
      for (let i = 0; i < 3; i++) {
        const start = process.hrtime.bigint();
        try {
          await resolver.resolve4(domain);
          times.push(round2(Number(process.hrtime.bigint() - start) / 1_000_000));
        } catch {
          // ignore
        }
      }
      if (times.length === 0) {
        return { id, name, primaryIp, secondaryIp, domainTested: domain, avgMs: 0, minMs: 0, maxMs: 0, successRatePct: 0, isSystemDefault, reachable: false };
      }
      return {
        id,
        name,
        primaryIp,
        secondaryIp,
        domainTested: domain,
        avgMs: round2(times.reduce((a, b) => a + b, 0) / times.length),
        minMs: round2(Math.min(...times)),
        maxMs: round2(Math.max(...times)),
        successRatePct: round2((times.length / 3) * 100),
        isSystemDefault,
        reachable: true,
      };
    };

    results.push(await testOne('system', 'DNS Actual del Sistema', 'Automático', '', new Resolver(), true));
    const others = await Promise.all(
      DEFAULT_DNS_CANDIDATES.map((c) => {
        const r = new Resolver();
        r.setServers([c.primaryIp, c.secondaryIp]);
        return testOne(c.id, c.name, c.primaryIp, c.secondaryIp, r, false);
      })
    );
    return [...results, ...others];
  }

  async measureSpeed(options?: { maxDownloadBytes?: number; maxUploadBytes?: number }): Promise<SpeedResult> {
    const dlTarget = options?.maxDownloadBytes ?? 5_000_000;
    const ulTarget = options?.maxUploadBytes ?? 2_000_000;
    const dlStart = process.hrtime.bigint();
    const dlRes = await fetch(DEFAULT_SPEED_ENDPOINTS.downloadUrl(dlTarget), { signal: AbortSignal.timeout(15000) });
    const dlBuf = await dlRes.arrayBuffer();
    const dlMs = round2(Number(process.hrtime.bigint() - dlStart) / 1_000_000);

    const payload = new Uint8Array(ulTarget);
    const ulStart = process.hrtime.bigint();
    const ulRes = await fetch(DEFAULT_SPEED_ENDPOINTS.uploadUrl, { method: 'POST', body: payload, signal: AbortSignal.timeout(15000) });
    await ulRes.text();
    const ulMs = round2(Number(process.hrtime.bigint() - ulStart) / 1_000_000);

    return {
      downloadMbps: dlMs > 0 ? round2((dlBuf.byteLength * 8) / (dlMs / 1000) / 1_000_000) : 0,
      uploadMbps: ulMs > 0 ? round2((payload.byteLength * 8) / (ulMs / 1000) / 1_000_000) : 0,
      downloadBytes: dlBuf.byteLength,
      uploadBytes: payload.byteLength,
      downloadDurationMs: dlMs,
      uploadDurationMs: ulMs,
      endpointUsed: 'speed.cloudflare.com',
      measuredAt: Date.now(),
    };
  }

  async measureBufferbloat(idleLatencyMs: number): Promise<BufferbloatResult> {
    const sampleDuring = async (task: Promise<unknown>) => {
      let running = true;
      const samples: number[] = [];
      const done = task.finally(() => (running = false));
      while (running && samples.length < 10) {
        const ms = await tcpConnectOnce('1.1.1.1', 443, 1800);
        if (ms !== null) samples.push(ms);
        await new Promise((r) => setTimeout(r, 180));
      }
      await done;
      return samples.length > 0 ? round2(samples.reduce((a, b) => a + b, 0) / samples.length) : idleLatencyMs;
    };

    const dlLoaded = await sampleDuring(
      fetch(DEFAULT_SPEED_ENDPOINTS.downloadUrl(10_000_000), { signal: AbortSignal.timeout(12000) })
        .then((r) => r.arrayBuffer())
        .catch(() => null)
    );
    const ulLoaded = await sampleDuring(
      fetch(DEFAULT_SPEED_ENDPOINTS.uploadUrl, { method: 'POST', body: new Uint8Array(4_000_000), signal: AbortSignal.timeout(12000) })
        .then((r) => r.text())
        .catch(() => null)
    );

    const downloadDeltaMs = round2(Math.max(0, dlLoaded - idleLatencyMs));
    const uploadDeltaMs = round2(Math.max(0, ulLoaded - idleLatencyMs));
    const worstDeltaMs = Math.max(downloadDeltaMs, uploadDeltaMs);
    const { grade, explanation } = gradeBufferbloat(worstDeltaMs);
    return { idleLatencyMs: round2(idleLatencyMs), downloadLoadedLatencyMs: dlLoaded, uploadLoadedLatencyMs: ulLoaded, downloadDeltaMs, uploadDeltaMs, worstDeltaMs, grade, explanation };
  }

  async detectMtu(host = '1.1.1.1'): Promise<MtuTestResult> {
    let low = 1280;
    let high = 1472;
    let bestPayload = 1280;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      try {
        await execFileAsync('ping', ['-n', '1', '-f', '-l', String(mid), '-w', '1000', host], { timeout: 2000 });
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
  }

  async getTopProcesses(): Promise<ProcessNetworkUsage[]> {
    try {
      const json = await runPowerShell(`
        $tcp = Get-NetTCPConnection -State Established -ErrorAction SilentlyContinue | Group-Object OwningProcess
        $udp = Get-NetUDPEndpoint -ErrorAction SilentlyContinue | Group-Object OwningProcess
        $map = @{}
        foreach ($g in $tcp) { $map[[int]$g.Name] = @{ tcp = $g.Count; udp = 0 } }
        foreach ($g in $udp) {
          $p = [int]$g.Name
          if (-not $map.ContainsKey($p)) { $map[$p] = @{ tcp = 0; udp = 0 } }
          $map[$p].udp = $g.Count
        }
        $map.GetEnumerator() | ForEach-Object {
          $proc = Get-Process -Id $_.Key -ErrorAction SilentlyContinue
          if ($proc) {
            [PSCustomObject]@{
              pid = $_.Key
              name = $proc.ProcessName
              tcpConnections = $_.Value.tcp
              udpEndpoints = $_.Value.udp
              estimatedActive = ($_.Value.tcp -gt 0 -or $_.Value.udp -gt 0)
            }
          }
        } | Sort-Object -Property @{Expression={$_.tcpConnections + $_.udpEndpoints}; Descending=$true} | Select-Object -First 15 | ConvertTo-Json
      `);
      if (!json) return [];
      const parsed = JSON.parse(json);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return [];
    }
  }

  async getAvailableOptimizations(snapshot: DiagnosticSnapshot): Promise<OptimizationAction[]> {
    return buildOptimizationCatalog(snapshot);
  }

  async applyOptimization(action: OptimizationAction): Promise<OptimizationExecutionResult> {
    const admin = await isWindowsAdmin();
    if (action.requiresElevation && !admin) {
      return { actionId: action.id, success: false, applied: false, message: 'Ejecuta NetOptimizer Ultimate como Administrador para aplicar este cambio reversible.' };
    }

    const env = await this.getEnvironment();
    const alias = env.activeAdapter.name;

    try {
      if (action.id === 'opt_dns_flush') {
        await execFileAsync('ipconfig', ['/flushdns']);
        return { actionId: action.id, success: true, applied: true, message: 'Caché DNS limpiada correctamente.' };
      }

      if (action.id === 'opt_dns_fastest') {
        const previous = env.activeAdapter.dnsServers.join(',') || 'DHCP';
        const servers = action.recommendedValue.split(',').map((s) => s.trim()).filter(Boolean);
        await runPowerShell(`Set-DnsClientServerAddress -InterfaceAlias "${alias}" -ServerAddresses @(${servers.map((s) => `'${s}'`).join(',')})`);
        const backup: OptimizationBackup = {
          id: `bkp_${Date.now()}`,
          actionId: action.id,
          actionTitle: action.title,
          platform: 'windows',
          createdAt: Date.now(),
          parameterKey: action.parameterKey,
          previousValue: previous,
          appliedValue: servers.join(','),
          reverted: false,
          restoreCommandHint: `Set-DnsClientServerAddress -InterfaceAlias "${alias}" -ResetServerAddresses`,
        };
        return { actionId: action.id, success: true, applied: true, message: `DNS actualizado a ${servers.join(', ')} con respaldo guardado.`, backup };
      }

      if (action.id === 'opt_win_tcp_tuning') {
        const prev = await runPowerShell('netsh int tcp show global');
        await runPowerShell('netsh int tcp set global autotuninglevel=normal; netsh int tcp set global rss=enabled');
        const backup: OptimizationBackup = {
          id: `bkp_${Date.now()}`,
          actionId: action.id,
          actionTitle: action.title,
          platform: 'windows',
          createdAt: Date.now(),
          parameterKey: action.parameterKey,
          previousValue: prev.slice(0, 120),
          appliedValue: 'autotuninglevel=normal, rss=enabled',
          reverted: false,
        };
        return { actionId: action.id, success: true, applied: true, message: 'TCP Auto-Tuning normal y RSS habilitado.', backup };
      }

      if (action.id === 'opt_mtu_optimal') {
        const prevMtu = String(env.activeAdapter.mtu ?? 1500);
        const targetMtu = parseInt(action.recommendedValue, 10);
        await runPowerShell(`netsh interface ipv4 set subinterface "${alias}" mtu=${targetMtu} store=persistent`);
        const backup: OptimizationBackup = {
          id: `bkp_${Date.now()}`,
          actionId: action.id,
          actionTitle: action.title,
          platform: 'windows',
          createdAt: Date.now(),
          parameterKey: action.parameterKey,
          previousValue: prevMtu,
          appliedValue: String(targetMtu),
          reverted: false,
          restoreCommandHint: `netsh interface ipv4 set subinterface "${alias}" mtu=${prevMtu} store=persistent`,
        };
        return { actionId: action.id, success: true, applied: true, message: `MTU actualizado a ${targetMtu} con copia de seguridad.`, backup };
      }

      if (action.id === 'opt_adapter_power') {
        await runPowerShell(`Disable-NetAdapterPowerManagement -Name "${alias}" -NoRestart -ErrorAction Stop`);
        const backup: OptimizationBackup = {
          id: `bkp_${Date.now()}`,
          actionId: action.id,
          actionTitle: action.title,
          platform: 'windows',
          createdAt: Date.now(),
          parameterKey: action.parameterKey,
          previousValue: 'enabled',
          appliedValue: 'disabled',
          reverted: false,
          restoreCommandHint: `Enable-NetAdapterPowerManagement -Name "${alias}" -NoRestart`,
        };
        return { actionId: action.id, success: true, applied: true, message: `Ahorro de energía desactivado en "${alias}".`, backup };
      }

      return { actionId: action.id, success: false, applied: false, message: 'Acción no implementada en este adaptador.' };
    } catch (e) {
      return { actionId: action.id, success: false, applied: false, message: `Error aplicando cambio: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  async revertOptimization(backup: OptimizationBackup): Promise<OptimizationExecutionResult> {
    try {
      const env = await this.getEnvironment();
      const alias = env.activeAdapter.name;
      if (backup.actionId === 'opt_dns_fastest') {
        if (backup.previousValue === 'DHCP') {
          await runPowerShell(`Set-DnsClientServerAddress -InterfaceAlias "${alias}" -ResetServerAddresses`);
        } else {
          const prev = backup.previousValue.split(',').map((s) => s.trim()).filter(Boolean);
          await runPowerShell(`Set-DnsClientServerAddress -InterfaceAlias "${alias}" -ServerAddresses @(${prev.map((s) => `'${s}'`).join(',')})`);
        }
      } else if (backup.actionId === 'opt_mtu_optimal') {
        await runPowerShell(`netsh interface ipv4 set subinterface "${alias}" mtu=${backup.previousValue} store=persistent`);
      } else if (backup.actionId === 'opt_adapter_power') {
        await runPowerShell(`Enable-NetAdapterPowerManagement -Name "${alias}" -NoRestart`);
      }
      return { actionId: backup.actionId, success: true, applied: true, message: `Revertido "${backup.actionTitle}".` };
    } catch (e) {
      return { actionId: backup.actionId, success: false, applied: false, message: `Error revirtiendo: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
}
