// Ported from edart-api: the bot's recent steps, kept in memory for a status
// readout. Best effort; the durable record is the audit log on disk.

export type Step = {
  at: string;
  market: string | null;
  verdict: string | null;
  order: string | null;
  placed: { filled: number; remaining: number } | null;
  problem: string | null;
};

const KEEP = 200;
const steps: Step[] = [];

export function record(step: Omit<Step, "at">, now = Date.now()) {
  steps.push({ at: new Date(now).toISOString(), ...step });
  if (steps.length > KEEP) steps.splice(0, steps.length - KEEP);
}

/** Newest first. */
export function recent(limit = 50): Step[] {
  return steps.slice(-limit).reverse();
}

/** For tests. */
export function clearActivity(): void {
  steps.length = 0;
}
