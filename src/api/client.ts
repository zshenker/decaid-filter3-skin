import type {
  Bean,
  BeanBatch,
  Grinder,
  MachineInfo,
  Profile,
  ShotAnnotations,
  ShotPage,
  ShotRecord,
  Workflow,
} from './types';
import type { Gateway } from './gateway';
import type { ConnectResult, DeviceInfo } from '../domain/devices';
import type { PluginInfo } from '../domain/plugins';
import type {
  DecaidSettings,
  DecaidSettingsPatch,
  PresencePatch,
  PresenceSettings,
  SchedulePatch,
  SkinInfo,
  WakeSchedule,
} from '../domain/decaidSettings';

export class ApiError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(status: number, body: string, path: string) {
    super(`${path} failed with ${status}: ${body.slice(0, 200)}`);
    this.status = status;
    this.body = body;
  }
}

export interface SensorInfo {
  id: string;
  name: string;
  vendor?: string;
  dataChannels?: { key: string; type: string; unit?: string }[];
  commands?: { id: string; name?: string }[];
}

export class DecaidClient {
  readonly gateway: Gateway;

  constructor(gateway: Gateway) {
    this.gateway = gateway;
  }

  private async request<T>(path: string, init: RequestInit = {}, timeoutMs = 10000): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${this.gateway.http}${path}`, {
        ...init,
        signal: controller.signal,
        headers: init.body ? { 'Content-Type': 'application/json', ...init.headers } : init.headers,
      });
      const text = await response.text();
      if (!response.ok) throw new ApiError(response.status, text, path);
      return (text ? JSON.parse(text) : null) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  private send<T>(method: string, path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  }

  workflow(): Promise<Workflow> {
    return this.request('/api/v1/workflow');
  }

  updateWorkflow(patch: Partial<Workflow>): Promise<Workflow> {
    return this.send('PUT', '/api/v1/workflow', patch);
  }

  machineInfo(): Promise<MachineInfo> {
    return this.request('/api/v1/machine/info');
  }

  requestState(state: 'espresso' | 'idle' | 'sleeping'): Promise<unknown> {
    return this.send('PUT', `/api/v1/machine/state/${state}`);
  }

  display(): Promise<{ brightness: number; requestedBrightness: number }> {
    return this.request('/api/v1/display');
  }

  setBrightness(brightness: number): Promise<unknown> {
    return this.send('PUT', '/api/v1/display/brightness', { brightness });
  }

  heartbeat(): Promise<unknown> {
    return this.send('POST', '/api/v1/machine/heartbeat');
  }

  tare(): Promise<unknown> {
    return this.send('PUT', '/api/v1/scale/tare');
  }

  shots(params: { limit?: number; offset?: number; profileTitle?: string; coffeeName?: string; search?: string }): Promise<ShotPage> {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') query.set(key, String(value));
    }
    return this.request(`/api/v1/shots?${query}`);
  }

  shot(id: string): Promise<ShotRecord> {
    return this.request(`/api/v1/shots/${encodeURIComponent(id)}`, {}, 20000);
  }

  latestShot(): Promise<ShotRecord> {
    return this.request('/api/v1/shots/latest', {}, 20000);
  }

  updateShot(
    id: string,
    patch: { annotations?: ShotAnnotations; workflow?: Partial<Workflow> },
  ): Promise<ShotRecord> {
    return this.send('PUT', `/api/v1/shots/${encodeURIComponent(id)}`, patch);
  }

  profiles(): Promise<{ id: string; profile: Profile; isDefault?: boolean; updatedAt?: string }[]> {
    return this.request('/api/v1/profiles?includeHidden=true');
  }

  beans(): Promise<Bean[]> {
    return this.request('/api/v1/beans');
  }

  batches(beanId: string): Promise<BeanBatch[]> {
    return this.request(`/api/v1/beans/${encodeURIComponent(beanId)}/batches`);
  }

  grinders(): Promise<Grinder[]> {
    return this.request('/api/v1/grinders');
  }

  sensors(): Promise<{ name: string; info: SensorInfo }[]> {
    return this.request('/api/v1/sensors');
  }

  executeSensor(id: string, commandId: string): Promise<{ result?: Record<string, unknown> }> {
    return this.request(
      `/api/v1/sensors/${encodeURIComponent(id)}/execute`,
      { method: 'POST', body: JSON.stringify({ commandId, params: {} }) },
      30000,
    );
  }

  devices(): Promise<DeviceInfo[]> {
    return this.request('/api/v1/devices');
  }

  scanDevices(connect: boolean): Promise<unknown> {
    return this.send('POST', `/api/v1/devices/scan?connect=${connect}&quick=true`);
  }

  async connectDevice(deviceId: string): Promise<ConnectResult> {
    try {
      return await this.request<ConnectResult>(
        '/api/v1/devices/connect',
        { method: 'PUT', body: JSON.stringify({ deviceId }) },
        45000,
      );
    } catch (error) {
      if (error instanceof ApiError) {
        try {
          const body = JSON.parse(error.body) as Partial<ConnectResult>;
          if (typeof body.outcome === 'string') return body as ConnectResult;
        } catch {
          return { outcome: 'failed', error: error.body || error.message };
        }
      }
      throw error;
    }
  }

  disconnectDevice(deviceId: string): Promise<unknown> {
    return this.send('PUT', '/api/v1/devices/disconnect', { deviceId });
  }

  forgetDevice(deviceId: string): Promise<unknown> {
    return this.send('PUT', '/api/v1/devices/forget', { deviceId });
  }

  settings(): Promise<DecaidSettings> {
    return this.request('/api/v1/settings');
  }

  updateSettings(patch: DecaidSettingsPatch): Promise<unknown> {
    return this.send('POST', '/api/v1/settings', patch);
  }

  presence(): Promise<PresenceSettings> {
    return this.request('/api/v1/presence/settings');
  }

  updatePresence(patch: PresencePatch): Promise<unknown> {
    return this.send('POST', '/api/v1/presence/settings', patch);
  }

  updateSchedule(id: string, patch: SchedulePatch): Promise<WakeSchedule> {
    return this.send('PUT', `/api/v1/presence/schedules/${encodeURIComponent(id)}`, patch);
  }

  setPluginLoaded(id: string, loaded: boolean): Promise<unknown> {
    return this.send('POST', `/api/v1/plugins/${encodeURIComponent(id)}/${loaded ? 'enable' : 'disable'}`);
  }

  skins(): Promise<SkinInfo[]> {
    return this.request('/api/v1/webui/skins');
  }

  plugins(): Promise<PluginInfo[]> {
    return this.request('/api/v1/plugins');
  }

  pluginSkin(id: string): Promise<unknown> {
    return this.request(`/api/v1/plugins/${encodeURIComponent(id)}/skin`);
  }

  async storeGet<T>(key: string): Promise<T | null> {
    try {
      return await this.request<T>(`/api/v1/store/filter3-skin/${encodeURIComponent(key)}`);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }

  storeSet(key: string, value: unknown): Promise<unknown> {
    return this.send('POST', `/api/v1/store/filter3-skin/${encodeURIComponent(key)}`, value);
  }

  storeDelete(key: string): Promise<unknown> {
    return this.send('DELETE', `/api/v1/store/filter3-skin/${encodeURIComponent(key)}`);
  }
}
