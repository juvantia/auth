import { NextResponse } from "next/server";

export const PUBLIC_OAUTH_CORS_HEADERS: Record<string, string> = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Cache-Control": "no-store",
    Pragma: "no-cache",
};

export function oauthIssuer(): string {
    const raw = process.env.NEXT_PUBLIC_API_DOMAIN || "https://auth.juvantia.org";
    return raw.replace(/\/+$/, "");
}

export function oauthJson(body: unknown, status = 200): NextResponse {
    return NextResponse.json(body, {
        status,
        headers: PUBLIC_OAUTH_CORS_HEADERS,
    });
}

export function oauthError(
    error: string,
    errorDescription: string,
    status = 400,
): NextResponse {
    return oauthJson(
        {
            error,
            error_description: errorDescription,
        },
        status,
    );
}

export function oauthPreflight(): NextResponse {
    return new NextResponse(null, {
        status: 204,
        headers: PUBLIC_OAUTH_CORS_HEADERS,
    });
}

export async function readOAuthParams(request: Request): Promise<Record<string, string> | null> {
    const contentType = (request.headers.get("content-type") || "").toLowerCase();
    try {
        if (contentType.includes("application/x-www-form-urlencoded")) {
            const text = await request.text();
            const params = new URLSearchParams(text);
            const result: Record<string, string> = {};
            for (const [key, value] of params.entries()) {
                result[key] = value;
            }
            return result;
        }
        if (contentType.includes("application/json")) {
            const parsed = await request.json();
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
            const result: Record<string, string> = {};
            for (const [key, value] of Object.entries(parsed)) {
                if (typeof value === "string") result[key] = value;
                else if (typeof value === "number" || typeof value === "boolean") result[key] = String(value);
            }
            return result;
        }
        // Fallback: try form-urlencoded if content-type is missing
        const text = await request.text();
        if (!text.trim()) return {};
        const params = new URLSearchParams(text);
        const result: Record<string, string> = {};
        for (const [key, value] of params.entries()) {
            result[key] = value;
        }
        return result;
    } catch {
        return null;
    }
}

interface Bucket {
    count: number;
    resetAt: number;
}

const buckets = new Map<string, Bucket>();

export function checkOAuthRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
    const now = Date.now();
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
        if (buckets.size > 4096) {
            for (const [k, v] of buckets.entries()) {
                if (v.resetAt <= now) buckets.delete(k);
            }
        }
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        return true;
    }
    if (existing.count >= maxRequests) return false;
    existing.count += 1;
    return true;
}

export function clientRateKey(request: Request, prefix: string): string {
    const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    const realIp = request.headers.get("x-real-ip")?.trim();
    return `${prefix}:${forwarded || realIp || "unknown"}`;
}
