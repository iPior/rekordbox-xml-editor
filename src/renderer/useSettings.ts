import { useEffect, useLayoutEffect, useState } from 'react';
import { parseSettings, type Settings } from '../shared/settings.ts';
import { send } from './useLibrary.ts';

/** How the window looks, remembered on this computer. */
export function useSettings() {
  const [settings, setSettings] = useState(() => parseSettings(localStorage.getItem('settings')));
  useEffect(() => localStorage.setItem('settings', JSON.stringify(settings)), [settings]);
  useLayoutEffect(() => { document.documentElement.classList.toggle('white', settings.white); }, [settings.white]);
  useEffect(() => { void send('setWhite', { white: settings.white }); }, [settings.white]);
  const change = (next: Partial<Settings>) => setSettings((s) => ({ ...s, ...next }));
  return [settings, change] as const;
}
