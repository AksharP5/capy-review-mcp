# capy-review-mcp

Unofficial community project. Not made, endorsed or supported by Capy (Scrapybara, Inc.) or by T3 Tools, Inc.

Disclosure: I'm a Capy Ambassador and get Capy Max free.

An MCP server that lets a coding agent ask Capy's review agent to review a GitHub pull request, wait for the result, read the findings and triage them. It works with any MCP client, including Claude Code, Codex, Cursor and T3 Code.

## Tools

| Tool | What it does | Costs credits |
| --- | --- | --- |
| `review_pull_request` | Starts a review of the pull request's current head commit, waits up to `wait_seconds` seconds, 45 by default and 600 at most, and returns the open findings. | Yes, when it starts a new round |
| `get_review` | Reads the latest round's status and every open finding on the pull request, from any round. Waits the same way if the round is still running. | Never |
| `triage_findings` | Marks findings `resolved`, `irrelevant` or `open`, with an optional reason. | Never |

The loop an agent runs: push, call `review_pull_request`, fix the real findings, push again, mark the false positives `irrelevant`, review again. Call `review_pull_request` once per pushed commit. While a round is running, another call joins it and costs nothing. Once the round has finished, another call for the same commit starts a new round and is charged again, so read a finished review with `get_review`. That is what Capy did in testing on 2026-12-09 with `tier` set; its API reference says a repeated start returns the existing round.

In that testing a low tier round on a small pull request took 2 to 4 minutes. With the default 45 second wait, `review_pull_request` usually returns while the review is still running, and `get_review` picks up the result.

Results are plain text with the highest severity first, at most 12,000 characters. Open findings from earlier rounds stay listed until their status changes. Capy also leaves notes, which name no defect; they are listed after the issues. The verdict and the finding text derive from the pull request, so they sit inside a randomly named tag that tells the agent to treat them as data.

## Before you install

**Bring your own key.** The server reads `CAPY_API_KEY` from its environment on each call. Create one in Capy under Settings, then API. Nothing in this repository grants access to anyone's Capy plan.

**What it costs.** A low tier review uses 1 review credit, medium 5 and high 10. Without `tier`, the repository's Capy setting decides. Each plan includes a monthly allowance of review credits, and reviews past it bill your organization's Capy credits for model tokens and machine time. A review result states the round's tier and credit cost once Capy reports them.

**What it does to the pull request.** Capy posts findings at or above the repository's posting threshold, medium by default, as review comments on GitHub. When a finding is marked `resolved` or `irrelevant`, Capy resolves the matching review thread.

**Least privilege.** Capy keys have no per-key scopes, so this server's three tools are the only limit on what a key can do through it. It cannot start threads or machines or change settings. For the key itself, create a Capy service user with role `read_write`, the narrowest project access that works and a monthly spend cap, then mint the key for that user. The spend cap is what stops overage once review credits run out. In testing, a `read_write` service user limited to one project could start a review and read it.

<!-- x-release-please-start-version -->

## Install

Every example pins a version and passes the key from your shell environment instead of writing it into a config file.

### Claude Code

In the project's `.mcp.json`:

```json
{
  "mcpServers": {
    "capy-review": {
      "command": "npx",
      "args": ["-y", "capy-review-mcp@0.1.0"],
      "env": { "CAPY_API_KEY": "${CAPY_API_KEY}" }
    }
  }
}
```

### Codex

In `~/.codex/config.toml`:

```toml
[mcp_servers.capy-review]
command = "npx"
args = ["-y", "capy-review-mcp@0.1.0"]
env_vars = ["CAPY_API_KEY"]
```

Codex gives a tool call 60 seconds by default, which is why the default wait is 45. To use a longer `wait_seconds`, add `tool_timeout_sec` above it, for example `tool_timeout_sec = 660` for the 600 second maximum.

### Cursor

In `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "capy-review": {
      "command": "npx",
      "args": ["-y", "capy-review-mcp@0.1.0"],
      "env": { "CAPY_API_KEY": "${env:CAPY_API_KEY}" }
    }
  }
}
```

### T3 Code

Ask an agent to add an MCP server named `capy-review` with command `npx` and args `-y`, `capy-review-mcp@0.1.0`. It can collect the key with `request_secret` and store it in T3 Code's secret store through `t3_mcp_server_update`, so the key never appears in chat or in `settings.json`. If you edit `mcpServers` yourself, set the env entry to `"CAPY_API_KEY": "${CAPY_API_KEY}"`. Start a new thread to load the server.

`bunx capy-review-mcp@0.1.0` works in place of `npx` anywhere above. The package runs on Node 22 or newer and has no runtime dependencies.

<!-- x-release-please-end -->

One line in a project's `AGENTS.md` makes agents use it:

```
After each push to a pull request, run review_pull_request once, and clear its high and medium findings before reporting it ready.
```

## Capy in T3 Code

This server covers reviews only. Two community packages by yazcaleb handle Capy threads:

| Want | Use | T3 Code setup |
| --- | --- | --- |
| Capy as a model provider on cloud machines | `capy-acp@0.3.1` | Settings, Providers, Add provider, Show more, Local ACP command: `npx` with args `-y`, `capy-acp@0.3.1`. Environment: `CAPY_API_KEY` (sensitive), `CAPY_ACP_WORKSPACE=cloud`. No Capy device needed. |
| Capy working on a folder on your machine | `capy-acp@0.3.1`, second instance | Same command without `CAPY_ACP_WORKSPACE`. Needs the Capy desktop app or `capy dock` on the machine, with the repository's folder linked. T3 Code usually starts threads in its own worktrees, which Capy refuses as unlinked; add `CAPY_ACP_ALLOW_WORKTREE_FALLBACK=1` and Capy works in a new worktree of the linked folder instead. Costs no machine minutes. |
| Any agent hands work to a Capy thread | `capy-mcp-server@0.1.1` | `mcpServers.capy`: `npx -y capy-mcp-server@0.1.1`, env `CAPY_API_KEY`. |
| Capy reviews the pull requests agents open | `capy-review-mcp` | `mcpServers.capy-review`, as above. |

Use `capy-acp` when you want to pick Capy as the agent for a thread. Use `capy-mcp-server` when another agent should start a Capy thread and follow it. Use this server when an agent should get its pull request reviewed. If you are writing a script that needs the whole Capy API, `@mlhacks/capy-mcp` exposes every endpoint as a tool. That is too many tools to load into an agent's context, but fine for scripts.

Cloud threads only run on GitHub repositories that belong to a Capy project. From any other repository, `capy-acp` answers "Open a project". Give each repository its own project: a thread is started with the project, not the repository, so a cloud machine for a project with several repositories clones all of them and the agent has to guess which one you meant. In testing on 2026-12-09, a thread in a 12-repository project took about 2 minutes to start; the same thread in a one-repository project answered in 18 seconds. Projects can only be created in Capy's web app; the API lists them but cannot create or edit them.

## Limits

These come from Capy's public API as of 2026-12-09.

- The API takes no review instructions. Commenting `@capy review <text>` on the pull request does.
- The API does not report how many review credits remain.
- There is no documented way to review without posting to GitHub.
- Keys have no per-key scopes.
- There is no review event stream, so the server polls every 5 seconds while it waits.

## Security

- The key comes only from `CAPY_API_KEY`. The server sends it only to `https://api.capy.ai`, refuses redirects, and never puts it in a result.
- The server reads no files, writes no files, starts no processes and reads no other environment variables.
- The published package is one bundled file built from the committed lockfile.

## Development

```sh
bun install --frozen-lockfile
bun run typecheck
bun run lint
bun test
bun run build
```

Releases are cut by Release Please from Conventional Commit messages (`fix:` for a patch, `feat:` for a minor version) and published to npm from GitHub Actions with provenance. CI checks every pull request for a Conventional Commit title, a branch name of at most three hyphenated words, and no emojis, `Co-authored-by` trailers or AI attribution in the title, description or commits.

Bun is the dev toolchain only. `src/` uses Node APIs, and the typecheck fails if it uses a Bun API. The tests run against a fake Capy, and one test starts `node dist/index.js` and speaks MCP to it over stdio.

Built only from Capy's public documentation and `openapi.json` as of 2026-12-09. Capy's Terms of Service govern use of its API.

## License

MIT
