/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import type { RequestHandler } from "express";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { ApiError } from "./errors.js";

export type StaffPermission =
  | "admin:read"
  | "dashboard:read"
  | "reservations:read"
  | "reservations:write"
  | "fleet:read"
  | "fleet:write"
  | "billing:read"
  | "billing:write"
  | "finance:read"
  | "finance:write"
  | "settings:read"
  | "settings:write"
  | "activity:read"
  | "customers:read"
  | "customers:write"
  | "drafts:read"
  | "drafts:write";

const allPermissions: StaffPermission[] = [
  "admin:read",
  "dashboard:read",
  "reservations:read",
  "reservations:write",
  "fleet:read",
  "fleet:write",
  "billing:read",
  "billing:write",
  "finance:read",
  "finance:write",
  "settings:read",
  "settings:write",
  "activity:read",
  "customers:read",
  "customers:write",
  "drafts:read",
  "drafts:write",
];

const rolePermissions: Record<string, StaffPermission[]> = {
  staff: allPermissions,
  dashboard: ["admin:read", "dashboard:read"],
  reservations: ["admin:read", "reservations:read", "reservations:write"],
  fleet: ["admin:read", "fleet:read", "fleet:write"],
  billing: ["admin:read", "billing:read", "billing:write"],
  finance: ["admin:read", "finance:read", "finance:write"],
  settings: ["admin:read", "settings:read", "settings:write"],
  activity: ["admin:read", "activity:read"],
  customers: ["admin:read", "customers:read", "customers:write"],
  drafts: ["admin:read", "drafts:read", "drafts:write"],
  readonly: allPermissions.filter((permission) => permission.endsWith(":read")),
};

export function parseRoleMap(value?: string) {
  if (!value) return undefined;
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("ADMIN_ROLE_MAP must be a JSON object.");
  const result: Record<string, string> = {};
  for (const [email, role] of Object.entries(parsed)) {
    if (typeof role !== "string" || !Object.hasOwn(rolePermissions, role))
      throw new Error("ADMIN_ROLE_MAP contains an unknown role.");
    result[email.trim().toLowerCase()] = role;
  }
  return result;
}

export function createAccessGuard(
  config: {
    issuer: string;
    audience: string;
    emails: string[];
    roleMap?: Record<string, string>;
  },
  keys?: JWTVerifyGetKey,
): RequestHandler {
  const issuer = config.issuer.replace(/\/$/, "");
  if (
    !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) ||
    !config.audience ||
    !config.emails.length
  )
    throw new Error(
      "Cloudflare Access issuer, audience and staff email allowlist are required.",
    );
  const keySet =
    keys ??
    createRemoteJWKSet(new URL(issuer + "/cdn-cgi/access/certs"), {
      timeoutDuration: 5000,
    });
  const allowed = new Set(
    config.emails.map((email) => email.trim().toLowerCase()),
  );
  return async (req, res, next) => {
    const token = req.get("Cf-Access-Jwt-Assertion");
    if (!token || token.length > 16384)
      return next(
        new ApiError(
          401,
          "Cloudflare sign-in is required.",
          "AUTHENTICATION_REQUIRED",
        ),
      );
    try {
      const { payload } = await jwtVerify(token, keySet, {
        issuer,
        audience: config.audience,
        algorithms: ["RS256"],
        requiredClaims: ["exp", "iat", "sub", "email"],
      });
      if (
        typeof payload.sub !== "string" ||
        !payload.sub ||
        payload.sub.length > 200 ||
        typeof payload.email !== "string" ||
        !allowed.has(payload.email.toLowerCase())
      )
        return next(
          new ApiError(
            403,
            "This account does not have staff access.",
            "ACCESS_DENIED",
          ),
        );
      const email = payload.email.toLowerCase();
      const role = config.roleMap ? config.roleMap[email] : "staff";
      if (!role || !Object.hasOwn(rolePermissions, role))
        return next(
          new ApiError(
            403,
            "This account does not have staff access.",
            "ACCESS_DENIED",
          ),
        );
      res.locals.actorId = payload.sub;
      res.locals.actorRole = role;
      res.locals.permissions = rolePermissions[role];
      res.setHeader("Cache-Control", "no-store");
      next();
    } catch {
      next(
        new ApiError(
          401,
          "Your access token is invalid or expired. Sign in again.",
          "INVALID_ACCESS_TOKEN",
        ),
      );
    }
  };
}
let guard: RequestHandler | undefined;

export function configureAccessGuard(config: {
  issuer: string;
  audience: string;
  emails: string[];
  roleMap?: Record<string, string>;
}) {
  guard = createAccessGuard(config);
}

export const requireAccess: RequestHandler = (req, res, next) => {
  if (!guard) {
    try {
      guard = createAccessGuard({
        issuer: process.env.CF_ACCESS_TEAM_DOMAIN ?? "",
        audience: process.env.CF_ACCESS_AUDIENCE ?? "",
        emails: (process.env.ADMIN_EMAILS ?? "").split(",").filter(Boolean),
        roleMap: parseRoleMap(process.env.ADMIN_ROLE_MAP),
      });
    } catch {
      return next(
        new ApiError(
          503,
          "Admin access has not been configured.",
          "AUTH_NOT_CONFIGURED",
        ),
      );
    }
  }
  return guard(req, res, next);
};

export function requirePermission(permission: StaffPermission): RequestHandler {
  return (_req, res, next) => {
    const permissions = res.locals.permissions as StaffPermission[] | undefined;
    if (!permissions?.includes(permission))
      return next(
        new ApiError(
          403,
          "This account does not have permission for this action.",
          "ACCESS_DENIED",
        ),
      );
    next();
  };
}

export function requirePermissionForMethod(
  readPermission: StaffPermission,
  writePermission: StaffPermission,
): RequestHandler {
  return (req, res, next) =>
    requirePermission(
      ["GET", "HEAD", "OPTIONS"].includes(req.method)
        ? readPermission
        : writePermission,
    )(req, res, next);
}
