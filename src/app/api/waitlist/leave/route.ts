export const dynamic = "force-dynamic";
export const runtime = "nodejs";

import { WaitlistTokenSchema } from "@/contracts/waitlist";
import { successResponse } from "@/lib/http/api-response";
import { handle } from "@/lib/waitlist/handle";
import { leave } from "@/lib/waitlist/store";

export const POST = (request: Request) =>
    handle(request, WaitlistTokenSchema, async ({ token }, requestId) => {
        await leave(token);
        return successResponse(requestId, { status: "left" });
    });
