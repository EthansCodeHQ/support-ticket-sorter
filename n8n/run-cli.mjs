import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function readQueue(stdout) {
  try {
    const parsed = JSON.parse(stdout);
    if (!parsed || !Array.isArray(parsed.items)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function failedItems(queue) {
  return queue.items.filter((item) => item && item.status === "FAILED");
}

export function runExitCode(queue, cliStatus) {
  if (!queue) return cliStatus ?? 1;
  const failed = failedItems(queue);
  if (failed.length > 0 && failed.length === queue.items.length) return 1;
  return 0;
}

function main() {
  const request = readRequest(".n8n-request.json");
  const args = ["--import", "tsx", "src/cli.ts", "--json", "--out", "output/review-queue.json"];
  if (request.dryRun) args.push("--dry-run");

  const result = spawnSync(process.execPath, args, {
    encoding: "utf8",
    env: process.env,
  });

  const stdout = result.stdout ?? "";
  process.stdout.write(stdout);
  process.stderr.write(result.stderr ?? "");

  const queue = readQueue(stdout);
  if (queue) {
    const failed = failedItems(queue);
    if (failed.length > 0) {
      process.stderr.write(
        `${failed.length} ticket${failed.length === 1 ? "" : "s"} failed. Successful tickets can still be reviewed.\n`,
      );
    }
  }
  process.exit(runExitCode(queue, result.status));
}

function readRequest(filePath) {
  let raw;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    process.stderr.write("Request file .n8n-request.json is missing. Start n8n from the repo root.\n");
    process.exit(1);
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    process.stderr.write("Request file .n8n-request.json is not valid JSON.\n");
    process.exit(1);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    process.stderr.write("Request file .n8n-request.json must be a JSON object.\n");
    process.exit(1);
  }

  if (parsed.dryRun !== true && parsed.dryRun !== false) {
    process.stderr.write("Request file .n8n-request.json needs dryRun true or false.\n");
    process.exit(1);
  }

  return { dryRun: parsed.dryRun };
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isDirectRun()) {
  main();
}
