import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.hamster.lawmate',
  appName: 'LawMate',
  webDir: 'dist',
  ios: {
    // 安全区已由 CSS 的 env(safe-area-inset-*) 统一接管，禁止 WKWebView 叠加二次内边距
    contentInset: 'never',
    preferredContentMode: 'mobile',
    allowsLinkPreview: false,
  },
};

export default config;
