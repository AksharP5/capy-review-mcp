import { z } from "zod";

const API = "https://api.capy.ai/api/v1";
const REQUEST_TIMEOUT_MS = 15_000;
const RETRY_DELAY_MS = 2_000;

// Only the fields this server reads. The API sends null where its schema says optional,
// and enums are plain strings so a new value never fails a parse.
const Finding = z.object({
  id: z.string(),
  kind: z.string(),
  status: z.string(),
  severity: z.string().nullish(),
  confidence: z.string().nullish(),
  category: z.string().nullish(),
  summary: z.string().nullish(),
  detail: z.string().nullish(),
  suggestion: z.string().nullish(),
  file: z.string().nullish(),
  line: z.number().nullish(),
  startLine: z.number().nullish(),
  files: z.array(z.string()).nullish(),
  githubCommentUrl: z.string().nullish(),
});

const Round = z.object({
  requestId: z.string(),
  status: z.string(),
  tier: z.string().nullish(),
  title: z.string().nullish(),
  headSha: z.string().nullish(),
  failureReason: z.string().nullish(),
  failureMessage: z.string().nullish(),
  createdAt: z.string().nullish(),
});

const PullReviewState = z.object({
  currentRequestId: z.string().nullish(),
  rounds: z.array(Round),
  findings: z.array(Finding),
});

const ReviewStarted = z.object({ requestId: z.string(), adopted: z.boolean().nullish() });

const ErrorBody = z.object({
  _tag: z.string().optional().catch(undefined),
  message: z.string().optional().catch(undefined),
  reason: z.string().optional().catch(undefined),
  retryAfterSeconds: z.number().optional().catch(undefined),
});

export const Tier = z.enum(["low", "medium", "high"]);
export const FindingStatus = z.enum(["resolved", "irrelevant", "open"]);

export type Finding = z.infer<typeof Finding>;
export type Round = z.infer<typeof Round>;
export type PullReviewState = z.infer<typeof PullReviewState>;
export type Tier = z.infer<typeof Tier>;
export type FindingUpdate = { findingId: string; status: z.infer<typeof FindingStatus>; reason?: string | undefined };

export class CapyApiError extends Error {
  constructor(
    readonly status: number,
    readonly tag: string,
    readonly detail?: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(`Capy API error ${status} ${tag}`);
  }
}

export type Platform = {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  now: () => number;
  sleep: (ms: number, signal: AbortSignal) => Promise<unknown>;
};

type Call = Platform & { key: string; deadline: number; signal: AbortSignal };

// Reads and triage are idempotent, and a repeated start joins the round while it runs,
// so transient failures are retried until the deadline.
async function request<T extends z.ZodType>(call: Call, schema: T, path: string, body?: unknown): Promise<z.infer<T>> {
  for (;;) {
    let response: Response | undefined;
    let json: unknown;
    try {
      response = await call.fetch(`${API}${path}`, {
        method: body === undefined ? "GET" : "POST",
        redirect: "error",
        headers: {
          authorization: `Bearer ${call.key}`,
          accept: "application/json",
          ...(body !== undefined && { "content-type": "application/json" }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        signal: AbortSignal.any([
          call.signal,
          AbortSignal.timeout(Math.max(1, Math.min(REQUEST_TIMEOUT_MS, call.deadline - call.now()))),
        ]),
      });
      // An empty or HTML body is a SyntaxError and the status still says what happened;
      // a body that fails mid-read is a dropped connection like any other.
      json = await response.json().catch((error: unknown) => {
        if (error instanceof SyntaxError) return undefined;
        throw error;
      });
    } catch (cause) {
      if (call.signal.aborted) throw cause;
      response = undefined;
    }

    let error: CapyApiError;
    let retryMs = RETRY_DELAY_MS;
    if (!response) {
      error = new CapyApiError(0, "client/Unreachable");
    } else if (response.ok) {
      const parsed = schema.safeParse(json);
      if (parsed.success) return parsed.data;
      throw new CapyApiError(response.status, "client/UnreadableResponse");
    } else {
      const { _tag = "unknown", message, reason, retryAfterSeconds } = ErrorBody.safeParse(json).data ?? {};
      const retryAfter =
        response.status === 429
          ? Math.max(1, (retryAfterSeconds ?? Number(response.headers.get("retry-after"))) || 1)
          : undefined;
      error = new CapyApiError(response.status, _tag, message ?? reason, retryAfter);
      if (retryAfter !== undefined) retryMs = retryAfter * 1000;
      else if (![502, 503, 504].includes(response.status)) throw error;
    }
    if (call.now() + retryMs >= call.deadline) throw error;
    await call.sleep(retryMs, call.signal);
  }
}

export function capyClient(call: Call, repo: string, prNumber: number) {
  return {
    startReview: (tier?: Tier) => request(call, ReviewStarted, "/reviews", { repo, prNumber, tier }),
    getPull: () =>
      request(
        call,
        PullReviewState.nullable(),
        `/reviews/pulls?${new URLSearchParams({ repo, prNumber: String(prNumber) })}`,
      ),
    updateStatuses: (updates: FindingUpdate[]) =>
      request(call, PullReviewState, "/reviews/findings/status", { repo, prNumber, updates }),
  };
}

export type CapyClient = ReturnType<typeof capyClient>;
