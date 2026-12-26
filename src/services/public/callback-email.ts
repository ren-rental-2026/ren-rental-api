/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import contact from "../../content/home-content/contact.json" with { type: "json" };
import hero from "../../content/home-content/hero.json" with { type: "json" };

export type CallbackEmailConfig = {
  serviceId?: string;
  templateId?: string;
  publicKey?: string;
  privateKey?: string;
};

export type CallbackEmailInput = {
  name: string;
  email: string;
  mobile: string;
  travelDate: Date;
  inquiryId: string;
};

function indiaDate(value: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

export async function sendCallbackEmail(
  input: CallbackEmailInput,
  config: CallbackEmailConfig,
) {
  if (!config.serviceId || !config.templateId || !config.publicKey)
    return "REJECTED" as const;

  const messageCopy = contact.contact.callbackMessage;
  const preferredTravelDate = indiaDate(input.travelDate);
  const message = [
    messageCopy.introduction.replaceAll("{vehicleName}", hero.hero.vehicleName),
    `${messageCopy.travelDatePrefix} ${preferredTravelDate}`,
    `${messageCopy.mobilePrefix} ${input.mobile}`,
    input.name && `${messageCopy.namePrefix} ${input.name}`,
    input.email && `${messageCopy.emailPrefix} ${input.email}`,
  ]
    .filter(Boolean)
    .join("\n");

  const response = await fetch("https://api.emailjs.com/api/v1.0/email/send", {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      service_id: config.serviceId,
      template_id: config.templateId,
      user_id: config.publicKey,
      ...(config.privateKey ? { accessToken: config.privateKey } : {}),
      template_params: {
        inquiry_reference: input.inquiryId,
        vehicle_name: hero.hero.vehicleName,
        preferred_travel_date: preferredTravelDate,
        customer_mobile: input.mobile,
        customer_name: input.name || messageCopy.missingValue,
        customer_email: input.email || messageCopy.missingValue,
        message,
      },
    }),
    signal: AbortSignal.timeout(5_000),
  });
  if (response.ok) return "SENT" as const;
  if (response.status === 429) {
    const header = response.headers.get("Retry-After");
    const retryAfterMs =
      header && /^\d+$/.test(header)
        ? Number(header) * 1000
        : header
          ? Date.parse(header) - Date.now()
          : 250;
    return {
      status: "THROTTLED" as const,
      retryAfterMs: Number.isFinite(retryAfterMs)
        ? Math.max(250, retryAfterMs)
        : Infinity,
    };
  }
  return "UNKNOWN" as const;
}
