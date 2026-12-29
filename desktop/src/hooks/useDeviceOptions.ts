// The settings of this device, for the pages of the settings.

import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "../api";
import type { DeviceOptions } from "../types";

export function useDeviceOptions() {
  const [options, setOptions] = useState<DeviceOptions | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getDeviceOptions().then(setOptions, (err) => setError(errorText(err)));
  }, []);

  /** Run a command that changes something, and read the settings again. */
  const change = useCallback(async (command: Promise<void>) => {
    setError(null);
    try {
      await command;
      setOptions(await api.getDeviceOptions());
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  return { options, error, change };
}
