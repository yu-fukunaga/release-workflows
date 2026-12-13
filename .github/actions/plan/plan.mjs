#!/usr/bin/env node
/**
 * Decides whether to release and what the next tag is, and writes it to $GITHUB_OUTPUT.
 *
 * Env:
 *   TAG_PREFIX    Tag prefix such as "server/". Empty means vX.Y.Z.
 *   PATHSPECS     Git pathspecs, one per line. Empty means the whole repository.
 *   BUMP          major, minor or patch. When set, commits are not inspected.
 *   BASE_SHA      Inspect only commits after this one. Empty means since the latest tag.
 *   GH_TOKEN      Token for gh api.
 *   GITHUB_REPOSITORY, GITHUB_OUTPUT   Set by GitHub Actions.
 *
 * Outputs:
 *   should-release=true:  latest-tag, bump, next-tag
 *   should-release=false: latest-tag
 *
 * Needs the full history (fetch-depth: 0). No npm dependencies.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// --- Main ---

function main() {
  const prefix = process.env.TAG_PREFIX ?? "";
  const pathspecs = splitLines(process.env.PATHSPECS ?? "");
  if (pathspecs.length === 0) pathspecs.push(".");

  const latestTag = pickLatestTag(splitLines(git("tag", "--list", `${prefix}v[0-9]*`, "--merged", "HEAD")), prefix);

  // Nothing changed since the latest tag (reverts included): no release.
  const unchangedSinceLatestTag = latestTag && gitSucceeds("diff", "--quiet", latestTag, "HEAD", "--", ...pathspecs);
  if (unchangedSinceLatestTag) {
    writeOutputs({ "latest-tag": latestTag, "should-release": "false" });
    return;
  }

  // Without BUMP, infer it from commit subjects. The first release is always 0.1.0.
  let bump = process.env.BUMP || "";
  if (!bump && latestTag) {
    const base = process.env.BASE_SHA ?? "";
    // Ignore a base that is gone from history, e.g. after a force push.
    const baseIsInHistory = base !== "" && gitSucceeds("merge-base", "--is-ancestor", base, "HEAD");
    const revs = buildRevisionRange(latestTag, base, baseIsInHistory);

    const commits = fetchCommits(revs, pathspecs);
    const prCommitSubjects = fetchCommitSubjectsInPulls(collectPullNumbers(commits));
    bump = decideBump(collectCommitSubjects(commits, prCommitSubjects));
  }

  writeOutputs(buildOutputs(prefix, latestTag, bump || "patch"));
}

// --- Pure functions ---

/** Highest vX.Y.Z tag; others such as v1.2.3-rc.1 or v1 are ignored. Empty if none. */
export function pickLatestTag(tags, prefix) {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^${escaped}v(\\d+)\\.(\\d+)\\.(\\d+)$`);
  let highest = null; // { tag, version }
  for (const tag of tags) {
    const m = pattern.exec(tag);
    if (!m) continue;
    const version = m.slice(1).map(Number);
    if (!highest || compareVersions(version, highest.version) > 0) {
      highest = { tag, version };
    }
  }
  return highest?.tag ?? "";
}

const compareVersions = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** Outputs for a release. */
export function buildOutputs(prefix, latestTag, bump) {
  const current = latestTag.slice(`${prefix}v`.length);
  return {
    "latest-tag": latestTag,
    "should-release": "true",
    bump,
    "next-tag": `${prefix}v${calcNextVersion(current, bump)}`,
  };
}

/** Bumps "X.Y.Z". With no current version, returns 0.1.0. */
export function calcNextVersion(current, bump) {
  if (!current) return "0.1.0";
  const [major, minor, patch] = current.split(".").map(Number);
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** Revision range for git log: after both base and the latest tag, or after the latest tag only. */
export function buildRevisionRange(latestTag, base, baseIsInHistory) {
  if (base && baseIsInHistory) return [`${base}..HEAD`, `^${latestTag}`];
  return [`${latestTag}..HEAD`];
}

/** Unique PR numbers in ascending order. commits: [{ sha, pulls: [number], subject }] */
export function collectPullNumbers(commits) {
  const numbers = new Set(commits.flatMap((c) => c.pulls));
  return [...numbers].sort((a, b) => a - b);
}

/**
 * Subjects to judge. Squash merges leave no PR commits on main, so PR commits use the
 * subjects inside the PR; direct pushes use their own subject.
 * prCommitSubjects: { [prNumber]: [subject] }
 */
export function collectCommitSubjects(commits, prCommitSubjects) {
  const direct = commits.filter((c) => c.pulls.length === 0).map((c) => c.subject);
  const fromPulls = collectPullNumbers(commits).flatMap((n) => prCommitSubjects[n] ?? []);
  return [...direct, ...fromPulls];
}

// "feat:" or any breaking "type!:" at the very start of the subject.
const MINOR = /^(feat(\([^)]*\))?!?|[A-Za-z]+(\([^)]*\))?!):/;

/** "minor" or "patch"; major is never chosen automatically. */
export function decideBump(subjects) {
  return subjects.some((s) => MINOR.test(s)) ? "minor" : "patch";
}

const splitLines = (text) => text.split("\n").filter(Boolean);

// --- I/O: git and GitHub API ---

/** Commits in the range with the PRs they were merged from. One API call per commit. */
function fetchCommits(revs, pathspecs) {
  const repo = process.env.GITHUB_REPOSITORY;
  return splitLines(git("log", "--format=%H%x09%s", ...revs, "--", ...pathspecs)).map((line) => {
    const [sha, subject] = line.split("\t");
    const pulls = splitLines(ghApi(`repos/${repo}/commits/${sha}/pulls`, ".[] | select(.merged_at != null) | .number"));
    return { sha, pulls: pulls.map(Number), subject };
  });
}

/** Commit subjects inside each PR. One API call per PR. */
function fetchCommitSubjectsInPulls(numbers) {
  const repo = process.env.GITHUB_REPOSITORY;
  const result = {};
  for (const n of numbers) {
    result[n] = splitLines(
      ghApi(`repos/${repo}/pulls/${n}/commits`, '.[].commit.message | split("\\n")[0]', { paginate: true }),
    );
  }
  return result;
}

function writeOutputs(outputs) {
  const text = Object.entries(outputs)
    .map(([key, value]) => `${key}=${value}\n`)
    .join("");
  appendFileSync(process.env.GITHUB_OUTPUT, text);
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" });
}

/** Whether git exits with 0. */
function gitSucceeds(...args) {
  return spawnSync("git", args, { stdio: "ignore" }).status === 0;
}

function ghApi(path, jq, { paginate = false } = {}) {
  const args = ["api", ...(paginate ? ["--paginate"] : []), path, "--jq", jq];
  return execFileSync("gh", args, { encoding: "utf8" });
}

// --- Entry point ---

// Skip when imported by tests.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
