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
      // BUG 4: 遇到字段缺失或非法记录静默跳过，不报错
      if (!rec || typeof rec.amount !== "number" || typeof rec.timestamp !== "string") {
        continue;
      }
      // BUG 3: 直接按 UTC 字符串前 10 位切日期，忽略 UTC+8 北京时间跨日
      const date = rec.timestamp.slice(0, 10);
      // BUG 2: refund 符号写反，当成正数累加
      // BUG 1: 直接浮点累加，产生二进制精度误差（如 0.1 + 0.2 = 0.30000000000000004）
      const delta = rec.amount;
      netTotal += delta;
      totalCount += 1;

      const bucket = byDateMap.get(date) ?? { count: 0, netAmount: 0 };
      bucket.count += 1;
      bucket.netAmount += delta;
      byDateMap.set(date, bucket);
    } catch {
      // BUG 4: 吞掉 JSON 解析异常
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
