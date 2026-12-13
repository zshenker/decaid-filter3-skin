const STORAGE_KEY = 'filter3-skin.gateway';
const API_PORT = 8080;

export interface Gateway {
  http: string;
  ws: string;
}

export function resolveGatewayHost(): string {
  const fromQuery = new URLSearchParams(location.search).get('gateway');
  if (fromQuery) {
    localStorage.setItem(STORAGE_KEY, fromQuery);
    return fromQuery;
  }
  if (servedByDecaid()) return `${location.hostname}:${API_PORT}`;
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored) return stored;
  return `${location.hostname || 'localhost'}:${API_PORT}`;
}

export function servedByDecaid(): boolean {
  const port = Number(location.port);
  return port >= 24800 || port === 3000;
}

export function saveGatewayHost(host: string): void {
  localStorage.setItem(STORAGE_KEY, host.trim());
}

export function gatewayFor(host: string): Gateway {
  const secure = location.protocol === 'https:';
  return {
    http: `${secure ? 'https' : 'http'}://${host}`,
    ws: `${secure ? 'wss' : 'ws'}://${host}`,
  };
}
