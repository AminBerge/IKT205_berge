import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { collection, limit, onSnapshot, query, where } from "firebase/firestore";
import { auth, db } from "../lib/firebase";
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
    return onSnapshot(q, (snap) => {
      setDeviceId(snap.empty ? null : snap.docs[0].id);
      setLoading(false);
    });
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
