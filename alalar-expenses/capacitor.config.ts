import { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.alalar.expenses',
  appName: 'AlalarExpensesApp',
  webDir: 'dist/alalar-expenses/browser',
  server: {
    androidScheme: 'https'
  }
};

export default config;