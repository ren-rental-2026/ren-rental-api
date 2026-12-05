/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
export function indiaMonthRange(year?: number, month?: number) {
  if (year === undefined || month === undefined) return undefined;
  const offsetMs = 330 * 60_000;
  return {
    gte: new Date(Date.UTC(year, month - 1, 1) - offsetMs),
    lt: new Date(Date.UTC(year, month, 1) - offsetMs),
  };
}
