import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

type WorkflowNode = {
  name?: unknown;
  type?: unknown;
  parameters?: Record<string, unknown>;
  credentials?: Record<string, { name?: unknown; id?: unknown; value?: unknown }>;
};

type WorkflowLink = {
  node?: unknown;
  type?: unknown;
  index?: unknown;
};

type Workflow = {
  name?: unknown;
  nodes?: WorkflowNode[];
  connections?: Record<string, { main?: unknown }>;
};

test("n8n workflow keeps failed tickets away from approval and uses fixed commands", () => {
  const workflow = JSON.parse(readFileSync(workflowPath(), "utf8")) as Workflow;
  assert.equal(typeof workflow.name, "string");
  assert.ok(Array.isArray(workflow.nodes));

  const names = new Set<string>();
  for (const node of workflow.nodes ?? []) {
    assert.equal(typeof node.name, "string");
    const name = node.name as string;
    assert.equal(names.has(name), false, `duplicate node ${name}`);
    names.add(name);
  }

  const connections = workflow.connections ?? {};
  for (const [source, outputs] of Object.entries(connections)) {
    assert.equal(names.has(source), true, `connection source ${source}`);
    assert.ok(Array.isArray(outputs.main), `${source} is missing main outputs`);
    for (const branch of outputs.main as unknown[]) {
      assert.ok(Array.isArray(branch), `${source} has a branch that is not a list`);
      for (const link of branch as WorkflowLink[]) {
        assert.equal(typeof link.node, "string");
        assert.equal(names.has(link.node as string), true, `missing node ${String(link.node)}`);
      }
    }
  }

  const byName = new Map((workflow.nodes ?? []).map((node) => [node.name as string, node]));
  const webhook = byName.get("Webhook");
  assert.equal(webhook?.parameters?.authentication, "headerAuth");
  assert.equal(webhook?.credentials?.httpHeaderAuth?.name, "Support ticket webhook");
  assert.equal(webhook?.credentials?.httpHeaderAuth?.id, undefined);
  assert.equal(webhook?.credentials?.httpHeaderAuth?.value, undefined);

  const approval = byName.get("Human Approval");
  assert.equal(approval?.parameters?.resume, "form");
  assert.equal(approval?.parameters?.incomingAuthentication, "basicAuth");
  assert.equal(approval?.credentials?.httpBasicAuth?.name, "Support ticket approval form");
  assert.equal(approval?.credentials?.httpBasicAuth?.id, undefined);
  assert.equal(approval?.credentials?.httpBasicAuth?.value, undefined);
  assert.equal(JSON.stringify(approval?.credentials ?? {}).includes("password"), false);

  assert.equal(byName.get("Run Ticket Sorter")?.parameters?.command, "node n8n/run-cli.mjs");
  assert.equal(byName.get("Save Decision")?.parameters?.command, "node n8n/decide.mjs");
  assert.equal(String(byName.get("Run Ticket Sorter")?.parameters?.command).includes("{{"), false);

  const validate = String(byName.get("Validate Request")?.parameters?.jsCode ?? "");
  assert.match(validate, /dryRun must be true or false/);
  assert.equal(validate.includes("input path"), false);

  const decide = String(byName.get("Validate Decision")?.parameters?.jsCode ?? "");
  assert.match(decide, /PENDING_APPROVAL/);
  assert.match(decide, /character that is not allowed/);

  assert.equal(branchTarget("Pending Approval?", 0, connections), "Split Pending");
  assert.equal(branchTarget("Pending Approval?", 1, connections), "No Pending Tickets");
  assert.equal(branchTarget("Split Pending", 1, connections), "Human Approval");
  assert.equal(reachable("No Pending Tickets", "Human Approval", connections), false);
  assert.equal(reachable("No Pending Tickets", "Save Decision", connections), false);
  assert.equal(reachable("Human Approval", "Save Decision", connections), true);

  const parseCode = String(byName.get("Parse Queue")?.parameters?.jsCode ?? "");
  assert.match(parseCode, /PENDING_APPROVAL/);
  assert.match(parseCode, /QA_FAILED/);
  assert.match(parseCode, /FAILED/);
});

test("n8n runner scripts reject unsafe request and decision files", () => {
  const runCli = readFileSync(path.join(repoRoot(), "n8n", "run-cli.mjs"), "utf8");
  const decide = readFileSync(path.join(repoRoot(), "n8n", "decide.mjs"), "utf8");
  assert.match(runCli, /dryRun !== true && parsed.dryRun !== false/);
  assert.match(decide, /\^\[A-Za-z0-9_-\]\{1,40\}\$/);
  assert.equal(runCli.includes("shell: true"), false);
  assert.equal(decide.includes("shell: true"), false);
});

test("n8n run-cli exits 1 when every ticket failed and 0 on a partial failure", () => {
  const allFailed = {
    items: [
      { ticketId: "TCK-1001", status: "FAILED" },
      { ticketId: "TCK-1002", status: "FAILED" },
    ],
  };
  const partial = {
    items: [
      { ticketId: "TCK-1001", status: "PENDING_APPROVAL" },
      { ticketId: "TCK-1002", status: "FAILED" },
    ],
  };
  assert.equal(exitCodeFor(allFailed, 1), 1);
  assert.equal(exitCodeFor(partial, 1), 0);
  assert.equal(exitCodeFor({ items: [{ ticketId: "TCK-1001", status: "PENDING_APPROVAL" }] }, 0), 0);
  assert.equal(exitCodeFor(null, 1), 1);
});

function exitCodeFor(
  queue: { items: Array<{ ticketId?: string; status: string }> } | null,
  cliStatus: number,
): number {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { runExitCode } from ${JSON.stringify(pathToFileURL(path.join(repoRoot(), "n8n", "run-cli.mjs")).href)};
       const queue = ${JSON.stringify(queue)};
       process.stdout.write(String(runExitCode(queue, ${cliStatus})));`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  return Number(result.stdout);
}

test("n8n run-cli dry-run still exits 0", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ticket-n8n-"));
  writeFileSync(path.join(repoRoot(), ".n8n-request.json"), '{"dryRun":true}\n');
  const result = spawnSync(process.execPath, ["n8n/run-cli.mjs"], {
    cwd: repoRoot(),
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.equal(result.status, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  assert.equal(dir.length > 0, true);
});

function workflowPath(): string {
  return path.join(repoRoot(), "n8n", "workflow.json");
}

function branchTarget(
  source: string,
  branchIndex: number,
  connections: Workflow["connections"],
): string | undefined {
  const branch = (connections?.[source]?.main as unknown[][] | undefined)?.[branchIndex];
  const link = branch?.[0] as WorkflowLink | undefined;
  return typeof link?.node === "string" ? link.node : undefined;
}

function reachable(start: string, goal: string, connections: Workflow["connections"]): boolean {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || seen.has(current)) continue;
    seen.add(current);
    const branches = (connections?.[current]?.main as unknown[][] | undefined) ?? [];
    for (const branch of branches) {
      for (const link of branch as WorkflowLink[]) {
        if (typeof link.node !== "string") continue;
        if (link.node === goal) return true;
        queue.push(link.node);
      }
    }
  }
  return false;
}

function repoRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "..");
}
