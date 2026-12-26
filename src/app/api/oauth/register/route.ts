import { NextRequest } from "next/server";
import { z } from "zod";
import { isValidRegistrationRedirectUri } from "@/lib/oauth/constants";
import {
    checkOAuthRateLimit,
    clientRateKey,
    oauthError,
    oauthJson,
    oauthPreflight,
} from "@/lib/oauth/http";
import { registerDynamicClient } from "@/lib/oauth/store";

const registrationSchema = z
    .object({
        client_name: z.string().trim().min(1).max(120).optional(),
        redirect_uris: z.array(z.string().min(1).max(512)).min(1).max(10),
        token_endpoint_auth_method: z.literal("none").optional(),
        grant_types: z.array(z.string()).optional(),
        response_types: z.array(z.string()).optional(),
    })
    .passthrough();

export async function OPTIONS() {
    return oauthPreflight();
}

export async function POST(request: NextRequest) {
    if (!checkOAuthRateLimit(clientRateKey(request, "oauth-register"), 20, 10 * 60 * 1000)) {
        return oauthError("invalid_client_metadata", "Too many client registration requests. Try again later.", 429);
    }

    const rawBody = await request.json().catch(() => undefined);
    const parsed = registrationSchema.safeParse(rawBody);
    if (!parsed.success) {
        return oauthError("invalid_client_metadata", "Provide a valid redirect_uris array and optional client_name.");
    }

    for (const uri of parsed.data.redirect_uris) {
        if (!isValidRegistrationRedirectUri(uri)) {
            return oauthError(
                "invalid_redirect_uri",
                "Redirect URIs must use public HTTPS, loopback HTTP, or a safe native app scheme without fragments.",
            );
        }
    }

    try {
        const client = await registerDynamicClient({
            clientName: parsed.data.client_name || "External AI Client",
            redirectUris: parsed.data.redirect_uris,
        });
        return oauthJson(
            {
                client_id: client.clientId,
                client_name: client.clientName,
                redirect_uris: client.redirectUris,
                token_endpoint_auth_method: "none",
                grant_types: ["authorization_code", "refresh_token"],
                response_types: ["code"],
                client_id_issued_at: Math.floor(Date.now() / 1000),
            },
            201,
        );
    } catch {
        return oauthError("server_error", "Unable to register OAuth client.", 500);
    }
}
