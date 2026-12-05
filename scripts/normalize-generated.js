/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { format } from "prettier";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { URL } from "node:url";
// Prisma emits trailing whitespace. Normalize generated output for git diff --check.
async function normalize(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = new URL(
      entry.name + (entry.isDirectory() ? "/" : ""),
      directory,
    );
    if (entry.isDirectory()) await normalize(path);
    else if (entry.name.endsWith(".ts")) {
      const text = await readFile(path, "utf8");
      await writeFile(path, await format(text, { parser: "typescript" }));
    }
  }
}
await normalize(new URL("../src/generated/prisma/", import.meta.url));
