export type PlatformType = 'windows' | 'android' | 'linux' | 'macos' | 'web';

export type ConnectionType = 'wifi' | 'ethernet' | 'cellular' | 'vpn' | 'unknown';

export type OptimizationMode = 'safe' | 'advanced' | 'gaming';

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical';

export type BufferbloatGrade = 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';

export type StabilityRating = 'excelente' | 'buena' | 'regular' | 'inestable' | 'critica';

export interface PingSample {
  seq: number;
  timestamp: number;
  target: string;
  latencyMs: number | null; // null indicates packet loss / timeout
  method: 'icmp' | 'tcp' | 'http';
}

export interface LatencyStats {
  target: string;
  sent: number;
  received: number;
  lost: number;
  packetLossPct: number;
  minMs: number;
  maxMs: number;
  avgMs: number;
  medianMs: number;
  p95Ms: number;
  jitterMs: number; // RFC 3550 smoothed interarrival jitter
  stdDevMs: number;
  microcuts: number; // consecutive drops or >250ms spikes
  spikes: number; // samples significantly above baseline
  samples: PingSample[];
}

export interface DnsBenchmarkResult {
  id: string;
  name: string;
  primaryIp: string;
  secondaryIp: string;
  dohUrl?: string;
  domainTested: string;
  avgMs: number;
  minMs: number;
  maxMs: number;
  successRatePct: number;
  isSystemDefault?: boolean;
  reachable: boolean;
  note?: string;
}

export interface SpeedResult {
  downloadMbps: number;
  uploadMbps: number;
  downloadBytes: number;
  uploadBytes: number;
  downloadDurationMs: number;
  uploadDurationMs: number;
  endpointUsed: string;
  measuredAt: number;
  error?: string;
}

export interface BufferbloatResult {
  idleLatencyMs: number;
  downloadLoadedLatencyMs: number;
  uploadLoadedLatencyMs: number;
  downloadDeltaMs: number;
  uploadDeltaMs: number;
  worstDeltaMs: number;
  grade: BufferbloatGrade;
  explanation: string;
}

export interface WifiInfo {
  ssid?: string;
  bssid?: string;
  rssiDbm?: number;
  signalPct?: number; // 0..100
  frequencyMhz?: number;
  band?: '2.4GHz' | '5GHz' | '6GHz' | 'unknown';
  channel?: number;
  linkSpeedMbps?: number;
  rxSpeedMbps?: number;
  txSpeedMbps?: number;
  security?: string;
  noiseDbm?: number;
  standard?: string; // e.g., Wi-Fi 5 (802.11ac), Wi-Fi 6 (802.11ax)
}

export interface AdapterInfo {
  name: string;
  description: string;
  type: ConnectionType;
  status: 'up' | 'down' | 'unknown';
  ipv4?: string;
  ipv6?: string;
  mac?: string;
  gateway?: string;
  dnsServers: string[];
  mtu?: number;
  driverVersion?: string;
  driverDate?: string;
  linkSpeedMbps?: number;
  wifi?: WifiInfo;
}

export interface ProcessNetworkUsage {
  pid: number;
  name: string;
  tcpConnections: number;
  udpEndpoints: number;
  estimatedActive: boolean;
  bytesPerSec?: number;
}

export interface MtuTestResult {
  optimalMtu: number;
  currentMtu?: number;
  testedMaxPayload: number;
  fragmentedAt?: number;
  supported: boolean;
  note: string;
}

export interface EnvironmentInfo {
  platform: PlatformType;
  osVersion: string;
  deviceModel?: string;
  isAdminOrRoot: boolean;
  activeAdapter: AdapterInfo;
  allAdapters: AdapterInfo[];
  limitations: string[];
}

export interface DetectedIssue {
  id: string;
  category:
    | 'wifi_congestion'
    | 'wifi_interference'
    | 'upload_saturation'
    | 'download_saturation'
    | 'dns'
    | 'mtu'
    | 'router_instability'
    | 'packet_loss'
    | 'local_latency'
    | 'isp_external'
    | 'gaming_jitter'
    | 'microcuts';
  title: string;
  severity: Severity;
  summary: string;
  possibleCauses: string[];
  recommendedActions: string[];
  isFixableLocally: boolean;
  evidence: Record<string, string | number | boolean | null>;
}

export interface DiagnosticSnapshot {
  id: string;
  label: string;
  timestamp: number;
  environment: EnvironmentInfo;
  gatewayLatency: LatencyStats | null;
  internetLatency: LatencyStats;
  dnsResults: DnsBenchmarkResult[];
  speed: SpeedResult | null;
  bufferbloat: BufferbloatResult | null;
  mtu: MtuTestResult | null;
  topProcesses: ProcessNetworkUsage[];
  stabilityScore: number; // 0..100
  stabilityRating: StabilityRating;
  issues: DetectedIssue[];
  connectionChanges: number;
  durationMs: number;
}

export interface OptimizationAction {
  id: string;
  mode: OptimizationMode;
  title: string;
  description: string;
  platformSupport: PlatformType[];
  supportedHere: boolean;
  requiresElevation: boolean;
  riskLevel: 'bajo' | 'medio';
  reversible: boolean;
  expectedBenefit: string;
  limitationNote?: string;
  parameterKey: string;
  recommendedValue: string;
  currentValue?: string;
  backupKey?: string;
}

export interface OptimizationBackup {
  id: string;
  actionId: string;
  actionTitle: string;
  platform: PlatformType;
  createdAt: number;
  parameterKey: string;
  previousValue: string;
  appliedValue: string;
  reverted: boolean;
  revertedAt?: number;
  restoreCommandHint?: string;
}

export interface OptimizationExecutionResult {
  actionId: string;
  success: boolean;
  applied: boolean;
  message: string;
  backup?: OptimizationBackup;
  requiresManualStep?: boolean;
  manualInstructions?: string;
}

export interface GamingProfile {
  id: 'roblox' | 'minecraft' | 'l4d2' | 'custom';
  name: string;
  targetHost: string;
  targetPort: number;
  protocol: 'tcp' | 'http' | 'icmp';
  maxAcceptablePingMs: number;
  maxAcceptableJitterMs: number;
  maxAcceptableLossPct: number;
  description: string;
}

export interface GamingSessionHealth {
  profile: GamingProfile;
  stats: LatencyStats;
  status: 'optimo' | 'aceptable' | 'alerta' | 'critico';
  alerts: string[];
  congestionDetected: boolean;
  microcutDetected: boolean;
  nonSpeedtestIssueDetected: boolean;
  startedAt: number;
  updatedAt: number;
}

export interface ComparisonEntry {
  id: string;
  label: string;
  category: 'celular' | 'laptop' | 'wifi_24' | 'wifi_5' | 'servidor' | 'antes' | 'despues' | 'otro';
  snapshot: DiagnosticSnapshot;
}

export interface ComparisonResult {
  entries: ComparisonEntry[];
  bestLatencyId: string;
  bestJitterId: string;
  bestLossId: string;
  bestStabilityId: string;
  deltaSummary: {
    metric: string;
    baseline: number | string;
    candidate: number | string;
    change: string;
    improved: boolean;
  }[];
}

export interface DiagnosticReport {
  id: string;
  generatedAt: number;
  snapshotId: string;
  headline: string;
  overallScore: number;
  overallRating: StabilityRating;
  issues: DetectedIssue[];
  appliedOptimizations: OptimizationBackup[];
  beforeAfter?: {
    beforeLabel: string;
    afterLabel: string;
    pingDeltaMs: number;
    jitterDeltaMs: number;
    lossDeltaPct: number;
    stabilityDelta: number;
  };
  limitations: string[];
  markdown: string;
}

export interface DiagnosticProgressEvent {
  stage:
    | 'environment'
    | 'gateway_ping'
    | 'internet_ping'
    | 'dns'
    | 'speed'
    | 'bufferbloat'
    | 'mtu'
    | 'processes'
    | 'analysis'
    | 'done';
  progressPct: number;
  message: string;
  sample?: PingSample;
}

export interface PlatformAdapter {
  readonly platform: PlatformType;
  getEnvironment(): Promise<EnvironmentInfo>;
  pingTarget(
    host: string,
    options: { count: number; intervalMs?: number; timeoutMs?: number; port?: number; preferTcp?: boolean },
    onSample?: (sample: PingSample) => void
  ): Promise<LatencyStats>;
  benchmarkDns(domain?: string): Promise<DnsBenchmarkResult[]>;
  measureSpeed(options?: { maxDownloadBytes?: number; maxUploadBytes?: number }): Promise<SpeedResult>;
  measureBufferbloat(idleLatencyMs: number): Promise<BufferbloatResult>;
  detectMtu(host?: string): Promise<MtuTestResult>;
  getTopProcesses(): Promise<ProcessNetworkUsage[]>;
  getAvailableOptimizations(snapshot: DiagnosticSnapshot): Promise<OptimizationAction[]>;
  applyOptimization(action: OptimizationAction): Promise<OptimizationExecutionResult>;
  revertOptimization(backup: OptimizationBackup): Promise<OptimizationExecutionResult>;
}
