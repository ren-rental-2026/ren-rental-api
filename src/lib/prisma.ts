/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestHandler } from "express";
import { PrismaClient } from "../generated/prisma/client.js";

let client: PrismaClient | undefined;
let configuredConnectionString: string | undefined;
const requestClientStorage = new AsyncLocalStorage<PrismaClient>();
const pendingDisconnects = new Set<Promise<void>>();

function createClient(connectionString: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString, max: 1 }),
  });
}

function getConnectionString(): string | undefined {
  return (
    configuredConnectionString ??
    process.env.DATABASE_URL_POOLED ??
    process.env.DATABASE_URL
  );
}

export function configureDatabase(connectionString: string) {
  if (client)
    throw new Error("Database configuration must be set before first use.");
  configuredConnectionString = connectionString;
}

function getClient(): PrismaClient {
  const requestClient = requestClientStorage.getStore();
  if (requestClient) return requestClient;
  if (client) return client;
  const connectionString = getConnectionString();
  if (!connectionString)
    throw new Error("DATABASE_URL is required for database-backed API routes.");
  client = createClient(connectionString);
  return client;
}

export async function withDatabaseClient<T>(
  connectionString: string,
  work: () => Promise<T>,
) {
  const requestClient = createClient(connectionString);
  try {
    return await requestClientStorage.run(requestClient, work);
  } finally {
    await requestClient.$disconnect();
  }
}

/** Give each Cloudflare request its own client/socket; Hyperdrive pools upstream. */
export const databaseRequestContext: RequestHandler = (_req, res, next) => {
  const connectionString = configuredConnectionString;
  if (!connectionString) {
    next();
    return;
  }

  const requestClient = createClient(connectionString);
  let disconnectScheduled = false;
  const disconnect = () => {
    if (disconnectScheduled) return;
    disconnectScheduled = true;
    const cleanup = requestClient.$disconnect().finally(() => {
      pendingDisconnects.delete(cleanup);
    });
    pendingDisconnects.add(cleanup);
  };

  res.once("finish", disconnect);
  res.once("close", disconnect);
  requestClientStorage.run(requestClient, next);
};

/** Wait for response-finish hooks to release request-scoped clients. */
export async function flushDatabaseDisconnects() {
  while (pendingDisconnects.size > 0)
    await Promise.allSettled([...pendingDisconnects]);
}

// Delay connection configuration until a database-backed route is called so
// health checks and bundled public content remain available before DB setup.
export const prisma = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const instance = getClient();
    const value = Reflect.get(instance, property, instance);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export async function disconnectDatabase() {
  await client?.$disconnect();
}
