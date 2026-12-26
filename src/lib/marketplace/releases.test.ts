import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";
import type { ReviewActor, ReviewDatabaseClient } from "@/lib/review/types";
import { RELEASES_SQLITE_DDL, RELEASES_SQLITE_INDEX_DDL } from "./releases-ddl";
import {
  compareReleaseTags,
  currentPublicRelease,
  decideRelease,
  parseCommitSha,
  parseReleaseTag,
  proposeRelease,
} from "./releases";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

const publisher: ReviewActor = { id: "u-author", handle: "author", roles: ["editor"] };
const reviewer: ReviewActor = { id: "u-reviewer", handle: "reviewer", roles: ["reviewer"] };
const otherReviewer: ReviewActor = { id: "u-reviewer-2", handle: "reviewer2", roles: ["reviewer"] };
const reader: ReviewActor = { id: "u-reader", handle: "reader", roles: ["user"] };

async function createDb(): Promise<ReviewDatabaseClient> {
  const libsql = createClient({ url: ":memory:" });
  await libsql.execute(RELEASES_SQLITE_DDL);
  await libsql.execute(RELEASES_SQLITE_INDEX_DDL);
  return {
    execute: async (input) => {
      const q = typeof input === "string" ? { sql: input, args: [] } : { sql: input.sql, args: input.args ?? [] };
      const result = await libsql.execute({ sql: q.sql, args: q.args as never[] });
      const rows = result.rows.map((row) =>
        Object.fromEntries(result.columns.map((column, i) => [column, row[i]])),
      );
      return { rows };
    },
  };
}

test("parseReleaseTag accepts vX.Y.Z only", () => {
  assert.equal(parseReleaseTag("v1.2.3"), "v1.2.3");
  assert.throws(() => parseReleaseTag("1.2.3"), /Invalid release tag/);
  assert.throws(() => parseReleaseTag("v1.2"), /Invalid release tag/);
  assert.throws(() => parseReleaseTag("v01.2.3"), /Invalid release tag/);
  assert.throws(() => parseReleaseTag("main"), /Invalid release tag/);
});

test("parseCommitSha requires 40 lowercase hex characters", () => {
  assert.equal(parseCommitSha(SHA_A), SHA_A);
  assert.throws(() => parseCommitSha("abc"), /Invalid commit sha/);
  assert.throws(() => parseCommitSha("A".repeat(40)), /Invalid commit sha/);
});

test("compareReleaseTags orders numerically, not lexically", () => {
  assert.ok(compareReleaseTags("v1.10.0", "v1.9.0") > 0);
  assert.equal(compareReleaseTags("v2.0.0", "v2.0.0"), 0);
  assert.ok(compareReleaseTags("v1.0.1", "v1.1.0") < 0);
});

test("a publisher proposes a release that stays pending until a reviewer approves it", async () => {
  const db = await createDb();
  const proposed = await proposeRelease({ tag: "v1.0.0", commitSha: SHA_A }, publisher, db);
  assert.equal(proposed.status, "pending");
  assert.equal(proposed.proposedById, "u-author");
  assert.equal(await currentPublicRelease(db), null, "nothing is public before approval");

  const approved = await decideRelease(proposed.id, { decision: "approve" }, reviewer, db);
  assert.equal(approved.status, "approved");
  assert.equal(approved.decidedById, "u-reviewer");
  const current = await currentPublicRelease(db);
  assert.equal(current?.tag, "v1.0.0");
  assert.equal(current?.commitSha, SHA_A);
});

test("the author cannot approve their own release (4 eyes), even with reviewer role", async () => {
  const db = await createDb();
  const selfReviewer: ReviewActor = { id: "u-author", handle: "author", roles: ["editor", "reviewer"] };
  const proposed = await proposeRelease({ tag: "v1.0.0", commitSha: SHA_A }, selfReviewer, db);
  await assert.rejects(
    decideRelease(proposed.id, { decision: "approve" }, selfReviewer, db),
    /Author cannot approve own release/,
  );
});

test("a user without publish or review capability cannot propose or decide", async () => {
  const db = await createDb();
  await assert.rejects(proposeRelease({ tag: "v1.0.0", commitSha: SHA_A }, reader, db), /publisher role/);
  const proposed = await proposeRelease({ tag: "v1.0.0", commitSha: SHA_A }, publisher, db);
  await assert.rejects(decideRelease(proposed.id, { decision: "approve" }, reader, db), /Reviewer role/);
});

test("a rejection requires a comment and leaves nothing public", async () => {
  const db = await createDb();
  const proposed = await proposeRelease({ tag: "v1.0.0", commitSha: SHA_A }, publisher, db);
  await assert.rejects(decideRelease(proposed.id, { decision: "reject" }, reviewer, db), /comment required/);
  const rejected = await decideRelease(proposed.id, { decision: "reject", comment: "no" }, reviewer, db);
  assert.equal(rejected.status, "rejected");
  assert.equal(await currentPublicRelease(db), null);
});

test("a decided release cannot be decided again", async () => {
  const db = await createDb();
  const proposed = await proposeRelease({ tag: "v1.0.0", commitSha: SHA_A }, publisher, db);
  await decideRelease(proposed.id, { decision: "approve" }, reviewer, db);
  await assert.rejects(
    decideRelease(proposed.id, { decision: "approve" }, otherReviewer, db),
    /not active/,
  );
});

test("approved tags must strictly increase; a lower or equal tag is refused", async () => {
  const db = await createDb();
  const first = await proposeRelease({ tag: "v1.10.0", commitSha: SHA_A }, publisher, db);
  await decideRelease(first.id, { decision: "approve" }, reviewer, db);
  await assert.rejects(proposeRelease({ tag: "v1.9.0", commitSha: SHA_B }, publisher, db), /greater than the approved v1.10.0/);
  await assert.rejects(proposeRelease({ tag: "v1.10.0", commitSha: SHA_B }, publisher, db), /greater than the approved/);
  const next = await proposeRelease({ tag: "v1.11.0", commitSha: SHA_B }, publisher, db);
  await decideRelease(next.id, { decision: "approve" }, reviewer, db);
  assert.equal((await currentPublicRelease(db))?.tag, "v1.11.0");
});

test("a second pending proposal for the same tag is refused", async () => {
  const db = await createDb();
  await proposeRelease({ tag: "v1.0.0", commitSha: SHA_A }, publisher, db);
  await assert.rejects(proposeRelease({ tag: "v1.0.0", commitSha: SHA_B }, publisher, db), /already exists/);
});
