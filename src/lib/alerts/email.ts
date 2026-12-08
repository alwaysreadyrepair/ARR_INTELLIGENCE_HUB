/* Internal alert email (handoff section 2). The only way the Hub sends email, and only to ARR staff:
 * - every recipient and the sender must be @arrhvac.com; one outside address refuses the whole send;
 * - quiet hours (21:00–07:00 America/Chicago) are enforced here, not left to callers;
 * - every attempt, sent or not, is written to the alert log shown on /settings/alerts.
 * Nothing here can reach a customer. Transport and log are injected so the rules are testable without AWS. */

export const INTERNAL_DOMAIN = 'arrhvac.com';
export const QUIET_HOURS = { from: 21, to: 7, timeZone: 'America/Chicago' } as const;
export const SUBJECT_MAX = 200;
export const BODY_MAX = 20_000;

export type AlertOutcome = 'sent' | 'quiet' | 'refused' | 'unconfigured' | 'failed';

export interface AlertLogEntry {
  id: string;
  at: string;
  /** What raised it, e.g. 'weather', 'subscription', 'test'. */
  source: string;
  subject: string;
  /** Recipients the send went (or would have gone) to. Internal addresses only; refused ones are named in `detail`. */
  to: string[];
  outcome: AlertOutcome;
  detail: string | null;
  /** SES message id when sent. */
  messageId: string | null;
}

export interface AlertTransport { send(msg: { from: string; to: string[]; subject: string; body: string }): Promise<{ messageId: string }> }
export interface AlertLog { write(entry: AlertLogEntry): Promise<void>; recent(limit: number): Promise<AlertLogEntry[]> }

export interface AlertConfig { from: string | null; recipients: string | null }

/** True only for a plain address at exactly the internal domain (no subdomains, no display names, no lookalikes). */
export function isInternalAddress(addr: string): boolean {
  const a = addr.trim().toLowerCase();
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+$/.test(a) && a.split('@')[1] === INTERNAL_DOMAIN;
}

/** Comma- or semicolon-separated list from config, split into internal addresses and everything else. */
export function parseRecipients(raw: string | null | undefined): { internal: string[]; refused: string[] } {
  const all = [...new Set((raw ?? '').split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  return { internal: all.filter(isInternalAddress), refused: all.filter((x) => !isInternalAddress(x)) };
}

/** Whether `now` falls in quiet hours, and if so when they end (as an instant). */
export function quietHours(now: Date): { quiet: boolean; endsAt: Date | null } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: QUIET_HOURS.timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map((x) => [x.type, Number(x.value)]));
  const h = p.hour!;
  const quiet = h >= QUIET_HOURS.from || h < QUIET_HOURS.to;
  if (!quiet) return { quiet, endsAt: null };
  const untilMs = (((QUIET_HOURS.to - h + 24) % 24) * 3600 - p.minute! * 60 - p.second!) * 1000;
  return { quiet, endsAt: new Date(now.getTime() + untilMs - now.getMilliseconds()) };
}

let seq = 0;
const newId = (now: Date) => `${now.toISOString()}#${(++seq).toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export interface SendInput { source: string; subject: string; body: string }
export interface SendDeps { now: Date; config: AlertConfig; transport: AlertTransport | null; log: AlertLog }

/** Send one internal alert, or record why it wasn't sent. Never throws for a refused, quiet or failed send:
 *  the outcome is returned and logged. Callers that must deliver later (e.g. after quiet hours) re-queue themselves. */
export async function sendInternalAlert(input: SendInput, deps: SendDeps): Promise<AlertLogEntry> {
  const { now, config, transport, log } = deps;
  const subject = input.subject.replace(/[\r\n]+/g, ' ').trim().slice(0, SUBJECT_MAX);
  const body = input.body.slice(0, BODY_MAX);
  const { internal, refused } = parseRecipients(config.recipients);
  const entry = (outcome: AlertOutcome, detail: string | null, messageId: string | null = null): AlertLogEntry =>
    ({ id: newId(now), at: now.toISOString(), source: input.source.slice(0, 40), subject, to: internal, outcome, detail, messageId });

  let result: AlertLogEntry;
  const from = config.from?.trim().toLowerCase() ?? '';
  if (!subject) result = entry('refused', 'Empty subject.');
  else if (refused.length) result = entry('refused', `Recipients outside @${INTERNAL_DOMAIN}: ${refused.join(', ')}. Nothing was sent.`);
  else if (from && !isInternalAddress(from)) result = entry('refused', `Sender ${from} is not an @${INTERNAL_DOMAIN} address. Nothing was sent.`);
  else if (!from || !internal.length || !transport) result = entry('unconfigured', !internal.length ? 'No alert recipients are set (ALERT_RECIPIENTS).' : !from ? 'No sender is set (ALERT_FROM).' : 'Email sending is not set up in this build.');
  else {
    const q = quietHours(now);
    if (q.quiet) result = entry('quiet', `Quiet hours (${QUIET_HOURS.from}:00–${String(QUIET_HOURS.to).padStart(2, '0')}:00 Chicago). Not sent; quiet hours end ${q.endsAt!.toISOString()}.`);
    else {
      try {
        const { messageId } = await transport.send({ from, to: internal, subject, body });
        result = entry('sent', null, messageId);
      } catch (e) {
        result = entry('failed', `Send failed: ${(e as Error).name || 'Error'}${(e as Error).message ? `: ${(e as Error).message.slice(0, 200)}` : ''}`);
      }
    }
  }
  await log.write(result);
  return result;
}

/** In-memory log for local development and tests. */
export function memoryAlertLog(): AlertLog {
  const entries: AlertLogEntry[] = [];
  return {
    async write(e) { entries.push(e); },
    async recent(limit) { return [...entries].sort((a, b) => b.id.localeCompare(a.id)).slice(0, limit); }
  };
}
