export type MachineStateName =
  | 'idle'
  | 'booting'
  | 'sleeping'
  | 'heating'
  | 'preheating'
  | 'espresso'
  | 'hotWater'
  | 'flush'
  | 'steam'
  | 'skipStep'
  | 'cleaning'
  | 'descaling'
  | 'transportMode'
  | 'needsWater'
  | 'error'
  | string;

export interface MachineSnapshot {
  timestamp: string;
  state: { state: MachineStateName; substate: string };
  flow: number;
  pressure: number;
  targetFlow: number;
  targetPressure: number;
  mixTemperature: number;
  groupTemperature: number;
  targetMixTemperature: number;
  targetGroupTemperature: number;
  profileFrame: number;
  steamTemperature: number;
}

export interface ScaleSnapshot {
  timestamp: string;
  weight: number;
  weightFlow: number;
  battery?: number | null;
  timerValue?: number | null;
}

export type ShotPhase = 'idle' | 'preheating' | 'pouring' | 'stopping' | 'finished' | string;

export interface ShotDecision {
  kind: string;
  reason: string;
  details?: string;
  data?: Record<string, unknown>;
}

export interface ShotStateEvent {
  event: 'state' | 'decision' | 'terminal' | string;
  timestamp: string;
  shotId: string | null;
  state: ShotPhase;
  machineState?: string | null;
  machineSubstate?: string | null;
  profileFrame?: number | null;
  scaleConnected: boolean;
  scaleLost: boolean;
  decision?: ShotDecision | null;
}

export interface ProfileStep {
  name: string;
  pump: 'flow' | 'pressure' | string;
  transition?: string;
  temperature: number | string;
  sensor?: string;
  seconds: number | string;
  volume?: number | string | null;
  weight?: number | string | null;
  flow?: number | string | null;
  pressure?: number | string | null;
  limiter?: { value: number | string; range: number | string } | null;
  exit?: unknown;
  [key: string]: unknown;
}

export interface Profile {
  version?: string;
  title: string;
  author?: string;
  notes?: string;
  beverage_type?: string;
  steps: ProfileStep[];
  target_weight?: number | string | null;
  target_volume?: number | string | null;
  target_volume_count_start?: number | string;
  tank_temperature?: number | string;
  type?: string;
  [key: string]: unknown;
}

export interface WorkflowContext {
  targetDoseWeight?: number | null;
  targetYield?: number | null;
  targetWaterVolume?: number | null;
  grinderId?: string | null;
  grinderModel?: string | null;
  grinderSetting?: string | null;
  beanBatchId?: string | null;
  coffeeName?: string | null;
  coffeeRoaster?: string | null;
  finalBeverageType?: string | null;
  extras?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface Workflow {
  id?: string;
  name?: string;
  description?: string;
  profile: Profile;
  context?: WorkflowContext | null;
  [key: string]: unknown;
}

export interface ShotAnnotations {
  actualDoseWeight?: number | null;
  actualYield?: number | null;
  drinkTds?: number | null;
  drinkEy?: number | null;
  enjoyment?: number | null;
  espressoNotes?: string | null;
  extras?: Record<string, unknown> | null;
}

export interface ShotMeasurement {
  machine: MachineSnapshot;
  scale?: ScaleSnapshot | null;
  volume?: number | null;
}

export interface ShotRecord {
  id: string;
  timestamp: string;
  measurements?: ShotMeasurement[];
  workflow: Workflow;
  annotations?: ShotAnnotations | null;
  stopReason?: string | null;
}

export interface ShotPage {
  items: ShotRecord[];
  total: number;
  limit: number;
  offset: number;
}

export interface MachineInfo {
  version: string;
  model: string;
  serialNumber: string;
  GHC: boolean;
  extra?: Record<string, unknown>;
}

export interface WaterLevels {
  currentLevel: number;
  refillLevel: number;
}

export interface Bean {
  id: string;
  roaster: string;
  name: string;
  archived?: boolean;
}

export interface BeanBatch {
  id: string;
  beanId: string;
  roastDate?: string | null;
  archived?: boolean;
}

export interface Grinder {
  id: string;
  model: string;
  burrs?: string | null;
  settingType?: 'numeric' | 'preset' | string;
  settingSmallStep?: number | null;
  settingBigStep?: number | null;
  archived?: boolean;
}
