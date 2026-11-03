import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';

import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// vitest 未开启 globals，RTL 的自动清理不会生效，必须显式注册。
afterEach(() => {
  cleanup();
});
