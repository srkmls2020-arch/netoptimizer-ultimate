import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOptimizationCatalog,
  compareNetworks,
  computeLatencyStats,
  computeRfc3550Jitter,
  computeStabilityScore,
  detectIssues,
  evaluateGamingSession,
  frequencyToChannel,
  GAMING_PROFILES,
  generateDiagnosticReport,
  gradeBufferbloat,
  rssiToPercent,
} from '../dist/index.js';

function makeSamples(values, target = '1.1.1.1') {
  return values.map((latencyMs, idx) => ({
    seq: idx + 1,
    timestamp: 1000 + idx * 200,
    target,
    latencyMs,
    method: 'tcp',
  }));
}

describe('core math & latency statistics', () => {
  it('computes RFC 3550 jitter accurately', () => {
    assert.equal(computeRfc3550Jitter([20, 20, 20, 20]), 0);
    const varying = computeRfc3550Jitter([20, 40, 20, 40]);
    assert.ok(varying > 3 && varying < 5);
  });

  it('detects packet loss, spikes and microcuts', () => {
    const stats = computeLatencyStats('1.1.1.1', makeSamples([20, 22, null, null, 21, 350, 23, 20]));
    assert.equal(stats.sent, 8);
    assert.equal(stats.received, 6);
    assert.equal(stats.lost, 2);
    assert.equal(stats.packetLossPct, 25);
    assert.ok(stats.microcuts >= 2);
    assert.ok(stats.spikes >= 1);
  });

  it('grades bufferbloat from A+ to F', () => {
    assert.equal(gradeBufferbloat(3).grade, 'A+');
    assert.equal(gradeBufferbloat(20).grade, 'A');
    assert.equal(gradeBufferbloat(50).grade, 'B');
    assert.equal(gradeBufferbloat(120).grade, 'C');
    assert.equal(gradeBufferbloat(220).grade, 'D');
    assert.equal(gradeBufferbloat(400).grade, 'F');
  });

  it('converts Wi-Fi RSSI and frequency accurately', () => {
    assert.equal(rssiToPercent(-45), 100);
    assert.equal(rssiToPercent(-70), 60);
    assert.equal(rssiToPercent(-105), 0);
    assert.deepEqual(frequencyToChannel(2437), { band: '2.4GHz', channel: 6 });
    assert.deepEqual(frequencyToChannel(5180), { band: '5GHz', channel: 36 });
  });
});

describe('intelligent issue detector & optimizer', () => {
  const baseSnapshot = {
    id: 'test_1',
    label: 'Base',
    timestamp: Date.now(),
    environment: {
      platform: 'windows',
      osVersion: 'Windows 11',
      isAdminOrRoot: true,
      activeAdapter: {
        name: 'Wi-Fi',
        description: 'Intel Wi-Fi 6',
        type: 'wifi',
        status: 'up',
        gateway: '192.168.1.1',
        dnsServers: ['192.168.1.1'],
        wifi: { band: '2.4GHz', channel: 6, frequencyMhz: 2437, signalPct: 42, rssiDbm: -79 },
      },
      allAdapters: [],
      limitations: [],
    },
    gatewayLatency: computeLatencyStats('192.168.1.1', makeSamples([18, 22, 16, 25], '192.168.1.1')),
    internetLatency: computeLatencyStats('1.1.1.1', makeSamples([45, 70, null, null, 60, 48])),
    dnsResults: [
      { id: 'system', name: 'ISP', primaryIp: '192.168.1.1', secondaryIp: '', domainTested: 'example.com', avgMs: 65, minMs: 50, maxMs: 80, successRatePct: 100, isSystemDefault: true, reachable: true },
      { id: 'cloudflare', name: 'Cloudflare', primaryIp: '1.1.1.1', secondaryIp: '1.0.0.1', domainTested: 'example.com', avgMs: 14, minMs: 12, maxMs: 18, successRatePct: 100, reachable: true },
    ],
    speed: null,
    bufferbloat: {
      idleLatencyMs: 45,
      downloadLoadedLatencyMs: 190,
      uploadLoadedLatencyMs: 220,
      downloadDeltaMs: 145,
      uploadDeltaMs: 175,
      worstDeltaMs: 175,
      grade: 'D',
      explanation: 'High',
    },
    mtu: { optimalMtu: 1492, currentMtu: 1500, testedMaxPayload: 1464, supported: true, note: 'PPPoE' },
    topProcesses: [],
    stabilityScore: 42,
    stabilityRating: 'inestable',
    connectionChanges: 1,
    durationMs: 2500,
  };

  it('detects packet loss, microcuts, wifi congestion, bufferbloat, dns and mtu issues', () => {
    const issues = detectIssues(baseSnapshot);
    const categories = new Set(issues.map((i) => i.category));
    assert.ok(categories.has('packet_loss') || categories.has('router_instability'));
    assert.ok(categories.has('microcuts'));
    assert.ok(categories.has('wifi_congestion'));
    assert.ok(categories.has('wifi_interference'));
    assert.ok(categories.has('download_saturation'));
    assert.ok(categories.has('upload_saturation'));
    assert.ok(categories.has('dns'));
    assert.ok(categories.has('mtu'));
  });

  it('honestly attributes high internet ping with healthy gateway to ISP', () => {
    const ispSnapshot = {
      ...baseSnapshot,
      environment: {
        ...baseSnapshot.environment,
        activeAdapter: { ...baseSnapshot.environment.activeAdapter, type: 'ethernet', wifi: undefined },
      },
      gatewayLatency: computeLatencyStats('192.168.1.1', makeSamples([1, 2, 1, 1], '192.168.1.1')),
      internetLatency: computeLatencyStats('1.1.1.1', makeSamples([145, 146, 145, 147])),
      bufferbloat: null,
      connectionChanges: 0,
    };
    const issues = detectIssues(ispSnapshot);
    const ispIssue = issues.find((i) => i.category === 'isp_external');
    assert.ok(ispIssue);
    assert.equal(ispIssue.isFixableLocally, false);
  });

  it('builds reversible optimization catalog and generates report', () => {
    const full = { ...baseSnapshot, issues: detectIssues(baseSnapshot) };
    const actions = buildOptimizationCatalog(full);
    assert.ok(actions.length >= 4);
    assert.ok(actions.every((a) => a.reversible));

    const report = generateDiagnosticReport(full, []);
    assert.ok(report.markdown.includes('NetOptimizer Ultimate'));
    assert.equal(report.overallScore, 42);
  });
});

describe('network comparison & gaming mode', () => {
  it('compares before and after snapshots accurately', () => {
    const a = {
      id: 'a',
      label: 'Antes',
      timestamp: 1,
      environment: { platform: 'android', osVersion: '14', isAdminOrRoot: false, activeAdapter: { name: 'wlan0', description: 'Wi-Fi', type: 'wifi', status: 'up', dnsServers: [] }, allAdapters: [], limitations: [] },
      gatewayLatency: null,
      internetLatency: computeLatencyStats('1.1.1.1', makeSamples([70, 90, 65, null])),
      dnsResults: [],
      speed: null,
      bufferbloat: null,
      mtu: null,
      topProcesses: [],
      stabilityScore: 50,
      stabilityRating: 'inestable',
      issues: [],
      connectionChanges: 0,
      durationMs: 1000,
    };
    const b = {
      ...a,
      id: 'b',
      label: 'Después (5GHz)',
      internetLatency: computeLatencyStats('1.1.1.1', makeSamples([25, 26, 25, 26])),
      stabilityScore: 95,
      stabilityRating: 'excelente',
    };

    const result = compareNetworks([
      { id: 'a', label: 'Antes', category: 'wifi_24', snapshot: a },
      { id: 'b', label: 'Después', category: 'wifi_5', snapshot: b },
    ]);
    assert.equal(result.bestLatencyId, 'b');
    assert.equal(result.bestStabilityId, 'b');
    assert.ok(result.deltaSummary.every((d) => d.improved));
  });

  it('evaluates gaming session health for Roblox', () => {
    const roblox = GAMING_PROFILES.find((p) => p.id === 'roblox');
    assert.ok(roblox);
    const good = evaluateGamingSession(roblox, makeSamples([35, 36, 35, 37], roblox.targetHost), 1000);
    assert.equal(good.status, 'optimo');

    const bad = evaluateGamingSession(roblox, makeSamples([40, 180, null, null, 45], roblox.targetHost), 1000);
    assert.equal(bad.status, 'critico');
    assert.equal(bad.microcutDetected, true);
    assert.equal(bad.nonSpeedtestIssueDetected, true);
  });

  it('calculates stability score within 0..100', () => {
    const { score, rating } = computeStabilityScore({
      internetLatency: computeLatencyStats('1.1.1.1', makeSamples([18, 19, 18, 20])),
      bufferbloatWorstDeltaMs: 12,
      wifiSignalPct: 88,
    });
    assert.ok(score >= 90 && score <= 100);
    assert.equal(rating, 'excelente');
  });
});
