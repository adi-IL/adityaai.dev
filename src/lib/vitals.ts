type MetricState = {
  lcp: number;
  cls: number;
  inp: number;
};

type LayoutShiftEntry = PerformanceEntry & {
  value: number;
  hadRecentInput: boolean;
};

type EventTimingEntry = PerformanceEntry & {
  interactionId: number;
};

function isLayoutShift(entry: PerformanceEntry): entry is LayoutShiftEntry {
  return (
    'value' in entry &&
    typeof entry.value === 'number' &&
    'hadRecentInput' in entry &&
    typeof entry.hadRecentInput === 'boolean'
  );
}

function isEventTiming(entry: PerformanceEntry): entry is EventTimingEntry {
  return 'interactionId' in entry && typeof entry.interactionId === 'number' && entry.interactionId > 0;
}

function observe(type: string, onEntries: (entries: PerformanceEntry[]) => void): void {
  if (typeof PerformanceObserver === 'undefined') return;
  try {
    const observer = new PerformanceObserver((list) => onEntries(list.getEntries()));
    observer.observe({ type, buffered: true });
  } catch {
    // Entry type is not supported in this browser.
  }
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function buildPayload(state: MetricState): Record<string, string | number> {
  const payload: Record<string, string | number> = { path: window.location.pathname };
  if (state.lcp > 0) payload.lcp = round(state.lcp);
  if (state.cls > 0) payload.cls = round(state.cls);
  if (state.inp > 0) payload.inp = round(state.inp);
  return payload;
}

function sendBeacon(state: MetricState): boolean {
  const payload = buildPayload(state);
  if (payload.lcp === undefined && payload.cls === undefined && payload.inp === undefined) return false;
  const body = JSON.stringify(payload);

  if (typeof navigator.sendBeacon === 'function') {
    const blob = new Blob([body], { type: 'application/json' });
    if (navigator.sendBeacon('/api/vitals', blob)) return true;
  }

  void fetch('/api/vitals', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => {});
  return true;
}

/** Observe LCP, CLS, and INP; send one beacon when the page is hidden or unloaded. */
export function initWebVitals(): void {
  if (typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') return;

  const state: MetricState = { lcp: 0, cls: 0, inp: 0 };

  observe('largest-contentful-paint', (entries) => {
    const last = entries[entries.length - 1];
    if (last) state.lcp = last.startTime;
  });

  let sessionValue = 0;
  let sessionStart = 0;
  let lastEntryTime = 0;
  observe('layout-shift', (entries) => {
    for (const entry of entries) {
      if (!isLayoutShift(entry) || entry.hadRecentInput) continue;
      if (
        sessionValue === 0 ||
        entry.startTime - lastEntryTime > 1000 ||
        entry.startTime - sessionStart > 5000
      ) {
        sessionValue = 0;
        sessionStart = entry.startTime;
      }
      sessionValue += entry.value;
      lastEntryTime = entry.startTime;
      state.cls = Math.max(state.cls, sessionValue);
    }
  });

  const interactions = new Map<number, number>();
  observe('event', (entries) => {
    for (const entry of entries) {
      if (!isEventTiming(entry)) continue;
      const current = interactions.get(entry.interactionId) ?? 0;
      if (entry.duration > current) {
        interactions.set(entry.interactionId, entry.duration);
        state.inp = Math.max(state.inp, entry.duration);
      }
    }
  });

  let sent = false;
  const flush = () => {
    if (sent) return;
    if (sendBeacon(state)) sent = true;
  };

  window.addEventListener('pagehide', flush, { once: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}
