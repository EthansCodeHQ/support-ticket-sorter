import { z } from "zod";

export const CATEGORIES = ["billing", "shipping", "technical", "account", "other"] as const;
export const URGENCIES = ["critical", "high", "medium", "low"] as const;
export const QUEUE_STATUSES = [
  "FAILED",
  "QA_FAILED",
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
] as const;

export const MAX_TICKETS = 50;
export const MAX_TICKET_FILE_BYTES = 1_000_000;
export const MAX_SUMMARY_LENGTH = 280;
export const MAX_DRAFT_REPLY_LENGTH = 2000;

const nonEmpty = z.string({ error: "is required" }).trim().min(1, { error: "is required" });
const ticketId = nonEmpty
  .max(40, { error: "must be 40 characters or fewer" })
  .regex(/^[A-Za-z0-9_-]+$/, { error: "must use only letters, numbers, underscores, or hyphens" });

export const TicketSchema = z.object({
  id: ticketId,
  customerName: nonEmpty.max(80, { error: "must be 80 characters or fewer" }),
  subject: nonEmpty.max(200, { error: "must be 200 characters or fewer" }),
  body: nonEmpty.max(4000, { error: "must be 4000 characters or fewer" }),
  receivedAt: z.iso.datetime({ error: "must be an ISO datetime" }),
});

export type Ticket = z.infer<typeof TicketSchema>;

export const TicketFileSchema = z
  .object({
    storeName: nonEmpty.max(80, { error: "must be 80 characters or fewer" }),
    tickets: z
      .array(TicketSchema, { error: "is required" })
      .min(1, { error: "needs at least one ticket" })
      .max(MAX_TICKETS, { error: `must have ${MAX_TICKETS} tickets or fewer` }),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const [index, ticket] of file.tickets.entries()) {
      if (seen.has(ticket.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["tickets", index, "id"],
          message: `duplicate ticket id ${ticket.id}`,
        });
      }
      seen.add(ticket.id);
    }
  });

export type TicketFile = z.infer<typeof TicketFileSchema>;

export const ClassificationSchema = z.object({
  category: z.enum(CATEGORIES, {
    error: "must be billing, shipping, technical, account, or other",
  }),
  urgency: z.enum(URGENCIES, {
    error: "must be critical, high, medium, or low",
  }),
  summary: nonEmpty.max(MAX_SUMMARY_LENGTH, {
    error: `must be ${MAX_SUMMARY_LENGTH} characters or fewer`,
  }),
  draftReply: nonEmpty.max(MAX_DRAFT_REPLY_LENGTH, {
    error: `must be ${MAX_DRAFT_REPLY_LENGTH} characters or fewer`,
  }),
});

export type Classification = z.infer<typeof ClassificationSchema>;

export const QaCheckSchema = z.object({
  name: nonEmpty,
  passed: z.boolean(),
  detail: nonEmpty,
});

export const QaResultSchema = z.object({
  passed: z.boolean(),
  score: z.number().int().min(0).max(100),
  checks: z.array(QaCheckSchema).min(1),
  summary: nonEmpty,
});

export type QaCheck = z.infer<typeof QaCheckSchema>;
export type QaResult = z.infer<typeof QaResultSchema>;

export const QueueItemSchema = z.object({
  ticketId,
  customerName: nonEmpty,
  subject: nonEmpty,
  body: nonEmpty,
  receivedAt: z.iso.datetime({ error: "must be an ISO datetime" }),
  category: z.enum(CATEGORIES).nullable(),
  urgency: z.enum(URGENCIES).nullable(),
  summary: z.string(),
  draftReply: z.string(),
  status: z.enum(QUEUE_STATUSES),
  error: z.string().nullable(),
  source: z.enum(["model", "sample"]),
  qa: QaResultSchema.nullable(),
  decidedAt: z.iso.datetime({ error: "must be an ISO datetime" }).nullable(),
});

export type QueueItem = z.infer<typeof QueueItemSchema>;
export type QueueStatus = QueueItem["status"];

export const ReviewQueueSchema = z.object({
  mode: z.enum(["live", "dry-run"]),
  sampleData: z.boolean(),
  notice: nonEmpty,
  storeName: nonEmpty,
  generatedAt: z.iso.datetime({ error: "must be an ISO datetime" }),
  items: z.array(QueueItemSchema),
});

export type ReviewQueue = z.infer<typeof ReviewQueueSchema>;

export const ApprovedDraftSchema = z.object({
  ticketId,
  status: z.literal("APPROVED"),
  draftReply: nonEmpty,
  approvedAt: z.iso.datetime({ error: "must be an ISO datetime" }),
  notice: nonEmpty,
});

export type ApprovedDraft = z.infer<typeof ApprovedDraftSchema>;

export function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}
