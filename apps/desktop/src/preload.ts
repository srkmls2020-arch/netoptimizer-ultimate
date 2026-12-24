import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('netoptimizerDesktop', {
  isElectron: true,
  platform: 'windows',
  getEnvironment: () => ipcRenderer.invoke('netopt:environment'),
  runDiagnostic: (options: unknown) => ipcRenderer.invoke('netopt:diagnose', options),
  getState: () => ipcRenderer.invoke('netopt:state'),
  applyOptimization: (actionId: string, confirmed: boolean) =>
    ipcRenderer.invoke('netopt:apply', { actionId, confirmed }),
  revertOptimization: (backupId: string) =>
    ipcRenderer.invoke('netopt:revert', { backupId }),
  pingOnce: (host: string, port: number) =>
    ipcRenderer.invoke('netopt:pingOnce', { host, port }),
});
