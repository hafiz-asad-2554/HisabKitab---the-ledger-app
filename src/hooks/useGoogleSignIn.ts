import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as WebBrowser from 'expo-web-browser';
import { makeRedirectUri, useAuthRequest, ResponseType } from 'expo-auth-session';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { GoogleSignin, statusCodes } from '@react-native-google-signin/google-signin';
import { useAppStore } from '../store';
import { secureCredentials } from '../services/secure-credentials';
import { refreshNativeToken } from '../services/googleToken';

// Ensure the auth session can be completed when the app is opened from a redirect.
WebBrowser.maybeCompleteAuthSession();

const discovery = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
  revocationEndpoint: 'https://oauth2.googleapis.com/revoke',
};

/**
 * Google Client ID – resolves from environment variable, app.json extra,
 * or falls back to the configured Firebase Web Client ID.
 * This is a public OAuth client identifier, not a secret.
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

/**
 * Why login failed before, and what changed
 * ─────────────────────────────────────────
 * The app had THREE competing sign-in paths and used the wrong one:
 *  1. Profile used expo-auth-session with a Web OAuth client and a custom
 *     scheme redirect (hisabkitab://auth). Google Web clients do NOT accept
 *     custom-scheme redirects – only https – so a standalone EAS / bare
 *     build got redirect_uri_mismatch (400) and could never finish login.
 *     That flow only works in Expo Go, via the old Expo proxy
 *     (https://auth.expo.io/...), which was removed in Expo SDK 57 —
 *     so it does not work in Expo Go either any more.
 *  2. services/firebaseAuth.ts used the native Google Sign-In library, but
 *     it was never imported anywhere, and it called hasPlayServices() even
 *     on iOS, where Play Services do not exist.
 *  3. android/.../LoginActivity.kt was a third, native Kotlin login screen
 *     that was never launched (MainActivity is the launcher).
 *
 * Canonical flow now:
 *  - Standalone Android / iOS: native Google Sign-In (the library already
 *    installed). It uses the Android OAuth client (SHA-1 registered in
 *    Google Cloud) on Android and the iOS OAuth client / GoogleService-
 *    Info.plist on iOS. No browser redirect, no redirect_uri_mismatch.
 *  - Web only: expo-auth-session, whose redirect is an https URL the
 *    Web client can accept.
 *  - Expo Go is NOT a supported sign-in environment: in Expo SDK 57
 *    expo-auth-session no longer offers the old auth.expo.io proxy, and
 *    Google Web clients reject the exp:// redirect Expo Go produces.
 *    Use a development build / EAS build for Google sign-in (see
 *    LOGIN_SETUP.md). The hook now says this plainly instead of
 *    opening a browser flow that is guaranteed to fail with 400.
 *  - Session is restored on mount: the stored Drive token is validated
 *    with tokeninfo before isSignedIn becomes true, instead of starting
 *    as "signed out" on every restart even though a token exists.
 *  - Sign-out really revokes: it calls Google's revoke endpoint AND the
 *    native signOut/revokeAccess, then clears both SecureStore keys.
 *    Previously it only deleted local keys and left the Google grant alive.
 *
 * Console steps the code cannot do for you are in LOGIN_SETUP.md:
 * Android SHA-1 (eas credentials) and iOS OAuth client + regenerated
 * GoogleService-Info.plist.
 */
export const useGoogleSignIn = () => {
  const updateProfile = useAppStore(state => state.updateProfile);
  const profile = useAppStore(state => state.profile);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const profileRef = useRef(profile);
  profileRef.current = profile;

  const isExpoGo = Constants.appOwnership === 'expo';
  const isNative = Platform.OS === 'android' || Platform.OS === 'ios';
  const isWeb = Platform.OS === 'web';

  // Web fallback only. In a standalone build this is never used
  // as the primary path, so its redirect cannot break native login.
  const redirectUri = makeRedirectUri({
    scheme: 'hisabkitab',
    path: 'auth',
  });

  const [webRequest, webResponse, promptWebAsync] = useAuthRequest(
    {
      clientId: GOOGLE_CLIENT_ID,
      redirectUri,
      scopes: DRIVE_SCOPES,
      responseType: ResponseType.Code,
      usePKCE: true,
    },
    discovery
  );

  const storeToken = useCallback(async (token: string) => {
    await Promise.all([
      SecureStore.setItemAsync('googleAccessToken', token),
      secureCredentials.setDriveToken(token),
    ]);
    setAccessToken(token);
  }, []);

  const fetchProfile = useCallback(
    async (token: string) => {
      try {
        const res = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const user = await res.json();
        const current = profileRef.current;
        updateProfile({
          name: user.name ?? current.name ?? '',
          email: user.email ?? current.email ?? '',
          avatarUri: user.picture ?? current.avatarUri ?? undefined,
        });
      } catch {
        // Profile enrichment is optional; a valid token is enough to sign in.
      }
    },
    [updateProfile]
  );

  // ── Restore a previous session ──────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token =
          (await secureCredentials.getDriveToken()) ??
          (await SecureStore.getItemAsync('googleAccessToken'));
        if (!token) return;
        const check = await fetch('https://www.googleapis.com/oauth2/v1/tokeninfo', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!check.ok) {
          // Token expired (they live ~1 hour). On native builds, try a
          // silent refresh before wiping the session and asking the
          // user to sign in again — see services/googleToken.ts.
          const fresh = await refreshNativeToken();
          if (fresh) {
            await storeToken(fresh);
            if (!cancelled) {
              setAccessToken(fresh);
              void fetchProfile(fresh);
            }
            return;
          }
          await SecureStore.deleteItemAsync('googleAccessToken');
          await secureCredentials.clearDriveToken();
          return;
        }
        if (!cancelled) {
          setAccessToken(token);
          void fetchProfile(token);
        }
      } catch {
        // Offline on launch: do not claim signed-in, do not wipe the token.
        // Sync will surface the connectivity error when it is attempted.
      } finally {
        if (!cancelled) setRestoring(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchProfile, storeToken]);

  // ── Native sign-in (standalone Android / iOS) ───────────────────────
  const signInNative = useCallback(async () => {
    GoogleSignin.configure({
      webClientId: GOOGLE_CLIENT_ID,
      offlineAccess: true,
      scopes: DRIVE_SCOPES,
    });
    if (Platform.OS === 'android') {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    }
    await GoogleSignin.signIn();
    const tokens = await GoogleSignin.getTokens();
    const token = (tokens as { accessToken?: string }).accessToken;
    if (!token) {
      throw new Error(
        'Google sign-in succeeded but returned no Drive access token. ' +
          'Check that the drive.file scope is granted for this account.'
      );
    }
    await storeToken(token);
    await fetchProfile(token);
  }, [fetchProfile, storeToken]);

  const signIn = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (isExpoGo) {
        throw new Error(
          'Google sign-in is not available in Expo Go. Build a development / EAS build and sign in there – Google rejects the redirect Expo Go produces.'
        );
      }
      if (isNative) {
        await signInNative();
      } else if (isWeb && promptWebAsync) {
        await promptWebAsync();
      } else {
        throw new Error('Sign-in is not available on this platform yet.');
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      const message = err instanceof Error ? err.message : 'Sign-in failed.';
      // A user closing the picker is not an error to shout about.
      if (code === statusCodes.SIGN_IN_CANCELLED || code === 'SIGN_IN_CANCELLED') {
        setError(null);
      } else if (code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        setError('Google Play Services are not available on this device. Update Play Services and try again.');
      } else {
        setError(message);
      }
    } finally {
      setLoading(false);
    }
  }, [isExpoGo, isNative, isWeb, promptWebAsync, signInNative]);

  // ── Web response (code + PKCE exchange) ────────────────────────────
  useEffect(() => {
    if (!webResponse || !isWeb) return;
    if (webResponse.type === 'error') {
      const errCode = webResponse.error?.code ?? 'unknown';
      const errMsg = webResponse.error?.message ?? 'Authentication failed';
      console.error('[HisabKitab OAuth] Error:', JSON.stringify(webResponse.error));
      console.error('[HisabKitab OAuth] Redirect URI used:', redirectUri);
      setError(
        `OAuth Error (${errCode}): ${errMsg}. On web, add ${redirectUri} to the Web client's authorised redirect URIs; ` +
          `in a standalone build use native sign-in instead (see LOGIN_SETUP.md).`
      );
      setLoading(false);
      return;
    }
    if (webResponse.type === 'dismiss') {
      setLoading(false);
      return;
    }
    if (webResponse.type !== 'success') return;
    const authCode = webResponse.params?.code ?? null;
    const directToken = webResponse.authentication?.accessToken ?? null;
    if (directToken) {
      setLoading(true);
      void storeToken(directToken)
        .then(() => fetchProfile(directToken))
        .finally(() => setLoading(false));
      return;
    }
    if (!authCode || !webRequest?.codeVerifier) {
      setLoading(false);
      return;
    }
    setLoading(true);
    fetch(discovery.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: [
        `client_id=${encodeURIComponent(GOOGLE_CLIENT_ID)}`,
        `redirect_uri=${encodeURIComponent(redirectUri)}`,
        `code=${encodeURIComponent(authCode)}`,
        `code_verifier=${encodeURIComponent(webRequest.codeVerifier)}`,
        'grant_type=authorization_code',
      ].join('&'),
    })
      .then(r => r.json())
      .then(async data => {
        if (data.error) throw new Error(`Token exchange: ${data.error_description ?? data.error}`);
        if (!data.access_token) throw new Error('Token exchange returned no access token.');
        await storeToken(data.access_token);
        await fetchProfile(data.access_token);
      })
      .catch(err => {
        console.error('[HisabKitab OAuth] Token exchange failed:', err);
        setError(err instanceof Error ? err.message : 'Token exchange failed');
      })
      .finally(() => setLoading(false));
  }, [webResponse, isWeb, redirectUri, webRequest, storeToken, fetchProfile]);

  const signOut = useCallback(async () => {
    const token = accessToken;
    setAccessToken(null);
    setError(null);
    // Revoke at Google first, so "sign out" is not just local cleanup.
    if (token) {
      try {
        await fetch(discovery.revocationEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `token=${encodeURIComponent(token)}`,
        });
      } catch {
        // Revocation is best-effort; local keys are still cleared below.
      }
    }
    if (isNative && !isExpoGo) {
      try {
        await GoogleSignin.revokeAccess();
      } catch {
        try {
          await GoogleSignin.signOut();
        } catch {
          // Already signed out natively; nothing more to do.
        }
      }
    }
    await SecureStore.deleteItemAsync('googleAccessToken');
    await secureCredentials.clearDriveToken();
  }, [accessToken, isExpoGo, isNative]);

  const isSignedIn = Boolean(accessToken);

  return {
    // promptAsync is kept so Profile (and any other caller) does not change.
    promptAsync: signIn,
    signIn,
    loading: loading || restoring,
    request: webRequest,
    error,
    signOut,
    isSignedIn,
    accessToken,
  };
};
