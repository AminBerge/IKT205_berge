import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, initializeAuth, type Auth } from "firebase/auth";
// @firebase/auth's package.json lists a top-level "types" export that
// shadows its "react-native" condition for *type* resolution only (Metro
// still resolves the real RN build correctly at runtime, confirmed by
// bundling this file), so tsc can't see this export even with
// customConditions set. The function exists and works at runtime.
// @ts-expect-error - see above; no RN-specific typings available here
import { getReactNativePersistence } from "@firebase/auth";
import { getFirestore, type FirestoreError } from "firebase/firestore";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

// Web uses the default browser persistence; native needs to be told to use
// AsyncStorage explicitly. Metro's Fast Refresh can re-run this module
// without a full reload, so fall back to getAuth() if initializeAuth() has
// already run once.
let auth: Auth;
try {
  auth =
    Platform.OS === "web"
      ? getAuth(app)
      : initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) });
} catch {
  auth = getAuth(app);
}

export { auth };
export const db = getFirestore(app);

// Pass as the error callback to onSnapshot(). A listener that's still
// attached to a screen the user just navigated away from (e.g. the
// dashboard, right as they sign out) gets exactly one permission-denied
// once the server invalidates the old session - that's an expected race,
// not a bug, so it's swallowed here instead of logging as an uncaught
// error. Anything else is still surfaced, since that could be real.
export function ignoreExpiredListenerErrors(err: FirestoreError) {
  if (err.code !== "permission-denied") {
    console.warn("Firestore listener error", err);
  }
}
