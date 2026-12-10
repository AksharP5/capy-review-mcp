import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { MISSING_KEY } from "../src/review.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

const ToolList = z.object({
  tools: z.array(
    z.object({ name: z.string(), inputSchema: z.object({ properties: z.record(z.string(), z.unknown()) }) }),
  ),
});
const Bounded = z.object({ default: z.number(), maximum: z.number() });

const schemaNames = (schema: unknown): string[] => {
  if (Array.isArray(schema)) return schema.flatMap(schemaNames);
  if (typeof schema !== "object" || schema === null) return [];
  return Object.entries(schema).flatMap(([key, value]: [string, unknown]) => [
    ...(key === "properties" && typeof value === "object" && value !== null ? Object.keys(value) : []),
    ...(key === "enum" && Array.isArray(value) ? value.map(String) : []),
    ...schemaNames(value),
  ]);
};

const session = { responses: new Map<number, { result: Record<string, unknown> }>(), exitCode: -1, stderr: "" };

beforeAll(async () => {
  const build = Bun.spawnSync(["bun", "run", "build"], { cwd: root, stdout: "ignore", stderr: "pipe" });
  if (build.exitCode !== 0) throw new Error(build.stderr.toString());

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

  let buffered = "";
  for await (const chunk of server.stdout.pipeThrough(new TextDecoderStream())) {
    buffered += chunk;
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines) {
      const message = JSON.parse(line);
      session.responses.set(message.id, message);
    }
    if (session.responses.has(3)) break;
  }
  server.stdin.end();
  session.exitCode = await server.exited;
  session.stderr = await new Response(server.stderr).text();
});

describe("built artifact", () => {
  test("starts under node without a key, lists three tools, and answers a call with the missing-key text", () => {
    // Guards: a broken shebang or bundle, and a startup that needs CAPY_API_KEY.
    const { responses, exitCode, stderr } = session;
    expect(exitCode).toBe(0);

    expect(responses.get(1)?.result.serverInfo).toMatchObject({ name: "capy-review" });
    const tools = responses.get(2)?.result.tools as { name: string }[];
    expect(tools.map((t) => t.name)).toEqual(["review_pull_request", "get_review", "triage_findings"]);
    expect(responses.get(3)?.result).toEqual({ content: [{ type: "text", text: MISSING_KEY }], isError: true });
    expect(stderr).toBe("");
  });

  test("the npm package ships the bundle, README, LICENSE and package.json, and nothing else", () => {
    // Guards: a `files` change that drops dist or publishes sources, tests or scratch files.
    const pack = Bun.spawnSync(["npm", "pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: root });
    const [packed] = z
      .array(z.object({ files: z.array(z.object({ path: z.string() })) }))
      .parse(JSON.parse(pack.stdout.toString()));
    expect(packed?.files.map((f) => f.path).toSorted()).toEqual([
      "LICENSE",
      "README.md",
      "dist/index.js",
      "package.json",
    ]);
  });

  test("the README's tool table names every registered tool, and every name it mentions is real", () => {
    // Guards: a tool, parameter, enum value, default or bound that changes in code but not in the README.
    const { tools } = ToolList.parse(session.responses.get(2)?.result);
    const readme = readFileSync(`${root}README.md`, "utf8");
    const start = readme.indexOf("## Tools");
    const section = readme.slice(start, readme.indexOf("\n## ", start));
    const rows = [...section.matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]);
    expect(rows).toEqual(tools.map((t) => t.name));

    const known = new Set([...tools.map((t) => t.name), ...tools.flatMap((t) => schemaNames(t.inputSchema))]);
    const mentioned = [...section.matchAll(/`([a-z_]+)`/g)].map((m) => m[1] ?? "");
    expect(mentioned.filter((name) => !known.has(name))).toEqual([]);

    const wait = Bounded.parse(tools[0]?.inputSchema.properties.wait_seconds);
    expect(section).toContain(`${wait.default} by default and ${wait.maximum} at most`);
  });
});
