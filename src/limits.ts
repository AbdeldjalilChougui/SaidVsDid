// Public deployments: cap scans so the Otari credits can't be drained (per visitor per hour, and per day overall).
const HOUR = 3_600_000;

export class ScanLimiter {
  private readonly hits = new Map<string, number[]>();
  private day = { date: "", count: 0 };
  constructor(private readonly perHour: number, private readonly perDay: number) {}

  /** Returns "" when the scan may run (and counts it), or the message to show. */
  take(visitor: string, now = Date.now()): string {
    const today = new Date(now).toISOString().slice(0, 10);
    if (this.day.date !== today) this.day = { date: today, count: 0 };
    // Forget visitors whose scans are all older than an hour, so the map stays small.
    for (const [who, times] of this.hits) {
      const recent = times.filter((t) => now - t < HOUR);
      if (recent.length) this.hits.set(who, recent); else this.hits.delete(who);
    }
    const mine = this.hits.get(visitor) ?? [];
    if (mine.length >= this.perHour) return `You have used your ${this.perHour} scans for this hour. Try again later.`;
    if (this.day.count >= this.perDay) return "The demo's daily scan limit is reached. Try again tomorrow, or run it yourself from GitHub.";
    this.hits.set(visitor, [...mine, now]);
    this.day.count++;
    return "";
  }

  get visitors() { return this.hits.size; }
}

/** Express "trust proxy" value: the number of proxies in front of the app. 0 (no proxy) ignores X-Forwarded-For. */
export function proxyHops(value: string | undefined): number {
  const n = Number(value ?? 0);
  return Number.isInteger(n) && n >= 0 ? n : 0;
}
