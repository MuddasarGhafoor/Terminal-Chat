// The back button of the phone.

import {useEffect, useRef} from 'react';
import {BackHandler} from 'react-native';

/** Do something else than leaving the app, as long as `active`. The newest one counts. */
export function useBack(active: boolean, run: () => void) {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => {
    if (!active) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      latest.current();
      return true;
    });
    return () => subscription.remove();
  }, [active]);
}
