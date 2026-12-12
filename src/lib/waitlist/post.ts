import nodemailer from "nodemailer";
import { writeLetter } from "./letter";
import { forgetUnconfirmed, returnLetter, takeLetter } from "./store";

const TICK_MINUTES = 10;

/**
 * Login codes leave through the same mailbox, and its plan limits the letters of a day. The waitlist keeps to its own
 * share, so a busy day here never stops anybody from signing in; the rest of the queue goes out the next day.
 */
const lettersPerDay = () => {
    const share = Number(process.env.WAITLIST_LETTERS_PER_DAY);
    return Number.isInteger(share) && share >= 0 ? share : 10;
};

/** The server will never take this address: trying again changes nothing. */
const refused = (error: unknown) => {
    const { code, responseCode } = (error ?? {}) as { code?: string; responseCode?: number };
    return code === "EENVELOPE" && (responseCode ?? 0) >= 500;
};

export async function sendDueLetters(): Promise<void> {
    const port = Number(process.env.SMTP_PORT);
    const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: port === 465,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
    const share = lettersPerDay();
    for (let due = await takeLetter(share); due; due = await takeLetter(share)) {
        try {
            await transporter.sendMail({
                from: `"Juvantia" <${process.env.SMTP_FROM_EMAIL}>`,
                replyTo: "info@juvantia.org",
                to: due.email,
                ...writeLetter(due),
            });
        } catch (error) {
            // The address itself never reaches a log.
            console.error("Waitlist letter was not sent:", (error as { code?: string } | null)?.code ?? "UNKNOWN");
            if (refused(error)) continue;
            await returnLetter(due.email);
            return;
        }
    }
}

const quietly = (work: Promise<void>) => work.catch(() => console.error("Waitlist post round failed"));

/** Sends without making the visitor wait for the mail server. */
export const postSoon = () => void quietly(sendDueLetters());

/** Every few minutes: forget the addresses nobody confirmed, then send what is still due. */
export function startWaitlistClock(): void {
    const round = () => void quietly(forgetUnconfirmed().then(sendDueLetters));
    round();
    setInterval(round, TICK_MINUTES * 60_000).unref();
}
