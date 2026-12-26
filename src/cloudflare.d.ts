/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
declare module "cloudflare:workers" {
  export const env: {
    ENVIRONMENT?: string;
    CORS_ORIGIN?: string;
    CF_ACCESS_TEAM_DOMAIN?: string;
    CF_ACCESS_AUDIENCE?: string;
    ADMIN_EMAILS?: string;
    ADMIN_ROLE_MAP?: string;
    EMAILJS_SERVICE_ID?: string;
    EMAILJS_TEMPLATE_ID?: string;
    EMAILJS_PUBLIC_KEY?: string;
    EMAILJS_PRIVATE_KEY?: string;
    CALLBACK_RATE_LIMITER?: import("./cloudflare-types.js").RateLimitBinding;
    ADMIN_RATE_LIMITER?: import("./cloudflare-types.js").RateLimitBinding;
    ADMIN_READ_RATE_LIMITER?: import("./cloudflare-types.js").RateLimitBinding;
    ADMIN_WRITE_RATE_LIMITER?: import("./cloudflare-types.js").RateLimitBinding;
    ADMIN_SEARCH_RATE_LIMITER?: import("./cloudflare-types.js").RateLimitBinding;
    AUTH_FAILURE_RATE_LIMITER?: import("./cloudflare-types.js").RateLimitBinding;
    HYPERDRIVE?: { connectionString: string };
  };
}

declare module "cloudflare:node" {
  export function httpServerHandler(options: { port: number }): {
    fetch(request: Request, env: unknown, context: unknown): Promise<Response>;
  };
}
