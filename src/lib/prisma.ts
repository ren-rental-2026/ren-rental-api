import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

let client: PrismaClient | undefined;
function getClient(): PrismaClient {
  if (client) return client;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString)
    throw new Error("DATABASE_URL is required for database-backed API routes.");
  client = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  return client;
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
