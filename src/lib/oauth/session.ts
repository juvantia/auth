import Session from "supertokens-node/recipe/session";
import supertokens from "supertokens-node";
import { ensureSuperTokensInitialized } from "@/lib/supertokens-server";
import { ACCESS_TOKEN_EXPIRES_IN_SECONDS, type OAuthScope } from "./constants";
import {
    getActiveOAuthSession,
    recordOAuthSession,
    revokeOAuthSessionByHandle,
    touchOAuthSession,
} from "./store";

export interface MintedOAuthTokens {
    access_token: string;
    refresh_token: string;
    token_type: "Bearer";
    expires_in: number;
    scope: string;
}

export async function mintOAuthSession(input: {
    userId: string;
    clientId: string;
    clientName: string;
    scopes: OAuthScope[];
}): Promise<MintedOAuthTokens> {
    ensureSuperTokensInitialized();
    const session = await Session.createNewSessionWithoutRequestResponse(
        "public",
        supertokens.convertToRecipeUserId(input.userId),
        {
            oauth_client_id: input.clientId,
            oauth_scopes: input.scopes,
        },
        {
            oauth_client_id: input.clientId,
            oauth_scopes: input.scopes,
        },
        true,
    );
    const tokens = session.getAllSessionTokensDangerously();
    if (!tokens.accessToken || !tokens.refreshToken) {
        await Session.revokeSession(session.getHandle());
        throw new Error("SuperTokens did not issue full session tokens.");
    }
    await recordOAuthSession({
        sessionHandle: session.getHandle(),
        userId: input.userId,
        clientId: input.clientId,
        clientName: input.clientName,
        scopes: input.scopes,
    });
    return {
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
        scope: input.scopes.join(" "),
    };
}

export async function refreshOAuthSession(
    refreshToken: string,
    expectedClientId?: string,
): Promise<MintedOAuthTokens | null> {
    ensureSuperTokensInitialized();
    let session;
    try {
        session = await Session.refreshSessionWithoutRequestResponse(refreshToken, true);
    } catch {
        return null;
    }
    const handle = session.getHandle();
    const record = await getActiveOAuthSession(handle);
    if (!record || (expectedClientId && record.clientId !== expectedClientId)) {
        await Session.revokeSession(handle).catch(() => undefined);
        return null;
    }
    const tokens = session.getAllSessionTokensDangerously();
    if (!tokens.accessToken || !tokens.refreshToken) {
        return null;
    }
    await touchOAuthSession(handle);
    return {
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
        scope: record.scopes.join(" "),
    };
}

/**
 * Cryptographically verifies a submitted access or refresh token with SuperTokens
 * and revokes the underlying session if valid. Never trusts unverified JWT payloads.
 */
export async function revokeOAuthToken(token: string): Promise<boolean> {
    ensureSuperTokensInitialized();
    try {
        const session = await Session.getSessionWithoutRequestResponse(token, undefined, {
            checkDatabase: true,
        });
        if (session) {
            const handle = session.getHandle();
            await Session.revokeSession(handle);
            await revokeOAuthSessionByHandle(handle);
            return true;
        }
    } catch {
        // Not a valid access token; try refresh token verification next.
    }

    try {
        const refreshed = await Session.refreshSessionWithoutRequestResponse(token, true);
        if (refreshed) {
            const handle = refreshed.getHandle();
            await Session.revokeSession(handle);
            await revokeOAuthSessionByHandle(handle);
            return true;
        }
    } catch {
        // Invalid or already-revoked token; per RFC 7009 return success idempotently.
    }
    return false;
}
