import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  BarChart3,
  FileText,
  Gamepad2,
  GitCompare,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Wifi,
  Zap,
} from 'lucide-react';
import type {
  ComparisonEntry,
  DiagnosticReport,
  DiagnosticSnapshot,
  GamingProfile,
  GamingSessionHealth,
  OptimizationAction,
  OptimizationMode,
  PingSample,
} from '@netoptimizer/core';
import { apiClient, type AppStateResponse } from './api/client';
import { LiveChart } from './components/LiveChart';
import { ConsentModal } from './components/ConsentModal';

type ViewId = 'dashboard' | 'diagnostics' | 'optimizer' | 'gaming' | 'comparison' | 'history';

function severityBadge(sev: string) {
  if (sev === 'critical' || sev === 'high') return 'badge badge-bad';
  if (sev === 'medium') return 'badge badge-warn';
  return 'badge badge-info';
}

function ratingBadge(rating?: string) {
  if (rating === 'excelente' || rating === 'buena') return 'badge badge-good';
  if (rating === 'regular') return 'badge badge-warn';
  return 'badge badge-bad';
}

export default function App() {
  const [view, setView] = useState<ViewId>('dashboard');
  const [state, setState] = useState<AppStateResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; kind: 'info' | 'good' | 'bad' } | null>(null);
  const [optMode, setOptMode] = useState<OptimizationMode>('safe');
  const [pendingAction, setPendingAction] = useState<OptimizationAction | null>(null);
  const [report, setReport] = useState<DiagnosticReport | null>(null);

  // Diagnostic options
  const [diagTarget, setDiagTarget] = useState('1.1.1.1');
  const [diagLabel, setDiagLabel] = useState('');

  // Comparison form
  const [cmpSnapshotId, setCmpSnapshotId] = useState('');
  const [cmpLabel, setCmpLabel] = useState('');
  const [cmpCategory, setCmpCategory] = useState<ComparisonEntry['category']>('wifi_5');

  // Gaming live monitor
  const [selectedProfileId, setSelectedProfileId] = useState<GamingProfile['id']>('roblox');
  const [customHost, setCustomHost] = useState('1.1.1.1');
  const [gamingActive, setGamingActive] = useState(false);
  const [gamingSamples, setGamingSamples] = useState<PingSample[]>([]);
  const [gamingHealth, setGamingHealth] = useState<GamingSessionHealth | null>(null);
  const stopStreamRef = useRef<(() => void) | null>(null);

  const loadState = async () => {
    try {
      const data = await apiClient.getState();
      setState(data);
      if (data.history[0] && !cmpSnapshotId) setCmpSnapshotId(data.history[0].id);
    } catch (e) {
      setStatusMsg({ text: `No se pudo conectar con el motor de diagnóstico: ${e instanceof Error ? e.message : String(e)}`, kind: 'bad' });
    }
  };

  useEffect(() => {
    loadState();
    return () => {
      stopStreamRef.current?.();
    };
  }, []);

  const latest: DiagnosticSnapshot | null = state?.history[0] ?? null;

  const runDiagnostic = async () => {
    setLoading(true);
    setStatusMsg({ text: 'Ejecutando diagnóstico real (ping, jitter, DNS, velocidad, bufferbloat)...', kind: 'info' });
    try {
      const res = await apiClient.runDiagnostic({
        label: diagLabel.trim() || undefined,
        targetHost: diagTarget.trim() || '1.1.1.1',
        pingCount: 12,
        includeSpeed: true,
        includeBufferbloat: true,
        includeMtu: true,
      });
      setReport(res.report);
      setDiagLabel('');
      await loadState();
      setStatusMsg({
        text: `Diagnóstico completado — Estabilidad ${res.snapshot.stabilityScore}/100 (${res.snapshot.stabilityRating}).`,
        kind: 'good',
      });
    } catch (e) {
      setStatusMsg({ text: `Error en diagnóstico: ${e instanceof Error ? e.message : String(e)}`, kind: 'bad' });
    } finally {
      setLoading(false);
    }
  };

  const confirmApplyOptimization = async () => {
    if (!pendingAction) return;
    const action = pendingAction;
    setPendingAction(null);
    try {
      const res = await apiClient.applyOptimization(action.id, true);
      setStatusMsg({
        text: res.manualInstructions ? `${res.message} ${res.manualInstructions}` : res.message,
        kind: res.success ? 'good' : 'bad',
      });
      await loadState();
    } catch (e) {
      setStatusMsg({ text: `Error: ${e instanceof Error ? e.message : String(e)}`, kind: 'bad' });
    }
  };

  const revertBackup = async (backupId: string) => {
    try {
      const res = await apiClient.revertOptimization(backupId);
      setStatusMsg({ text: res.message, kind: res.success ? 'good' : 'bad' });
      await loadState();
    } catch (e) {
      setStatusMsg({ text: `Error revirtiendo: ${e instanceof Error ? e.message : String(e)}`, kind: 'bad' });
    }
  };

  const toggleGamingMonitor = () => {
    if (gamingActive) {
      stopStreamRef.current?.();
      stopStreamRef.current = null;
      setGamingActive(false);
      return;
    }
    const baseProfile = state?.gamingProfiles.find((p) => p.id === selectedProfileId) ?? {
      id: 'custom' as const,
      name: 'Personalizado',
      targetHost: customHost,
      targetPort: 443,
      protocol: 'tcp' as const,
      maxAcceptablePingMs: 80,
      maxAcceptableJitterMs: 10,
      maxAcceptableLossPct: 1,
      description: '',
    };
    const profile: GamingProfile =
      baseProfile.id === 'custom' ? { ...baseProfile, targetHost: customHost.trim() || '1.1.1.1' } : baseProfile;

    setGamingSamples([]);
    setGamingHealth(null);
    setGamingActive(true);
    stopStreamRef.current = apiClient.streamGamingPing(
      profile,
      ({ sample, health }) => {
        setGamingSamples((prev) => [...prev.slice(-49), sample]);
        setGamingHealth(health);
      },
      (err) => {
        setStatusMsg({ text: err, kind: 'bad' });
        setGamingActive(false);
      }
    );
  };

  const addComparison = async () => {
    if (!cmpSnapshotId) return;
    try {
      const snap = state?.history.find((h) => h.id === cmpSnapshotId);
      await apiClient.addComparison(cmpSnapshotId, cmpLabel, cmpCategory, snap);
      setCmpLabel('');
      await loadState();
      setStatusMsg({ text: 'Entrada añadida a Network Comparison.', kind: 'good' });
    } catch (e) {
      setStatusMsg({ text: String(e), kind: 'bad' });
    }
  };

  const openReport = async (snapshotId?: string) => {
    try {
      const rep = await apiClient.getReport(snapshotId);
      setReport(rep);
      setView('history');
    } catch (e) {
      setStatusMsg({ text: String(e), kind: 'bad' });
    }
  };

  const downloadReport = () => {
    if (!report) return;
    const blob = new Blob([report.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `netoptimizer-informe-${report.snapshotId}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredOpts = (state?.latestOptimizations ?? []).filter((a) => {
    if (optMode === 'safe') return a.mode === 'safe';
    if (optMode === 'gaming') return a.mode === 'gaming' || a.mode === 'safe';
    return true;
  });

  const navItems: { id: ViewId; label: string; icon: React.ReactNode }[] = [
    { id: 'dashboard', label: 'Panel', icon: <Activity size={18} /> },
    { id: 'diagnostics', label: 'Diagnóstico', icon: <BarChart3 size={18} /> },
    { id: 'optimizer', label: 'Optimizador', icon: <Zap size={18} /> },
    { id: 'gaming', label: 'Gaming', icon: <Gamepad2 size={18} /> },
    { id: 'comparison', label: 'Comparar', icon: <GitCompare size={18} /> },
    { id: 'history', label: 'Informes', icon: <FileText size={18} /> },
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">N</div>
          <div>
            <div className="brand-title">NetOptimizer</div>
            <div className="brand-sub">Ultimate</div>
          </div>
        </div>
        {navItems.map((item) => (
          <button
            key={item.id}
            className={`nav-btn ${view === item.id ? 'active' : ''}`}
            onClick={() => setView(item.id)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </aside>

      <main className="main-content">
        {statusMsg && (
          <div
            className="status-banner"
            style={{
              background:
                statusMsg.kind === 'good'
                  ? 'rgba(16,185,129,0.14)'
                  : statusMsg.kind === 'bad'
                    ? 'rgba(239,68,68,0.14)'
                    : 'rgba(56,189,248,0.14)',
              border: `1px solid ${
                statusMsg.kind === 'good'
                  ? 'rgba(16,185,129,0.35)'
                  : statusMsg.kind === 'bad'
                    ? 'rgba(239,68,68,0.35)'
                    : 'rgba(56,189,248,0.35)'
              }`,
            }}
          >
            <span>{statusMsg.text}</span>
          </div>
        )}

        {view === 'dashboard' && (
          <>
            <div className="page-header">
              <div>
                <h1>Panel de Control de Red</h1>
                <p>
                  {latest
                    ? `Último análisis: ${new Date(latest.timestamp).toLocaleString('es-ES')} · ${latest.environment.platform.toUpperCase()}`
                    : 'Sin diagnósticos recientes. Ejecuta una prueba real para analizar tu conexión.'}
                </p>
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button className="btn btn-primary" onClick={runDiagnostic} disabled={loading}>
                  <Play size={16} />
                  {loading ? 'Analizando...' : 'Iniciar Diagnóstico'}
                </button>
                <button className="btn" onClick={() => setView('optimizer')}>
                  <Sparkles size={16} />
                  Optimizar
                </button>
                <button className="btn" onClick={() => setView('gaming')}>
                  <Gamepad2 size={16} />
                  Modo Gaming
                </button>
              </div>
            </div>

            <div className="grid-kpis">
              <div className="card">
                <div className="kpi-label"><Wifi size={14} /> Estado de Internet</div>
                <div className="kpi-value" style={{ color: latest && latest.internetLatency.received > 0 ? 'var(--good)' : 'var(--text-muted)' }}>
                  {latest ? (latest.internetLatency.received > 0 ? 'En línea' : 'Sin respuesta') : 'Pendiente'}
                </div>
                <div className="kpi-sub">{latest?.environment.activeAdapter.type ?? '—'} · {latest?.environment.activeAdapter.name ?? '—'}</div>
              </div>

              <div className="card">
                <div className="kpi-label">Ping actual (prom)</div>
                <div className="kpi-value">{latest ? `${latest.internetLatency.avgMs} ms` : '—'}</div>
                <div className="kpi-sub">
                  {latest ? `mín ${latest.internetLatency.minMs} · máx ${latest.internetLatency.maxMs} ms` : 'Sin datos'}
                </div>
              </div>

              <div className="card">
                <div className="kpi-label">Jitter (RFC 3550)</div>
                <div className="kpi-value">{latest ? `${latest.internetLatency.jitterMs} ms` : '—'}</div>
                <div className="kpi-sub">{latest ? `p95: ${latest.internetLatency.p95Ms} ms` : 'Sin datos'}</div>
              </div>

              <div className="card">
                <div className="kpi-label">Pérdida de paquetes</div>
                <div className="kpi-value" style={{ color: latest && latest.internetLatency.packetLossPct > 0 ? 'var(--bad)' : 'var(--good)' }}>
                  {latest ? `${latest.internetLatency.packetLossPct}%` : '—'}
                </div>
                <div className="kpi-sub">{latest ? `${latest.internetLatency.microcuts} microcortes` : 'Sin datos'}</div>
              </div>

              <div className="card">
                <div className="kpi-label"><ArrowDown size={14} /> Descarga</div>
                <div className="kpi-value">{latest?.speed ? `${latest.speed.downloadMbps} Mbps` : '—'}</div>
                <div className="kpi-sub">{latest?.bufferbloat ? `Bufferbloat DL: +${latest.bufferbloat.downloadDeltaMs} ms` : '—'}</div>
              </div>

              <div className="card">
                <div className="kpi-label"><ArrowUp size={14} /> Subida</div>
                <div className="kpi-value">{latest?.speed ? `${latest.speed.uploadMbps} Mbps` : '—'}</div>
                <div className="kpi-sub">{latest?.bufferbloat ? `Bufferbloat UL: +${latest.bufferbloat.uploadDeltaMs} ms` : '—'}</div>
              </div>

              <div className="card">
                <div className="kpi-label"><ShieldCheck size={14} /> Estabilidad</div>
                <div className="kpi-value">{latest ? `${latest.stabilityScore}/100` : '—'}</div>
                <div>
                  {latest ? (
                    <span className={ratingBadge(latest.stabilityRating)}>{latest.stabilityRating}</span>
                  ) : (
                    <span className="kpi-sub">Ejecuta diagnóstico</span>
                  )}
                </div>
              </div>
            </div>

            <div className="grid-2">
              <LiveChart samples={latest?.internetLatency.samples ?? []} title={`Latencia hacia ${latest?.internetLatency.target ?? diagTarget}`} />
              <div className="card">
                <div className="kpi-label" style={{ marginBottom: 10 }}>Problemas principales detectados</div>
                {!latest ? (
                  <p className="kpi-sub">Aún no hay análisis disponible.</p>
                ) : latest.issues.length === 0 ? (
                  <p style={{ color: 'var(--good)' }}>No se detectaron problemas relevantes en esta prueba.</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {latest.issues.slice(0, 4).map((iss) => (
                      <div key={iss.id} style={{ padding: 10, borderRadius: 10, background: 'rgba(7,11,20,0.65)', border: '1px solid var(--border)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
                          <strong style={{ fontSize: '0.88rem' }}>{iss.title}</strong>
                          <span className={severityBadge(iss.severity)}>{iss.severity}</span>
                        </div>
                        <div className="kpi-sub">{iss.summary}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {view === 'diagnostics' && (
          <>
            <div className="page-header">
              <div>
                <h1>Diagnóstico Avanzado</h1>
                <p>Pruebas reales de ping, jitter, DNS, velocidad, bufferbloat, MTU y detección inteligente.</p>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input className="input" placeholder="Etiqueta (ej. Wi-Fi 5GHz)" value={diagLabel} onChange={(e) => setDiagLabel(e.target.value)} />
                <input className="input" placeholder="Servidor (1.1.1.1)" value={diagTarget} onChange={(e) => setDiagTarget(e.target.value)} style={{ width: 150 }} />
                <button className="btn btn-primary" onClick={runDiagnostic} disabled={loading}>
                  {loading ? 'Probando...' : 'Ejecutar'}
                </button>
              </div>
            </div>

            {latest ? (
              <>
                <div className="grid-2">
                  <div className="card">
                    <h3 style={{ marginBottom: 10 }}>Comparación de DNS</h3>
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>Proveedor</th><th>IP</th><th>Prom (ms)</th><th>Éxito</th></tr></thead>
                        <tbody>
                          {latest.dnsResults.map((d) => (
                            <tr key={d.id}>
                              <td>{d.name} {d.isSystemDefault && <span className="badge badge-info">actual</span>}</td>
                              <td>{d.primaryIp}</td>
                              <td>{d.reachable ? `${d.avgMs} ms` : 'N/D'}</td>
                              <td>{d.successRatePct}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="card">
                    <h3 style={{ marginBottom: 10 }}>Bufferbloat y MTU</h3>
                    {latest.bufferbloat ? (
                      <div style={{ marginBottom: 14 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
                          <span style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--accent)' }}>{latest.bufferbloat.grade}</span>
                          <span className="kpi-sub">{latest.bufferbloat.explanation}</span>
                        </div>
                        <div className="kpi-sub">
                          Reposo: {latest.bufferbloat.idleLatencyMs} ms · Descarga: +{latest.bufferbloat.downloadDeltaMs} ms · Subida: +{latest.bufferbloat.uploadDeltaMs} ms
                        </div>
                      </div>
                    ) : (
                      <p className="kpi-sub">No se midió bufferbloat en esta prueba.</p>
                    )}
                    {latest.mtu && (
                      <div style={{ paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                        <strong>MTU:</strong> {latest.mtu.optimalMtu} (actual: {latest.mtu.currentMtu ?? 'N/D'})
                        <div className="kpi-sub">{latest.mtu.note}</div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="card">
                  <h3 style={{ marginBottom: 12 }}>Análisis Inteligente de Problemas ({latest.issues.length})</h3>
                  {latest.issues.length === 0 ? (
                    <p style={{ color: 'var(--good)' }}>No se encontraron problemas en el diagnóstico.</p>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      {latest.issues.map((iss) => (
                        <div key={iss.id} style={{ padding: 14, borderRadius: 12, background: 'rgba(7,11,20,0.7)', border: '1px solid var(--border)' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                            <strong>{iss.title}</strong>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <span className="badge badge-info">{iss.isFixableLocally ? 'Corregible local' : 'Externo / ISP'}</span>
                              <span className={severityBadge(iss.severity)}>{iss.severity}</span>
                            </div>
                          </div>
                          <p style={{ fontSize: '0.88rem', color: 'var(--text-muted)', marginBottom: 6 }}>{iss.summary}</p>
                          <div style={{ fontSize: '0.83rem' }}><strong>Causas:</strong> {iss.possibleCauses.join(' · ')}</div>
                          <div style={{ fontSize: '0.83rem', marginTop: 4, color: '#7dd3fc' }}><strong>Recomendaciones:</strong> {iss.recommendedActions.join(' · ')}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="card"><p className="kpi-sub">Ejecuta un diagnóstico para ver resultados detallados.</p></div>
            )}
          </>
        )}

        {view === 'optimizer' && (
          <>
            <div className="page-header">
              <div>
                <h1>Optimizador Automático Reversible</h1>
                <p>Cada cambio solicita tu autorización previa y guarda una copia de seguridad para revertir en un clic.</p>
              </div>
            </div>

            <div className="tabs">
              <button className={`tab-btn ${optMode === 'safe' ? 'active' : ''}`} onClick={() => setOptMode('safe')}>Modo Seguro</button>
              <button className={`tab-btn ${optMode === 'advanced' ? 'active' : ''}`} onClick={() => setOptMode('advanced')}>Modo Avanzado</button>
              <button className={`tab-btn ${optMode === 'gaming' ? 'active' : ''}`} onClick={() => setOptMode('gaming')}>Modo Gaming</button>
            </div>

            <div className="grid-2">
              {filteredOpts.length === 0 ? (
                <div className="card"><p className="kpi-sub">Ejecuta un diagnóstico primero para generar optimizaciones reales basadas en mediciones.</p></div>
              ) : (
                filteredOpts.map((act) => (
                  <div className="card" key={act.id}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                      <strong>{act.title}</strong>
                      <span className="badge badge-info">{act.mode}</span>
                    </div>
                    <p className="kpi-sub" style={{ marginBottom: 8 }}>{act.description}</p>
                    <div style={{ fontSize: '0.82rem', marginBottom: 8 }}>
                      <div><strong>Beneficio esperado:</strong> {act.expectedBenefit}</div>
                      {act.limitationNote && <div style={{ color: '#fcd34d', marginTop: 4 }}>{act.limitationNote}</div>}
                    </div>
                    <button className="btn btn-primary" onClick={() => setPendingAction(act)}>
                      Revisar y autorizar
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="card">
              <h3 style={{ marginBottom: 10 }}>Copias de seguridad y reversión ({state?.backups.length ?? 0})</h3>
              {!state || state.backups.length === 0 ? (
                <p className="kpi-sub">Todavía no se ha aplicado ninguna modificación.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Optimización</th><th>Antes → Después</th><th>Estado</th><th>Acción</th></tr></thead>
                    <tbody>
                      {state.backups.map((b) => (
                        <tr key={b.id}>
                          <td>{b.actionTitle}</td>
                          <td><code>{b.previousValue}</code> → <code>{b.appliedValue}</code></td>
                          <td>{b.reverted ? <span className="badge badge-info">Revertida</span> : <span className="badge badge-good">Activa</span>}</td>
                          <td>
                            {!b.reverted && (
                              <button className="btn btn-danger" style={{ padding: '5px 10px', fontSize: '0.8rem' }} onClick={() => revertBackup(b.id)}>
                                <RotateCcw size={13} /> Revertir
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        {view === 'gaming' && (
          <>
            <div className="page-header">
              <div>
                <h1>Modo Gaming Avanzado</h1>
                <p>Supervisión de red en tiempo real orientada a ping, jitter, pérdida y microcortes (sin falsos optimizadores de FPS).</p>
              </div>
              <button className={`btn ${gamingActive ? 'btn-danger' : 'btn-primary'}`} onClick={toggleGamingMonitor}>
                {gamingActive ? <><Square size={15} /> Detener monitor</> : <><Play size={15} /> Iniciar monitor en vivo</>}
              </button>
            </div>

            <div className="tabs">
              {(state?.gamingProfiles ?? []).map((p) => (
                <button
                  key={p.id}
                  className={`tab-btn ${selectedProfileId === p.id ? 'active' : ''}`}
                  onClick={() => {
                    if (!gamingActive) setSelectedProfileId(p.id);
                  }}
                >
                  {p.name}
                </button>
              ))}
            </div>

            {selectedProfileId === 'custom' && (
              <div style={{ marginBottom: 14 }}>
                <input
                  className="input"
                  placeholder="Host o IP del servidor de juego"
                  value={customHost}
                  onChange={(e) => setCustomHost(e.target.value)}
                  disabled={gamingActive}
                  style={{ width: 280 }}
                />
              </div>
            )}

            <div className="grid-kpis">
              <div className="card">
                <div className="kpi-label">Estado de sesión</div>
                <div className="kpi-value" style={{ textTransform: 'uppercase' }}>{gamingHealth?.status ?? (gamingActive ? 'Midiendo...' : 'Inactivo')}</div>
              </div>
              <div className="card">
                <div className="kpi-label">Ping prom</div>
                <div className="kpi-value">{gamingHealth ? `${gamingHealth.stats.avgMs} ms` : '—'}</div>
              </div>
              <div className="card">
                <div className="kpi-label">Jitter</div>
                <div className="kpi-value">{gamingHealth ? `${gamingHealth.stats.jitterMs} ms` : '—'}</div>
              </div>
              <div className="card">
                <div className="kpi-label">Microcortes</div>
                <div className="kpi-value">{gamingHealth ? gamingHealth.stats.microcuts : 0}</div>
              </div>
            </div>

            <LiveChart samples={gamingSamples} title="Telemetría Gaming en tiempo real (ms)" />

            {gamingHealth && gamingHealth.alerts.length > 0 && (
              <div className="card" style={{ marginTop: 16 }}>
                <h3 style={{ marginBottom: 8, color: '#fca5a5' }}>Alertas detectadas en la sesión</h3>
                <ul style={{ paddingLeft: 18, color: '#fde68a', fontSize: '0.9rem' }}>
                  {gamingHealth.alerts.map((a, i) => <li key={i}>{a}</li>)}
                </ul>
              </div>
            )}
          </>
        )}

        {view === 'comparison' && (
          <>
            <div className="page-header">
              <div>
                <h1>Network Comparison</h1>
                <p>Compara celular vs laptop, Wi-Fi 2.4 GHz vs 5 GHz, servidores y resultados antes/después.</p>
              </div>
            </div>

            <div className="card" style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <select value={cmpSnapshotId} onChange={(e) => setCmpSnapshotId(e.target.value)}>
                  {(state?.history ?? []).map((h) => (
                    <option key={h.id} value={h.id}>{h.label} ({h.internetLatency.avgMs} ms)</option>
                  ))}
                </select>
                <input className="input" placeholder="Nombre (ej. Wi-Fi 5 GHz)" value={cmpLabel} onChange={(e) => setCmpLabel(e.target.value)} />
                <select value={cmpCategory} onChange={(e) => setCmpCategory(e.target.value as ComparisonEntry['category'])}>
                  <option value="wifi_24">Wi-Fi 2.4 GHz</option>
                  <option value="wifi_5">Wi-Fi 5 GHz</option>
                  <option value="celular">Celular</option>
                  <option value="laptop">Laptop</option>
                  <option value="servidor">Servidor</option>
                  <option value="antes">Antes</option>
                  <option value="despues">Después</option>
                </select>
                <button className="btn btn-primary" onClick={addComparison} disabled={!cmpSnapshotId}>Añadir</button>
              </div>
            </div>

            <div className="card">
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Etiqueta</th><th>Categoría</th><th>Ping prom</th><th>Jitter</th><th>Pérdida</th><th>Estabilidad</th><th></th></tr></thead>
                  <tbody>
                    {(state?.comparisonResult.entries ?? []).map((e) => (
                      <tr key={e.id}>
                        <td><strong>{e.label}</strong></td>
                        <td><span className="badge badge-info">{e.category}</span></td>
                        <td>
                          {e.snapshot.internetLatency.avgMs} ms{' '}
                          {state?.comparisonResult.bestLatencyId === e.id && <span className="badge badge-good">Mejor</span>}
                        </td>
                        <td>
                          {e.snapshot.internetLatency.jitterMs} ms{' '}
                          {state?.comparisonResult.bestJitterId === e.id && <span className="badge badge-good">Mejor</span>}
                        </td>
                        <td>{e.snapshot.internetLatency.packetLossPct}%</td>
                        <td>{e.snapshot.stabilityScore}/100</td>
                        <td>
                          <button
                            className="btn btn-danger"
                            style={{ padding: '4px 8px', fontSize: '0.78rem' }}
                            onClick={async () => {
                              await apiClient.removeComparison(e.id);
                              await loadState();
                            }}
                          >
                            Quitar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {view === 'history' && (
          <>
            <div className="page-header">
              <div>
                <h1>Historial e Informes Inteligentes</h1>
                <p>Revisa diagnósticos anteriores y exporta informes completos en Markdown.</p>
              </div>
              {report && (
                <button className="btn btn-primary" onClick={downloadReport}>
                  Descargar Informe (.md)
                </button>
              )}
            </div>

            <div className="grid-2">
              <div className="card">
                <h3 style={{ marginBottom: 10 }}>Historial de diagnósticos ({state?.history.length ?? 0})</h3>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Fecha</th><th>Ping</th><th>Jitter</th><th>Puntaje</th><th></th></tr></thead>
                    <tbody>
                      {(state?.history ?? []).map((h) => (
                        <tr key={h.id}>
                          <td>{new Date(h.timestamp).toLocaleString('es-ES')}</td>
                          <td>{h.internetLatency.avgMs} ms</td>
                          <td>{h.internetLatency.jitterMs} ms</td>
                          <td><span className={ratingBadge(h.stabilityRating)}>{h.stabilityScore}</span></td>
                          <td><button className="btn" style={{ padding: '4px 10px', fontSize: '0.8rem' }} onClick={() => openReport(h.id)}>Ver</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card">
                <h3 style={{ marginBottom: 10 }}>Vista previa del Informe</h3>
                {report ? (
                  <pre className="report-pre">{report.markdown}</pre>
                ) : (
                  <p className="kpi-sub">Selecciona un diagnóstico del historial o ejecuta uno nuevo para generar el informe.</p>
                )}
              </div>
            </div>
          </>
        )}
      </main>

      {pendingAction && (
        <ConsentModal
          action={pendingAction}
          onCancel={() => setPendingAction(null)}
          onConfirm={confirmApplyOptimization}
        />
      )}
    </div>
  );
}
