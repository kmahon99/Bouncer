import { loadBackendConfig } from './backendConfig.mjs';

const hostedUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const hostedKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const useLocalDemo = __DEV__ && !hostedUrl && !hostedKey;

export function getAppBackend(localApiUrl: string) {
  return loadBackendConfig({ hostedUrl, hostedKey, localApiUrl, allowLocal: useLocalDemo });
}
