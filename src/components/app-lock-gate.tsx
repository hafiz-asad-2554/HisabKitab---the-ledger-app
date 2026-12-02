import React, { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { useAppStore } from '../store';

/**
 * Whether device authentication can actually gate the app on this device.
 * Call this BEFORE turning the toggle on – the old code let the user
 * enable "App lock" on a device with no biometric/PIN enrolled and then
 * silently returned unlocked, so the setting claimed protection it did
 * not provide.
 */
export async function canEnableAppLock(): Promise<boolean> {
  try {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const isEnrolled = await LocalAuthentication.isEnrolledAsync();
    return hasHardware && isEnrolled;
  } catch {
    return false;
  }
}

/** Toggle handler shared by More and Profile: refuses to enable a dead lock. */
export async function trySetAppLock(enabled: boolean, set: (v: boolean) => void): Promise<void> {
  if (!enabled) {
    set(false);
    return;
  }
  const ok = await canEnableAppLock();
  if (!ok) {
    Alert.alert(
      'App lock unavailable',
      'This device has no biometric or device passcode enrolled, so device authentication cannot lock the app. Set up a device PIN / fingerprint / face unlock first, then try again. App lock was left off.'
    );
    set(false);
    return;
  }
  set(true);
}

export function AppLockGate({ children }: { children: React.ReactNode }) {
  const enabled = useAppStore(s => s.biometricLockEnabled);
  const setBiometricLock = useAppStore(s => s.setBiometricLock);
  // Start locked when the lock is enabled, so ledger content never
  // flashes on screen before the first authentication prompt.
  const [locked, setLocked] = useState(enabled);
  const [unsupported, setUnsupported] = useState(false);

  const unlock = useCallback(async () => {
    if (!enabled) {
      setLocked(false);
      setUnsupported(false);
      return;
    }
    const ready = await canEnableAppLock();
    if (!ready) {
      // Never silently show the ledger. Show an explanation and a way out.
      setUnsupported(true);
      setLocked(true);
      return;
    }
    setUnsupported(false);
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Unlock HisabKitab',
      fallbackLabel: 'Use device passcode',
    });
    setLocked(!result.success);
  }, [enabled]);

  useEffect(() => {
    void unlock();
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active' && enabled) setLocked(true);
      if (state === 'active') void unlock();
    });
    return () => sub.remove();
  }, [enabled, unlock]);

  if (!locked) return <>{children}</>;

  return (
    <View style={styles.page}>
      <Text style={styles.title}>HisabKitab is locked</Text>
      {unsupported ? (
        <>
          <Text style={styles.copy}>
            App lock is on, but this device has no biometric or device passcode enrolled, so it cannot be unlocked this way.
          </Text>
          <TouchableOpacity
            style={styles.button}
            onPress={() => {
              setBiometricLock(false);
              setLocked(false);
            }}
          >
            <Text style={styles.buttonText}>Turn off app lock to continue</Text>
          </TouchableOpacity>
          <Text style={styles.copy}>
            Note: app lock is a screen gate only – it does not encrypt the locally stored ledger files.
          </Text>
        </>
      ) : (
        <>
          <Text style={styles.copy}>Authenticate with your device to view private ledger data.</Text>
          <TouchableOpacity style={styles.button} onPress={() => void unlock()}>
            <Text style={styles.buttonText}>Unlock</Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#0F172A', justifyContent: 'center', alignItems: 'center', padding: 28 },
  title: { color: '#F8FAFC', fontWeight: '800', fontSize: 24, textAlign: 'center' },
  copy: { color: '#94A3B8', textAlign: 'center', marginTop: 10, lineHeight: 20 },
  button: { backgroundColor: '#10B981', paddingHorizontal: 28, paddingVertical: 14, borderRadius: 10, marginTop: 24 },
  buttonText: { color: '#fff', fontWeight: '800', textAlign: 'center' },
});
