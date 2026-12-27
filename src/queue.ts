import { classifyTicket, type FetchLike, type SleepLike } from "./llm.js";
import { sampleClassification } from "./dry-run.js";
import { formatQaNotes, reviewDraft } from "./qa.js";
import {
  ReviewQueueSchema,
  URGENCIES,
  type Classification,
  type QueueItem,
  type ReviewQueue,
  type Ticket,
  type TicketFile,
} from "./schema.js";

const URGENCY_RANK: Record<(typeof URGENCIES)[number], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export const DRY_RUN_NOTICE =
  "SAMPLE DATA. Dry-run did not call Gemini. These classifications are fixtures, not model output. No message was sent.";

export const LIVE_NOTICE =
  "Drafts are pending human approval. No message was sent. Review every item before using a reply.";

export type BuildQueueOptions = {
  file: TicketFile;
  dryRun: boolean;
  apiKey?: string;
  model?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  maxAttempts?: number;
  sleep?: SleepLike;
  now?: string;
};

export async function buildReviewQueue(options: BuildQueueOptions): Promise<ReviewQueue> {
  const items: QueueItem[] = [];

  for (const ticket of options.file.tickets) {
    items.push(await classifyOne(ticket, options));
  }

  return ReviewQueueSchema.parse({
    mode: options.dryRun ? "dry-run" : "live",
    sampleData: options.dryRun,
    notice: options.dryRun ? DRY_RUN_NOTICE : LIVE_NOTICE,
    storeName: options.file.storeName,
    generatedAt: options.now ?? new Date().toISOString(),
    items: sortQueue(items),
  });
}

export function sortQueue(items: QueueItem[]): QueueItem[] {
  return [...items].sort((left, right) => {
    const rankDiff = urgencyRank(left) - urgencyRank(right);
    if (rankDiff !== 0) return rankDiff;
    return left.receivedAt.localeCompare(right.receivedAt);
  });
}

export function failedTickets(queue: ReviewQueue): QueueItem[] {
  return queue.items.filter((item) => item.status === "FAILED");
}

export function formatFailureSummary(queue: ReviewQueue): string {
  const failed = failedTickets(queue);
  if (failed.length === 0) return "";
  const lines = [`${failed.length} ticket${failed.length === 1 ? "" : "s"} failed:`];
  for (const item of failed) {
    lines.push(`- ${item.ticketId}: ${item.error ?? "unknown error"}`);
  }
  return `${lines.join("\n")}\n`;
}

export function formatReviewQueue(queue: ReviewQueue): string {
  const lines = [
    queue.notice,
    "",
    `Store: ${queue.storeName}`,
    `Mode: ${queue.mode}`,
    `Items: ${queue.items.length}`,
    "",
    "Review queue (sorted by urgency)",
  ];

  queue.items.forEach((item, index) => {
    lines.push("");
    lines.push(`${index + 1}. ${item.ticketId}  [${item.status}]`);
    lines.push(`   Customer: ${item.customerName}`);
    lines.push(`   Subject: ${item.subject}`);
    if (item.error) {
      lines.push(`   Error: ${item.error}`);
      lines.push("   Classification: unavailable");
    } else {
      lines.push(`   Category: ${item.category}`);
      lines.push(`   Urgency: ${item.urgency}`);
      lines.push(`   Summary: ${item.summary}`);
      lines.push(`   Draft reply: ${item.draftReply}`);
      if (item.qa) lines.push(`   QA: ${formatQaNotes(item.qa)}`);
    }
    lines.push(`   Source: ${item.source === "sample" ? "sample data" : "model"}`);
  });

  const summary = formatFailureSummary(queue);
  if (summary) {
    lines.push("");
    lines.push(summary.trimEnd());
  }

  return `${lines.join("\n")}\n`;
}

async function classifyOne(ticket: Ticket, options: BuildQueueOptions): Promise<QueueItem> {
  try {
    const classification = options.dryRun
      ? sampleClassification(ticket)
      : await classifyTicket({
          ticket,
          storeName: options.file.storeName,
          apiKey: options.apiKey,
          model: options.model,
          fetchImpl: options.fetchImpl,
          timeoutMs: options.timeoutMs,
          maxAttempts: options.maxAttempts,
          sleep: options.sleep,
        });
    return successItem(ticket, classification, options.dryRun ? "sample" : "model");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return failedItem(ticket, message, options.dryRun ? "sample" : "model");
  }
}

function successItem(
  ticket: Ticket,
  classification: Classification,
  source: QueueItem["source"],
): QueueItem {
  const qa = reviewDraft(ticket, classification.draftReply);
  return {
    ticketId: ticket.id,
    customerName: ticket.customerName,
    subject: ticket.subject,
    body: ticket.body,
    receivedAt: ticket.receivedAt,
    category: classification.category,
    urgency: classification.urgency,
    summary: classification.summary,
    draftReply: classification.draftReply,
    status: qa.passed ? "PENDING_APPROVAL" : "QA_FAILED",
    error: null,
    source,
    qa,
    decidedAt: null,
  };
}

function failedItem(ticket: Ticket, error: string, source: QueueItem["source"]): QueueItem {
  return {
    ticketId: ticket.id,
    customerName: ticket.customerName,
    subject: ticket.subject,
    body: ticket.body,
    receivedAt: ticket.receivedAt,
    category: null,
    urgency: null,
    summary: "",
    draftReply: "",
    status: "FAILED",
    error,
    source,
    qa: null,
    decidedAt: null,
  };
}

function urgencyRank(item: QueueItem): number {
  if (item.status === "FAILED" || item.urgency === null) return -1;
  return URGENCY_RANK[item.urgency];
}
