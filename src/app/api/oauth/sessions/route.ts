import { NextRequest } from "next/server";
import { withSession } from "supertokens-node/nextjs";
import { errorResponse, requestIdFor, successResponse } from "@/lib/http/api-response";
import { listUserOAuthSessions } from "@/lib/oauth/store";
import { ensureSuperTokensInitialized } from "@/lib/supertokens-server";

ensureSuperTokensInitialized();

export async function GET(request: NextRequest) {
    const requestId = requestIdFor(request);
    return withSession(
        request,
        async (sessionError, session) => {
            if (sessionError || !session) {
                return errorResponse(requestId, 401, "AUTHENTICATION_REQUIRED", "A valid session is required.");
            }
            const sessions = await listUserOAuthSessions(session.getUserId());
            return successResponse(requestId, { sessions });
        },
        { sessionRequired: false },
    );
}
