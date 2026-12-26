import { NextRequest } from "next/server";
import { withSession } from "supertokens-node/nextjs";
import { z } from "zod";
import { errorResponse, requestIdFor, successResponse } from "@/lib/http/api-response";
import {
    CLIENT_ID_PATTERN,
    PKCE_CHALLENGE_PATTERN,
    SCOPE_DETAILS,
    isValidResourceIndicator,
    matchesRegisteredRedirectUri,
    normalizeScopes,
} from "@/lib/oauth/constants";
import { createAuthorizationCode, getOAuthClient } from "@/lib/oauth/store";
import { ensureSuperTokensInitialized } from "@/lib/supertokens-server";

ensureSuperTokensInitialized();

const decisionSchema = z
    .object({
        client_id: z.string().regex(CLIENT_ID_PATTERN),
        redirect_uri: z.string().min(1).max(512),
        code_challenge: z.string().regex(PKCE_CHALLENGE_PATTERN),
        code_challenge_method: z.literal("S256"),
        response_type: z.literal("code"),
        scope: z.string().max(512).optional(),
        state: z.string().max(512).optional(),
        resource: z.string().max(256).optional(),
        decision: z.enum(["approve", "deny"]),
    })
    .strict();

async function validateAuthorizationQuery(params: {
    clientId: string;
    redirectUri: string;
    responseType: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    scope: string | null;
    resource: string | null;
}) {
    if (params.responseType !== "code") {
        return { ok: false as const, code: "UNSUPPORTED_RESPONSE_TYPE", message: "Only response_type=code is supported." };
    }
    if (params.codeChallengeMethod !== "S256" || !PKCE_CHALLENGE_PATTERN.test(params.codeChallenge)) {
        return { ok: false as const, code: "INVALID_PKCE", message: "A valid PKCE S256 code_challenge is required." };
    }
    if (!isValidResourceIndicator(params.resource)) {
        return { ok: false as const, code: "INVALID_RESOURCE", message: "The requested resource indicator is invalid." };
    }
    const scopes = normalizeScopes(params.scope);
    if (!scopes) {
        return { ok: false as const, code: "INVALID_SCOPE", message: "One or more requested scopes are unsupported." };
    }
    const client = await getOAuthClient(params.clientId);
    if (!client) {
        return { ok: false as const, code: "UNKNOWN_CLIENT", message: "The requested application is not registered." };
    }
    if (!matchesRegisteredRedirectUri(params.redirectUri, client.redirectUris)) {
        return {
            ok: false as const,
            code: "INVALID_REDIRECT_URI",
            message: "The redirect_uri does not match the registered application.",
        };
    }
    return { ok: true as const, client, scopes };
}

export async function GET(request: NextRequest) {
    const requestId = requestIdFor(request);
    return withSession(
        request,
        async (sessionError, session) => {
            if (sessionError || !session) {
                return errorResponse(requestId, 401, "AUTHENTICATION_REQUIRED", "A valid session is required.");
            }
            const sp = request.nextUrl.searchParams;
            const checked = await validateAuthorizationQuery({
                clientId: sp.get("client_id") || "",
                redirectUri: sp.get("redirect_uri") || "",
                responseType: sp.get("response_type") || "",
                codeChallenge: sp.get("code_challenge") || "",
                codeChallengeMethod: sp.get("code_challenge_method") || "",
                scope: sp.get("scope"),
                resource: sp.get("resource"),
            });
            if (!checked.ok) {
                return errorResponse(requestId, 400, checked.code, checked.message);
            }
            return successResponse(requestId, {
                client: {
                    clientId: checked.client.clientId,
                    clientName: checked.client.clientName,
                    isDynamic: checked.client.isDynamic,
                },
                scopes: checked.scopes.map((scope) => ({
                    scope,
                    ...SCOPE_DETAILS[scope],
                })),
            });
        },
        { sessionRequired: false },
    );
}

export async function POST(request: NextRequest) {
    const requestId = requestIdFor(request);
    return withSession(
        request,
        async (sessionError, session) => {
            if (sessionError || !session) {
                return errorResponse(requestId, 401, "AUTHENTICATION_REQUIRED", "A valid session is required.");
            }
            const parsed = decisionSchema.safeParse(await request.json().catch(() => undefined));
            if (!parsed.success) {
                return errorResponse(requestId, 400, "INVALID_OAUTH_REQUEST", "The authorization request is invalid.");
            }
            const input = parsed.data;
            const checked = await validateAuthorizationQuery({
                clientId: input.client_id,
                redirectUri: input.redirect_uri,
                responseType: input.response_type,
                codeChallenge: input.code_challenge,
                codeChallengeMethod: input.code_challenge_method,
                scope: input.scope ?? null,
                resource: input.resource ?? null,
            });
            if (!checked.ok) {
                return errorResponse(requestId, 400, checked.code, checked.message);
            }

            const callback = new URL(input.redirect_uri);
            if (input.state) callback.searchParams.set("state", input.state);

            if (input.decision === "deny") {
                callback.searchParams.set("error", "access_denied");
                callback.searchParams.set("error_description", "Citizen denied access.");
                return successResponse(requestId, { redirectTo: callback.toString() });
            }

            const code = await createAuthorizationCode({
                clientId: checked.client.clientId,
                userId: session.getUserId(),
                redirectUri: input.redirect_uri,
                codeChallenge: input.code_challenge,
                scopes: checked.scopes,
                resource: input.resource ?? null,
            });
            callback.searchParams.set("code", code);
            return successResponse(requestId, { redirectTo: callback.toString() });
        },
        { sessionRequired: false },
    );
}
