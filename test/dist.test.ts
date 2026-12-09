import { beforeAll, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { MISSING_KEY } from "../src/review.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

beforeAll(() => {
  const build = Bun.spawnSync(["bun", "run", "build"], { cwd: root, stdout: "ignore", stderr: "pipe" });
  if (build.exitCode !== 0) throw new Error(build.stderr.toString());
});

describe("built artifact", () => {
  test("starts under node without a key, lists three tools, and answers a call with the missing-key text", async () => {
    // Guards: a broken shebang or bundle, and a startup that needs CAPY_API_KEY.
    const server = Bun.spawn(["node", "dist/index.js"], {
      cwd: root,
      env: { PATH: process.env.PATH ?? "" },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const messages = [
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "get_review", arguments: { repo: "acme/app", pr_number: 1 } },
      },
    ];
    server.stdin.write(messages.map((m) => `${JSON.stringify(m)}\n`).join(""));
    await server.stdin.flush();

    const responses = new Map<number, { result: Record<string, unknown> }>();
    let buffered = "";
    for await (const chunk of server.stdout.pipeThrough(new TextDecoderStream())) {
      buffered += chunk;
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        const message = JSON.parse(line);
        responses.set(message.id, message);
      }
      if (responses.has(3)) break;
    }
    server.stdin.end();
    expect(await server.exited).toBe(0);

    expect(responses.get(1)?.result.serverInfo).toMatchObject({ name: "capy-review" });
    const tools = responses.get(2)?.result.tools as { name: string }[];
    expect(tools.map((t) => t.name)).toEqual(["review_pull_request", "get_review", "triage_findings"]);
    expect(responses.get(3)?.result).toEqual({ content: [{ type: "text", text: MISSING_KEY }], isError: true });
    expect(await new Response(server.stderr).text()).toBe("");
  });
});
