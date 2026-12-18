/**
 * localStorage throws when storage is blocked (Safari private mode, strict privacy settings,
 * some embedded webviews). These helpers never throw, so a blocked store only loses preferences
 * instead of blanking the whole app.
 */
export function readPref(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePref(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // preference simply isn't remembered
  }
}
