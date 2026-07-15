import AsyncStorage from '@react-native-async-storage/async-storage';
import { normalizeLimitsEnvelope, type LimitsEnvelope } from '../model/limits';

const CACHE_KEY = 'pulsequota.limits-cache.v1';
let cacheMutationRevision = 0;
let cacheMutationQueue: Promise<void> = Promise.resolve();

interface CacheDocument {
  version: 2;
  sourceFingerprint: string;
  envelope: unknown;
}

export async function loadCachedEnvelope(sourceFingerprint: string, now = new Date()): Promise<LimitsEnvelope | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const document = JSON.parse(raw) as CacheDocument;
    if (document.version !== 2 || document.sourceFingerprint !== sourceFingerprint) return null;
    return normalizeLimitsEnvelope(document.envelope, now);
  } catch {
    return null;
  }
}

export async function saveCachedEnvelope(envelope: LimitsEnvelope, sourceFingerprint: string): Promise<void> {
  const document: CacheDocument = { version: 2, sourceFingerprint, envelope };
  const revision = ++cacheMutationRevision;
  const serialized = JSON.stringify(document);
  const mutation = cacheMutationQueue
    .catch(() => undefined)
    .then(async () => {
      // A newer save/clear supersedes queued work. In-flight work remains ordered by the queue.
      if (revision !== cacheMutationRevision) return;
      await AsyncStorage.setItem(CACHE_KEY, serialized);
    });
  cacheMutationQueue = mutation;
  await mutation;
}

export async function clearUsageCache(): Promise<void> {
  cacheMutationRevision += 1;
  const mutation = cacheMutationQueue
    .catch(() => undefined)
    .then(async () => {
      await AsyncStorage.removeItem(CACHE_KEY);
    });
  cacheMutationQueue = mutation;
  await mutation;
}
