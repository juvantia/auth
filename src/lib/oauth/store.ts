import { randomBytes } from "node:crypto";
import { query, transaction } from "@/lib/db";
import {
    AUTH_CODE_PATTERN,
    AUTH_CODE_TTL_SECONDS,
    CLI_CLIENT_ID,
    CLI_CLIENT_NAME,
    CLI_LOOPBACK_IPV6_REDIRECT,
    CLI_LOOPBACK_REDIRECT,
    CLIENT_ID_PATTERN,
    DEVICE_CODE_PATTERN,
    DEVICE_CODE_TTL_SECONDS,
    DEVICE_POLL_INTERVAL_SECONDS,
    PKCE_CHALLENGE_PATTERN,
    PKCE_VERIFIER_PATTERN,
    generateUserCode,
    isValidRegistrationRedirectUri,
    matchesRegisteredRedirectUri,
    normalizeUserCode,
    pkceChallengeS256,
    sha256Hex,
    type OAuthScope,
} from "./constants";

export interface OAuthClientRecord {
    clientId: string;
    clientName: string;
    redirectUris: string[];
    isDynamic: boolean;
}

export interface ConsumedAuthCode {
    userId: string;
    clientId: string;
    clientName: string;
    scopes: OAuthScope[];
    resource: string | null;
}

export interface DeviceAuthRecord {
    userCode: string;
    clientId: string;
    clientName: string;
    scopes: OAuthScope[];
    status: "pending" | "approved" | "denied" | "consumed";
    expiresAt: string;
}

export interface OAuthSessionRecord {
    sessionHandle: string;
    userId: string;
    clientId: string;
    clientName: string;
    scopes: OAuthScope[];
    createdAt: string;
    lastUsedAt: string;
    revokedAt: string | null;
}

export type DevicePollResult =
    | { ok: true; userId: string; clientId: string; clientName: string; scopes: OAuthScope[] }
    | { ok: false; error: "authorization_pending" | "slow_down" | "expired_token" | "access_denied" | "invalid_grant" };

let schemaPromise: Promise<void> | undefined;

export function resetOAuthSchemaCacheForTests(): void {
    schemaPromise = undefined;
}

export async function ensureOAuthTables(): Promise<void> {
    schemaPromise ??= transaction(async (client) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtext('juvantia-oauth-schema-v1'))");
        await client.query(`
            CREATE TABLE IF NOT EXISTS oauth_clients (
                client_id VARCHAR(128) PRIMARY KEY,
                client_name VARCHAR(120) NOT NULL,
                redirect_uris JSONB NOT NULL,
                client_type VARCHAR(32) NOT NULL DEFAULT 'public',
                is_dynamic BOOLEAN NOT NULL DEFAULT true,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `);
        await client.query(`
            CREATE TABLE IF NOT EXISTS oauth_auth_codes (
                code_hash CHAR(64) PRIMARY KEY,
                client_id VARCHAR(128) NOT NULL,
                user_id VARCHAR(255) NOT NULL,
                redirect_uri TEXT NOT NULL,
                code_challenge VARCHAR(128) NOT NULL,
                scopes TEXT[] NOT NULL,
                resource TEXT,
                expires_at TIMESTAMPTZ NOT NULL,
                consumed_at TIMESTAMPTZ
            )
        `);
        await client.query(`
            CREATE TABLE IF NOT EXISTS oauth_device_codes (
                device_code_hash CHAR(64) PRIMARY KEY,
                user_code VARCHAR(16) UNIQUE NOT NULL,
                client_id VARCHAR(128) NOT NULL,
                scopes TEXT[] NOT NULL,
                user_id VARCHAR(255),
                status VARCHAR(24) NOT NULL DEFAULT 'pending',
                expires_at TIMESTAMPTZ NOT NULL,
                last_polled_at TIMESTAMPTZ,
                interval_seconds INTEGER NOT NULL DEFAULT 5
            )
        `);
        await client.query(`
            CREATE TABLE IF NOT EXISTS oauth_sessions (
                session_handle VARCHAR(255) PRIMARY KEY,
                user_id VARCHAR(255) NOT NULL,
                client_id VARCHAR(128) NOT NULL,
                client_name VARCHAR(120) NOT NULL,
                scopes TEXT[] NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                revoked_at TIMESTAMPTZ
            )
        `);
        await client.query(`
            CREATE INDEX IF NOT EXISTS oauth_sessions_user_active_idx
            ON oauth_sessions (user_id, created_at DESC)
            WHERE revoked_at IS NULL
        `);
        await client.query(
            `INSERT INTO oauth_clients (client_id, client_name, redirect_uris, client_type, is_dynamic)
             VALUES ($1, $2, $3::jsonb, 'public', false)
             ON CONFLICT (client_id) DO NOTHING`,
            [
                CLI_CLIENT_ID,
                CLI_CLIENT_NAME,
                JSON.stringify([CLI_LOOPBACK_REDIRECT, CLI_LOOPBACK_IPV6_REDIRECT]),
            ],
        );
    }).catch((error) => {
        schemaPromise = undefined;
        throw error;
    });
    return schemaPromise;
}

export async function getOAuthClient(clientId: string): Promise<OAuthClientRecord | null> {
    if (!CLIENT_ID_PATTERN.test(clientId)) return null;
    await ensureOAuthTables();
    const res = await query<{
        client_id: string;
        client_name: string;
        redirect_uris: unknown;
        is_dynamic: boolean;
    }>(
        `SELECT client_id, client_name, redirect_uris, is_dynamic
         FROM oauth_clients
         WHERE client_id = $1`,
        [clientId],
    );
    const row = res.rows[0];
    if (!row) return null;
    const redirectUris = Array.isArray(row.redirect_uris)
        ? row.redirect_uris.filter((v): v is string => typeof v === "string")
        : [];
    return {
        clientId: row.client_id,
        clientName: row.client_name,
        redirectUris,
        isDynamic: Boolean(row.is_dynamic),
    };
}

export async function registerDynamicClient(input: {
    clientName: string;
    redirectUris: string[];
}): Promise<OAuthClientRecord> {
    const cleanName = input.clientName.trim().slice(0, 120);
    if (!cleanName) throw new TypeError("client_name is required.");
    if (!input.redirectUris.length || input.redirectUris.length > 10) {
        throw new TypeError("Provide 1 to 10 redirect_uris.");
    }
    const deduped = Array.from(new Set(input.redirectUris));
    for (const uri of deduped) {
        if (!isValidRegistrationRedirectUri(uri)) {
            throw new TypeError(`Invalid redirect_uri: ${uri}`);
        }
    }

    await ensureOAuthTables();
    const clientId = `mcp_${randomBytes(16).toString("hex")}`;
    await query(
        `INSERT INTO oauth_clients (client_id, client_name, redirect_uris, client_type, is_dynamic)
         VALUES ($1, $2, $3::jsonb, 'public', true)`,
        [clientId, cleanName, JSON.stringify(deduped)],
    );
    return {
        clientId,
        clientName: cleanName,
        redirectUris: deduped,
        isDynamic: true,
    };
}

export async function createAuthorizationCode(input: {
    clientId: string;
    userId: string;
    redirectUri: string;
    codeChallenge: string;
    scopes: OAuthScope[];
    resource?: string | null;
}): Promise<string> {
    if (!PKCE_CHALLENGE_PATTERN.test(input.codeChallenge)) {
        throw new TypeError("Invalid PKCE code_challenge.");
    }
    const client = await getOAuthClient(input.clientId);
    if (!client || !matchesRegisteredRedirectUri(input.redirectUri, client.redirectUris)) {
        throw new TypeError("Invalid client or redirect_uri.");
    }

    const code = randomBytes(32).toString("base64url");
    await query(
        `INSERT INTO oauth_auth_codes
            (code_hash, client_id, user_id, redirect_uri, code_challenge, scopes, resource, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6::text[], $7, NOW() + make_interval(secs => $8))`,
        [
            sha256Hex(code),
            client.clientId,
            input.userId,
            input.redirectUri,
            input.codeChallenge,
            input.scopes,
            input.resource ?? null,
            AUTH_CODE_TTL_SECONDS,
        ],
    );
    return code;
}

export async function consumeAuthorizationCode(input: {
    code: string;
    codeVerifier: string;
    clientId: string;
    redirectUri: string;
}): Promise<ConsumedAuthCode | null> {
    if (!AUTH_CODE_PATTERN.test(input.code) || !PKCE_VERIFIER_PATTERN.test(input.codeVerifier)) {
        return null;
    }
    await ensureOAuthTables();
    const res = await query<{
        user_id: string;
        client_id: string;
        client_name: string;
        scopes: string[];
        resource: string | null;
    }>(
        `DELETE FROM oauth_auth_codes c
         USING oauth_clients cl
         WHERE c.code_hash = $1
           AND c.client_id = $2
           AND c.redirect_uri = $3
           AND c.code_challenge = $4
           AND c.consumed_at IS NULL
           AND c.expires_at > NOW()
           AND cl.client_id = c.client_id
         RETURNING c.user_id, c.client_id, cl.client_name, c.scopes, c.resource`,
        [sha256Hex(input.code), input.clientId, input.redirectUri, pkceChallengeS256(input.codeVerifier)],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
        userId: row.user_id,
        clientId: row.client_id,
        clientName: row.client_name,
        scopes: row.scopes as OAuthScope[],
        resource: row.resource,
    };
}

export async function createDeviceAuthorization(input: {
    clientId: string;
    scopes: OAuthScope[];
}): Promise<{ deviceCode: string; userCode: string; expiresIn: number; interval: number }> {
    const client = await getOAuthClient(input.clientId);
    if (!client) throw new TypeError("Unknown client_id.");

    const deviceCode = randomBytes(32).toString("base64url");
    let userCode = generateUserCode(randomBytes(8));

    // Retry briefly in the astronomically unlikely case of a user_code collision
    for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
            await query(
                `INSERT INTO oauth_device_codes
                    (device_code_hash, user_code, client_id, scopes, status, expires_at, interval_seconds)
                 VALUES ($1, $2, $3, $4::text[], 'pending', NOW() + make_interval(secs => $5), $6)`,
                [
                    sha256Hex(deviceCode),
                    userCode,
                    client.clientId,
                    input.scopes,
                    DEVICE_CODE_TTL_SECONDS,
                    DEVICE_POLL_INTERVAL_SECONDS,
                ],
            );
            return {
                deviceCode,
                userCode,
                expiresIn: DEVICE_CODE_TTL_SECONDS,
                interval: DEVICE_POLL_INTERVAL_SECONDS,
            };
        } catch (err: unknown) {
            const pgCode = (err as { code?: string })?.code;
            if (pgCode === "23505" && attempt < 4) {
                userCode = generateUserCode(randomBytes(8));
                continue;
            }
            throw err;
        }
    }
    throw new Error("Failed to allocate device authorization code.");
}

export async function getDeviceAuthorizationByUserCode(rawUserCode: string): Promise<DeviceAuthRecord | null> {
    const normalized = normalizeUserCode(rawUserCode);
    if (!normalized) return null;
    await ensureOAuthTables();
    const res = await query<{
        user_code: string;
        client_id: string;
        client_name: string;
        scopes: string[];
        status: DeviceAuthRecord["status"];
        expires_at: Date;
    }>(
        `SELECT d.user_code, d.client_id, cl.client_name, d.scopes, d.status, d.expires_at
         FROM oauth_device_codes d
         JOIN oauth_clients cl ON cl.client_id = d.client_id
         WHERE d.user_code = $1 AND d.expires_at > NOW()`,
        [normalized],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
        userCode: row.user_code,
        clientId: row.client_id,
        clientName: row.client_name,
        scopes: row.scopes as OAuthScope[],
        status: row.status,
        expiresAt: new Date(row.expires_at).toISOString(),
    };
}

export async function decideDeviceAuthorization(input: {
    userCode: string;
    userId: string;
    approve: boolean;
}): Promise<boolean> {
    const normalized = normalizeUserCode(input.userCode);
    if (!normalized) return false;
    await ensureOAuthTables();
    const nextStatus = input.approve ? "approved" : "denied";
    const res = await query(
        `UPDATE oauth_device_codes
         SET status = $1, user_id = $2
         WHERE user_code = $3 AND status = 'pending' AND expires_at > NOW()
         RETURNING user_code`,
        [nextStatus, input.userId, normalized],
    );
    return (res.rowCount ?? 0) > 0;
}

export async function pollDeviceAuthorization(input: {
    deviceCode: string;
    clientId: string;
}): Promise<DevicePollResult> {
    if (!DEVICE_CODE_PATTERN.test(input.deviceCode)) {
        return { ok: false, error: "invalid_grant" };
    }
    await ensureOAuthTables();
    const hash = sha256Hex(input.deviceCode);
    return transaction(async (client) => {
        const res = await client.query<{
            client_id: string;
            client_name: string;
            scopes: string[];
            user_id: string | null;
            status: string;
            expires_at: Date;
            last_polled_at: Date | null;
            interval_seconds: number;
        }>(
            `SELECT d.client_id, cl.client_name, d.scopes, d.user_id, d.status,
                    d.expires_at, d.last_polled_at, d.interval_seconds
             FROM oauth_device_codes d
             JOIN oauth_clients cl ON cl.client_id = d.client_id
             WHERE d.device_code_hash = $1 AND d.client_id = $2
             FOR UPDATE OF d`,
            [hash, input.clientId],
        );
        const row = res.rows[0];
        if (!row) return { ok: false, error: "invalid_grant" };

        const now = Date.now();
        if (new Date(row.expires_at).getTime() <= now) {
            await client.query(`DELETE FROM oauth_device_codes WHERE device_code_hash = $1`, [hash]);
            return { ok: false, error: "expired_token" };
        }
        if (row.status === "denied") {
            await client.query(`DELETE FROM oauth_device_codes WHERE device_code_hash = $1`, [hash]);
            return { ok: false, error: "access_denied" };
        }
        if (row.status === "consumed") {
            return { ok: false, error: "invalid_grant" };
        }
        if (row.status === "pending") {
            const minIntervalMs = Math.max(1, row.interval_seconds - 1) * 1000;
            if (row.last_polled_at && now - new Date(row.last_polled_at).getTime() < minIntervalMs) {
                await client.query(
                    `UPDATE oauth_device_codes SET last_polled_at = NOW() WHERE device_code_hash = $1`,
                    [hash],
                );
                return { ok: false, error: "slow_down" };
            }
            await client.query(
                `UPDATE oauth_device_codes SET last_polled_at = NOW() WHERE device_code_hash = $1`,
                [hash],
            );
            return { ok: false, error: "authorization_pending" };
        }
        if (row.status === "approved" && row.user_id) {
            await client.query(
                `UPDATE oauth_device_codes SET status = 'consumed' WHERE device_code_hash = $1`,
                [hash],
            );
            return {
                ok: true,
                userId: row.user_id,
                clientId: row.client_id,
                clientName: row.client_name,
                scopes: row.scopes as OAuthScope[],
            };
        }
        return { ok: false, error: "invalid_grant" };
    });
}

export async function recordOAuthSession(input: {
    sessionHandle: string;
    userId: string;
    clientId: string;
    clientName: string;
    scopes: OAuthScope[];
}): Promise<void> {
    await ensureOAuthTables();
    await query(
        `INSERT INTO oauth_sessions (session_handle, user_id, client_id, client_name, scopes)
         VALUES ($1, $2, $3, $4, $5::text[])
         ON CONFLICT (session_handle) DO UPDATE
         SET last_used_at = NOW(), revoked_at = NULL`,
        [input.sessionHandle, input.userId, input.clientId, input.clientName, input.scopes],
    );
}

export async function getActiveOAuthSession(sessionHandle: string): Promise<OAuthSessionRecord | null> {
    await ensureOAuthTables();
    const res = await query<{
        session_handle: string;
        user_id: string;
        client_id: string;
        client_name: string;
        scopes: string[];
        created_at: Date;
        last_used_at: Date;
        revoked_at: Date | null;
    }>(
        `SELECT session_handle, user_id, client_id, client_name, scopes, created_at, last_used_at, revoked_at
         FROM oauth_sessions
         WHERE session_handle = $1`,
        [sessionHandle],
    );
    const row = res.rows[0];
    if (!row || row.revoked_at) return null;
    return {
        sessionHandle: row.session_handle,
        userId: row.user_id,
        clientId: row.client_id,
        clientName: row.client_name,
        scopes: row.scopes as OAuthScope[],
        createdAt: new Date(row.created_at).toISOString(),
        lastUsedAt: new Date(row.last_used_at).toISOString(),
        revokedAt: null,
    };
}

export async function touchOAuthSession(sessionHandle: string): Promise<void> {
    await ensureOAuthTables();
    await query(`UPDATE oauth_sessions SET last_used_at = NOW() WHERE session_handle = $1`, [sessionHandle]);
}

export async function listUserOAuthSessions(userId: string): Promise<OAuthSessionRecord[]> {
    await ensureOAuthTables();
    const res = await query<{
        session_handle: string;
        user_id: string;
        client_id: string;
        client_name: string;
        scopes: string[];
        created_at: Date;
        last_used_at: Date;
        revoked_at: Date | null;
    }>(
        `SELECT session_handle, user_id, client_id, client_name, scopes, created_at, last_used_at, revoked_at
         FROM oauth_sessions
         WHERE user_id = $1 AND revoked_at IS NULL
         ORDER BY last_used_at DESC
         LIMIT 50`,
        [userId],
    );
    return res.rows.map((row) => ({
        sessionHandle: row.session_handle,
        userId: row.user_id,
        clientId: row.client_id,
        clientName: row.client_name,
        scopes: row.scopes as OAuthScope[],
        createdAt: new Date(row.created_at).toISOString(),
        lastUsedAt: new Date(row.last_used_at).toISOString(),
        revokedAt: null,
    }));
}

export async function revokeUserOAuthSession(sessionHandle: string, userId: string): Promise<boolean> {
    await ensureOAuthTables();
    const res = await query(
        `UPDATE oauth_sessions
         SET revoked_at = NOW()
         WHERE session_handle = $1 AND user_id = $2 AND revoked_at IS NULL
         RETURNING session_handle`,
        [sessionHandle, userId],
    );
    return (res.rowCount ?? 0) > 0;
}

export async function revokeOAuthSessionByHandle(sessionHandle: string): Promise<boolean> {
    await ensureOAuthTables();
    const res = await query(
        `UPDATE oauth_sessions
         SET revoked_at = NOW()
         WHERE session_handle = $1 AND revoked_at IS NULL
         RETURNING session_handle`,
        [sessionHandle],
    );
    return (res.rowCount ?? 0) > 0;
}
