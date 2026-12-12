import { randomBytes } from "node:crypto";
import { query, transaction } from "@/lib/db";

/** How long an address may wait for its confirmation. The privacy policy names the same term. */
export const UNCONFIRMED_DAYS = 7;
/** One address gets at most this many letters, and never two within the pause: the form must not flood a stranger. */
const LETTERS_PER_ADDRESS = 5;
const PAUSE_MINUTES = 10;
const QUEUE_LIMIT = 1000;

export interface DueLetter extends Record<string, unknown> {
    email: string;
    token: string;
    confirmed: boolean;
}

let table: Promise<void> | undefined;

/** The waitlist keeps its own table and touches no other. */
function ensureTable(): Promise<void> {
    table ??= transaction(async (client) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtext('juvantia-waitlist-schema-v1'))");
        await client.query(`
            CREATE TABLE IF NOT EXISTS waitlist (
                email TEXT PRIMARY KEY,
                token TEXT UNIQUE NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                confirmed_at TIMESTAMPTZ,
                letter_due BOOLEAN NOT NULL DEFAULT true,
                letter_at TIMESTAMPTZ,
                letters INTEGER NOT NULL DEFAULT 0
            )
        `);
    }).catch((error) => {
        table = undefined;
        throw error;
    });
    return table;
}

/** Puts an address on the list and a letter in the queue. False when the queue is full. */
export async function join(email: string): Promise<boolean> {
    await ensureTable();
    const queue = await query<{ full: boolean }>("SELECT count(*) >= $1 AS full FROM waitlist WHERE letter_due", [QUEUE_LIMIT]);
    if (queue.rows[0]?.full) return false;
    await query(
        `INSERT INTO waitlist (email, token) VALUES ($1, $2)
         ON CONFLICT (email) DO UPDATE SET letter_due = true
         WHERE waitlist.letters < $3 AND waitlist.letter_at < now() - make_interval(mins => $4)`,
        [email, randomBytes(32).toString("base64url"), LETTERS_PER_ADDRESS, PAUSE_MINUTES],
    );
    return true;
}

export async function confirm(token: string): Promise<boolean> {
    await ensureTable();
    const result = await query(
        `UPDATE waitlist SET confirmed_at = COALESCE(confirmed_at, now())
         WHERE token = $1 AND (confirmed_at IS NOT NULL OR created_at > now() - make_interval(days => $2))
         RETURNING 1`,
        [token, UNCONFIRMED_DAYS],
    );
    return result.rows.length > 0;
}

/** Leaving deletes the address. A link used twice is still a success: the address is not on the list. */
export async function leave(token: string): Promise<void> {
    await ensureTable();
    await query("DELETE FROM waitlist WHERE token = $1", [token]);
}

export async function forgetUnconfirmed(): Promise<void> {
    await ensureTable();
    await query("DELETE FROM waitlist WHERE confirmed_at IS NULL AND created_at < now() - make_interval(days => $1)", [UNCONFIRMED_DAYS]);
}

/** Takes the oldest letter from the queue, or nothing once the day's share of letters is spent. */
export async function takeLetter(lettersPerDay: number): Promise<DueLetter | undefined> {
    await ensureTable();
    const result = await query<DueLetter>(
        `UPDATE waitlist SET letter_due = false, letter_at = now(), letters = letters + 1
         WHERE email = (SELECT email FROM waitlist WHERE letter_due ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
           AND (SELECT COALESCE(sum(letters), 0) FROM waitlist WHERE letter_at > now() - interval '1 day') < $1
         RETURNING email, token, confirmed_at IS NOT NULL AS confirmed`,
        [lettersPerDay],
    );
    return result.rows[0];
}

/** A letter the mail server did not take goes back to the queue. */
export async function returnLetter(email: string): Promise<void> {
    await query("UPDATE waitlist SET letter_due = true, letter_at = NULL, letters = letters - 1 WHERE email = $1", [email]);
}
