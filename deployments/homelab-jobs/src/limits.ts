// Outside index.ts: a Worker's main module may only export handlers.
// a runner heartbeats every LEASE_MS/3, so a lease only runs out when it or compute
// is gone (crash, power, Suspend).
export const LEASE_MS = 2 * 60_000;
export const MAX_ATTEMPTS = 5;
