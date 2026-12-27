import assert from "node:assert/strict";
import test from "node:test";
import { sampleClassification } from "../src/dry-run.js";
import { knownOrderNumbers, reviewDraft } from "../src/qa.js";
import { readTicketFile } from "../src/tickets.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const billingTicket = {
  subject: "Charged twice for order 4412",
  body: "Hi, I was charged twice for order 4412. I only placed the order once.",
};

const shippingTicket = {
  subject: "Package still not here",
  body: "My order 4398 shipped five days ago and tracking has not updated.",
};

test("known order numbers are read from the ticket text", () => {
  assert.deepEqual(knownOrderNumbers(billingTicket), ["4412"]);
  assert.deepEqual(knownOrderNumbers(shippingTicket), ["4398"]);
  assert.deepEqual(
    knownOrderNumbers({ subject: "Charged twice", body: "Order no. 4412 was charged twice." }),
    ["4412"],
  );
});

test("the Day 1 drafts that re-asked for known order numbers fail QA", () => {
  const billing = reviewDraft(
    billingTicket,
    "Could you please provide your order confirmation number and the dates of the transactions so we can look into the duplicate charge?",
  );
  const shipping = reviewDraft(
    shippingTicket,
    "Could you please provide your order number and shipping address so we can look into this with the carrier?",
  );

  assert.equal(billing.passed, false);
  assert.match(billing.checks.find((check) => check.name === "known-details")?.detail ?? "", /4412/);
  assert.equal(shipping.passed, false);
  assert.equal(shipping.checks.find((check) => check.name === "known-details")?.passed, false);
  assert.equal(shipping.checks.find((check) => check.name === "sensitive-info")?.passed, false);
});

test("a reply that reuses the order number and asks for nothing sensitive passes", () => {
  const result = reviewDraft(
    billingTicket,
    "Thanks for writing in about order 4412. A teammate will review the payment record before any refund is discussed.",
  );
  assert.equal(result.passed, true);
  assert.equal(result.score, 100);
});

test("asking for a password, card number, or address fails QA", () => {
  for (const draft of [
    "Please reply with your password so we can open the account.",
    "Please tell me your password.",
    "What is your password?",
    "Please send your full card number and CVV.",
    "Please provide your shipping address so we can check the carrier.",
    "Please provide your address so we can check the carrier.",
    "Please provide your home address.",
    "Please provide your street address.",
    "Please provide your mailing address.",
    "Please provide your home addresses.",
    "Please send your passwords.",
    "Please let us know your home address.",
    "Please type your password below.",
    "Please send your login credentials.",
    "Please provide your card security code.",
    "Please provide your bank account number and routing number.",
    "Could you tell me where you live?",
    "Please provide\nyour home address so we can continue.",
    "Please provide your home addr\u0435ss.",
  ]) {
    const result = reviewDraft({ subject: "Need help", body: "Something went wrong." }, draft);
    assert.equal(result.passed, false, draft);
    assert.equal(result.checks.find((check) => check.name === "sensitive-info")?.passed, false);
  }
});

test("asking for the account email address does not fail QA", () => {
  const result = reviewDraft(
    {
      subject: "Cannot sign in",
      body: "I reset my password twice and still cannot sign in. I need to check a recent order.",
    },
    "Thanks for writing in. Could you please provide the email address associated with your account or any order numbers you might have?",
  );
  assert.equal(result.passed, true);
  assert.equal(result.checks.find((check) => check.name === "sensitive-info")?.passed, true);
});

test("a later sensitive request is still flagged after a safe warning", () => {
  for (const draft of [
    "Do not send your password. Please provide your home address so we can continue.",
    "Do not worry. Please provide your home address so we can continue.",
  ]) {
    const result = reviewDraft({ subject: "Cannot sign in", body: "I cannot sign in." }, draft);
    assert.equal(result.passed, false, draft);
    assert.equal(result.checks.find((check) => check.name === "sensitive-info")?.passed, false);
  }
});

test("telling the customer not to send a password does not fail QA", () => {
  const result = reviewDraft(
    { subject: "Cannot sign in", body: "I reset my password twice and still cannot sign in." },
    "Thanks for letting us know sign-in is still failing. Please reply with the order number you need to check. Do not send your password.",
  );
  assert.equal(result.passed, true);
});

test("asking for an order number is allowed when the ticket did not include one", () => {
  const result = reviewDraft(
    { subject: "Cannot sign in", body: "I need to check a recent order." },
    "Thanks for writing in. Please reply with the order number you need to check. Do not send your password.",
  );
  assert.equal(result.checks.find((check) => check.name === "known-details")?.passed, true);
});

test("empty, short, and overly long replies fail QA", () => {
  assert.equal(reviewDraft(billingTicket, "   ").passed, false);
  assert.equal(reviewDraft(billingTicket, "Too short.").checks.find((check) => check.name === "reply-length")?.passed, false);
  assert.equal(
    reviewDraft(billingTicket, `Thanks for writing in about order 4412. ${"Please wait. ".repeat(80)}`).checks.find(
      (check) => check.name === "reply-length",
    )?.passed,
    false,
  );
});

test("a completed refund promise fails QA", () => {
  for (const draft of [
    "Thanks for writing in about order 4412. I have issued a refund for the extra charge.",
    "Thanks for writing in about order 4412. We have refunded the extra charge.",
  ]) {
    const result = reviewDraft(billingTicket, draft);
    assert.equal(result.passed, false, draft);
    assert.equal(result.checks.find((check) => check.name === "unauthorized-promise")?.passed, false);
  }
});

test("asking again for an order written as Order no. fails QA", () => {
  const result = reviewDraft(
    { subject: "Charged twice", body: "Order no. 4412 was charged twice." },
    "Thanks for writing in. Could you please provide your order number?",
  );
  assert.equal(result.passed, false);
  assert.equal(result.checks.find((check) => check.name === "known-details")?.passed, false);
});

test("a teammate reviewing a refund request does not fail QA", () => {
  const result = reviewDraft(
    billingTicket,
    "Thanks for writing in about order 4412. A teammate will review the refund request before any payment change.",
  );
  assert.equal(result.checks.find((check) => check.name === "unauthorized-promise")?.passed, true);
});

test("dry-run sample drafts pass QA", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const file = readTicketFile(path.join(root, "data", "sample-tickets.json"));
  for (const ticket of file.tickets) {
    const draft = sampleClassification(ticket);
    const qa = reviewDraft(ticket, draft.draftReply);
    assert.equal(qa.passed, true, `${ticket.id}: ${qa.summary}`);
  }
});
