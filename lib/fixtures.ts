/** Resolve a path under `fixtures/` without deep relative `../../../../` chains. */
export const fixtureUrl = (relativePath: string): URL =>
  new URL(`../fixtures/${relativePath}`, import.meta.url);
