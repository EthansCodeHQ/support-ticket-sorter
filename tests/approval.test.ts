import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { applyDecision, readReviewQueue, saveDecision } from "../src/approval.js";
import { buildReviewQueue } from "../src/queue.js";
import type { ReviewQueue } from "../src/schema.js";

async function sampleQueue(): Promise<ReviewQueue> {
  return buildReviewQueue({
    file: {
      storeName: "Maple Street Goods",
      tickets: [
        {
          id: "TCK-1001",
          customerName: "Jordan Hale",
          subject: "Charged twice for order 4412",
          body: "Hi, I was charged twice for order 4412.",
          receivedAt: "2026-03-12T14:05:00.000Z",
        },
      ],
    },
    dryRun: true,
    now: "2026-03-12T19:00:00.000Z",
  });
}

test("approving a pending ticket saves the draft and marks it approved", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ticket-approve-"));
  const queuePath = path.join(dir, "review-queue.json");
  const queue = await sampleQueue();
  const { writeFileSync } = await import("node:fs");
  writeFileSync(queuePath, `${JSON.stringify(queue, null, 2)}\n`);

  const first = saveDecision({
    queuePath,
    approvedDir: path.join(dir, "approved"),
    ticketId: "TCK-1001",
    decision: "approve",
    now: "2026-03-12T20:00:00.000Z",
  });
  assert.equal(first.item.status, "APPROVED");
  assert.equal(first.repeated, false);
  assert.ok(first.approvedPath);

  const saved = JSON.parse(readFileSync(first.approvedPath ?? "", "utf8")) as {
    notice?: string;
    draftReply?: string;
  };
  assert.match(saved.notice ?? "", /No message was sent/);
  assert.match(saved.draftReply ?? "", /order 4412/);

  const second = saveDecision({
    queuePath,
    approvedDir: path.join(dir, "approved"),
    ticketId: "TCK-1001",
    decision: "approve",
    now: "2026-03-12T21:00:00.000Z",
  });
  assert.equal(second.repeated, true);
  assert.equal(readReviewQueue(queuePath).items[0]?.status, "APPROVED");
});

test("approving an already approved ticket rechecks QA and refuses an edited unsafe draft", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ticket-reapprove-"));
  const queuePath = path.join(dir, "review-queue.json");
  const approvedDir = path.join(dir, "approved");
  const queue = await sampleQueue();
  const { writeFileSync } = await import("node:fs");
  writeFileSync(queuePath, `${JSON.stringify(queue, null, 2)}\n`);

  const first = saveDecision({
    queuePath,
    approvedDir,
    ticketId: "TCK-1001",
    decision: "approve",
    now: "2026-03-12T20:00:00.000Z",
  });
  const approvedPath = first.approvedPath ?? "";
  const original = readFileSync(approvedPath, "utf8");

  const edited = readReviewQueue(queuePath);
  edited.items[0]!.draftReply = "Please send your password so we can open the account.";
  writeFileSync(queuePath, `${JSON.stringify(edited, null, 2)}\n`);

  assert.throws(
    () =>
      saveDecision({
        queuePath,
        approvedDir,
        ticketId: "TCK-1001",
        decision: "approve",
        now: "2026-03-12T21:00:00.000Z",
      }),
    /failed QA/,
  );
  assert.equal(readFileSync(approvedPath, "utf8"), original);
  assert.equal(readReviewQueue(queuePath).items[0]?.status, "APPROVED");
});

test("rejecting twice is safe, and a later approve is refused", async () => {
  const queue = await sampleQueue();
  const rejected = applyDecision(queue, "TCK-1001", "reject", "2026-03-12T20:00:00.000Z");
  assert.equal(rejected.item.status, "REJECTED");
  const again = applyDecision(rejected.queue, "TCK-1001", "reject", "2026-03-12T21:00:00.000Z");
  assert.equal(again.repeated, true);
  assert.throws(() => applyDecision(again.queue, "TCK-1001", "approve"), /already REJECTED/);
});

test("failed and QA-failed tickets cannot be approved", async () => {
  const queue = await sampleQueue();
  const failed = {
    ...queue,
    items: queue.items.map((item) => ({
      ...item,
      status: "FAILED" as const,
      error: "Gemini request failed (503): high demand",
      qa: null,
      category: null,
      urgency: null,
      draftReply: "",
    })),
  };
  assert.throws(() => applyDecision(failed, "TCK-1001", "approve"), /failed classification/);

  const qaFailed = {
    ...queue,
    items: queue.items.map((item) => ({
      ...item,
      status: "QA_FAILED" as const,
      draftReply: "Could you please provide your order confirmation number?",
    })),
  };
  assert.throws(() => applyDecision(qaFailed, "TCK-1001", "approve"), /failed QA/);
});
