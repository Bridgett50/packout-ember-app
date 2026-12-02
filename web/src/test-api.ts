// Test-only hook so render tests can feed blank-job API payloads without a network.
export const testApi: {
  payloads: Record<string, unknown> | null;
  post?: (path: string, body: unknown) => Promise<any>;
} = { payloads: null };

export function testPayload(path: string): unknown | undefined {
  if (!testApi.payloads) return undefined;
  const bare = path.split("?")[0];
  if (Object.prototype.hasOwnProperty.call(testApi.payloads, path)) return testApi.payloads[path];
  if (Object.prototype.hasOwnProperty.call(testApi.payloads, bare)) return testApi.payloads[bare];
  return undefined;
}
