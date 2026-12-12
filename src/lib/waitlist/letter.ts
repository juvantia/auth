import type { DueLetter } from "./store";
import { UNCONFIRMED_DAYS } from "./store";

const INK = "#eef5f2";
const QUIET = "#9aa5a1";
const FONT = "'Space Grotesk', 'Segoe UI', Helvetica, Arial, sans-serif";

export interface Letter {
    subject: string;
    text: string;
    html: string;
}

/** The address carries the key after "#": a browser never sends that part, so it stays out of every server log. */
const linkTo = (action: "confirm" | "leave", token: string) =>
    `${process.env.WAITLIST_PAGE_URL ?? "https://juvantia.org/waitlist"}#${action}=${token}`;

/** Two letters, one form. Nothing in them is loaded from outside: no pictures, no fonts, no tracking. */
export function writeLetter({ token, confirmed }: Pick<DueLetter, "token" | "confirmed">): Letter {
    const words = confirmed
        ? {
            subject: "You are already on the Juvantia waitlist",
            title: "You are already on the list.",
            body: "Someone entered this email on juvantia.org again. There is nothing to do: we will write when something big happens.",
            key: "Leave the list",
            href: linkTo("leave", token),
            foot: "Leaving deletes your address.",
        }
        : {
            subject: "Confirm your email for the Juvantia waitlist",
            title: "Confirm your email.",
            body: "You asked for the major updates from JUVANTIA. Confirm that this address is yours, and you are on the list. We write only about big events.",
            key: "Confirm",
            href: linkTo("confirm", token),
            foot: `If it was not you, do nothing: the address is deleted after ${UNCONFIRMED_DAYS} days.`,
        };
    // The way out is in every letter, as the privacy policy promises.
    const wayOut = confirmed ? undefined : linkTo("leave", token);
    return {
        subject: words.subject,
        text: `${words.title}\n\n${words.body}\n\n${words.key}: ${words.href}\n\n${words.foot}${wayOut ? `\nLeave the list at any time: ${wayOut}` : ""}\n\nJuvantia Proving Ground\nhttps://juvantia.org/legal#privacy\n`,
        html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="dark"><title>${words.subject}</title></head>
<body style="margin:0;padding:0;background:#040908;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#040908" style="background:#040908;"><tr><td align="center" style="padding:48px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#0b1211" style="max-width:520px;background:#0b1211;border:1px solid #1d3a34;border-radius:14px;"><tr><td style="padding:36px 32px;font-family:${FONT};">
<h1 style="margin:0 0 14px;font-size:24px;line-height:1.3;font-weight:600;color:#ffffff;">${words.title}</h1>
<p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:${INK};">${words.body}</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#10211d" style="background:#10211d;border:1px solid #00d48f;border-radius:6px;"><a href="${words.href}" style="display:inline-block;padding:16px 28px;font-family:${FONT};font-size:14px;line-height:1;font-weight:700;letter-spacing:2px;text-transform:uppercase;text-decoration:none;color:#ffffff;">${words.key}</a></td></tr></table>
<p style="margin:28px 0 0;font-size:14px;line-height:1.6;color:${QUIET};">${words.foot}${wayOut ? ` You can <a href="${wayOut}" style="color:${QUIET};">leave the list</a> at any time.` : ""}</p>
</td></tr></table>
<p style="margin:20px 0 0;font-family:${FONT};font-size:13px;line-height:1.6;color:${QUIET};">Juvantia Proving Ground &nbsp;·&nbsp; <a href="https://juvantia.org/legal#privacy" style="color:${QUIET};">Privacy Policy</a></p>
</td></tr></table></body></html>`,
    };
}
