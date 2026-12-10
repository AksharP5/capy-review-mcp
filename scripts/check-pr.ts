import { readFileSync } from "node:fs";
import { z } from "zod";

export const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F/u;
export const TYPOGRAPHY = /[\u2014\u2018\u2019\u201C\u201D]/;
const TITLE = /^(feat|fix|docs|style|refactor|test|chore|perf|ci|build|revert)(\([\w.-]+\))?!?: \S/;
const BRANCH = /^[a-z0-9]+(-[a-z0-9]+){0,2}$/;
const ATTRIBUTION =
  /^\s*co-authored-by:|generated (with|by) \[?(claude|codex|cursor|copilot|chatgpt|gemini|aider|capy)/im;

const Event = z.object({
  repository: z.object({ full_name: z.string() }),
  pull_request: z.object({
    number: z.int(),
    title: z.string(),
    body: z.string().nullable(),
    head: z.object({ ref: z.string() }),
  }),
});
const Commits = z.array(z.object({ commit: z.object({ message: z.string() }) }));

type PullRequest = { title: string; body: string | null; branch: string; commits: string[] };

export function pullRequestProblems({ title, body, branch, commits }: PullRequest) {
  const texts = [
    { where: "title", text: title },
    { where: "description", text: body ?? "" },
    ...commits.map((text) => ({ where: `commit "${text.split("\n")[0]}"`, text })),
  ];
  return [
    !TITLE.test(title) && `Title "${title}" is not a Conventional Commit: <type>(<scope>)?: <summary>.`,
    !BRANCH.test(branch) &&
      !branch.startsWith("release-please--") &&
      `Branch "${branch}" should be at most three lowercase words joined by hyphens, with no slashes.`,
    ...texts.flatMap(({ where, text }) => [
      EMOJI.test(text) && `The ${where} contains an emoji.`,
      TYPOGRAPHY.test(text) && `The ${where} contains an em dash or a curly quote.`,
      text.includes("file://") && `The ${where} links a local file, which reviewers cannot open.`,
      ATTRIBUTION.test(text) && `The ${where} contains a Co-authored-by trailer or an AI attribution footer.`,
    ]),
  ].filter((problem) => typeof problem === "string");
}

if (import.meta.main) {
  const { repository, pull_request: pr } = Event.parse(
    JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? "", "utf8")),
  );
  const response = await fetch(
    `https://api.github.com/repos/${repository.full_name}/pulls/${pr.number}/commits?per_page=100`,
    {
      headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" },
    },
  );
  if (!response.ok) throw new Error(`Listing commits failed: ${response.status} ${await response.text()}`);
  const problems = pullRequestProblems({
    title: pr.title,
    body: pr.body,
    branch: pr.head.ref,
    commits: Commits.parse(await response.json()).map((c) => c.commit.message),
  });
  for (const problem of problems) console.error(`::error::${problem}`);
  if (problems.length) process.exitCode = 1;
}
