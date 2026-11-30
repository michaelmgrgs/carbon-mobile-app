import { useEffect } from 'react';
import { AppState } from 'react-native';
import * as Updates from 'expo-updates';

// Apply new app updates straight away instead of waiting for the second restart:
//  - when the app starts (while the logo is showing)
//  - when the member comes back after the app sat in the background for 30+ minutes
// Never in the middle of using the app, so a payment or a form isn't interrupted.
const BACKGROUND_RELOAD_AFTER_MS = 30 * 60 * 1000;
let checking = false;

async function applyUpdateIfAny() {
  if (__DEV__ || !Updates.isEnabled || checking) return;
  checking = true;
  try {
    const { isAvailable } = await Updates.checkForUpdateAsync();
    if (!isAvailable) return;
    const { isNew } = await Updates.fetchUpdateAsync();
    if (isNew) await Updates.reloadAsync();
  } catch (e) {
    // offline or update server unreachable: try again next time
  } finally {
    checking = false;
  }
}

export function useAppUpdates() {
  useEffect(() => {
    applyUpdateIfAny();
    let backgroundAt = null;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') backgroundAt = Date.now();
      if (state === 'active' && backgroundAt && Date.now() - backgroundAt >= BACKGROUND_RELOAD_AFTER_MS) {
        backgroundAt = null;
        applyUpdateIfAny();
      }
    });
    return () => sub.remove();
  }, []);
}
