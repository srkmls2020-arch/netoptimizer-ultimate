import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.netoptimizer.ultimate',
  appName: 'NetOptimizer Ultimate',
  webDir: '../ui/dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#070b14',
  },
};

export default config;
