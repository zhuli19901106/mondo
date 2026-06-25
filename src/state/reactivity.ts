// Global toggle that lets the rest of the app suppress live engine reactivity
// (e.g. while undoing — we don't want every undo to retrigger engine updates).
// Persists for the lifetime of the page; not exposed to UI.

let enabled = true

export function trackReactivityEnabled(): boolean {
  return enabled
}

export function setReactivity(enabled_: boolean): void {
  enabled = enabled_
}
