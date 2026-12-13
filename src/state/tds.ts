import type { DecaidClient, SensorInfo } from '../api/client';
import { openSocket, type SocketHandle } from '../api/socket';

export async function findRefractometer(api: DecaidClient): Promise<SensorInfo | null> {
  const sensors = await api.sensors().catch(() => []);
  const match = sensors.find(
    (s) =>
      s.info.dataChannels?.some((c) => c.key === 'tds') && (s.info.commands ?? []).some((c) => c.id === 'measure'),
  );
  return match?.info ?? null;
}

export async function measureTds(api: DecaidClient, sensorId: string): Promise<number> {
  const response = await api.executeSensor(sensorId, 'measure');
  const result = (response?.result ?? response) as { reading?: { tds?: unknown } } | undefined;
  const tds = Number(result?.reading?.tds);
  if (!Number.isFinite(tds) || tds <= 0) throw new Error('The refractometer did not return a TDS reading.');
  return tds;
}

export function tdsFromFrame(frame: unknown): number | null {
  if (!frame || typeof frame !== 'object') return null;
  const tds = (frame as { tds?: unknown }).tds;
  if (typeof tds !== 'number' || !Number.isFinite(tds) || tds <= 0) return null;
  return Math.round(tds * 100) / 100;
}

export function watchTds(api: DecaidClient, sensorId: string, onReading: (tds: number) => void): SocketHandle {
  return openSocket<unknown>({
    url: `${api.gateway.ws}/ws/v1/sensors/${encodeURIComponent(sensorId)}/snapshot`,
    onMessage: (frame) => {
      const tds = tdsFromFrame(frame);
      if (tds != null) onReading(tds);
    },
  });
}
