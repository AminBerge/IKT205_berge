import { useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  type Timestamp,
} from "firebase/firestore";
import { signOut } from "firebase/auth";
import { auth, db, ignoreExpiredListenerErrors } from "../lib/firebase";
import { colors } from "../constants/theme";

const ACTIVITY_PAGE_SIZE = 10;
const ACTIVITY_QUERY_LIMIT = 50;

type CurrentState = { door: "open" | "closed"; armed: boolean; ts: number } | undefined;
type Telemetry = { temp_c: number; hum_pct: number; ts: number };
type AlertDoc = { sensor: string; state: string; value_c?: number; value_pct?: number; ts: number };
type AlarmDoc = { event: string; ts: number };
type Activity = { id: string; ts: number; text: string };

function formatTs(ts: number) {
  return ts ? new Date(ts * 1000).toLocaleString() : "";
}

function doorLabel(state: CurrentState) {
  if (!state) {
    return "Unknown";
  }
  return state.door === "open" ? "Open" : "Closed";
}

function armedStatusLabel(state: CurrentState) {
  if (!state) {
    return "Unknown";
  }
  if (state.door === "open") {
    return state.armed ? "Intrusion" : "Disarmed";
  }
  return state.armed ? "Armed" : "Disarmed";
}

function doorBadgeStyle(state: CurrentState) {
  if (!state) {
    return undefined;
  }
  return state.door === "open" ? styles.statusBadgeDanger : styles.statusBadgeSuccess;
}

function armedBadgeStyle(label: string) {
  switch (label) {
    case "Armed":
      return styles.statusBadgeSuccess;
    case "Disarmed":
      return styles.statusBadgeWarning;
    case "Intrusion":
      return styles.statusBadgeDanger;
    default:
      return undefined;
  }
}

export default function Dashboard({ deviceId }: { deviceId: string }) {
  const [currentState, setCurrentState] = useState<CurrentState>();
  const [lastSeen, setLastSeen] = useState<Timestamp | null>(null);
  const [telemetry, setTelemetry] = useState<Telemetry | null>(null);
  const [alerts, setAlerts] = useState<(AlertDoc & { id: string })[]>([]);
  const [alarms, setAlarms] = useState<(AlarmDoc & { id: string })[]>([]);
  const [notificationsMuted, setNotificationsMuted] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);

  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      return;
    }
    return onSnapshot(
      doc(db, "users", uid),
      (snap) => {
        setNotificationsMuted(snap.data()?.notificationsMuted ?? false);
      },
      ignoreExpiredListenerErrors
    );
  }, []);

  function toggleNotificationsMuted(next: boolean) {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      return;
    }
    setNotificationsMuted(next);
    setDoc(doc(db, "users", uid), { notificationsMuted: next }, { merge: true });
  }

  useEffect(
    () =>
      onSnapshot(
        doc(db, "devices", deviceId),
        (snap) => {
          const data = snap.data();
          setCurrentState(data?.currentState);
          setLastSeen(data?.lastSeen ?? null);
        },
        ignoreExpiredListenerErrors
      ),
    [deviceId]
  );

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "devices", deviceId, "telemetry"), orderBy("ts", "desc"), limit(1)),
        (snap) => setTelemetry(snap.empty ? null : (snap.docs[0].data() as Telemetry)),
        ignoreExpiredListenerErrors
      ),
    [deviceId]
  );

  useEffect(
    () =>
      onSnapshot(
        query(
          collection(db, "devices", deviceId, "alerts"),
          orderBy("ts", "desc"),
          limit(ACTIVITY_QUERY_LIMIT)
        ),
        (snap) => setAlerts(snap.docs.map((d) => ({ id: d.id, ...(d.data() as AlertDoc) }))),
        ignoreExpiredListenerErrors
      ),
    [deviceId]
  );

  useEffect(
    () =>
      onSnapshot(
        query(
          collection(db, "devices", deviceId, "alarms"),
          orderBy("ts", "desc"),
          limit(ACTIVITY_QUERY_LIMIT)
        ),
        (snap) => setAlarms(snap.docs.map((d) => ({ id: d.id, ...(d.data() as AlarmDoc) }))),
        ignoreExpiredListenerErrors
      ),
    [deviceId]
  );

  const activity: Activity[] = [
    ...alerts.map((a) => ({
      id: `alert-${a.id}`,
      ts: a.ts,
      text: `${a.sensor} ${a.state}${a.value_c != null ? ` (${a.value_c.toFixed(1)}°C)` : ""}${
        a.value_pct != null ? ` (${a.value_pct.toFixed(0)}%)` : ""
      }`,
    })),
    ...alarms.map((a) => ({ id: `alarm-${a.id}`, ts: a.ts, text: a.event })),
  ].sort((a, b) => b.ts - a.ts);

  const visibleActivity = showAllActivity ? activity : activity.slice(0, ACTIVITY_PAGE_SIZE);
  const armedStatus = armedStatusLabel(currentState);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.deviceId}>{deviceId}</Text>
        <View style={styles.headerActions}>
          <Text style={styles.muteLabel}>Notifications</Text>
          <Switch value={!notificationsMuted} onValueChange={(on) => toggleNotificationsMuted(!on)} />
          <Pressable onPress={() => signOut(auth)}>
            <Text style={styles.signOut}>Sign out</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.statsRow}>
        <View style={styles.statCard}>
          <Text style={styles.statLabel}>Temperature</Text>
          <Text style={styles.statValue}>
            {telemetry ? `${telemetry.temp_c.toFixed(1)}°C` : "—"}
          </Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statLabel}>Humidity</Text>
          <Text style={styles.statValue}>
            {telemetry ? `${telemetry.hum_pct.toFixed(0)}%` : "—"}
          </Text>
        </View>
      </View>

      <View style={styles.statusRow}>
        <Text style={[styles.statusBadge, doorBadgeStyle(currentState)]}>
          {doorLabel(currentState)}
        </Text>
        <Text style={[styles.statusBadge, armedBadgeStyle(armedStatus)]}>{armedStatus}</Text>
      </View>

      {lastSeen ? (
        <Text style={styles.lastSeen}>Last update: {lastSeen.toDate().toLocaleString()}</Text>
      ) : null}

      <Text style={styles.sectionTitle}>Recent activity</Text>
      <FlatList
        data={visibleActivity}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={styles.eventRow}>
            <Text style={styles.eventText}>{item.text}</Text>
            <Text style={styles.eventTs}>{formatTs(item.ts)}</Text>
          </View>
        )}
        ListEmptyComponent={<Text style={styles.empty}>No activity yet.</Text>}
        ListFooterComponent={
          activity.length > ACTIVITY_PAGE_SIZE ? (
            <Pressable onPress={() => setShowAllActivity(!showAllActivity)}>
              <Text style={styles.showMore}>
                {showAllActivity ? "Show less" : `Show more (${activity.length - ACTIVITY_PAGE_SIZE} more)`}
              </Text>
            </Pressable>
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, backgroundColor: colors.background },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 20,
  },
  deviceId: { fontSize: 18, fontWeight: "700", color: colors.textPrimary },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 10 },
  muteLabel: { color: colors.textSecondary, fontSize: 13 },
  signOut: { color: colors.accent, fontWeight: "500" },
  statsRow: { flexDirection: "row", gap: 12, marginBottom: 12 },
  statCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 16,
    alignItems: "center",
  },
  statLabel: { color: colors.textSecondary, marginBottom: 4, fontSize: 13 },
  statValue: { fontSize: 26, fontWeight: "700", color: colors.textPrimary },
  statusRow: { flexDirection: "row", gap: 10, marginBottom: 10 },
  statusBadge: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.textPrimary,
    fontWeight: "600",
    fontSize: 13,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 12,
    overflow: "hidden",
  },
  statusBadgeSuccess: {
    backgroundColor: colors.successSurface,
    borderColor: colors.success,
    color: colors.success,
  },
  statusBadgeWarning: {
    backgroundColor: colors.warningSurface,
    borderColor: colors.warning,
    color: colors.warning,
  },
  statusBadgeDanger: {
    backgroundColor: colors.dangerSurface,
    borderColor: colors.danger,
    color: colors.danger,
  },
  lastSeen: { color: colors.textMuted, fontSize: 12, marginBottom: 20 },
  sectionTitle: { fontSize: 15, fontWeight: "600", marginBottom: 8, color: colors.textPrimary },
  eventRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  eventText: { flex: 1, color: colors.textPrimary },
  eventTs: { color: colors.textMuted, fontSize: 12 },
  empty: { color: colors.textMuted, textAlign: "center", marginTop: 24 },
  showMore: {
    color: colors.accent,
    textAlign: "center",
    fontWeight: "500",
    paddingVertical: 12,
  },
});
