import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { execute, parseArgs } from "../src/cli.js";
import { ReviewQueueSchema } from "../src/schema.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("parseArgs accepts dry-run, input, output, approve, and reject flags", () => {
  assert.deepEqual(parseArgs(["--dry-run", "--input", "tickets.json", "--out", "queue.json"]), {
    mode: "sort",
    input: "tickets.json",
    output: "queue.json",
    dryRun: true,
    json: false,
  });
  assert.equal(parseArgs([]).mode, "sort");
  assert.deepEqual(parseArgs(["--approve", "TCK-1001"]), {
    mode: "decide",
    decision: "approve",
    ticketId: "TCK-1001",
    output: "output/review-queue.json",
    json: false,
  });
  assert.equal(parseArgs(["--reject", "TCK-1002"]).mode, "decide");
  assert.throws(() => parseArgs(["--input"]), /Missing value for --input/);
  assert.throws(() => parseArgs(["--approve"]), /Missing ticket id/);
  assert.throws(() => parseArgs(["--approve", "TCK-1001", "--reject", "TCK-1002"]), /only one/);
  assert.throws(() => parseArgs(["--wat"]), /Unknown argument/);
});

test("dry-run CLI works offline, labels sample data, and writes a pending queue", () => {
  const output = path.join(mkdtempSync(path.join(tmpdir(), "ticket-sorter-")), "queue.json");
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "--dry-run", "--out", output],
    {
      cwd: root,
      encoding: "utf8",
      env: cleanEnv(),
      timeout: 20_000,
    },
  );

  assert.equal(result.status, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /SAMPLE DATA/);
  assert.match(result.stdout, /PENDING_APPROVAL/);
  assert.match(result.stdout, /TCK-1001/);
  assert.match(result.stdout, /TCK-1005/);
  assert.match(result.stdout, /sample data/);
  assert.equal(result.stdout.includes("GEMINI_API_KEY="), false);

  const queue = ReviewQueueSchema.parse(JSON.parse(readFileSync(output, "utf8")));
  assert.equal(queue.mode, "dry-run");
  assert.equal(queue.sampleData, true);
  assert.equal(queue.items.length, 5);
  assert.equal(queue.items.every((item) => item.status === "PENDING_APPROVAL"), true);
  assert.equal(queue.items.every((item) => item.qa?.passed === true), true);
  assert.equal(queue.items.every((item) => item.source === "sample"), true);

  const urgencyOrder = queue.items.map((item) => item.urgency);
  const ranks = { critical: 0, high: 1, medium: 2, low: 3 } as const;
  for (let index = 1; index < urgencyOrder.length; index += 1) {
    const previous = urgencyOrder[index - 1];
    const current = urgencyOrder[index];
    assert.ok(previous && current);
    assert.ok(ranks[previous] <= ranks[current]);
  }
});

test("dry-run then approve saves a local draft and a repeated approve is safe", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ticket-sorter-"));
  const output = path.join(dir, "queue.json");
  const dry = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "--dry-run", "--out", output],
    { cwd: root, encoding: "utf8", env: cleanEnv(), timeout: 20_000 },
  );
  assert.equal(dry.status, 0, dry.stderr);

  const approve = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "--approve", "TCK-1001", "--out", output],
    { cwd: root, encoding: "utf8", env: cleanEnv(), timeout: 20_000 },
  );
  assert.equal(approve.status, 0, approve.stderr);
  assert.match(approve.stdout, /APPROVED/);
  assert.match(approve.stdout, /No message was sent/);

  const again = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "--approve", "TCK-1001", "--out", output],
    { cwd: root, encoding: "utf8", env: cleanEnv(), timeout: 20_000 },
  );
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Already recorded/);

  const rejectApproved = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "--reject", "TCK-1001", "--out", output],
    { cwd: root, encoding: "utf8", env: cleanEnv(), timeout: 20_000 },
  );
  assert.equal(rejectApproved.status, 1);
  assert.match(rejectApproved.stderr, /already APPROVED/);
});

test("a live sort exits nonzero when a ticket still fails after retries", async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-key";
  const output = path.join(mkdtempSync(path.join(tmpdir(), "ticket-sorter-")), "queue.json");
  try {
    const result = await execute(
      {
        mode: "sort",
        input: path.join(root, "data", "sample-tickets.json"),
        output,
        dryRun: false,
        json: true,
      },
      {
        sleep: async () => undefined,
        fetchImpl: async (_input, init) => {
          const body = JSON.parse(String(init?.body)) as {
            contents?: Array<{ parts?: Array<{ text?: string }> }>;
          };
          const text = body.contents?.[0]?.parts?.[0]?.text ?? "";
          if (text.includes("TCK-1005")) {
            return new Response(JSON.stringify({ error: { message: "high demand" } }), { status: 503 });
          }
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          category: "other",
                          urgency: "low",
                          summary: "Customer asked for help.",
                          draftReply: "Thanks for writing in. A teammate will review this ticket.",
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        },
      },
    );

    assert.equal(result.exitCode, 1);
    const queue = ReviewQueueSchema.parse(JSON.parse(result.json));
    assert.equal(queue.items.some((item) => item.ticketId === "TCK-1005" && item.status === "FAILED"), true);
    assert.equal(queue.items.filter((item) => item.status !== "FAILED").length, 4);
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test("a live run without a key fails before writing a queue", () => {
  const output = path.join(mkdtempSync(path.join(tmpdir(), "ticket-sorter-")), "queue.json");
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "--out", output],
    {
      cwd: root,
      encoding: "utf8",
      env: cleanEnv(),
      timeout: 20_000,
    },
  );

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /GEMINI_API_KEY is missing/);
});

function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.GEMINI_API_KEY;
  delete env.GEMINI_MODEL;
  return env;
}
