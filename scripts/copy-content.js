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
