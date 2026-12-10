import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { EMOJI, TYPOGRAPHY } from "../scripts/check-pr.ts";
import { version } from "../package.json" with { type: "json" };
import manifest from "../.release-please-manifest.json" with { type: "json" };

const root = fileURLToPath(new URL("..", import.meta.url));
const readme = readFileSync(`${root}README.md`, "utf8");

describe("repository text", () => {
  test("no tracked file contains an emoji, an em dash or a curly quote", () => {
    // Guards: emojis and AI-style typography slipping into code, tool text, docs or workflows.
    const files = Bun.spawnSync(["git", "ls-files", "-z"], { cwd: root }).stdout.toString().split("\0").filter(Boolean);
    expect(files.length).toBeGreaterThan(0);
    const offending = files.filter((file) => {
      const text = readFileSync(`${root}${file}`, "utf8");
      return EMOJI.test(text) || TYPOGRAPHY.test(text);
    });
    expect(offending).toEqual([]);
  });

  test("every README install pin is the package version and sits where Release Please rewrites it", () => {
    // Guards: install examples left on an old version, and other packages' pins rewritten by a release.
    const start = readme.indexOf("<!-- x-release-please-start-version -->");
    const end = readme.indexOf("<!-- x-release-please-end -->");
    const pins = [...readme.matchAll(/capy-review-mcp@(\S+?)[`"',\s]/g)];
    expect(manifest["."]).toBe(version);
    expect(pins.length).toBeGreaterThan(0);
    expect(pins.map((pin) => pin[1])).toEqual(pins.map(() => version));
    expect(pins.filter(({ index }) => index < start || index > end)).toEqual([]);
    expect([...readme.slice(start, end).matchAll(/(?:([\w.-]+)@)?\d+\.\d+\.\d+/g)].map((m) => m[1])).toEqual(
      pins.map(() => "capy-review-mcp"),
    );
  });
});
