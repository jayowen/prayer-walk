import React, { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import NetInfo from '@react-native-community/netinfo';
import {
  setBaseUrl,
  setAuthTokenGetter,
} from '@workspace/api-client-react';
import { churchConfig } from '@workspace/church-config';
import { getDeviceId } from '@/lib/device-id';
import { refreshAfterUpload } from '@/lib/refresh-after-upload';
import { useWalkStore } from '@/lib/state/walk-store';
import { startOutboxScheduler } from '@/lib/state/outbox-scheduler';
// Defines the background location task. TaskManager requires this at module
// top level, before any component mounts.
import { stopWalkLocationUpdatesIfIdle } from '@/lib/location/walk-location-task';

// Set up API client. The domain comes from api.domain in church.json unless
// EXPO_PUBLIC_DOMAIN is set (local dev, or a build pointed at another server).
// It may include a protocol (http://localhost:8080 for local dev); a bare
// domain is called over https.
const apiDomain = process.env.EXPO_PUBLIC_DOMAIN || churchConfig.api.domain;
setBaseUrl(apiDomain.startsWith('http') ? apiDomain : `https://${apiDomain}`);
setAuthTokenGetter(getDeviceId);

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

// iOS keeps a registered location task across launches. If the app starts
// with no walk recording (or an interrupted walk waiting to resume), stop it
// so location is never collected outside an active walk.
void stopWalkLocationUpdatesIfIdle().catch(() => {});

// One retry for queries: the default three, with backoff, kept a screen on a
// spinner for close to a minute when the server was unreachable.
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1 } },
});

// React Query's default focus detection listens for browser events. On native,
// treat returning to the foreground as focus so stale queries refetch.
if (Platform.OS !== 'web') {
  focusManager.setEventListener((handleFocus) => {
    const sub = AppState.addEventListener('change', (state) => {
      handleFocus(state === 'active');
    });
    return () => sub.remove();
  });
}

// A background upload changes history, stats and coverage; screens showing
// them would otherwise keep the pre-upload data until their next refetch.
// resetBackoff (network back, app foregrounded) retries walks that failed
// only because the phone was offline, instead of waiting out their backoff.
function flushOutboxAndRefresh(options?: { resetBackoff?: boolean }): Promise<void> {
  return useWalkStore
    .getState()
    .flushOutbox(options)
    .then((result) => {
      if (result.uploaded > 0) {
        refreshAfterUpload(queryClient);
      }
    })
    .catch(() => {});
}

function RootLayoutNav() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="walk" options={{ gestureEnabled: false }} />
      <Stack.Screen name="walk-prompts" options={{ presentation: 'modal' }} />
      <Stack.Screen name="walk-summary" options={{ gestureEnabled: false }} />
      <Stack.Screen name="register" options={{ gestureEnabled: false }} />
      <Stack.Screen name="onboarding" options={{ gestureEnabled: false }} />
      <Stack.Screen name="legal" options={{ presentation: 'modal' }} />
      <Stack.Screen name="guide" options={{ presentation: 'modal' }} />
      <Stack.Screen name="share-story" options={{ presentation: 'modal' }} />
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  // Wire up outbox retry: flush once the persisted queue has loaded, then on
  // a timer to the earliest retry while the app is open, on returning to the
  // foreground, and when the network comes back.
  useEffect(() => {
    const scheduledFlush = () => flushOutboxAndRefresh();
    let stopScheduler: (() => void) | null = startOutboxScheduler(scheduledFlush);
    const handleAppState = (nextState: string) => {
      if (nextState === 'active') {
        // Start the reset-backoff flush first; the scheduler's immediate
        // flush joins it, then the timer re-arms.
        stopScheduler?.();
        void flushOutboxAndRefresh({ resetBackoff: true });
        stopScheduler = startOutboxScheduler(scheduledFlush);
      } else if (nextState === 'background') {
        stopScheduler?.();
        stopScheduler = null;
      }
    };
    const subAppState = AppState.addEventListener('change', handleAppState);

    const unsubNetInfo = NetInfo.addEventListener((state) => {
      if (state.isConnected && state.isInternetReachable) {
        void flushOutboxAndRefresh({ resetBackoff: true });
      }
    });

    return () => {
      stopScheduler?.();
      subAppState.remove();
      unsubNetInfo();
    };
  }, []);

  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <GestureHandlerRootView style={{ flex: 1 }}>
            <KeyboardProvider>
              <RootLayoutNav />
            </KeyboardProvider>
          </GestureHandlerRootView>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
