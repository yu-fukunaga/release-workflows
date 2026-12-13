// Tests for the pure functions in plan.mjs. Run: node --test .github/actions/plan/
// No git or GitHub API calls: API results are passed as plain data.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  buildOutputs,
  decideBump,
  collectCommitSubjects,
  calcNextVersion,
  pickLatestTag,
  collectPullNumbers,
  buildRevisionRange,
} from "./plan.mjs";

describe("decideBump", () => {
  test("feat is minor", () => {
    assert.equal(decideBump(["fix: a", "feat: b"]), "minor");
  });
  test("feat with a scope is minor", () => {
    assert.equal(decideBump(["feat(api): b"]), "minor");
  });
  test("any type with ! is minor", () => {
    assert.equal(decideBump(["fix!: a"]), "minor");
    assert.equal(decideBump(["chore(deps)!: a"]), "minor");
  });
  test("feature is patch (only feat counts)", () => {
    assert.equal(decideBump(["feature: x"]), "patch");
  });
  test("the type must start the subject and be lowercase", () => {
    assert.equal(decideBump(["✨ feat: emoji first", "Feat: capital"]), "patch");
  });
  test("anything else, or no subjects, is patch", () => {
    assert.equal(decideBump(["fix: a", "docs: b", "no prefix"]), "patch");
    assert.equal(decideBump([]), "patch");
  });
});

describe("calcNextVersion", () => {
  test("first release is 0.1.0", () => {
    assert.equal(calcNextVersion("", "minor"), "0.1.0");
  });
  test("bumps each level", () => {
    assert.equal(calcNextVersion("1.2.3", "patch"), "1.2.4");
    assert.equal(calcNextVersion("1.2.3", "minor"), "1.3.0");
    assert.equal(calcNextVersion("1.2.3", "major"), "2.0.0");
  });
});

describe("pickLatestTag", () => {
  test("ignores rc tags and tags like v1", () => {
    assert.equal(pickLatestTag(["v1", "v1.2.3", "v1.3.0-rc.1"], ""), "v1.2.3");
  });
  test("compares versions as numbers, not strings", () => {
    assert.equal(pickLatestTag(["v1.9.0", "v1.10.0"], ""), "v1.10.0");
  });
  test("only tags with the prefix", () => {
    assert.equal(pickLatestTag(["v9.0.0", "server/v2.0.0", "server/v2.1.0-rc"], "server/"), "server/v2.0.0");
  });
  test("empty when there are no tags", () => {
    assert.equal(pickLatestTag([], ""), "");
  });
});

describe("buildRevisionRange", () => {
  test("after both base and the latest tag when base is usable", () => {
    assert.deepEqual(buildRevisionRange("v0.1.0", "abc", true), ["abc..HEAD", "^v0.1.0"]);
  });
  test("after the latest tag otherwise", () => {
    assert.deepEqual(buildRevisionRange("v0.1.0", "abc", false), ["v0.1.0..HEAD"]);
    assert.deepEqual(buildRevisionRange("v0.1.0", "", false), ["v0.1.0..HEAD"]);
  });
});

describe("collectPullNumbers", () => {
  test("unique, in ascending order", () => {
    const commits = [
      { sha: "s1", pulls: [13], subject: "PR 13" },
      { sha: "s2", pulls: [12], subject: "PR 12, first" },
      { sha: "s3", pulls: [12], subject: "PR 12, second" }, // e.g. a regular merge
      { sha: "s4", pulls: [], subject: "fix: direct push" },
    ];
    assert.deepEqual(collectPullNumbers(commits), [12, 13]);
  });
  test("empty when there are no PRs", () => {
    assert.deepEqual(collectPullNumbers([{ sha: "s1", pulls: [], subject: "fix: a" }]), []);
    assert.deepEqual(collectPullNumbers([]), []);
  });
});

describe("collectCommitSubjects", () => {
  test("uses the subjects inside a PR, and a direct push's own subject", () => {
    const commits = [
      { sha: "s1", pulls: [12], subject: "Free title (#12)" }, // squash merge: subject not used
      { sha: "s2", pulls: [], subject: "feat!: direct push" },
    ];
    const prCommitSubjects = { 12: ["fix: a", "feat: b"] };
    assert.deepEqual(collectCommitSubjects(commits, prCommitSubjects), ["feat!: direct push", "fix: a", "feat: b"]);
  });
  test("combines several merged PRs", () => {
    const commits = [
      { sha: "s1", pulls: [13], subject: "PR 13" },
      { sha: "s2", pulls: [12], subject: "PR 12" },
    ];
    const prCommitSubjects = { 12: ["fix: a"], 13: ["feat: b"] };
    assert.deepEqual(collectCommitSubjects(commits, prCommitSubjects), ["fix: a", "feat: b"]);
  });
});

describe("buildOutputs", () => {
  test("bumps from the latest tag", () => {
    assert.deepEqual(buildOutputs("", "v0.1.0", "minor"), {
      "latest-tag": "v0.1.0",
      "should-release": "true",
      bump: "minor",
      "next-tag": "v0.2.0",
    });
  });
  test("with a prefix", () => {
    assert.equal(buildOutputs("server/", "server/v2.0.0", "patch")["next-tag"], "server/v2.0.1");
  });
  test("first release is v0.1.0", () => {
    assert.equal(buildOutputs("", "", "patch")["next-tag"], "v0.1.0");
  });
});
