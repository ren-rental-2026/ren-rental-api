/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
declare module "cloudflare:workers" {
  export const env: {
    CORS_ORIGIN?: string;
    CF_ACCESS_TEAM_DOMAIN?: string;
    CF_ACCESS_AUDIENCE?: string;
    ADMIN_EMAILS?: string;
    CALLBACK_RATE_LIMITER?: import("./cloudflare-types.js").RateLimitBinding;
    HYPERDRIVE?: { connectionString: string };
  };
}

declare module "cloudflare:node" {
  export function httpServerHandler(options: { port: number }): {
    fetch(request: Request, env: unknown, context: unknown): Promise<Response>;
  };
}
