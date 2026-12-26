import { createHash } from "node:crypto";

export const OAUTH_SCOPES = [
    "civitas:read",
    "civitas:write",
    "fabrica:read",
    "fabrica:write",
] as const;

export type OAuthScope = (typeof OAUTH_SCOPES)[number];

export const SCOPE_DETAILS: Record<OAuthScope, { title: string; description: string }> = {
    "civitas:read": {
        title: "Read citizen and asset data",
        description: "View your profile, balance, asset holdings, governance status, schedules, and forum topics.",
    },
    "civitas:write": {
        title: "Act in Civitas",
        description: "Cast session-level governance votes, reserve device slots, manage leasing offers, and post on the forum.",
    },
    "fabrica:read": {
        title: "Inspect workshop devices",
        description: "Read your devices, PCB pin catalogs, automations, Cloud Menu, Control Deck, and build status.",
    },
    "fabrica:write": {
        title: "Configure and build devices",
        description: "Create devices, edit Pin Automations, Cloud Menu, Control Deck, rental schedules, source code, and compile firmware.",
    },
};

export const DEFAULT_OAUTH_SCOPES: readonly OAuthScope[] = [...OAUTH_SCOPES];

export const CLI_CLIENT_ID = "juvantia-cli";
export const CLI_CLIENT_NAME = "Juvantia CLI";
export const CLI_LOOPBACK_REDIRECT = "http://127.0.0.1/callback";
export const CLI_LOOPBACK_IPV6_REDIRECT = "http://[::1]/callback";

export const AUTH_CODE_TTL_SECONDS = 60;
export const DEVICE_CODE_TTL_SECONDS = 600;
export const DEVICE_POLL_INTERVAL_SECONDS = 5;
export const ACCESS_TOKEN_EXPIRES_IN_SECONDS = 3600;

export const PKCE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
export const AUTH_CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const DEVICE_CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const CLIENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/;

const FORBIDDEN_SCHEMES = new Set([
    "javascript:",
    "data:",
    "vbscript:",
    "file:",
    "blob:",
    "about:",
    "ftp:",
]);

const CUSTOM_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]{1,31}:$/;

const SCOPE_SET = new Set<string>(OAUTH_SCOPES);

export function isLoopbackHost(hostname: string): boolean {
    const normalized = hostname.toLowerCase();
    return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "[::1]" || normalized === "::1";
}

function isPrivateOrLocalHostname(hostname: string): boolean {
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host || host === "localhost" || host === "0.0.0.0" || host === "::" || host === "::1") return true;
    if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) return true;
    if (host.startsWith("127.") || host.startsWith("10.") || host.startsWith("169.254.") || host.startsWith("192.168.")) {
        return true;
    }
    const match172 = /^172\.(\d{1,3})\./.exec(host);
    if (match172) {
        const second = Number(match172[1]);
        if (second >= 16 && second <= 31) return true;
    }
    if (/^(fe80|fc[0-9a-f]{2}|fd[0-9a-f]{2}):/i.test(host)) return true;
    return false;
}

/**
 * Validates redirect URIs for dynamic RFC 7591 client registration and OAuth 2.1 flows.
 * Permits public HTTPS URLs, RFC 8252 loopback HTTP URLs, and safe native app custom schemes.
 */
export function isValidRegistrationRedirectUri(value: string): boolean {
    if (!value || value.length > 512) return false;
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return false;
    }
    if (url.hash || url.username || url.password) return false;
    const protocol = url.protocol.toLowerCase();
    if (FORBIDDEN_SCHEMES.has(protocol)) return false;

    if (protocol === "https:") {
        if (!url.hostname || !url.hostname.includes(".") || isPrivateOrLocalHostname(url.hostname)) {
            return false;
        }
        return true;
    }

    if (protocol === "http:") {
        return isLoopbackHost(url.hostname);
    }

    // Native desktop/mobile custom schemes (e.g., cursor://, vscode://, claude://, juvantia://)
    return CUSTOM_SCHEME_PATTERN.test(protocol) && Boolean(url.hostname || (url.pathname && url.pathname !== "/"));
}

/**
 * Matches a requested redirect_uri against a client's registered redirect URIs.
 * Follows RFC 8252 Section 7.3: loopback HTTP URIs allow any ephemeral port.
 */
export function matchesRegisteredRedirectUri(requested: string, registeredList: readonly string[]): boolean {
    let reqUrl: URL;
    try {
        reqUrl = new URL(requested);
    } catch {
        return false;
    }
    if (reqUrl.hash || reqUrl.username || reqUrl.password) return false;

    for (const candidate of registeredList) {
        if (requested === candidate) return true;
        try {
            const regUrl = new URL(candidate);
            if (
                reqUrl.protocol === "http:" &&
                regUrl.protocol === "http:" &&
                isLoopbackHost(reqUrl.hostname) &&
                isLoopbackHost(regUrl.hostname) &&
                reqUrl.hostname.toLowerCase() === regUrl.hostname.toLowerCase() &&
                reqUrl.pathname === regUrl.pathname &&
                reqUrl.search === regUrl.search &&
                (regUrl.port === "" || regUrl.port === reqUrl.port)
            ) {
                return true;
            }
        } catch {
            continue;
        }
    }
    return false;
}

export function normalizeScopes(rawScope?: string | null): OAuthScope[] | null {
    if (!rawScope || !rawScope.trim()) {
        return [...DEFAULT_OAUTH_SCOPES];
    }
    const parts = rawScope.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return [...DEFAULT_OAUTH_SCOPES];
    const resolved: OAuthScope[] = [];
    const seen = new Set<string>();
    for (const part of parts) {
        if (!SCOPE_SET.has(part)) return null;
        if (!seen.has(part)) {
            seen.add(part);
            resolved.push(part as OAuthScope);
        }
    }
    return resolved;
}

export function sha256Hex(value: string): string {
    return createHash("sha256").update(value).digest("hex");
}

export function pkceChallengeS256(verifier: string): string {
    return createHash("sha256").update(verifier).digest("base64url");
}

export function isValidResourceIndicator(value: string | null | undefined): boolean {
    if (value == null || value === "") return true;
    if (value.length > 256) return false;
    try {
        const url = new URL(value);
        return (url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname))) && !url.hash;
    } catch {
        return false;
    }
}

const USER_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function generateUserCode(bytes: Uint8Array): string {
    let raw = "";
    for (let i = 0; i < 8; i += 1) {
        raw += USER_CODE_ALPHABET[bytes[i % bytes.length] % USER_CODE_ALPHABET.length];
    }
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export function normalizeUserCode(input: string): string | null {
    const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (cleaned.length !== 8) return null;
    for (const ch of cleaned) {
        if (!USER_CODE_ALPHABET.includes(ch)) return null;
    }
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}`;
}
