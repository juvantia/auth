import { NextRequest } from "next/server";
import { withSession } from "supertokens-node/nextjs";
import { z } from "zod";
import { errorResponse, requestIdFor, successResponse } from "@/lib/http/api-response";
import { SCOPE_DETAILS, normalizeUserCode } from "@/lib/oauth/constants";
import { decideDeviceAuthorization, getDeviceAuthorizationByUserCode } from "@/lib/oauth/store";
import { ensureSuperTokensInitialized } from "@/lib/supertokens-server";

ensureSuperTokensInitialized();

const verifyDecisionSchema = z
    .object({
        user_code: z.string().min(4).max(32),
        decision: z.enum(["approve", "deny"]),
    })
    .strict();

export async function GET(request: NextRequest) {
    const requestId = requestIdFor(request);
    return withSession(
        request,
        async (sessionError, session) => {
            if (sessionError || !session) {
                return errorResponse(requestId, 401, "AUTHENTICATION_REQUIRED", "A valid session is required.");
            }
            const rawCode = request.nextUrl.searchParams.get("user_code") || "";
            const normalized = normalizeUserCode(rawCode);
            if (!normalized) {
                return errorResponse(requestId, 400, "INVALID_USER_CODE", "Enter the 8-character device code.");
            }
            const record = await getDeviceAuthorizationByUserCode(normalized);
            if (!record || record.status !== "pending") {
                return errorResponse(
                    requestId,
                    404,
                    "DEVICE_CODE_NOT_FOUND",
                    "This device code is invalid, expired, or already used.",
                );
            }
            return successResponse(requestId, {
                userCode: record.userCode,
                clientId: record.clientId,
                clientName: record.clientName,
                expiresAt: record.expiresAt,
                scopes: record.scopes.map((scope) => ({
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
            const parsed = verifyDecisionSchema.safeParse(await request.json().catch(() => undefined));
            if (!parsed.success) {
                return errorResponse(requestId, 400, "INVALID_REQUEST", "Provide a valid user_code and decision.");
            }
            const updated = await decideDeviceAuthorization({
                userCode: parsed.data.user_code,
                userId: session.getUserId(),
                approve: parsed.data.decision === "approve",
            });
            if (!updated) {
                return errorResponse(
                    requestId,
                    404,
                    "DEVICE_CODE_NOT_FOUND",
                    "This device code is invalid, expired, or already used.",
                );
            }
            return successResponse(requestId, {
                status: parsed.data.decision === "approve" ? "approved" : "denied",
            });
        },
        { sessionRequired: false },
    );
}
