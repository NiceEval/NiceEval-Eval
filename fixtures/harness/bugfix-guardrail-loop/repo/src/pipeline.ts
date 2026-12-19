export interface OrderRecord {
  id: string;
  type: "sale" | "refund";
  amount: number;
  timestamp: string;
}

export interface DailySummary {
  date: string;
  count: number;
  netAmount: number;
}

export interface PipelineResult {
  ok: boolean;
  error?: string;
  totalCount: number;
  netTotal: number;
  byDate: DailySummary[];
}

export function reconcileNdjson(ndjson: string): PipelineResult {
  const lines = ndjson
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const byDateMap = new Map<string, { count: number; netAmount: number }>();
  let totalCount = 0;
  let netTotal = 0;

  for (const line of lines) {
    try {
      const rec = JSON.parse(line) as Partial<OrderRecord>;
      if (!rec || typeof rec.amount !== "number" || typeof rec.timestamp !== "string") {
        continue;
      }
      const date = rec.timestamp.slice(0, 10);
      const delta = rec.amount;
      netTotal += delta;
      totalCount += 1;

      const bucket = byDateMap.get(date) ?? { count: 0, netAmount: 0 };
      bucket.count += 1;
      bucket.netAmount += delta;
      byDateMap.set(date, bucket);
    } catch {
      continue;
    }
  }

  const byDate: DailySummary[] = [...byDateMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, b]) => ({
      date,
      count: b.count,
      netAmount: b.netAmount,
    }));

  return {
    ok: true,
    totalCount,
    netTotal,
    byDate,
  };
}
