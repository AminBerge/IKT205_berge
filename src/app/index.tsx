import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { collection, limit, onSnapshot, query, where } from "firebase/firestore";
import { auth, db, ignoreExpiredListenerErrors } from "../lib/firebase";
import LinkDevice from "../components/link-device";
import Dashboard from "../components/dashboard";

export default function Index() {
  const [loading, setLoading] = useState(true);
  const [deviceId, setDeviceId] = useState<string | null>(null);

  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      return;
    }

    const q = query(collection(db, "devices"), where("ownerUid", "==", uid), limit(1));
    return onSnapshot(
      q,
      (snap) => {
        if (snap.metadata.hasPendingWrites) {
          // This result includes a local write that hasn't been confirmed by
          // the server yet - e.g. LinkDevice just claimed a device that
          // turns out to already belong to someone else. Firestore applies
          // writes optimistically before the security rules are evaluated
          // server-side, so switching to the dashboard on this snapshot
          // would show it prematurely, then bounce back once the write is
          // rejected and rolled back. Wait for the server-confirmed result
          // instead.
          return;
        }
        setDeviceId(snap.empty ? null : snap.docs[0].id);
        setLoading(false);
      },
      ignoreExpiredListenerErrors
    );
  }, []);

  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator />
      </View>
    );
  }

  return deviceId ? <Dashboard deviceId={deviceId} /> : <LinkDevice />;
}
