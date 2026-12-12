import type { z } from "zod";
import { errorResponse, requestIdFor } from "@/lib/http/api-response";
import { parseJsonBody, RequestValidationError } from "@/lib/http/request-validation";

/** The three waitlist routes answer alike: they never say whether an address is on the list. */
export async function handle<T extends z.ZodTypeAny>(
    request: Request,
    schema: T,
    work: (input: z.infer<T>, requestId: string) => Promise<Response>,
): Promise<Response> {
    const requestId = requestIdFor(request);
    try {
        return await work(await parseJsonBody(request, schema), requestId);
    } catch (error) {
        if (error instanceof RequestValidationError) {
            return errorResponse(requestId, 400, "INVALID_REQUEST", error.message, error.fields);
        }
        console.error("Waitlist request failed:", (error as { code?: string } | null)?.code ?? "UNKNOWN");
        return errorResponse(requestId, 503, "WAITLIST_UNAVAILABLE", "The waitlist is temporarily unavailable.");
    }
}
