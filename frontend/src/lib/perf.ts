// Lightweight performance monitor. It records Core Web Vitals and bundle
// details in sessionStorage so the numbers can be checked from the browser.

export interface PerfReport {
  ttfbMs: number | null;
  fcpMs: number | null;
  lcpMs: number | null;
  cls: number | null;
  inpMs: number | null;
  requests: number;
  failedRequests: number;
  transferBytes: number;
  jsBytes: number;
  cssBytes: number;
  authInitMs: number | null;
  authStatus: string | null;
}

let report: PerfReport = {
  ttfbMs: null,
  fcpMs: null,
  lcpMs: null,
  cls: null,
  inpMs: null,
  requests: 0,
  failedRequests: 0,
  transferBytes: 0,
  jsBytes: 0,
  cssBytes: 0,
  authInitMs: null,
  authStatus: null
};

let started = false;

function save() {
  try {
    sessionStorage.setItem('ciie:perf', JSON.stringify(report));
  } catch {
    // Storage can be full or blocked. Metrics are only informational.
  }
}

export function recordAuthReady(initMs: number, status: string) {
  report = { ...report, authInitMs: Math.round(initMs), authStatus: status };
  save();
}

export function initPerf() {
  if (started || typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') return;
  started = true;

  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (nav) report.ttfbMs = Math.round(nav.responseStart);
  } catch {
    // Navigation timing is not available in every browser.
  }

  const observe = (type: string, cb: (entries: PerformanceEntryList) => void) => {
    try {
      const observer = new PerformanceObserver((list) => cb(list.getEntries()));
      observer.observe({ type, buffered: true } as PerformanceObserverInit);
    } catch {
      // Entry type not supported. Ignore it.
    }
  };

  observe('paint', (entries) => {
    const fcp = entries.find((e) => e.name === 'first-contentful-paint');
    if (fcp) {
      report.fcpMs = Math.round(fcp.startTime);
      save();
    }
  });
  observe('largest-contentful-paint', (entries) => {
    const last = entries[entries.length - 1];
    if (last) {
      report.lcpMs = Math.round(last.startTime);
      save();
    }
  });
  observe('layout-shift', (entries) => {
    for (const entry of entries) {
      const shift = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
      if (!shift.hadRecentInput && typeof shift.value === 'number') {
        report.cls = Math.round(((report.cls || 0) + shift.value) * 1000) / 1000;
      }
    }
    save();
  });
  observe('event', (entries) => {
    for (const entry of entries) {
      const duration = Math.round(entry.duration);
      if (duration > (report.inpMs || 0)) report.inpMs = duration;
    }
    save();
  });

  const collectResources = () => {
    try {
      const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      let transfer = 0;
      let js = 0;
      let css = 0;
      let failed = 0;
      for (const r of resources) {
        transfer += r.transferSize || 0;
        const name = r.name.split('?')[0];
        if (/\.js$/i.test(name)) js += r.decodedBodySize || r.transferSize || 0;
        if (/\.css$/i.test(name)) css += r.decodedBodySize || r.transferSize || 0;
        const status = (r as PerformanceResourceTiming & { responseStatus?: number }).responseStatus;
        if (typeof status === 'number' && status >= 400) failed += 1;
      }
      report = {
        ...report,
        requests: resources.length,
        transferBytes: transfer,
        jsBytes: js,
        cssBytes: css,
        failedRequests: failed
      };
      save();
    } catch {
      // Resource timing is optional.
    }
  };

  window.addEventListener('load', () => {
    collectResources();
    window.setTimeout(collectResources, 4000);
    window.setTimeout(() => {
      collectResources();
      // A single line for the console and automated checks.
      console.info('[perf]', JSON.stringify(report));
    }, 6000);
  });
}

export function getPerfReport(): PerfReport {
  return report;
}

declare global {
  interface Window {
    __CIIE_PERF__?: () => PerfReport;
  }
}

if (typeof window !== 'undefined') {
  window.__CIIE_PERF__ = getPerfReport;
}
