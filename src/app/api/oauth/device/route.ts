import { NextRequest } from "next/server";
import { CLI_CLIENT_ID, normalizeScopes } from "@/lib/oauth/constants";
import {
    checkOAuthRateLimit,
    clientRateKey,
    oauthError,
    oauthIssuer,
    oauthJson,
    oauthPreflight,
    readOAuthParams,
} from "@/lib/oauth/http";
import { createDeviceAuthorization } from "@/lib/oauth/store";

export async function OPTIONS() {
    return oauthPreflight();
}

export async function POST(request: NextRequest) {
    if (!checkOAuthRateLimit(clientRateKey(request, "oauth-device"), 20, 10 * 60 * 1000)) {
        return oauthError("slow_down", "Too many device authorization requests. Try again later.", 429);
    }

    const params = await readOAuthParams(request);
    if (!params) {
        return oauthError("invalid_request", "Malformed device authorization request.");
    }

    const clientId = params.client_id || CLI_CLIENT_ID;
    const scopes = normalizeScopes(params.scope);
    if (!scopes) {
        return oauthError("invalid_scope", "One or more requested scopes are unsupported.");
    }

    try {
        const issued = await createDeviceAuthorization({ clientId, scopes });
        const verificationUri = `${oauthIssuer()}/device`;
        return oauthJson({
            device_code: issued.deviceCode,
            user_code: issued.userCode,
            verification_uri: verificationUri,
            verification_uri_complete: `${verificationUri}?user_code=${encodeURIComponent(issued.userCode)}`,
            expires_in: issued.expiresIn,
            interval: issued.interval,
        });
    } catch (error) {
        if (error instanceof TypeError) {
            return oauthError("invalid_client", error.message);
        }
        return oauthError("server_error", "Unable to create device authorization.", 500);
    }
}
