/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import console from "node:console";
const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  mkdir: vi.fn(),
  cp: vi.fn(),
  readdir: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  format: vi.fn(),
}));
vi.mock("node:child_process", () => ({ spawnSync: mocks.spawn }));
vi.mock("node:fs/promises", () => ({
  mkdir: mocks.mkdir,
  cp: mocks.cp,
  readdir: mocks.readdir,
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
}));
vi.mock("prettier", () => ({ format: mocks.format }));
let exitCode: typeof process.exitCode;
beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  exitCode = process.exitCode;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  process.exitCode = exitCode;
  vi.restoreAllMocks();
});
it.each([
  [0, 0, 0],
  [0, 1, 0],
  [1, 0, 1],
  [null, 0, 1],
])(
  "reports audit %s and outdated %s with exit %s",
  async (audit, outdated, expected) => {
    mocks.spawn
      .mockReturnValueOnce({ status: audit })
      .mockReturnValueOnce({ status: outdated });
    await import("../scripts/check-dependencies.js");
    expect(process.exitCode).toBe(expected);
    expect(mocks.spawn).toHaveBeenCalledTimes(2);
  },
);
it.each(["audit", "outdated"])(
  "handles spawn failure for %s",
  async (command) => {
    mocks.spawn
      .mockReturnValueOnce(
        command === "audit"
          ? { error: new Error("spawn failed") }
          : { status: 0 },
      )
      .mockReturnValueOnce(
        command === "outdated"
          ? { error: new Error("spawn failed") }
          : { status: 0 },
      );
    await import("../scripts/check-dependencies.js");
    expect(process.exitCode).toBe(command === "audit" ? 1 : 0);
    expect(console.error).toHaveBeenCalled();
  },
);
it("copies content to the compiled application directory", async () => {
  await import("../scripts/publish-content-files.js");
  expect(String(mocks.mkdir.mock.calls[0][0])).toContain("dist/src/content/");
  expect(String(mocks.cp.mock.calls[0][0])).toContain("src/content/");
  expect(mocks.cp.mock.calls[0][2]).toEqual({ recursive: true });
});
it("formats generated TypeScript recursively without changing other files", async () => {
  mocks.readdir
    .mockResolvedValueOnce([
      { name: "nested", isDirectory: () => true },
      { name: "readme.txt", isDirectory: () => false },
      { name: "client.ts", isDirectory: () => false },
    ])
    .mockResolvedValueOnce([]);
  mocks.readFile.mockResolvedValue("source");
  mocks.format.mockResolvedValue("formatted");
  await import("../scripts/normalize-generated.js");
  expect(mocks.writeFile).toHaveBeenCalledTimes(1);
  expect(mocks.writeFile.mock.calls[0][1]).toBe("formatted");
  expect(mocks.format).toHaveBeenCalledWith("source", { parser: "typescript" });
});
