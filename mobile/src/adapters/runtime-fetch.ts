/** Web and test default. Native Metro builds select runtime-fetch.native.ts instead. */
export const runtimeFetch = globalThis.fetch.bind(globalThis);
