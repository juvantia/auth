import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    CLI_LOOPBACK_REDIRECT,
    DEFAULT_OAUTH_SCOPES,
    generateUserCode,
    isValidRegistrationRedirectUri,
    matchesRegisteredRedirectUri,
    normalizeScopes,
    normalizeUserCode,
    pkceChallengeS256,
} from "@/lib/oauth/constants";

const mocks = vi.hoisted(() => ({
    registerDynamicClient: vi.fn(),
    consumeAuthorizationCode: vi.fn(),
    pollDeviceAuthorization: vi.fn(),
    mintOAuthSession: vi.fn(),
    refreshOAuthSession: vi.fn(),
    revokeOAuthToken: vi.fn(),
    revokeUserOAuthSession: vi.fn(),
    revokeSession: vi.fn(),
    withSession: vi.fn(),
}));

vi.mock("supertokens-node", () => ({
    default: { init: vi.fn(), convertToRecipeUserId: (id: string) => id },
}));

vi.mock("supertokens-node/recipe/session", () => ({
    default: {
        init: vi.fn(),
        revokeSession: mocks.revokeSession,
    },
}));

vi.mock("supertokens-node/nextjs", () => ({
    withSession: mocks.withSession,
}));

vi.mock("@/lib/oauth/store", () => ({
    registerDynamicClient: mocks.registerDynamicClient,
    consumeAuthorizationCode: mocks.consumeAuthorizationCode,
    pollDeviceAuthorization: mocks.pollDeviceAuthorization,
    revokeUserOAuthSession: mocks.revokeUserOAuthSession,
}));

vi.mock("@/lib/oauth/session", () => ({
    mintOAuthSession: mocks.mintOAuthSession,
    refreshOAuthSession: mocks.refreshOAuthSession,
    revokeOAuthToken: mocks.revokeOAuthToken,
}));

import { GET as getMetadata } from "@/app/.well-known/oauth-authorization-server/route";
import { POST as postRegister } from "@/app/api/oauth/register/route";
import { POST as postToken } from "@/app/api/oauth/token/route";
import { POST as postRevoke } from "@/app/api/oauth/revoke/route";

describe("OAuth 2.1 constants & security validation", () => {
    it("accepts public HTTPS, loopback HTTP, and safe custom scheme redirect URIs", () => {
        expect(isValidRegistrationRedirectUri("https://claude.ai/api/mcp/auth_callback")).toBe(true);
        expect(isValidRegistrationRedirectUri("http://127.0.0.1:41234/callback")).toBe(true);
        expect(isValidRegistrationRedirectUri("http://localhost:3000/cb")).toBe(true);
        expect(isValidRegistrationRedirectUri("http://[::1]:5000/callback")).toBe(true);
        expect(isValidRegistrationRedirectUri("cursor://anysphere.cursor-mcp/oauth/callback")).toBe(true);
    });

    it("rejects unsafe, private-IP, credentialed, or fragmented redirect URIs", () => {
        expect(isValidRegistrationRedirectUri("http://evil.example/cb")).toBe(false);
        expect(isValidRegistrationRedirectUri("https://127.0.0.1/cb")).toBe(false);
        expect(isValidRegistrationRedirectUri("https://10.0.0.5/cb")).toBe(false);
        expect(isValidRegistrationRedirectUri("https://172.16.0.5/cb")).toBe(false);
        expect(isValidRegistrationRedirectUri("https://192.168.1.2/cb")).toBe(false);
        expect(isValidRegistrationRedirectUri("https://claude.ai/cb#fragment")).toBe(false);
        expect(isValidRegistrationRedirectUri("https://user:pass@claude.ai/cb")).toBe(false);
        expect(isValidRegistrationRedirectUri("javascript:alert(1)")).toBe(false);
        expect(isValidRegistrationRedirectUri("data:text/html,boom")).toBe(false);
        expect(isValidRegistrationRedirectUri("file:///etc/passwd")).toBe(false);
    });

    it("enforces RFC 8252 loopback dynamic ports while rejecting path or host mismatches", () => {
        const registered = [CLI_LOOPBACK_REDIRECT, "https://claude.ai/api/mcp/auth_callback"];
        expect(matchesRegisteredRedirectUri("http://127.0.0.1:54321/callback", registered)).toBe(true);
        expect(matchesRegisteredRedirectUri("http://127.0.0.1:54321/other", registered)).toBe(false);
        expect(matchesRegisteredRedirectUri("http://localhost:54321/callback", registered)).toBe(false);
        expect(matchesRegisteredRedirectUri("https://claude.ai/api/mcp/auth_callback", registered)).toBe(true);
        expect(matchesRegisteredRedirectUri("https://claude.ai/api/mcp/other", registered)).toBe(false);
    });

    it("computes RFC 7636 PKCE S256 challenge accurately", () => {
        // RFC 7636 Appendix B test vector
        const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        expect(pkceChallengeS256(verifier)).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    });

    it("normalizes scopes and rejects unknown scopes", () => {
        expect(normalizeScopes(undefined)).toEqual([...DEFAULT_OAUTH_SCOPES]);
        expect(normalizeScopes("civitas:read fabrica:write civitas:read")).toEqual(["civitas:read", "fabrica:write"]);
        expect(normalizeScopes("civitas:read admin:root")).toBeNull();
    });

    it("generates and normalizes unambiguous device user codes", () => {
        const code = generateUserCode(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]));
        expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
        expect(normalizeUserCode(code.replace("-", " ").toLowerCase())).toBe(code);
        expect(normalizeUserCode("0000-OOOO")).toBeNull();
        expect(normalizeUserCode("SHORT")).toBeNull();
    });
});

describe("OAuth 2.1 route handlers", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("publishes RFC 8414 metadata with public CORS", async () => {
        const res = await getMetadata();
        expect(res.status).toBe(200);
        expect(res.headers.get("access-control-allow-origin")).toBe("*");
        const json = await res.json();
        expect(json.code_challenge_methods_supported).toEqual(["S256"]);
        expect(json.grant_types_supported).toContain("urn:ietf:params:oauth:grant-type:device_code");
        expect(json.authorization_endpoint).toMatch(/\/oauth\/authorize$/);
        expect(json.token_endpoint).toMatch(/\/api\/oauth\/token$/);
        expect(json.registration_endpoint).toMatch(/\/api\/oauth\/register$/);
    });

    it("registers valid RFC 7591 clients and rejects forbidden redirect URIs", async () => {
        const badRes = await postRegister(
            new NextRequest("https://auth.juvantia.org/api/oauth/register", {
                method: "POST",
                headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.10" },
                body: JSON.stringify({
                    client_name: "Evil",
                    redirect_uris: ["http://evil.example/cb"],
                }),
            }),
        );
        expect(badRes.status).toBe(400);
        expect((await badRes.json()).error).toBe("invalid_redirect_uri");
        expect(mocks.registerDynamicClient).not.toHaveBeenCalled();

        mocks.registerDynamicClient.mockResolvedValueOnce({
            clientId: "mcp_abc123",
            clientName: "Claude Desktop",
            redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
            isDynamic: true,
        });
        const goodRes = await postRegister(
            new NextRequest("https://auth.juvantia.org/api/oauth/register", {
                method: "POST",
                headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.11" },
                body: JSON.stringify({
                    client_name: "Claude Desktop",
                    redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
                }),
            }),
        );
        expect(goodRes.status).toBe(201);
        const created = await goodRes.json();
        expect(created.client_id).toBe("mcp_abc123");
        expect(created.token_endpoint_auth_method).toBe("none");
    });

    it("exchanges authorization_code with PKCE and handles refresh and device grants", async () => {
        mocks.consumeAuthorizationCode.mockResolvedValueOnce({
            userId: "citizen-1",
            clientId: "juvantia-cli",
            clientName: "Juvantia CLI",
            scopes: ["civitas:read", "fabrica:write"],
            resource: null,
        });
        mocks.mintOAuthSession.mockResolvedValueOnce({
            access_token: "st-access",
            refresh_token: "st-refresh",
            token_type: "Bearer",
            expires_in: 3600,
            scope: "civitas:read fabrica:write",
        });

        const form = new URLSearchParams({
            grant_type: "authorization_code",
            code: "A".repeat(43),
            code_verifier: "V".repeat(43),
            client_id: "juvantia-cli",
            redirect_uri: "http://127.0.0.1:43210/callback",
        });
        const res = await postToken(
            new NextRequest("https://auth.juvantia.org/api/oauth/token", {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: form.toString(),
            }),
        );
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
            access_token: "st-access",
            refresh_token: "st-refresh",
            token_type: "Bearer",
            expires_in: 3600,
            scope: "civitas:read fabrica:write",
        });

        // Revoked refresh token fails closed
        mocks.refreshOAuthSession.mockResolvedValueOnce(null);
        const badRefresh = await postToken(
            new NextRequest("https://auth.juvantia.org/api/oauth/token", {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "stale" }).toString(),
            }),
        );
        expect(badRefresh.status).toBe(400);
        expect((await badRefresh.json()).error).toBe("invalid_grant");

        // Pending device code returns RFC 8628 authorization_pending
        mocks.pollDeviceAuthorization.mockResolvedValueOnce({ ok: false, error: "authorization_pending" });
        const pendingRes = await postToken(
            new NextRequest("https://auth.juvantia.org/api/oauth/token", {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({
                    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
                    device_code: "D".repeat(43),
                    client_id: "juvantia-cli",
                }).toString(),
            }),
        );
        expect(pendingRes.status).toBe(400);
        expect((await pendingRes.json()).error).toBe("authorization_pending");
    });

    it("enforces session ownership on handle revocation and supports RFC 7009 token revocation", async () => {
        mocks.withSession.mockImplementationOnce(async (_req, cb) => cb(undefined, undefined));
        const unauthRes = await postRevoke(
            new NextRequest("https://auth.juvantia.org/api/oauth/revoke", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ sessionHandle: "handle-1" }),
            }),
        );
        expect(unauthRes.status).toBe(401);

        mocks.withSession.mockImplementationOnce(async (_req, cb) =>
            cb(undefined, { getUserId: () => "citizen-1" }),
        );
        mocks.revokeUserOAuthSession.mockResolvedValueOnce(true);
        mocks.revokeSession.mockResolvedValueOnce(true);
        const authRes = await postRevoke(
            new NextRequest("https://auth.juvantia.org/api/oauth/revoke", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ sessionHandle: "handle-1" }),
            }),
        );
        expect(authRes.status).toBe(200);
        expect(mocks.revokeSession).toHaveBeenCalledWith("handle-1");

        mocks.revokeOAuthToken.mockResolvedValueOnce(true);
        const rfcRes = await postRevoke(
            new NextRequest("https://auth.juvantia.org/api/oauth/revoke", {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({ token: "opaque-token" }).toString(),
            }),
        );
        expect(rfcRes.status).toBe(200);
        expect(mocks.revokeOAuthToken).toHaveBeenCalledWith("opaque-token");
    });
});
