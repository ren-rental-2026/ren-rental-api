/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
type HandlerOptions = { port: number };
type WorkerTestState = { handlerOptions: HandlerOptions[] };
const stateKey = Symbol.for("ren-rental-api.test.cloudflare-node");
const globalState = globalThis as typeof globalThis & {
  [key: symbol]: WorkerTestState | undefined;
};
const state = (globalState[stateKey] ??= { handlerOptions: [] });
export const handlerOptions = state.handlerOptions;

export function resetCloudflareNodeMock() {
  state.handlerOptions.length = 0;
}

export function httpServerHandler(options: HandlerOptions) {
  state.handlerOptions.push(options);
  return { fetch: async () => new Response("mock HTTP response") };
}
