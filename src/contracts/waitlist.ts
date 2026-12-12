import { z } from "zod";

export const WaitlistJoinSchema = z.object({ email: z.string().trim().toLowerCase().max(254).email() }).strict();

/** 32 random bytes in base64url: the link in a letter proves the inbox belongs to the person. */
export const WaitlistTokenSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
