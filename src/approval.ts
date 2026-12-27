import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { reviewDraft } from "./qa.js";
import {
  ApprovedDraftSchema,
  ReviewQueueSchema,
  formatZodError,
  type QueueItem,
  type ReviewQueue,
} from "./schema.js";

export const APPROVED_NOTICE = "Saved locally. No message was sent.";

export type Decision = "approve" | "reject";

export function readReviewQueue(filePath: string): ReviewQueue {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    throw new Error(`Could not read review queue: ${filePath}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Review queue is not valid JSON.");
  }

  const result = ReviewQueueSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Review queue failed validation: ${formatZodError(result.error)}`);
  }
  return result.data;
}

export function applyDecision(
  queue: ReviewQueue,
  ticketId: string,
  decision: Decision,
  now = new Date().toISOString(),
): { queue: ReviewQueue; item: QueueItem; repeated: boolean } {
  const index = queue.items.findIndex((item) => item.ticketId === ticketId);
  if (index === -1) {
    throw new Error(`Ticket ${ticketId} is not in the review queue.`);
  }

  const current = queue.items[index];
  if (!current) {
    throw new Error(`Ticket ${ticketId} is not in the review queue.`);
  }

  if (decision === "approve" && current.status === "APPROVED") {
    assertDraftPassesQa(current);
    return { queue, item: current, repeated: true };
  }
  if (decision === "reject" && current.status === "REJECTED") {
    return { queue, item: current, repeated: true };
  }

  if (decision === "approve") {
    assertCanApprove(current);
  } else {
    assertCanReject(current);
  }

  const updated: QueueItem = {
    ...current,
    status: decision === "approve" ? "APPROVED" : "REJECTED",
    decidedAt: now,
  };
  const items = queue.items.map((item, itemIndex) => (itemIndex === index ? updated : item));
  return {
    queue: ReviewQueueSchema.parse({ ...queue, items }),
    item: updated,
    repeated: false,
  };
}

export function saveDecision(options: {
  queuePath: string;
  approvedDir: string;
  ticketId: string;
  decision: Decision;
  now?: string;
}): { item: QueueItem; repeated: boolean; approvedPath?: string } {
  const queue = readReviewQueue(options.queuePath);
  const result = applyDecision(queue, options.ticketId, options.decision, options.now);
  writeQueue(options.queuePath, result.queue);

  if (options.decision === "approve") {
    const approvedPath = path.join(options.approvedDir, `${safeTicketFile(options.ticketId)}.json`);
    mkdirSync(options.approvedDir, { recursive: true });
    const draft = ApprovedDraftSchema.parse({
      ticketId: result.item.ticketId,
      status: "APPROVED",
      draftReply: result.item.draftReply,
      approvedAt: result.item.decidedAt ?? options.now ?? new Date().toISOString(),
      notice: APPROVED_NOTICE,
    });
    writeFileSync(approvedPath, `${JSON.stringify(draft, null, 2)}\n`, "utf8");
    return { item: result.item, repeated: result.repeated, approvedPath };
  }

  return { item: result.item, repeated: result.repeated };
}

function assertCanApprove(item: QueueItem): void {
  if (item.status === "FAILED" || item.error) {
    throw new Error(`Ticket ${item.ticketId} failed classification and cannot be approved.`);
  }
  if (item.status === "REJECTED") {
    throw new Error(`Ticket ${item.ticketId} is already REJECTED.`);
  }
  if (item.status === "QA_FAILED") {
    throw new Error(`Ticket ${item.ticketId} failed QA and cannot be approved.`);
  }

  assertDraftPassesQa(item);
  if (item.status !== "PENDING_APPROVAL") {
    throw new Error(`Ticket ${item.ticketId} is ${item.status} and cannot be approved.`);
  }
}

function assertDraftPassesQa(item: QueueItem): void {
  const qa = reviewDraft(item, item.draftReply);
  if (!qa.passed) {
    throw new Error(`Ticket ${item.ticketId} failed QA and cannot be approved.`);
  }
}

function assertCanReject(item: QueueItem): void {
  if (item.status === "APPROVED") {
    throw new Error(`Ticket ${item.ticketId} is already APPROVED.`);
  }
}

function writeQueue(filePath: string, queue: ReviewQueue): void {
  mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(queue, null, 2)}\n`, "utf8");
}

function safeTicketFile(ticketId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(ticketId)) {
    throw new Error("Ticket id contains a character that is not allowed.");
  }
  return ticketId;
}
