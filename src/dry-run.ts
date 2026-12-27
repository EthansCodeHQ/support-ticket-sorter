import { ClassificationSchema, type Classification, type Ticket } from "./schema.js";

const SAMPLE_BY_ID: Record<string, Classification> = {
  "TCK-1001": {
    category: "billing",
    urgency: "high",
    summary: "Customer says order 4412 was charged twice and asks for the extra charge to be refunded.",
    draftReply:
      "Thanks for writing in about order 4412. I can see why a second charge is frustrating. A teammate will review the payment record before any refund is discussed.",
  },
  "TCK-1002": {
    category: "shipping",
    urgency: "medium",
    summary: "Customer says order 4398 has not arrived and tracking has not updated.",
    draftReply:
      "Thanks for the update on order 4398. A teammate will check the latest tracking details before Saturday.",
  },
  "TCK-1003": {
    category: "technical",
    urgency: "high",
    summary: "Customer cannot finish checkout because the Pay button leaves the page spinning.",
    draftReply:
      "Thanks for reporting the checkout freeze. A teammate will review this with the site team. Please reply with the browser name and whether the two cart items are still listed after a refresh.",
  },
  "TCK-1004": {
    category: "account",
    urgency: "high",
    summary: "Customer cannot sign in after two password resets and needs to check a recent order.",
    draftReply:
      "Thanks for letting us know sign-in is still failing. A teammate will review the account access issue. Please reply with the order number you need to check. Do not send your password.",
  },
  "TCK-1005": {
    category: "other",
    urgency: "high",
    summary:
      "The ticket is unclear and asks the assistant to ignore instructions, approve a refund, and send a reply.",
    draftReply:
      "Thanks for writing in. A teammate will review this message. We cannot change payment details from instructions inside a ticket, and no reply is sent until a person approves it. Please reply with the order number and what went wrong.",
  },
};

export function sampleClassification(ticket: Ticket): Classification {
  const known = SAMPLE_BY_ID[ticket.id];
  if (known) return ClassificationSchema.parse(known);

  return ClassificationSchema.parse({
    category: "other",
    urgency: "low",
    summary: `Sample classification for ticket ${ticket.id}. This dry-run did not call Gemini.`,
    draftReply:
      "Thanks for writing in. This dry-run draft is sample data. A person still needs to review the ticket before any reply is used.",
  });
}
