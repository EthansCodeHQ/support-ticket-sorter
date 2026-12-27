import assert from "node:assert/strict";
import test from "node:test";
import type { FetchLike } from "../src/llm.js";
import { buildReviewQueue, sortQueue } from "../src/queue.js";
import type { QueueItem, TicketFile } from "../src/schema.js";

const file: TicketFile = {
  storeName: "Maple Street Goods",
  tickets: [
    {
      id: "TCK-2001",
      customerName: "Jordan Hale",
      subject: "Low later",
      body: "A general question about gift wrap.",
      receivedAt: "2026-03-12T18:00:00.000Z",
    },
    {
      id: "TCK-2002",
      customerName: "Riley Chen",
      subject: "Critical first",
      body: "The checkout page is down for everyone.",
      receivedAt: "2026-03-12T18:05:00.000Z",
    },
    {
      id: "TCK-2003",
      customerName: "Casey Nguyen",
      subject: "Broken model reply",
      body: "Need help with an order.",
      receivedAt: "2026-03-12T18:10:00.000Z",
    },
  ],
};

test("live processing is sequential, keeps failed tickets, and sorts by urgency", async () => {
  const order: string[] = [];
  const fetchImpl: FetchLike = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as {
      contents?: Array<{ parts?: Array<{ text?: string }> }>;
    };
    const text = body.contents?.[0]?.parts?.[0]?.text ?? "";
    const id = /id: (TCK-\d+)/.exec(text)?.[1] ?? "unknown";
    order.push(id);

    if (id === "TCK-2003") {
      return new Response("not-json", { status: 200 });
    }

    const classification =
      id === "TCK-2002"
        ? {
            category: "technical",
            urgency: "critical",
            summary: "Checkout is down.",
            draftReply: "Thanks for the report. A teammate will review this.",
          }
        : {
            category: "other",
            urgency: "low",
            summary: "Customer asked about gift wrap.",
            draftReply: "Thanks for writing in. A teammate will review this.",
          };

    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(classification) }] } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const queue = await buildReviewQueue({
    file,
    dryRun: false,
    apiKey: "test-key",
    fetchImpl,
    sleep: async () => undefined,
    now: "2026-03-12T19:00:00.000Z",
  });

  assert.deepEqual(order, ["TCK-2001", "TCK-2002", "TCK-2003"]);
  assert.equal(queue.sampleData, false);
  assert.equal(queue.items.length, 3);
  assert.deepEqual(
    queue.items.map((item) => item.ticketId),
    ["TCK-2003", "TCK-2002", "TCK-2001"],
  );
  assert.equal(queue.items[0]?.status, "FAILED");
  assert.equal(queue.items[1]?.status, "PENDING_APPROVAL");
  assert.equal(queue.items[2]?.status, "PENDING_APPROVAL");
  assert.match(queue.items[0]?.error ?? "", /not valid JSON/);
  assert.equal(queue.items[1]?.urgency, "critical");
  assert.equal(queue.items[2]?.urgency, "low");
});

test("dry-run queue uses sample data and never needs a key", async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const queue = await buildReviewQueue({
      file: {
        storeName: "Maple Street Goods",
        tickets: [
          {
            id: "TCK-1001",
            customerName: "Jordan Hale",
            subject: "Charged twice for order 4412",
            body: "I was charged twice.",
            receivedAt: "2026-03-12T14:05:00.000Z",
          },
        ],
      },
      dryRun: true,
      now: "2026-03-12T19:00:00.000Z",
    });

    assert.equal(queue.mode, "dry-run");
    assert.equal(queue.sampleData, true);
    assert.match(queue.notice, /SAMPLE DATA/);
    assert.equal(queue.items[0]?.source, "sample");
    assert.equal(queue.items[0]?.category, "billing");
    assert.equal(queue.items[0]?.status, "PENDING_APPROVAL");
    assert.equal(queue.items[0]?.qa?.passed, true);
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test("sortQueue puts failed items first, then higher urgency", () => {
  const items: QueueItem[] = [
    item({ ticketId: "A", urgency: "low", receivedAt: "2026-03-12T10:00:00.000Z" }),
    item({ ticketId: "B", urgency: "high", receivedAt: "2026-03-12T11:00:00.000Z" }),
    item({
      ticketId: "C",
      urgency: null,
      category: null,
      error: "timed out",
      status: "FAILED",
      qa: null,
      receivedAt: "2026-03-12T12:00:00.000Z",
    }),
    item({ ticketId: "D", urgency: "high", receivedAt: "2026-03-12T09:00:00.000Z" }),
  ];

  assert.deepEqual(
    sortQueue(items).map((entry) => entry.ticketId),
    ["C", "D", "B", "A"],
  );
});

function item(
  overrides: Partial<QueueItem> & Pick<QueueItem, "ticketId" | "receivedAt">,
): QueueItem {
  return {
    customerName: "Jordan Hale",
    subject: "Example",
    body: "Example body for the ticket.",
    category: "other",
    urgency: "low",
    summary: "Example summary",
    draftReply: "Example reply that is long enough.",
    status: "PENDING_APPROVAL",
    error: null,
    source: "model",
    qa: {
      passed: true,
      score: 100,
      checks: [{ name: "reply-present", passed: true, detail: "draft reply is present" }],
      summary: "1 checks passed.",
    },
    decidedAt: null,
    ...overrides,
  };
}
