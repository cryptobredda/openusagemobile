import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export type SecretName = 'openrouter.apiKey' | 'zai.apiKey' | 'bridge.accessToken';

const PREFIX = 'pulsequota.secret.';
const webSessionVault = new Map<SecretName, string>();

export class SecretStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretStorageError';
  }
}

async function requireNativeSecretStorage(): Promise<void> {
  try {
    if (await SecureStore.isAvailableAsync()) return;
  } catch {
    // Normalize platform-specific storage errors so neither internal details nor credentials reach UI.
  }
  throw new SecretStorageError('Encrypted credential storage is unavailable on this device.');
}

/**
 * Native secrets are encrypted by Expo SecureStore. Web secrets deliberately live only in memory:
 * a browser refresh clears them, avoiding localStorage/IndexedDB credential persistence.
 */
export async function getSecret(name: SecretName): Promise<string | null> {
  if (Platform.OS === 'web') return webSessionVault.get(name) ?? null;
  await requireNativeSecretStorage();
  try {
    return await SecureStore.getItemAsync(`${PREFIX}${name}`);
  } catch {
    throw new SecretStorageError('Could not read encrypted credentials from device storage.');
  }
}

export async function setSecret(name: SecretName, value: string): Promise<void> {
  const trimmed = value.trim();
  if (!trimmed) return deleteSecret(name);
  if (Platform.OS === 'web') {
    webSessionVault.set(name, trimmed);
    return;
  }
  await requireNativeSecretStorage();
  try {
    await SecureStore.setItemAsync(`${PREFIX}${name}`, trimmed, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  } catch {
    throw new SecretStorageError('Could not save this credential in encrypted device storage.');
  }
}

export async function deleteSecret(name: SecretName): Promise<void> {
  if (Platform.OS === 'web') {
    webSessionVault.delete(name);
    return;
  }
  await requireNativeSecretStorage();
  try {
    await SecureStore.deleteItemAsync(`${PREFIX}${name}`);
  } catch {
    throw new SecretStorageError('Could not remove this credential from encrypted device storage.');
  }
}

export async function hasSecret(name: SecretName): Promise<boolean> {
  return Boolean(await getSecret(name));
}

export async function clearAllSecrets(): Promise<void> {
  const removals = await Promise.allSettled([
    deleteSecret('openrouter.apiKey'),
    deleteSecret('zai.apiKey'),
    deleteSecret('bridge.accessToken'),
  ]);
  if (removals.some((result) => result.status === 'rejected')) {
    throw new SecretStorageError('Could not remove every credential from encrypted device storage.');
  }
}

export const secretsPersistForSessionOnly = Platform.OS === 'web';
