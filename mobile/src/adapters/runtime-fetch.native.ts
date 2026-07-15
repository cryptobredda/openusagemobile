import { fetch as expoFetch } from 'expo/fetch';

/** Expo's native fetch exposes a real ReadableStream, allowing hard response-byte limits. */
export const runtimeFetch = expoFetch;
