/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
export class ApiError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public code = "REQUEST_FAILED",
  ) {
    super(message);
    this.name = "ApiError";
  }
}
export const notFoundHandler: RequestHandler = (_req, _res, next) =>
  next(new ApiError(404, "Route was not found.", "NOT_FOUND"));
export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (res.headersSent) return _next(error);
  const requestId = res.locals.requestId;
  if (error instanceof ZodError) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Request data is invalid.",
        requestId,
        details: error.issues.map(({ path, message, code }) => ({
          field: path.join("."),
          message:
            code === "unrecognized_keys"
              ? "Unexpected request property."
              : message,
        })),
      },
    });
    return;
  }
  const known: Record<string, [number, string, string]> = {
    P2002: [
      409,
      "DUPLICATE_RECORD",
      "A record with these unique details already exists.",
    ],
    P2003: [
      409,
      "INVALID_REFERENCE",
      "A referenced record is missing or still in use.",
    ],
    P2025: [
      404,
      "RECORD_NOT_FOUND",
      "The record no longer exists or was changed by another request.",
    ],
    P2034: [
      409,
      "CONCURRENT_WRITE",
      "Another request changed this record. Refresh and retry.",
    ],
    P1001: [503, "DATABASE_UNAVAILABLE", "The database is unavailable."],
    "entity.parse.failed": [
      400,
      "INVALID_JSON",
      "Request body must contain valid JSON.",
    ],
    "entity.too.large": [
      413,
      "PAYLOAD_TOO_LARGE",
      "Request body is too large.",
    ],
    "encoding.unsupported": [
      415,
      "UNSUPPORTED_ENCODING",
      "Request encoding is not supported.",
    ],
  };
  const mapped = Object.hasOwn(known, error?.code)
    ? known[error.code]
    : Object.hasOwn(known, error?.type)
      ? known[error.type]
      : undefined;
  const [status, code, message] =
    error instanceof ApiError
      ? [error.statusCode, error.code, error.message]
      : (mapped ??
        (error instanceof URIError
          ? ([400, "INVALID_URL", "Request URL is invalid."] as const)
          : undefined) ?? [
          500,
          "INTERNAL_SERVER_ERROR",
          "An unexpected server error occurred.",
        ]);
  if (status === 500) {
    console.error(
      JSON.stringify({
        event: "api_error",
        requestId,
        code: "INTERNAL_SERVER_ERROR",
        errorName: error instanceof Error ? "Error" : typeof error,
      }),
    );
  }
  res.status(status).json({ error: { code, message, requestId } });
};
