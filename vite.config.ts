import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
  build: {
    // recharts + d3 load once and are cached (and served compressed); not worth splitting further
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        // Path-based split: the old object form produced an empty 'react-vendor' chunk because the
        // app imports react/jsx-runtime and react-dom/client, not the bare package entries.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react-vendor';
          if (/[\\/]node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor|internmap|decimal\.js-light|eventemitter3|es-toolkit|@reduxjs|redux|redux-thunk|react-redux|reselect|immer|use-sync-external-store|tiny-invariant|react-is)[\\/]/.test(id)) return 'charts-vendor';
          if (id.includes('lucide-react')) return 'icons-vendor';
          return undefined;
        }
      }
    }
  },
  test: {
    environment: 'node',
    globals: true,
    // Tests must not pick up the developer's own .env (dotenv never overrides a variable that is
    // already set, even to ''). With a real admin password in .env, three auth tests failed.
    env: {
      APP_ADMIN_USER: '',
      APP_ADMIN_PASSWORD: '',
      DEMO_MODE: '',
      SESSION_HOURS: '',
      ALLOCATION_TAG_KEYS: '',
      CROSS_ACCOUNT_ROLE_ARNS: '',
      CROSS_ACCOUNT_EXTERNAL_ID: '',
      FX_RATES: '',
      FX_RATES_AS_OF: '',
      AWS_PROFILE: '',
      AWS_ACCESS_KEY_ID: '',
      AWS_SECRET_ACCESS_KEY: '',
      AWS_SESSION_TOKEN: '',
      CORS_ORIGIN: '',
      TRUST_PROXY: ''
    }
  },
});

