import { NextRequest } from "next/server";
import { oauthError, oauthJson, oauthPreflight, readOAuthParams } from "@/lib/oauth/http";
import { mintOAuthSession, refreshOAuthSession } from "@/lib/oauth/session";
import { consumeAuthorizationCode, pollDeviceAuthorization } from "@/lib/oauth/store";

export async function OPTIONS() {
    return oauthPreflight();
}

export async function POST(request: NextRequest) {
    const params = await readOAuthParams(request);
    if (!params) {
        return oauthError("invalid_request", "Malformed OAuth token request body.");
    }

    const grantType = params.grant_type;
    if (!grantType) {
        return oauthError("invalid_request", "grant_type is required.");
    }

    if (grantType === "authorization_code") {
        const code = params.code || "";
        const codeVerifier = params.code_verifier || "";
        const clientId = params.client_id || "";
        const redirectUri = params.redirect_uri || "";
        if (!code || !codeVerifier || !clientId || !redirectUri) {
            return oauthError(
                "invalid_request",
                "code, code_verifier, client_id, and redirect_uri are required.",
            );
        }
        const consumed = await consumeAuthorizationCode({
            code,
            codeVerifier,
            clientId,
            redirectUri,
        });
        if (!consumed) {
            return oauthError("invalid_grant", "Authorization code is invalid, expired, or PKCE verification failed.");
        }
        try {
            const tokens = await mintOAuthSession({
                userId: consumed.userId,
                clientId: consumed.clientId,
                clientName: consumed.clientName,
                scopes: consumed.scopes,
            });
            return oauthJson(tokens);
        } catch {
            return oauthError("server_error", "Unable to issue session tokens.", 500);
        }
    }

    if (grantType === "refresh_token") {
        const refreshToken = params.refresh_token || "";
        if (!refreshToken) {
            return oauthError("invalid_request", "refresh_token is required.");
        }
        const expectedClientId = params.client_id || undefined;
        const refreshed = await refreshOAuthSession(refreshToken, expectedClientId);
        if (!refreshed) {
            return oauthError("invalid_grant", "Refresh token is invalid, expired, or revoked.");
        }
        return oauthJson(refreshed);
    }

    if (grantType === "urn:ietf:params:oauth:grant-type:device_code") {
        const deviceCode = params.device_code || "";
        const clientId = params.client_id || "";
        if (!deviceCode || !clientId) {
            return oauthError("invalid_request", "device_code and client_id are required.");
        }
        const result = await pollDeviceAuthorization({ deviceCode, clientId });
        if (!result.ok) {
            const descriptions: Record<typeof result.error, string> = {
                authorization_pending: "Waiting for citizen approval.",
                slow_down: "Polling too quickly. Increase the polling interval.",
                expired_token: "The device code has expired. Start a new login.",
                access_denied: "Citizen denied the terminal login request.",
                invalid_grant: "Device code is invalid or already consumed.",
            };
            return oauthError(result.error, descriptions[result.error]);
        }
        try {
            const tokens = await mintOAuthSession({
                userId: result.userId,
                clientId: result.clientId,
                clientName: result.clientName,
                scopes: result.scopes,
            });
            return oauthJson(tokens);
        } catch {
            return oauthError("server_error", "Unable to issue session tokens.", 500);
        }
    }

    return oauthError("unsupported_grant_type", `Unsupported grant_type: ${grantType}`);
}
