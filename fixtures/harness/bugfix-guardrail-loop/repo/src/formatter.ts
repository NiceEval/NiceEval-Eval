import type { PipelineResult } from "./pipeline.ts";

export function formatReport(result: PipelineResult): string {
  if (!result.ok) {
    return `ERROR: ${result.error ?? "invalid_input"}`;
  }
  const lines = [`STATUS: OK`, `TOTAL_COUNT: ${result.totalCount}`, `NET_TOTAL: ${result.netTotal}`];
  for (const day of result.byDate) {
    lines.push(`DAY ${day.date}: count=${day.count} net=${day.netAmount}`);
  }
  return lines.join("\n");
}
