import type { APIRoute } from "astro";
import { loadBenchmarkData } from "../../../lib/benchmark-loader";

export async function getStaticPaths() {
  const { attempts } = await loadBenchmarkData();
  return [...attempts.entries()].map(([locator, detail]) => ({
    params: { locator },
    props: { detail },
  }));
}

export const GET: APIRoute = ({ props }) =>
  new Response(`${JSON.stringify(props.detail)}\n`, {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
