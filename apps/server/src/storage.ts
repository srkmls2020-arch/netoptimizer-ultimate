import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ComparisonEntry, DiagnosticSnapshot, OptimizationBackup } from '@netoptimizer/core';

export interface PersistedState {
  history: DiagnosticSnapshot[];
  backups: OptimizationBackup[];
  comparisons: ComparisonEntry[];
}

const DEFAULT_STATE: PersistedState = {
  history: [],
  backups: [],
  comparisons: [],
};

export class JsonStore {
  private readonly dir: string;
  private readonly filePath: string;
  private state: PersistedState;

  constructor(baseDir: string) {
    this.dir = baseDir;
    this.filePath = join(baseDir, 'netoptimizer-state.json');
    if (!existsSync(this.dir)) {
      mkdirSync(this.dir, { recursive: true });
    }
    this.state = this.load();
  }

  private load(): PersistedState {
    if (!existsSync(this.filePath)) return { ...DEFAULT_STATE };
    try {
      const raw = readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      return {
        history: Array.isArray(parsed.history) ? parsed.history : [],
        backups: Array.isArray(parsed.backups) ? parsed.backups : [],
        comparisons: Array.isArray(parsed.comparisons) ? parsed.comparisons : [],
      };
    } catch {
      return { ...DEFAULT_STATE };
    }
  }

  private save(): void {
    writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf-8');
  }

  getState(): PersistedState {
    return this.state;
  }

  addSnapshot(snapshot: DiagnosticSnapshot): void {
    this.state.history.unshift(snapshot);
    if (this.state.history.length > 50) {
      this.state.history = this.state.history.slice(0, 50);
    }
    this.save();
  }

  getSnapshotById(id: string): DiagnosticSnapshot | undefined {
    return this.state.history.find((s) => s.id === id);
  }

  addBackup(backup: OptimizationBackup): void {
    this.state.backups.unshift(backup);
    this.save();
  }

  markBackupReverted(id: string): OptimizationBackup | undefined {
    const found = this.state.backups.find((b) => b.id === id);
    if (found) {
      found.reverted = true;
      found.revertedAt = Date.now();
      this.save();
    }
    return found;
  }

  addComparison(entry: ComparisonEntry): void {
    this.state.comparisons.push(entry);
    if (this.state.comparisons.length > 20) {
      this.state.comparisons = this.state.comparisons.slice(-20);
    }
    this.save();
  }

  removeComparison(id: string): void {
    this.state.comparisons = this.state.comparisons.filter((c) => c.id !== id);
    this.save();
  }
}
