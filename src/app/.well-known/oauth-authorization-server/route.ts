import { OAUTH_SCOPES } from "@/lib/oauth/constants";
import { oauthIssuer, oauthJson, oauthPreflight } from "@/lib/oauth/http";

export async function OPTIONS() {
    return oauthPreflight();
}

export async function GET() {
    const issuer = oauthIssuer();
    return oauthJson({
        issuer,
        authorization_endpoint: `${issuer}/oauth/authorize`,
        token_endpoint: `${issuer}/api/oauth/token`,
        registration_endpoint: `${issuer}/api/oauth/register`,
        revocation_endpoint: `${issuer}/api/oauth/revoke`,
        device_authorization_endpoint: `${issuer}/api/oauth/device`,
        response_types_supported: ["code"],
        grant_types_supported: [
            "authorization_code",
            "refresh_token",
            "urn:ietf:params:oauth:grant-type:device_code",
        ],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        revocation_endpoint_auth_methods_supported: ["none"],
        scopes_supported: [...OAUTH_SCOPES],
    });
}
