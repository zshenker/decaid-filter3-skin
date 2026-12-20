import { useEffect } from 'preact/hooks';
import { lastError, machineMode, prefs, sleep, wake } from '../state/store';
import { BrewIcon, DashboardIcon, HistoryIcon, SettingsIcon, SleepIcon, WakeIcon } from './components/icons';
import { PluginOverlay } from './components/PluginOverlay';
import { Screensaver } from './components/Screensaver';
import { StatusBar } from './components/StatusBar';
import { openShotId, tab, type Tab } from './nav';
import { BrewScreen } from './screens/BrewScreen';
import { HistoryScreen } from './screens/HistoryScreen';
import { SettingsScreen } from './screens/SettingsScreen';

declare global {
  interface Window {
    decentApp?: { exitToDashboard?: () => void; switchSkin?: (skinId: string) => boolean };
  }
}

function useTheme() {
  const pref = prefs.value.theme;
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = pref === 'dark' || (pref === 'system' && media.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [pref]);
}

const NAV: { id: Tab; label: string; icon: () => preact.JSX.Element }[] = [
  { id: 'brew', label: 'Brew', icon: BrewIcon },
  { id: 'history', label: 'History', icon: HistoryIcon },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

function SleepButton() {
  const mode = machineMode.value;
  if (mode === 'asleep') {
    return (
      <button class="nav-item" onClick={() => void wake()}>
        <WakeIcon />
        Wake
      </button>
    );
  }
  const canSleep = mode === 'ready' || mode === 'heating' || mode === 'attention';
  return (
    <button class="nav-item" disabled={!canSleep} onClick={() => void sleep()}>
      <SleepIcon />
      Sleep
    </button>
  );
}

export function App() {
  useTheme();
  const current = tab.value;

  return (
    <div class="shell">
      <nav class="rail" aria-label="Main">
        {NAV.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            class="nav-item"
            aria-current={current === id ? 'page' : undefined}
            onClick={() => {
              if (id === 'history' && current === 'history') openShotId.value = null;
              tab.value = id;
            }}
          >
            <Icon />
            {label}
          </button>
        ))}
        <div class="rail-spacer" />
        <SleepButton />
        {window.decentApp?.exitToDashboard ? (
          <button class="nav-item" onClick={() => window.decentApp?.exitToDashboard?.()}>
            <DashboardIcon />
            Decaid
          </button>
        ) : null}
      </nav>
      <main class={current === 'brew' ? 'main fixed' : 'main'}>
        <StatusBar />
        {lastError.value ? (
          <div class="banner bad error-banner" role="alert">
            <span class="grow small">{lastError.value}</span>
            <button class="btn" onClick={() => (lastError.value = null)}>
              Dismiss
            </button>
          </div>
        ) : null}
        {current === 'brew' ? <BrewScreen /> : current === 'history' ? <HistoryScreen /> : <SettingsScreen />}
      </main>
      <PluginOverlay />
      <Screensaver />
    </div>
  );
}
