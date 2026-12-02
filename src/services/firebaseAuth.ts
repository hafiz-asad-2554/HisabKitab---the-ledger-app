import { getAuth, signInWithCredential, signOut, GoogleAuthProvider } from '@react-native-firebase/auth';
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { Platform } from 'react-native';

/**
 * Native Google Sign-In + Firebase Auth.
 *
 * This was previously dead code (never imported) and it called
 * hasPlayServices() unconditionally, which fails on iOS where Play
 * Services do not exist. It now shares the same configuration as
 * useGoogleSignIn: Web client ID, drive.file scope (so the same login
 * can also back Drive sync), and a Play Services check on Android only.
 *
 * This helper is optional – Drive sync does not need Firebase Auth.
 * It exists for callers that want a Firebase user in addition to a
 * Drive token. Errors are thrown, not Alerted, so the caller can show
 * them in its own UI.
 */
const DRIVE_SCOPES = [
  'openid',
  'profile',
  'email',
  'https://www.googleapis.com/auth/drive.file',
];

export const configureGoogleSignIn = (webClientId: string) => {
  GoogleSignin.configure({
    webClientId,
    offlineAccess: true,
    scopes: DRIVE_SCOPES,
  });
};

/** Drive access token for the currently signed-in native Google account. */
export const getNativeDriveToken = async (): Promise<string | null> => {
  try {
    const tokens = await GoogleSignin.getTokens();
    return (tokens as { accessToken?: string }).accessToken ?? null;
  } catch {
    return null;
  }
};

export const signInWithGoogle = async (webClientId?: string) => {
  if (webClientId) {
    configureGoogleSignIn(webClientId);
  }
  // Play Services exist on Android only – never call this on iOS.
  if (Platform.OS === 'android') {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  }
  const response = await GoogleSignin.signIn();
  const idToken =
    (response as { data?: { idToken?: string } }).data?.idToken ??
    (response as unknown as { idToken?: string }).idToken;
  if (!idToken) {
    throw new Error('Google Sign-In failed: No ID token returned.');
  }
  const googleCredential = GoogleAuthProvider.credential(idToken);
  const authInstance = getAuth();
  const userCredential = await signInWithCredential(authInstance, googleCredential);
  return userCredential.user;
};

export const signOutUser = async () => {
  try {
    await GoogleSignin.revokeAccess();
  } catch {
    try {
      await GoogleSignin.signOut();
    } catch {
      // Already signed out.
    }
  }
  const authInstance = getAuth();
  await signOut(authInstance);
};
