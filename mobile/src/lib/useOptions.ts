// The switches in the settings that belong to this phone.

import {useCallback, useState} from 'react';

import {api, errorText} from '../core/api';
import type {Options} from '../core/prefs';

export function useOptions() {
  const [options, setOptions] = useState(() => api.options());
  const [error, setError] = useState<string | null>(null);

  /** Wait for a change, and show the switches as they are then. */
  const change = useCallback(async (task: Promise<unknown>) => {
    setError(null);
    try {
      await task;
    } catch (err) {
      setError(errorText(err));
    }
    setOptions(api.options());
  }, []);
  const set = useCallback(
    <K extends keyof Options>(name: K, value: Options[K]) => void change(api.setOption(name, value)),
    [change],
  );
  return {options, error, change, set};
}
