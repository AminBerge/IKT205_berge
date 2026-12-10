import Constants, { ExecutionEnvironment } from "expo-constants";
import { Platform } from "react-native";
import { arrayUnion, doc, setDoc } from "firebase/firestore";
import { db } from "./firebase";

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

// Requests notification permission, grabs this device's Expo push token, and
// saves it to the signed-in user's Firestore doc so Cloud Functions can
// deliver alerts (intrusion, door left open, temp/humidity) to it.
export async function registerForPushNotifications(uid: string) {
  if (isExpoGo) {
    // Expo Go doesn't support remote push notifications, and importing
    // expo-notifications at all crashes there (it eagerly touches the
    // ExpoApplication native module, which Expo Go doesn't bundle) - so the
    // import itself is deferred until we know we're not running in Expo Go,
    // rather than sitting at the top of this file.
    return;
  }

  const Notifications = await import("expo-notifications");

  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });

  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: "default",
      importance: Notifications.AndroidImportance.MAX,
    });
  }

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let status = existingStatus;
  if (status !== "granted") {
    ({ status } = await Notifications.requestPermissionsAsync());
  }
  if (status !== "granted") {
    return;
  }

  const projectId = Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) {
    // Expo's push service needs the project registered with EAS first.
    // Run `npx eas init` once, then this will start working.
    console.warn("No EAS projectId configured - skipping push token registration.");
    return;
  }

  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  await setDoc(doc(db, "users", uid), { pushTokens: arrayUnion(token) }, { merge: true });
}
