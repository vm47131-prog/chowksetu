export type FreshnessStatus = {
  state: "confirmed_recent" | "unconfirmed_stale";
  hours_since_confirmed: number;
  label: string;
};

export function getFreshnessStatus(
  lastConfirmedAt: string,
  now?: Date,
  staleThresholdHours = 24,
): FreshnessStatus {
  const confirmedAt = new Date(lastConfirmedAt);
  const reference = now ?? new Date();
  const hours = (reference.getTime() - confirmedAt.getTime()) / (1000 * 60 * 60);
  const state = hours <= staleThresholdHours ? "confirmed_recent" : "unconfirmed_stale";
  return {
    state,
    hours_since_confirmed: hours,
    label:
      state === "confirmed_recent"
        ? "Confirmed recently"
        : "Unconfirmed / stale",
  };
}
