import { NextRequest } from "next/server";
import Session from "supertokens-node/recipe/session";
import { withSession } from "supertokens-node/nextjs";
import { errorResponse, requestIdFor, successResponse } from "@/lib/http/api-response";
import { oauthError, oauthJson, oauthPreflight, readOAuthParams } from "@/lib/oauth/http";
import { revokeOAuthToken } from "@/lib/oauth/session";
import { revokeUserOAuthSession } from "@/lib/oauth/store";
import { ensureSuperTokensInitialized } from "@/lib/supertokens-server";

ensureSuperTokensInitialized();

export async function OPTIONS() {
    return oauthPreflight();
}

export async function POST(request: NextRequest) {
    const params = await readOAuthParams(request);
    if (!params) {
        return oauthError("invalid_request", "Malformed revocation request.");
    }

    // 1. Authenticated citizen revoking a connected AI/CLI session by handle from the profile UI
    if (params.sessionHandle) {
        const requestId = requestIdFor(request);
        return withSession(
            request,
            async (sessionError, session) => {
                if (sessionError || !session) {
                    return errorResponse(requestId, 401, "AUTHENTICATION_REQUIRED", "A valid session is required.");
                }
                const revoked = await revokeUserOAuthSession(params.sessionHandle, session.getUserId());
                if (!revoked) {
                    return errorResponse(requestId, 404, "SESSION_NOT_FOUND", "Connected client session not found.");
                }
                await Session.revokeSession(params.sessionHandle);
                return successResponse(requestId, { revoked: true, sessionHandle: params.sessionHandle });
            },
            { sessionRequired: false },
        );
    }

    // 2. Standard RFC 7009 token revocation (CLI `juvantia logout` or MCP client revocation)
    const token = params.token || "";
    if (!token) {
        return oauthError("invalid_request", "token or sessionHandle is required.");
    }

    await revokeOAuthToken(token);
    return oauthJson({ revoked: true });
}
