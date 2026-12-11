import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.vazhikatti.app',
  appName: 'Vazhikatti',
  webDir: 'dist-android',
  server: {
    hostname: 'localhost',
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#020617',
    webContentsDebuggingEnabled: false,
  },
};

export default config;
