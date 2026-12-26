import { beforeEach, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
const db = vi.hoisted(() => ({ $executeRaw: vi.fn() }));
vi.mock("../src/lib/prisma.js", () => ({ prisma: db }));
import { adminActivityRecorder } from "../src/middleware/admin-activity.js";

beforeEach(() => {
  vi.resetAllMocks();
  db.$executeRaw.mockResolvedValue(1);
});

async function invoke(
  path: string,
  method: string,
  body: unknown = {},
  data: unknown = {},
  status = 200,
  actor: string | null = "staff",
) {
  let finish!: () => void;
  const sent = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const res = {
    statusCode: status,
    locals: { actorId: actor, requestId: "request" },
    json: vi.fn(() => {
      finish();
      return res;
    }),
    end: vi.fn(() => {
      finish();
      return res;
    }),
  };
  const next = vi.fn();
  await adminActivityRecorder(
    { originalUrl: "/api/v1/" + path, method, body } as Request,
    res as unknown as Response,
    next as NextFunction,
  );
  expect(next).toHaveBeenCalledOnce();
  if (status === 204) res.end();
  else res.json({ data });
  await sent;
  return res;
}

it.each([
  ["vehicles", "POST", "created"],
  ["vehicles/id", "PATCH", "updated"],
  ["vehicles/id", "DELETE", "archived"],
  ["customers", "POST", "created"],
  ["customers/id", "PATCH", "updated"],
  ["settings", "PATCH", "updated"],
])("records %s %s", async (path, method, action) => {
  await invoke(
    path,
    method,
    { settings: { themes: {}, "bad-key": true } },
    { id: "id", reference: "REF" },
  );
  const call = db.$executeRaw.mock.calls[0]!;
  expect(call).toContain(action);
  expect(call).toContain("staff");
  expect(String(call[0])).toContain("false");
  expect(JSON.parse(call.at(-1))).toEqual(
    action === "updated" ? { changedFields: ["themes"] } : {},
  );
});

it("skips transactional financial events, reads and unsuccessful writes", async () => {
  for (const path of [
    "reservations",
    "invoices",
    "finance/transactions",
    "pending-money",
    "unknown",
  ])
    await invoke(path, "POST");
  await invoke("vehicles", "GET");
  await invoke("vehicles", "POST", {}, {}, 400);
  await invoke("vehicles", "POST", {}, {}, 200, null);
  expect(db.$executeRaw).not.toHaveBeenCalled();
});

it("records empty responses and safely logs write failures", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  db.$executeRaw.mockRejectedValueOnce(new Error("failure"));
  await invoke("vehicles/id", "DELETE", {}, {}, 204);
  expect(db.$executeRaw).toHaveBeenCalledOnce();
  expect(log).toHaveBeenCalledOnce();
  log.mockRestore();
});
it("does not record a second JSON send while the first is pending", async () => {
  const json = vi.fn();
  const res = {
    statusCode: 200,
    locals: { actorId: "staff", requestId: "request" },
    json,
    end: vi.fn(),
  };
  const next = vi.fn();
  await adminActivityRecorder(
    { originalUrl: "/api/v1/vehicles", method: "POST", body: {} } as Request,
    res as unknown as Response,
    next as NextFunction,
  );
  const first = { data: { id: "first" } };
  const second = { data: { id: "second" } };
  res.json(first);
  res.json(second);
  expect(json).toHaveBeenCalledWith(second);
  expect(db.$executeRaw).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(json).toHaveBeenCalledWith(first));
});
