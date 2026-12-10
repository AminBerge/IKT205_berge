import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { doc, updateDoc } from "firebase/firestore";
import { signOut } from "firebase/auth";
import { auth, db } from "../lib/firebase";
import { colors } from "../constants/theme";

export default function LinkDevice() {
  const [deviceId, setDeviceId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function link() {
    const id = deviceId.trim();
    if (!id || !auth.currentUser) {
      return;
    }

    setError(null);
    setBusy(true);
    try {
      await updateDoc(doc(db, "devices", id), { ownerUid: auth.currentUser.uid });
      // The onSnapshot query in app/index.tsx picks up the new device
      // automatically once this succeeds.
    } catch {
      setError(
        "Couldn't link that device. Check the id is correct, the device has " +
          "sent at least one reading, and it isn't already claimed by another account."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.title}>Link your fridge</Text>
      <Text style={styles.subtitle}>
        Enter the device id from the firmware&apos;s CONFIG_FRIDGE_DEVICE_ID setting.
      </Text>
      <TextInput
        style={styles.input}
        placeholder="e.g. fridge-group17"
        placeholderTextColor={colors.textMuted}
        autoCapitalize="none"
        value={deviceId}
        onChangeText={setDeviceId}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable style={styles.button} onPress={link} disabled={busy}>
        <Text style={styles.buttonText}>Link device</Text>
      </Pressable>
      <Pressable onPress={() => signOut(auth)}>
        <Text style={styles.switchAccount}>Not you? Sign out</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    padding: 24,
    gap: 12,
    backgroundColor: colors.background,
  },
  title: { fontSize: 22, fontWeight: "700", textAlign: "center", color: colors.textPrimary },
  subtitle: { textAlign: "center", color: colors.textSecondary, marginBottom: 12 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
  },
  button: { backgroundColor: colors.accent, borderRadius: 10, padding: 14, alignItems: "center" },
  buttonText: { color: colors.accentText, fontSize: 16, fontWeight: "600" },
  error: { color: colors.danger, textAlign: "center" },
  switchAccount: { textAlign: "center", color: colors.accent, marginTop: 16 },
});
