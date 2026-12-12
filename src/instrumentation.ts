export async function register() {
    if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.POSTGRES_URI) return;
    const { startWaitlistClock } = await import("@/lib/waitlist/post");
    startWaitlistClock();
}
