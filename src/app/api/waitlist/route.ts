export const dynamic = "force-dynamic";
export const runtime = "nodejs";

import { WaitlistJoinSchema } from "@/contracts/waitlist";
import { errorResponse, successResponse } from "@/lib/http/api-response";
import { handle } from "@/lib/waitlist/handle";
import { postSoon } from "@/lib/waitlist/post";
import { join } from "@/lib/waitlist/store";

export const POST = (request: Request) =>
    handle(request, WaitlistJoinSchema, async ({ email }, requestId) => {
        if (!(await join(email))) {
            return errorResponse(requestId, 429, "WAITLIST_BUSY", "Too many requests were submitted.");
        }
        postSoon();
        return successResponse(requestId, { status: "accepted" });
    });
