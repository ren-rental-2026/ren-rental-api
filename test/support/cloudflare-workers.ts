/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
export type WorkerEnv = {
  CORS_ORIGIN?: string;
  HYPERDRIVE?: { connectionString: string };
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUDIENCE?: string;
  ADMIN_EMAILS?: string;
};
const stateKey = Symbol.for("ren-rental-api.test.cloudflare-workers");
const globalState = globalThis as typeof globalThis & {
  [key: symbol]: WorkerEnv | undefined;
};
export const env = (globalState[stateKey] ??= {});

export function resetCloudflareWorkersMock(values: WorkerEnv = {}) {
  for (const key of Object.keys(env) as (keyof WorkerEnv)[]) delete env[key];
  Object.assign(env, values);
}
