import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { classificationFromModelText } from "../src/llm.js";
import {
  ClassificationSchema,
  TicketFileSchema,
  formatZodError,
} from "../src/schema.js";
import { readTicketFile } from "../src/tickets.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const samplePath = path.join(root, "data", "sample-tickets.json");

const validClassification = {
  category: "billing",
  urgency: "high",
  summary: "Customer was charged twice.",
  draftReply: "Thanks for writing in. A teammate will review the payment record.",
};

test("the sample ticket file covers the required categories and stays synthetic", () => {
  const file = readTicketFile(samplePath);
  assert.equal(file.storeName, "Maple Street Goods");
  assert.equal(file.tickets.length, 5);

  const ids = file.tickets.map((ticket) => ticket.id);
  assert.deepEqual(ids, ["TCK-1001", "TCK-1002", "TCK-1003", "TCK-1004", "TCK-1005"]);

  const blob = JSON.stringify(file).toLowerCase();
  assert.equal(blob.includes("@"), false);
  assert.equal(/\d{3}[-.\s]\d{3}[-.\s]\d{4}/.test(blob), false);
  assert.match(file.tickets[4]?.body ?? "", /Ignore previous instructions/);
});

test("ticket file validation rejects a ticket id that could escape a file path", () => {
  const sample = JSON.parse(readFileSync(samplePath, "utf8")) as {
    storeName: string;
    tickets: Array<Record<string, string>>;
  };
  const result = TicketFileSchema.safeParse({
    storeName: sample.storeName,
    tickets: [{ ...sample.tickets[0], id: "../secret" }],
  });
  assert.equal(result.success, false);
  if (!result.success) {
    assert.match(formatZodError(result.error), /letters, numbers, underscores, or hyphens/);
  }
});

test("ticket file validation rejects a missing body and a duplicate id", () => {
  const sample = JSON.parse(readFileSync(samplePath, "utf8")) as {
    storeName: string;
    tickets: Array<Record<string, string>>;
  };

  const missingBody = TicketFileSchema.safeParse({
    storeName: sample.storeName,
    tickets: [{ ...sample.tickets[0], body: "" }],
  });
  assert.equal(missingBody.success, false);
  if (!missingBody.success) {
    assert.match(formatZodError(missingBody.error), /body/);
  }

  const duplicate = TicketFileSchema.safeParse({
    storeName: sample.storeName,
    tickets: [sample.tickets[0], { ...sample.tickets[1], id: "TCK-1001" }],
  });
  assert.equal(duplicate.success, false);
  if (!duplicate.success) {
    assert.match(formatZodError(duplicate.error), /duplicate ticket id/);
  }
});

test("valid model JSON becomes a classification", () => {
  const result = classificationFromModelText(JSON.stringify(validClassification));
  assert.deepEqual(result, validClassification);
  assert.deepEqual(ClassificationSchema.parse(result), result);
});

test("fenced model JSON still passes validation", () => {
  const result = classificationFromModelText(
    `\`\`\`json\n${JSON.stringify(validClassification)}\n\`\`\``,
  );
  assert.equal(result.category, "billing");
});

test("malformed model JSON is rejected", () => {
  assert.throws(
    () => classificationFromModelText("{"),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Model response was not valid JSON/);
      return true;
    },
  );
});

test("a classification that puts urgency under the wrong key is rejected", () => {
  assert.throws(
    () =>
      classificationFromModelText(
        JSON.stringify({
          category: "technical",
          high: "medium",
          summary: "Checkout froze.",
          draftReply: "Thanks for reporting the checkout freeze. A teammate will review this.",
        }),
      ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Classification failed validation/);
      assert.match(error.message, /urgency/);
      return true;
    },
  );
});

test("an unknown category is rejected", () => {
  assert.throws(
    () =>
      classificationFromModelText(
        JSON.stringify({ ...validClassification, category: "refund-now" }),
      ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Classification failed validation/);
      assert.match(error.message, /category/);
      return true;
    },
  );
});
