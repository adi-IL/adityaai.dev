type MetricState = {
  path: string;
  lcp: number;
  cls: number;
  clsObserved: boolean;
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

function observe(
  type: string,
  onEntries: (entries: PerformanceEntry[]) => void,
  extraOptions?: Record<string, unknown>,
): boolean {
  if (typeof PerformanceObserver === 'undefined') return false;
  try {
    const observer = new PerformanceObserver((list) => onEntries(list.getEntries()));
    observer.observe({ type, buffered: true, ...extraOptions } as PerformanceObserverInit);
    return true;
  } catch {
    return false;
  }
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function computeInp(interactions: Map<number, number>): number {
  if (interactions.size === 0) return 0;
  const sorted = [...interactions.values()].sort((a, b) => b - a);
  const idx = Math.min(Math.floor(sorted.length / 50), sorted.length - 1);
  return sorted[idx] ?? 0;
}

function buildPayload(state: MetricState): Record<string, string | number> {
  const payload: Record<string, string | number> = { path: state.path };
  if (state.lcp > 0) payload.lcp = round(state.lcp);
  if (state.inp > 0) payload.inp = round(state.inp);
  if (state.cls > 0 || (state.clsObserved && (state.lcp > 0 || state.inp > 0))) {
    payload.cls = round(state.cls);
  }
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

  const state: MetricState = {
    path: window.location.pathname,
    lcp: 0,
    cls: 0,
    clsObserved: false,
    inp: 0,
  };

  observe('largest-contentful-paint', (entries) => {
    const last = entries[entries.length - 1];
    if (last) state.lcp = last.startTime;
  });

  let sessionValue = 0;
  let sessionStart = 0;
  let lastEntryTime = 0;
  state.clsObserved = observe('layout-shift', (entries) => {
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
  observe(
    'event',
    (entries) => {
      for (const entry of entries) {
        if (!isEventTiming(entry)) continue;
        const current = interactions.get(entry.interactionId) ?? 0;
        if (entry.duration > current) {
          interactions.set(entry.interactionId, entry.duration);
        }
      }
      state.inp = computeInp(interactions);
    },
    { durationThreshold: 16 },
  );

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
