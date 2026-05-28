export type DashboardBlock = {
  startMs: number;
  endMs: number;
  status: "green" | "yellow";
  spotId: string;
};

export type SerializedStatus =
  | { kind: "needs-forecast"; spotId: string }
  | {
      kind: "no-match";
      spotId: string;
      reason: string;
      lastSyncedMs: number;
    }
  | {
      kind: "match";
      spotId: string;
      nextStart: number;
      nextEnd: number;
      nextStatus: "green" | "yellow";
      upcomingCount: number;
      blocks: DashboardBlock[];
    };
