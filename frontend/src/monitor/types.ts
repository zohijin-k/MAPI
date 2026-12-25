import type { TreeNode } from "../model";

// Dashboard and stored runs share endpoint IDs. A run keeps its original schedule
// even after the operator changes the endpoint's current interval.
type Route = {
  timeoutMs: number;
  dailyLimit: number;
  environment: string;
  origin: string;
  path: string;
  kind: string;
  automatic: boolean;
};
type Project = {
  projectId: number;
  name: string;
  category: string;
  description: string;
  project: string;
  environment: string;
  origin: string;
};
export type Run = {
  runState?: "UNKNOWN" | "COMPLETED";
  reservedAt?: string | null;
  leaseUntil?: string | null;
  lastConfirmedAt?: string | null;
  nextDue: string | null;
  id: number;
  endpoint: number;
  at: string;
  automatic: boolean;
  status: number | null;
  failure: string | null;
  ms: number;
  bytes: number;
  complete: boolean;
  // The Mac's own sleep cut this automatic check off. Not an incident.
  asleep?: boolean;
  attempts: number;
  firstStatus: number | null;
  previous: number | null;
  changed: boolean | null;
  scopeChanged: boolean;
};
export type Detail = {
  run: Run;
  shape: { nodes: TreeNode[]; truncated: boolean } | null;
};
export type Endpoint = {
  observationType: string;
  used: number;
  lastFailure: string | null;
  failedAt: string | null;
  failureSince: string | null;
  awaitingAutomatic?: boolean;
  latencyCheckPending?: boolean;
  recheckedFromMs?: number | null;
  failureCheckPending?: boolean;
  recheckedFromFailure?: string | null;
  failureRecheckAt?: string | null;
  id: number;
  path: string;
  kind: string;
  verified: boolean;
  minutes: number;
  due: string | null;
  latest: Run | null;
};
export type Entry = {
  id: number;
  project: Project;
  state: string;
  automatic: boolean;
  blocked: string | null;
  endpoints: Endpoint[];
};
type WatchEvent = { at: number; state: string };
export type Data = {
  watches?: (WatchEvent & { name: string; events: WatchEvent[] })[];
  originLimit?: number;
  sourceProbes?: string[];
  // Saved reason for a companion's last failed lookup, by origin.
  sourceFaults?: Record<string, string>;
  paused: boolean;
  routes: Route[];
  services: Entry[];
  changes: Run[];
};
