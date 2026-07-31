export interface InboxSlaSettings {
  firstResponseSlaMinutes: number;
  resolutionSlaMinutes: number;
}

export interface InboxSlaState {
  firstInboundAt?: Date | null;
  firstResponseAt?: Date | null;
  firstResponseDueAt?: Date | null;
  resolutionDueAt?: Date | null;
  closedAt?: Date | null;
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + Math.max(0, minutes) * 60_000);
}

export function slaOnInbound(
  state: InboxSlaState,
  messageAt: Date,
  settings: InboxSlaSettings,
): Partial<InboxSlaState> {
  if (state.firstInboundAt) return {};
  return {
    firstInboundAt: messageAt,
    firstResponseDueAt: addMinutes(messageAt, settings.firstResponseSlaMinutes),
    resolutionDueAt: addMinutes(messageAt, settings.resolutionSlaMinutes),
  };
}

export function slaOnOutbound(
  state: InboxSlaState,
  messageAt: Date,
): Partial<InboxSlaState> {
  if (
    !state.firstInboundAt ||
    state.firstResponseAt ||
    messageAt < state.firstInboundAt
  ) {
    return {};
  }
  return { firstResponseAt: messageAt };
}

export function elapsedMinutes(
  start?: Date | null,
  end?: Date | null,
): number | null {
  if (!start || !end || end < start) return null;
  return (end.getTime() - start.getTime()) / 60_000;
}

export function isSlaBreached(
  dueAt?: Date | null,
  completedAt?: Date | null,
  now: Date = new Date(),
): boolean {
  if (!dueAt) return false;
  return (completedAt ?? now) > dueAt;
}
