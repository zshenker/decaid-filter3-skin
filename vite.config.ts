import preact from '@preact/preset-vite';
import { defineConfig, type ProxyOptions } from 'vite';

const gateway = process.env.DECAID_GATEWAY ?? 'http://localhost:8080';
const devOrigins = new Set([5173, 4173].flatMap((port) => [`http://localhost:${port}`, `http://127.0.0.1:${port}`]));

const forwardDevPageOnly: ProxyOptions['configure'] = (proxy) => {
  const forward = (
    proxyRequest: { destroy(): void; removeHeader(name: string): void },
    request: { headers: Record<string, unknown> },
  ) => {
    const origin = request.headers.origin;
    if (origin !== undefined && !devOrigins.has(String(origin))) {
      proxyRequest.destroy();
      return;
    }
    proxyRequest.removeHeader('origin');
  };
  proxy.on('proxyReq', forward);
  proxy.on('proxyReqWs', forward);
};

const proxy: Record<string, ProxyOptions> = {
  '/api': { target: gateway, changeOrigin: true, configure: forwardDevPageOnly },
  '/ws': { target: gateway, changeOrigin: true, ws: true, configure: forwardDevPageOnly },
};

export default defineConfig({
  base: './',
  plugins: [preact()],
  build: { target: 'es2020', chunkSizeWarningLimit: 600 },
  server: { proxy },
  preview: { proxy },
});
