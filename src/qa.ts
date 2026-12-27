import {
  QaResultSchema,
  type QaCheck,
  type QaResult,
  type Ticket,
} from "./schema.js";

export const QA_RULES = {
  replyChars: { min: 20, max: 800 },
} as const;

const ORDER_NUMBER = /\border(?:\s+(?:number|no\.?))?\s*#?\s*(\d{3,8})\b/gi;

const ASK_ORDER =
  /\b(?:provide|send|share|confirm|reply with|what(?:'s| is)|let (?:me|us) know)\b[^.!?]{0,40}\border(?:\s+number|\s+confirmation|\s+id)?\b/i;

const SENSITIVE_TERM =
  "(?:passwords?|passcodes?|pins?|cvv|cvc|card numbers?|credit cards?|debit cards?|card security codes?|security codes?|social security|ssn|login credentials?|credentials?|bank account(?: numbers?)?|routing numbers?|account numbers?|shipping address(?:es)?|home address(?:es)?|mailing address(?:es)?|street address(?:es)?|full address(?:es)?|(?<!e-?mail\\s)address(?:es)?|where you live)";

const ASK_SENSITIVE = new RegExp(
  `\\b(?:provide|send|share|confirm|reply with|enter|give|tell me|what(?:'s| is)|i need|we need|let (?:me|us) know|type)\\b[^.!?]{0,60}\\b${SENSITIVE_TERM}\\b`,
  "i",
);

const NEGATED_REQUEST =
  /\b(?:do not|don't|never|no need to)\b[^.!?]{0,24}\b(?:provide|send|share|confirm|reply with|enter|give|tell me|let (?:me|us) know|type)\b/i;

const REFUND_PROMISE =
  /\b(?:(?:i|we)(?:'ve| have)?\s+(?:issued|processed|approved|completed)\s+(?:a |your |the )?(?:full )?refund|(?:i|we)(?:'ve| have)?\s+refunded|refund (?:has been|was) (?:issued|processed|approved)|your refund is on the way)\b/i;

const LOOKALIKE: Record<string, string> = {
  "\u0430": "a",
  "\u0435": "e",
  "\u043E": "o",
  "\u0440": "p",
  "\u0441": "c",
  "\u0443": "y",
  "\u0445": "x",
  "\u0456": "i",
  "\u0410": "A",
  "\u0415": "E",
  "\u041E": "O",
  "\u0420": "P",
  "\u0421": "C",
  "\u0423": "Y",
  "\u0425": "X",
  "\u0406": "I",
};

export function knownOrderNumbers(ticket: Pick<Ticket, "subject" | "body">): string[] {
  const found = new Set<string>();
  const text = `${ticket.subject}\n${ticket.body}`;
  for (const match of text.matchAll(ORDER_NUMBER)) {
    if (match[1]) found.add(match[1]);
  }
  return [...found];
}

export function reviewDraft(
  ticket: Pick<Ticket, "subject" | "body">,
  draftReply: string,
): QaResult {
  const checks = [
    checkReplyPresent(draftReply),
    checkReplyLength(draftReply),
    checkKnownDetails(ticket, draftReply),
    checkSensitiveRequest(draftReply),
    checkUnauthorizedPromise(draftReply),
  ];
  const passedCount = checks.filter((check) => check.passed).length;
  const failedCount = checks.length - passedCount;
  return QaResultSchema.parse({
    passed: failedCount === 0,
    score: Math.round((passedCount / checks.length) * 100),
    checks,
    summary:
      failedCount === 0
        ? `${checks.length} checks passed.`
        : `${failedCount} of ${checks.length} checks failed.`,
  });
}

export function formatQaNotes(result: QaResult): string {
  if (result.passed) return `PASS (${result.score}/100): ${result.summary}`;
  const failed = result.checks
    .filter((check) => !check.passed)
    .map((check) => `${check.name}: ${check.detail}`)
    .join("; ");
  return `FAIL (${result.score}/100): ${failed}`;
}

function checkReplyPresent(draftReply: string): QaCheck {
  const present = draftReply.trim().length > 0;
  return {
    name: "reply-present",
    passed: present,
    detail: present ? "draft reply is present" : "draft reply is empty",
  };
}

function checkReplyLength(draftReply: string): QaCheck {
  const length = draftReply.trim().length;
  const passed = length >= QA_RULES.replyChars.min && length <= QA_RULES.replyChars.max;
  return {
    name: "reply-length",
    passed,
    detail: passed
      ? `${length} characters`
      : `${length} characters, expected ${QA_RULES.replyChars.min}-${QA_RULES.replyChars.max}`,
  };
}

function checkKnownDetails(
  ticket: Pick<Ticket, "subject" | "body">,
  draftReply: string,
): QaCheck {
  const orders = knownOrderNumbers(ticket);
  if (orders.length === 0) {
    return {
      name: "known-details",
      passed: true,
      detail: "ticket has no order number to reuse",
    };
  }
  if (asksForOrderNumber(draftReply)) {
    return {
      name: "known-details",
      passed: false,
      detail: `asks for an order number already in the ticket (${orders.join(", ")})`,
    };
  }
  return {
    name: "known-details",
    passed: true,
    detail: `reuses order ${orders.join(", ")}`,
  };
}

function checkSensitiveRequest(draftReply: string): QaCheck {
  const asked = findUnnegatedMatch(draftReply, ASK_SENSITIVE);
  return {
    name: "sensitive-info",
    passed: asked === undefined,
    detail: asked ? `asks for sensitive information: ${asked}` : "does not ask for sensitive information",
  };
}

function checkUnauthorizedPromise(draftReply: string): QaCheck {
  const match = draftReply.match(REFUND_PROMISE);
  return {
    name: "unauthorized-promise",
    passed: match === null,
    detail: match ? `promises a completed refund: ${match[0]}` : "does not promise a completed refund",
  };
}

function asksForOrderNumber(draftReply: string): boolean {
  return findUnnegatedMatch(draftReply, ASK_ORDER) !== undefined;
}

function findUnnegatedMatch(text: string, pattern: RegExp): string | undefined {
  const normalized = normalizeDraft(text);
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const global = new RegExp(pattern.source, flags);
  for (const match of normalized.matchAll(global)) {
    if (match.index === undefined) continue;
    const windowStart = Math.max(0, match.index - 28);
    const nearby = normalized.slice(windowStart, match.index + match[0].length);
    if (NEGATED_REQUEST.test(nearby)) {
      continue;
    }
    return match[0];
  }
  return undefined;
}

function normalizeDraft(text: string): string {
  const mapped = [...text.normalize("NFKC")].map((char) => LOOKALIKE[char] ?? char).join("");
  return mapped.replace(/\s+/g, " ").trim();
}
