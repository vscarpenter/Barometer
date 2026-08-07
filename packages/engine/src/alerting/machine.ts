import {
  classify,
  isUsRelevant,
  detectStormFront,
  overallStatus,
  type ProviderSnapshot,
  type ProviderStatus,
  type StateFile,
  type ProviderAlertState,
  type StormAlertState,
  type StormFront,
} from "@barometer/types";

/**
 * Alert state machine (SPEC §8). Pure: (prev state + this run's snapshots) ->
 * (new state + notifications). Alerts fire on transitions only. Debounce works
 * on the up/down/hold CLASS (not the exact status) so a worsening outage still
 * fires on the second check while single blips are filtered. maintenance and
 * unknown are "hold" states: they neither trigger nor recover, and reset the
 * active streak (no noise from planned work or transient fetch failures).
 */

export interface Notification {
  kind: "outage" | "recovery" | "storm-front" | "storm-clear";
  providerId: string;
  displayName: string;
  status: ProviderStatus;
  incidentTitle?: string;
  incidentUrl?: string;
  /** Display names of the providers in the front (storm kinds only). */
  providers?: string[];
}

const DEFAULT_THRESHOLD = 2;

function defaultProviderState(nowIso: string): ProviderAlertState {
  return {
    alertState: "operational",
    triggeringStatus: null,
    pendingStatus: null,
    consecutiveCount: 0,
    lastTransitionAt: nowIso,
    etag: null,
  };
}

export function stepAlerts(
  prev: StateFile,
  snapshots: ProviderSnapshot[],
  nowIso: string,
  threshold: number = DEFAULT_THRESHOLD,
): { state: StateFile; notifications: Notification[] } {
  // Build fresh from THIS run's snapshots so a provider removed from config
  // doesn't leave a zombie (possibly mid-alert) entry in state.json forever.
  // Every configured provider always yields a snapshot (fetch failure ->
  // unknown), so an absent provider is a removed one.
  const providers: Record<string, ProviderAlertState> = {};
  const notifications: Notification[] = [];

  for (const snap of snapshots) {
    const before = prev.providers[snap.id] ?? defaultProviderState(nowIso);
    const { state, notification } = step(before, snap, nowIso, threshold);
    providers[snap.id] = state;
    if (notification) notifications.push(notification);
  }

  const storm = stepStorm(prev.storm, snapshots, nowIso, threshold);
  if (storm.notification) notifications.push(storm.notification);

  return { state: { providers, storm: storm.state, updatedAt: nowIso }, notifications };
}

function step(
  before: ProviderAlertState,
  snap: ProviderSnapshot,
  nowIso: string,
  threshold: number,
): { state: ProviderAlertState; notification: Notification | null } {
  const cls = classify(snap.status); // up | down | excluded(=hold)
  const state: ProviderAlertState = { ...before };

  if (state.alertState === "operational") {
    if (cls === "down") {
      const streakContinues = state.pendingStatus !== null && classify(state.pendingStatus) === "down";
      state.consecutiveCount = streakContinues ? state.consecutiveCount + 1 : 1;
      state.pendingStatus = snap.status;
      if (state.consecutiveCount >= threshold) {
        state.alertState = "alerting";
        state.triggeringStatus = snap.status;
        state.lastTransitionAt = nowIso;
        state.pendingStatus = null;
        state.consecutiveCount = 0;
        return { state, notification: outage(snap) };
      }
    } else {
      // up or hold: nothing pending toward an alert
      resetStreak(state);
    }
    return { state, notification: null };
  }

  // alertState === "alerting"
  if (cls === "up") {
    const streakContinues = state.pendingStatus !== null && classify(state.pendingStatus) === "up";
    state.consecutiveCount = streakContinues ? state.consecutiveCount + 1 : 1;
    state.pendingStatus = snap.status;
    if (state.consecutiveCount >= threshold) {
      state.alertState = "operational";
      state.triggeringStatus = null;
      state.lastTransitionAt = nowIso;
      state.pendingStatus = null;
      state.consecutiveCount = 0;
      return { state, notification: recovery(snap) };
    }
  } else {
    // down or hold: stay alerting, no re-alert, reset the recovery streak
    resetStreak(state);
  }
  return { state, notification: null };
}

function resetStreak(state: ProviderAlertState): void {
  state.pendingStatus = null;
  state.consecutiveCount = 0;
}

function defaultStormState(nowIso: string): StormAlertState {
  return { active: false, pendingActive: null, consecutiveCount: 0, lastTransitionAt: nowIso };
}

/**
 * Storm-front debounce: the provider debounce applied to the correlation rule
 * (types/storm.ts). Detection must hold for `threshold` consecutive runs to
 * open the front, and stay absent for the same count to clear it, so one
 * coincidental run of simultaneous blips alerts nobody. Per-provider alerts
 * are NOT suppressed while a front is active — the storm notification is
 * additive context; suppression could orphan a provider's recovery notice.
 */
function stepStorm(
  before: StormAlertState | undefined,
  snapshots: ProviderSnapshot[],
  nowIso: string,
  threshold: number,
): { state: StormAlertState; notification: Notification | null } {
  const state: StormAlertState = { ...(before ?? defaultStormState(nowIso)) };
  const detection = detectStormFront(snapshots);
  const incoming = detection !== null;

  if (incoming === state.active) {
    state.pendingActive = null;
    state.consecutiveCount = 0;
    return { state, notification: null };
  }

  state.consecutiveCount = state.pendingActive === incoming ? state.consecutiveCount + 1 : 1;
  state.pendingActive = incoming;
  if (state.consecutiveCount < threshold) return { state, notification: null };

  state.active = incoming;
  state.pendingActive = null;
  state.consecutiveCount = 0;
  state.lastTransitionAt = nowIso;
  return {
    state,
    notification: incoming ? stormFront(detection!, snapshots) : stormClear(),
  };
}

function stormFront(detection: StormFront, snapshots: ProviderSnapshot[]): Notification {
  const byId = new Map(snapshots.map((snap) => [snap.id, snap]));
  const front = detection.providerIds.map((id) => byId.get(id)).filter((snap): snap is ProviderSnapshot => Boolean(snap));
  return {
    kind: "storm-front",
    providerId: "storm-front",
    displayName: "Storm front",
    status: overallStatus(front.map((snap) => snap.status)),
    providers: front.map((snap) => snap.displayName),
  };
}

function stormClear(): Notification {
  return {
    kind: "storm-clear",
    providerId: "storm-front",
    displayName: "Storm front",
    status: "operational",
  };
}

function outage(snap: ProviderSnapshot): Notification {
  const inc = snap.activeIncidents.find(isUsRelevant) ?? snap.activeIncidents[0];
  return {
    kind: "outage",
    providerId: snap.id,
    displayName: snap.displayName,
    status: snap.status,
    ...(inc ? { incidentTitle: inc.title, incidentUrl: inc.url } : {}),
  };
}

function recovery(snap: ProviderSnapshot): Notification {
  return {
    kind: "recovery",
    providerId: snap.id,
    displayName: snap.displayName,
    status: snap.status,
  };
}
