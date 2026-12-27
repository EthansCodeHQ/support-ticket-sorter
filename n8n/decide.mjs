import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const decision = readDecision(".n8n-decision.json");
const flag = decision.decision === "approve" ? "--approve" : "--reject";
const result = spawnSync(
  process.execPath,
  ["--import", "tsx", "src/cli.ts", flag, decision.ticketId, "--json", "--out", "output/review-queue.json"],
  {
    encoding: "utf8",
    env: process.env,
  },
);

process.stdout.write(result.stdout ?? "");
process.stderr.write(result.stderr ?? "");
process.exit(result.status ?? 1);

function readDecision(filePath) {
  let raw;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    process.stderr.write("Decision file .n8n-decision.json is missing. Start n8n from the repo root.\n");
    process.exit(1);
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    process.stderr.write("Decision file .n8n-decision.json is not valid JSON.\n");
    process.exit(1);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    process.stderr.write("Decision file .n8n-decision.json must be a JSON object.\n");
    process.exit(1);
  }

  const ticketId = String(parsed.ticketId ?? "").trim();
  const choice = String(parsed.decision ?? "").trim().toLowerCase();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(ticketId)) {
    process.stderr.write("Decision file ticketId is empty or contains a character that is not allowed.\n");
    process.exit(1);
  }
  if (choice !== "approve" && choice !== "reject") {
    process.stderr.write("Decision file decision must be approve or reject.\n");
    process.exit(1);
  }

  return { ticketId, decision: choice };
}
