// The address of a file that is on this phone, for the screen. The file itself is sealed;
// a readable copy is made when something shows it, and removed when the chat is locked.

import {useEffect, useState} from 'react';

import {api} from '../core/api';

/** null until it is there; `onError` is called when that does not work. */
export function useFileUri(id: string, wanted: boolean, onError: () => void): string | null {
  const [found, setFound] = useState<{id: string; uri: string} | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    api.fileUri(id).then(
      uri => alive && setFound({id, uri}),
      () => alive && onError(),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, wanted]);
  return found?.id === id && wanted ? found.uri : null;
}
