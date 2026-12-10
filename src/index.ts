#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { setTimeout } from "node:timers/promises";
import { version } from "../package.json" with { type: "json" };
import { createTools, GetReviewInput, ReviewInput, TriageInput } from "./review.ts";

const instructions =
  "Call review_pull_request once after you push a pull request or new commits, before you report it ready.";

const annotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const tools = createTools({
  fetch,
  now: Date.now,
  sleep: (ms, signal) => setTimeout(ms, undefined, { signal }),
  env: process.env,
});

serveStdio(() => {
  const server = new McpServer({ name: "capy-review", version }, { instructions });

  server.registerTool(
    "review_pull_request",
    {
      description:
        "Ask Capy's review agent to review a GitHub pull request at its current head commit, wait up to wait_seconds, and return the pull request's open findings. Call it once after you push a pull request or new commits, before you report it ready. Every round it starts costs Capy review credits: low 1, medium 5, high 10. While a round is running, calling again joins it at no cost. After it has finished, calling again reviews the same commit again and is charged again, so use get_review to read a finished review. Capy also posts findings at or above the repository's posting threshold (medium by default) as review comments on the pull request. The pull request must be open and not a draft. If the review is still running when the wait ends, call get_review.",
      inputSchema: ReviewInput,
      annotations: { ...annotations, idempotentHint: false },
    },
    (args, ctx) => tools.reviewPullRequest(args, ctx.mcpReq.signal),
  );

  server.registerTool(
    "get_review",
    {
      description:
        "Read the current Capy review of a pull request: the latest round's status and every open finding on the pull request, including ones from earlier rounds. Never starts a review and never costs credits. If a round is still running it waits up to wait_seconds; call it again to keep waiting.",
      inputSchema: GetReviewInput,
      annotations: { ...annotations, readOnlyHint: true },
    },
    (args, ctx) => tools.getReview(args, ctx.mcpReq.signal),
  );

  server.registerTool(
    "triage_findings",
    {
      description:
        "Set the status of Capy review findings by id. resolved: you fixed it and pushed. irrelevant: a false positive or not applicable; give a reason, and Capy will not flag it again. open: reopen. Marking a finding resolved or irrelevant also resolves its review thread on GitHub.",
      inputSchema: TriageInput,
      annotations,
    },
    (args, ctx) => tools.triageFindings(args, ctx.mcpReq.signal),
  );

  return server;
});
