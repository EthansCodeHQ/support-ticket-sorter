import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APPROVED_NOTICE, saveDecision, type Decision } from "./approval.js";
import { loadDotEnv } from "./env.js";
import type { FetchLike, SleepLike } from "./llm.js";
import { ReviewQueueSchema } from "./schema.js";
import {
  buildReviewQueue,
  failedTickets,
  formatFailureSummary,
  formatReviewQueue,
} from "./queue.js";
import { readTicketFile } from "./tickets.js";

export const DEFAULT_INPUT = "data/sample-tickets.json";
export const DEFAULT_OUTPUT = "output/review-queue.json";

export type CliArgs =
  | {
      mode: "sort";
      input: string;
      output: string;
      dryRun: boolean;
      json: boolean;
    }
  | {
      mode: "decide";
      decision: Decision;
      ticketId: string;
      output: string;
      json: boolean;
    };

export function usage(): string {
  return [
    "Usage: npm start -- [--input data/sample-tickets.json] [--out output/review-queue.json] [--dry-run] [--json]",
    "       npm start -- --approve TCK-1001 [--out output/review-queue.json]",
    "       npm start -- --reject TCK-1001 [--out output/review-queue.json]",
    "       npm run dry-run",
  ].join("\n");
}

export function parseArgs(argv: string[]): CliArgs {
  let input = DEFAULT_INPUT;
  let output = DEFAULT_OUTPUT;
  let dryRun = false;
  let json = false;
  let decision: Decision | undefined;
  let ticketId: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;

    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }

    if (arg === "--json") {
      json = true;
      continue;
    }

    if (arg === "--help" || arg === "-h") {
      throw new Error(usage());
    }

    if (arg === "--approve" || arg === "--reject") {
      if (decision) {
        throw new Error(`Use only one of --approve or --reject.\n${usage()}`);
      }
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`Missing ticket id for ${arg}.\n${usage()}`);
      }
      decision = arg === "--approve" ? "approve" : "reject";
      ticketId = value;
      index += 1;
      continue;
    }

    if (arg === "--input" || arg === "--out") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`Missing value for ${arg}.\n${usage()}`);
      }
      if (arg === "--input") input = value;
      else output = value;
      index += 1;
      continue;
    }

    if (arg.startsWith("--input=")) {
      input = arg.slice("--input=".length);
      continue;
    }

    if (arg.startsWith("--out=")) {
      output = arg.slice("--out=".length);
      continue;
    }

    throw new Error(`Unknown argument: ${arg}\n${usage()}`);
  }

  if (!input.trim()) throw new Error(`Missing value for --input.\n${usage()}`);
  if (!output.trim()) throw new Error(`Missing value for --out.\n${usage()}`);

  if (decision && ticketId) {
    if (dryRun) {
      throw new Error(`--dry-run cannot be combined with --approve or --reject.\n${usage()}`);
    }
    return { mode: "decide", decision, ticketId: normalizeTicketId(ticketId), output, json };
  }

  return { mode: "sort", input, output, dryRun, json };
}

export async function execute(
  args: CliArgs,
  options?: { fetchImpl?: FetchLike; sleep?: SleepLike },
): Promise<{ text: string; json: string; exitCode: number }> {
  if (args.mode === "decide") {
    return executeDecision(args);
  }
  return executeSort(args, options);
}

async function executeSort(
  args: Extract<CliArgs, { mode: "sort" }>,
  options?: { fetchImpl?: FetchLike; sleep?: SleepLike },
): Promise<{ text: string; json: string; exitCode: number }> {
  if (!args.dryRun) {
    loadDotEnv();
    if (!(process.env.GEMINI_API_KEY ?? "").trim()) {
      throw new Error("GEMINI_API_KEY is missing. Add it to .env (see .env.example), or pass --dry-run.");
    }
  }

  const file = readTicketFile(args.input);
  const queue = await buildReviewQueue({
    file,
    dryRun: args.dryRun,
    fetchImpl: options?.fetchImpl,
    sleep: options?.sleep,
  });

  mkdirSync(path.dirname(path.resolve(args.output)), { recursive: true });
  const json = `${JSON.stringify(queue, null, 2)}\n`;
  writeFileSync(args.output, json, "utf8");

  const failed = failedTickets(queue);
  const text = `${formatReviewQueue(queue)}Wrote ${args.output}\n`;
  return {
    text,
    json,
    exitCode: failed.length > 0 ? 1 : 0,
  };
}

function executeDecision(
  args: Extract<CliArgs, { mode: "decide" }>,
): { text: string; json: string; exitCode: number } {
  const result = saveDecision({
    queuePath: args.output,
    approvedDir: path.join(path.dirname(path.resolve(args.output)), "approved"),
    ticketId: args.ticketId,
    decision: args.decision,
  });

  const payload = {
    ticketId: result.item.ticketId,
    status: result.item.status,
    repeated: result.repeated,
    notice: args.decision === "approve" ? APPROVED_NOTICE : "Rejected locally. No message was sent.",
    approvedPath: result.approvedPath ?? null,
  };
  const json = `${JSON.stringify(payload, null, 2)}\n`;
  const repeated = result.repeated ? " Already recorded." : "";
  const text = `${result.item.ticketId} is ${result.item.status}.${repeated} ${payload.notice}\n`;
  return { text, json, exitCode: 0 };
}

export function normalizeTicketId(raw: string): string {
  const ticketId = raw.trim();
  if (!ticketId) throw new Error("Ticket id is empty.");
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(ticketId)) {
    throw new Error("Ticket id contains a character that is not allowed.");
  }
  return ticketId;
}

async function main(): Promise<void> {
  try {
    const args = parseArgs(process.argv.slice(2));
    const result = await execute(args);
    process.stdout.write(args.json ? result.json : result.text);
    if (result.exitCode !== 0) {
      process.stderr.write(failureSummaryFromJson(result.json));
      process.exitCode = result.exitCode;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

function failureSummaryFromJson(json: string): string {
  const parsed = ReviewQueueSchema.safeParse(JSON.parse(json));
  if (!parsed.success) return "One or more tickets failed.\n";
  return formatFailureSummary(parsed.data);
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isDirectRun()) {
  void main();
}
