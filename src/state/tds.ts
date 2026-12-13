import type { DecaidClient, SensorInfo } from '../api/client';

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
