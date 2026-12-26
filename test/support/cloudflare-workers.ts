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
  ENVIRONMENT?: string;
  EMAILJS_SERVICE_ID?: string;
  EMAILJS_TEMPLATE_ID?: string;
  EMAILJS_PUBLIC_KEY?: string;
  EMAILJS_PRIVATE_KEY?: string;
  ADMIN_ROLE_MAP?: string;
  CALLBACK_RATE_LIMITER?: {
    limit(input: { key: string }): Promise<{ success: boolean }>;
  };
  ADMIN_RATE_LIMITER?: {
    limit(input: { key: string }): Promise<{ success: boolean }>;
  };
  ADMIN_READ_RATE_LIMITER?: {
    limit(input: { key: string }): Promise<{ success: boolean }>;
  };
  ADMIN_WRITE_RATE_LIMITER?: {
    limit(input: { key: string }): Promise<{ success: boolean }>;
  };
  ADMIN_SEARCH_RATE_LIMITER?: {
    limit(input: { key: string }): Promise<{ success: boolean }>;
  };
  AUTH_FAILURE_RATE_LIMITER?: {
    limit(input: { key: string }): Promise<{ success: boolean }>;
  };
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
