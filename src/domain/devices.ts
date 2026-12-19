export interface DeviceInfo {
  id: string;
  name: string;
  type: string;
  state: string;
  available?: boolean;
  connectionRole?: 'primary' | 'auxiliary';
}

export interface DevicesState {
  devices: DeviceInfo[];
  scanning: boolean;
}

export type DeviceStatus = 'connected' | 'connecting' | 'disconnecting' | 'nearby' | 'remembered';

export interface ScaleRow {
  id: string;
  name: string;
  status: DeviceStatus;
  preferred: boolean;
  auxiliary: boolean;
  canConnect: boolean;
  canDisconnect: boolean;
  canForget: boolean;
}

export interface ConnectResult {
  outcome: string;
  connectionRole?: 'primary' | 'auxiliary';
  error?: string | null;
  connectionError?: { message?: string } | null;
}

const ORDER: Record<DeviceStatus, number> = { connected: 0, connecting: 1, disconnecting: 1, nearby: 2, remembered: 3 };

function statusOf(device: DeviceInfo): DeviceStatus {
  if (device.available === false) return 'remembered';
  if (device.state === 'connected') return 'connected';
  if (device.state === 'connecting') return 'connecting';
  if (device.state === 'disconnecting') return 'disconnecting';
  return 'nearby';
}

export function scaleRows(devices: DeviceInfo[], preferredId: string | null): ScaleRow[] {
  const rows = devices
    .filter((d) => d.type === 'scale')
    .map((d): ScaleRow => {
      const status = statusOf(d);
      return {
        id: d.id,
        name: d.name || d.id,
        status,
        preferred: d.id === preferredId,
        auxiliary: status === 'connected' && d.connectionRole === 'auxiliary',
        canConnect: status === 'nearby',
        canDisconnect: status === 'connected',
        canForget: status === 'nearby' || status === 'remembered',
      };
    });
  return rows.sort(
    (a, b) =>
      ORDER[a.status] - ORDER[b.status] ||
      Number(b.preferred) - Number(a.preferred) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );
}

export function machineRow(devices: DeviceInfo[]): { name: string; status: DeviceStatus } | null {
  const machines = devices.filter((d) => d.type === 'machine');
  const machine = machines.find((d) => statusOf(d) === 'connected') ?? machines[0];
  return machine ? { name: machine.name || machine.id, status: statusOf(machine) } : null;
}

export function connectProblem(result: ConnectResult): string | null {
  switch (result.outcome) {
    case 'connected':
    case 'alreadyConnected':
      return null;
    case 'conflict':
      return 'Already connecting. Try again in a moment.';
    case 'timedOut':
      return 'The scale timed out. Wake it and try again.';
    default:
      return result.connectionError?.message || result.error || "Couldn't connect to the scale.";
  }
}
