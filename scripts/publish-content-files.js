/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { URL } from "node:url";
import { cp, mkdir } from "node:fs/promises";
await mkdir(new URL("../dist/src/content/", import.meta.url), {
  recursive: true,
});
await cp(
  new URL("../src/content/", import.meta.url),
  new URL("../dist/src/content/", import.meta.url),
  { recursive: true },
);
