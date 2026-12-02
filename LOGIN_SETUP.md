# HisabKitab – Login setup (read this before testing sign-in)

Sign-in now has ONE canonical path in the app: native Google Sign-In
(`src/hooks/useGoogleSignIn.ts`) on standalone Android and iOS builds.
Web uses expo-auth-session as a fallback only. If sign-in still fails
after a fresh build, the cause is almost always a Google Cloud /
Firebase console setting below – the app code cannot register those
settings for you.

## 1. Android (standalone / EAS APK)

1. Build once, then get the signing SHA-1 that actually signed the app:
   ```bash
   eas credentials
   ```
   Copy the SHA-1 fingerprint shown for the Android keystore.
2. Google Cloud Console → APIs & Services → Credentials → your **Android**
   OAuth client for `com.hisabkitab.app` → add that SHA-1.
   - The debug SHA-1 from `./gradlew signingReport` is NOT the same as
     the EAS release SHA-1. If login works in a debug build but not in
     the EAS APK, this is the mismatch.
3. Firebase Console → Project Settings → Android app
   (`com.hisabkitab.app`) → the same SHA-1 must be listed there.
4. Firebase Console → Authentication → Sign-in method → Google must be
   enabled (only needed if you also use Firebase Auth; Drive sync itself
   uses the Google token directly).

## 2. iOS (standalone)

1. Firebase Console → Project Settings → Add an **iOS** app with bundle
   ID `com.hisabkitab.app` (if one does not already exist).
2. Download the regenerated `GoogleService-Info.plist` and replace the
   one in the project root. Do NOT reuse the old plist: the old one
   carried a Web client ID as `CLIENT_ID`, not an iOS client ID, and
   native iOS sign-in cannot work with a Web client ID.
3. The iOS OAuth client's reversed client ID
   (`com.googleusercontent.apps.<id>`) is added to the app automatically
   by the google-signin config plugin on prebuild. Re-run prebuild /
   a clean EAS build after replacing the plist.
4. Google Cloud Console → OAuth consent screen:
   - If publishing status is **Testing**, add every test account under
     Test users, as a plain email (e.g. `asadrao000@gmail.com`).
   - Scopes must include: `openid`, `profile`, `email`,
     `https://www.googleapis.com/auth/drive.file`.

## 3. Expo Go is NOT supported for Google sign-in

In Expo SDK 57 expo-auth-session no longer offers the old
`auth.expo.io` proxy, and Google Web clients reject the `exp://`
redirect Expo Go produces. Do not test sign-in in Expo Go – it will
fail with a redirect error no console setting can fix.

Use instead:
- `npx expo run:android` / `npx expo run:ios` (development build), or
- `eas build -p android --profile preview` / the iOS equivalent.

Do NOT add `hisabkitab://auth` to the Web client – Google Web
clients reject custom schemes, and that was the old standalone
`redirect_uri_mismatch` (400) failure. On web only, register the
exact https redirect the app logs.

## 4. What sign-in does now

- On launch, a stored token is validated with Google's tokeninfo
  endpoint before the Profile screen claims "connected". A token that
  is expired is first refreshed silently on native builds
  (`signInSilently()` + `getTokens()` in `src/services/googleToken.ts`);
  only if that refresh fails is the token cleared and the user asked
  to sign in again. Sync does the same refresh attempt before
  reporting an expired token.
- All money amounts are rounded to 2 decimal places (paisa) when they
  enter a store (`src/utils/money.ts`), so running balances can no
  longer drift by 0.1 + 0.2 style float error.
- Sign-out calls Google's revoke endpoint and the native
  `revokeAccess()`, then clears both SecureStore keys. Previously it
  only deleted local keys and left the Google grant alive.
- Drive sync needs a Drive token AND a Drive file ID. If you have no
  file yet, use Share → "Create a new backup file in Drive" instead of
  pasting an arbitrary file ID: files the app creates are always
  accessible with the `drive.file` scope, while a pasted ID for a file
  the app never opened fails with 403.

## 5. Quick diagnosis

| Symptom | Most likely cause |
|---|---|
| `redirect_uri_mismatch` / Error 400 in a standalone APK | Old build, or Web client used instead of native sign-in – rebuild from this code |
| Account picker shows, then sign-in silently fails (Android) | EAS SHA-1 not registered on the Android OAuth client |
| Sign-in fails on iOS only | Old `GoogleService-Info.plist` with a Web client ID – regenerate it (step 2) |
| "Google account connected" then sync says token expired | Token is over 1 hour old and silent refresh failed (revoked, or never signed in natively) – sign in again in Profile. On native builds the app now tries `signInSilently()` + `getTokens()` first, so an ordinary expired token refreshes without asking you to sign in again. |
| Share revoke says failed, grant still listed | Correct behaviour – Drive refused the delete, so access is still live and the entry was kept on purpose |
