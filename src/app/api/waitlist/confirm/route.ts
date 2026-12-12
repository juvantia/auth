export const dynamic = "force-dynamic";
export const runtime = "nodejs";

import { WaitlistTokenSchema } from "@/contracts/waitlist";
import { errorResponse, successResponse } from "@/lib/http/api-response";
import { handle } from "@/lib/waitlist/handle";
import { confirm } from "@/lib/waitlist/store";

export const POST = (request: Request) =>
    handle(request, WaitlistTokenSchema, async ({ token }, requestId) =>
        (await confirm(token))
            ? successResponse(requestId, { status: "confirmed" })
            : errorResponse(requestId, 404, "WAITLIST_LINK_UNKNOWN", "The link is no longer valid."));
