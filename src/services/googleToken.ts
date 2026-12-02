import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { GoogleSignin } from '@react-native-google-signin/google-signin';

/**
 * Silent token refresh (native Android / iOS only).
 *
 * Google access tokens live about 1 hour. Before this helper, an expired
 * token meant "sign in again" on every launch / sync after an hour.
 * With native Google Sign-In the SDK keeps a refresh token on the device,
 * so `signInSilently()` + `getTokens()` can mint a fresh access token
 * with no user interaction, as long as the user has not revoked access
 * or signed out. Returns null when there is nothing to refresh
 * (web, Expo Go, never signed in, revoked) — callers must then fall
 * back to asking the user to sign in again, not loop forever.
 */
const GOOGLE_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID ||
  Constants.expoConfig?.extra?.googleClientId ||
  '836368558078-07em0u27t9ijf9u29c9i0lt1ptiick5u.apps.googleusercontent.com';

const DRIVE_SCOPES = [
  'openid',
  'profile',
  'email',
  'https://www.googleapis.com/auth/drive.file',
];

export async function refreshNativeToken(): Promise<string | null> {
  try {
    if (Platform.OS !== 'android' && Platform.OS !== 'ios') return null;
    if (Constants.appOwnership === 'expo') return null;
    GoogleSignin.configure({
      webClientId: GOOGLE_CLIENT_ID,
      offlineAccess: true,
      scopes: DRIVE_SCOPES,
    });
    if (!GoogleSignin.hasPreviousSignIn()) return null;
    const result = await GoogleSignin.signInSilently();
    if (result.type !== 'success') return null;
    const tokens = await GoogleSignin.getTokens();
    const token = (tokens as { accessToken?: string }).accessToken;
    return token ?? null;
  } catch {
    return null;
  }
}
