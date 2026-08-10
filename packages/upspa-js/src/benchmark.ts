export type BenchmarkSystem = 'UPSPA' | 'LOCAL_BASELINE';
export type BenchmarkFlow =
  | 'setup'
  | 'registration'
  | 'authentication'
  | 'site_password_update'
  | 'master_password_update';

export type BenchmarkEventData = Record<string, string | number | boolean | null>;

export type BenchmarkTraceEvent = {
  name: string;
  monotonic_ms: number;
  epoch_ms: number;
  data?: BenchmarkEventData;
};

export type BenchmarkTraceContext = {
  experiment_id: string;
  run_id: number;
  trace_id: string;
  system: BenchmarkSystem;
  flow: BenchmarkFlow;
  network_mode: string;
  emit: (event: BenchmarkTraceEvent) => void;
};

function clocks(): { monotonic_ms: number; epoch_ms: number } {
  if (typeof performance !== 'undefined') {
    return {
      monotonic_ms: performance.now(),
      epoch_ms: performance.timeOrigin + performance.now(),
    };
  }
  return { monotonic_ms: 0, epoch_ms: Date.now() };
}

export function emitBenchmarkEvent(
  trace: BenchmarkTraceContext | undefined,
  name: string,
  data?: BenchmarkEventData,
): void {
  if (!trace) return;
  trace.emit({ name, ...clocks(), ...(data ? { data } : {}) });
}

export function measuredSync<T>(
  trace: BenchmarkTraceContext | undefined,
  category: 'CRYPTO' | 'WASM' | 'EXTENSION',
  phase: string,
  operation: () => T,
): T {
  emitBenchmarkEvent(trace, `${category}_START`, { phase });
  try {
    return operation();
  } finally {
    emitBenchmarkEvent(trace, `${category}_END`, { phase });
  }
}
