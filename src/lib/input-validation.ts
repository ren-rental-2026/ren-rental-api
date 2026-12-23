/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { z } from "zod";

// Check a normalized copy only. Legitimate Unicode and punctuation remain intact.
export function isPlainText(value: string) {
  const candidate = value
    .normalize("NFKC")
    .replace(/%25/gi, "%")
    .replace(/%3c|&lt;|&#0*60;?|&#x0*3c;?/gi, "<")
    .replace(/%3e|&gt;|&#0*62;?|&#x0*3e;?/gi, ">");
  return (
    // eslint-disable-next-line no-control-regex -- Explicitly reject unsafe control characters.
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value) &&
    !/<\s*(?:\/?\s*[a-z][\w:-]*(?=[\s/>]|$)|[!?])/i.test(candidate)
  );
}

export const plainText = () =>
  z
    .string()
    .refine(
      isPlainText,
      "HTML tags and unsafe control characters are not allowed.",
    );

export const registrationText = () =>
  plainText()
    .trim()
    .regex(/^[a-z0-9 -]+$/i, "Enter a valid vehicle registration number.")
    .min(4)
    .max(20);

export const optionalContactPhone = plainText()
  .trim()
  .max(24)
  .regex(
    /^(?:|(?:\+91[ -]?)?[6-9]\d{9})$/,
    "Enter a valid Indian mobile number.",
  );

export const optionalEmail = z.union([z.email().max(254), z.literal("")]);

export const depositText = z
  .string()
  .trim()
  .regex(/^(?:|\d{1,10})$/, "Enter a valid whole rupee amount.")
  .refine((value) => Number(value) <= 2_000_000_000, "Deposit is too large.");

export const prefixText = plainText()
  .trim()
  .max(40)
  .regex(/^[\p{L}\p{N}_-]*$/u, "Use letters, digits, hyphens or underscores.");

export const gstinText = plainText()
  .trim()
  .regex(
    /^(?:|[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])$/i,
    "Enter a valid GSTIN.",
  );

export const queryInteger = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));
