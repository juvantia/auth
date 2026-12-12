import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    join: vi.fn(), confirm: vi.fn(), leave: vi.fn(), takeLetter: vi.fn(), returnLetter: vi.fn(), forgetUnconfirmed: vi.fn(),
    sendMail: vi.fn(),
}));
vi.mock("@/lib/waitlist/store", () => ({ UNCONFIRMED_DAYS: 7, ...mocks }));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: mocks.sendMail }) } }));

import { POST as joinRoute } from "@/app/api/waitlist/route";
import { POST as confirmRoute } from "@/app/api/waitlist/confirm/route";
import { POST as leaveRoute } from "@/app/api/waitlist/leave/route";
import { writeLetter } from "@/lib/waitlist/letter";
import { sendDueLetters } from "@/lib/waitlist/post";

const token = "a".repeat(43);
const post = (body: unknown) => new Request("http://auth.test/api/waitlist", { method: "POST", body: JSON.stringify(body) });
const due = { email: "driver@example.com", token, confirmed: false };

beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("waitlist routes", () => {
    it("takes one address in lower case and answers without saying whether it was known", async () => {
        mocks.join.mockResolvedValue(true);
        const response = await joinRoute(post({ email: " Driver@Example.com " }));
        expect(response.status).toBe(200);
        expect(mocks.join).toHaveBeenCalledWith("driver@example.com");
        expect((await response.json()).data).toEqual({ status: "accepted" });
    });

    it("rejects anything but an address", async () => {
        for (const body of [{}, { email: "driver@" }, { email: "driver@example.com", name: "Ada" }]) {
            expect((await joinRoute(post(body))).status).toBe(400);
        }
        expect(mocks.join).not.toHaveBeenCalled();
    });

    it("answers 429 when the queue is full and 503 without details when the database is away", async () => {
        mocks.join.mockResolvedValueOnce(false);
        expect((await joinRoute(post({ email: due.email }))).status).toBe(429);
        mocks.join.mockRejectedValueOnce(new Error(`secret ${due.email}`));
        const failed = await joinRoute(post({ email: due.email }));
        expect(failed.status).toBe(503);
        expect(await failed.text()).not.toContain("secret");
        expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(due.email);
    });

    it("confirms a known link, refuses an unknown one, and leaving always succeeds", async () => {
        mocks.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        expect((await confirmRoute(post({ token }))).status).toBe(200);
        expect((await confirmRoute(post({ token }))).status).toBe(404);
        expect((await confirmRoute(post({ token: "short" }))).status).toBe(400);
        expect((await leaveRoute(post({ token }))).status).toBe(200);
        expect(mocks.leave).toHaveBeenCalledWith(token);
    });
});

describe("waitlist letters", () => {
    it("keeps the key behind # and loads nothing from outside", () => {
        for (const [confirmed, action] of [[false, "confirm"], [true, "leave"]] as const) {
            const letter = writeLetter({ token, confirmed });
            expect(letter.text).toContain(`https://juvantia.org/waitlist#${action}=${token}`);
            expect(letter.html).toContain(`#${action}=${token}`);
            expect(letter.text).toContain(`#leave=${token}`);
            expect(letter.html).toContain(`#leave=${token}`);
            expect(letter.html).not.toMatch(/<img|@import|url\(|<link/);
        }
    });

    it("returns a letter to the queue when the mail server is away, and stops", async () => {
        mocks.takeLetter.mockResolvedValue(due);
        mocks.sendMail.mockRejectedValueOnce(Object.assign(new Error("down"), { code: "ECONNECTION" }));
        await sendDueLetters();
        expect(mocks.returnLetter).toHaveBeenCalledWith(due.email);
        expect(mocks.sendMail).toHaveBeenCalledTimes(1);
    });

    it("drops an address the mail server refuses and goes on to the next", async () => {
        mocks.takeLetter.mockResolvedValueOnce(due).mockResolvedValueOnce({ ...due, email: "next@example.com" }).mockResolvedValue(undefined);
        mocks.sendMail.mockRejectedValueOnce(Object.assign(new Error("no such user"), { code: "EENVELOPE", responseCode: 550 })).mockResolvedValue({});
        await sendDueLetters();
        expect(mocks.returnLetter).not.toHaveBeenCalled();
        expect(mocks.sendMail).toHaveBeenCalledTimes(2);
    });
});
