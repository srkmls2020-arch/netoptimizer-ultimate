import type { OptimizationAction } from '@netoptimizer/core';
import { ShieldAlert } from 'lucide-react';

interface ConsentModalProps {
  action: OptimizationAction;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConsentModal({ action, onCancel, onConfirm }: ConsentModalProps) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <ShieldAlert color="#38bdf8" size={24} />
          <h3 style={{ fontSize: '1.1rem' }}>Autorización requerida</h3>
        </div>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: 14 }}>
          NetOptimizer Ultimate nunca modifica configuraciones sin tu permiso. Antes de aplicar este cambio se creará una copia de seguridad reversible.
        </p>
        <div className="card" style={{ padding: 12, marginBottom: 14, background: 'rgba(7,11,20,0.7)' }}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>{action.title}</div>
          <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
            <div><strong>Actual:</strong> {action.currentValue ?? 'N/D'}</div>
            <div><strong>Recomendado:</strong> {action.recommendedValue}</div>
            <div><strong>Riesgo:</strong> {action.riskLevel.toUpperCase()} · Reversible: {action.reversible ? 'Sí' : 'No'}</div>
          </div>
          {action.limitationNote && (
            <div style={{ marginTop: 8, fontSize: '0.8rem', color: '#fcd34d' }}>{action.limitationNote}</div>
          )}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button className="btn" onClick={onCancel}>Cancelar</button>
          <button className="btn btn-primary" onClick={onConfirm}>Autorizar y aplicar</button>
        </div>
      </div>
    </div>
  );
}
