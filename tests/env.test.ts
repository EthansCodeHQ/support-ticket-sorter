import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { loadDotEnv } from "../src/env.js";

test("loadDotEnv reads Gemini settings and ignores other keys", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ticket-env-"));
  const filePath = path.join(dir, ".env");
  writeFileSync(
    filePath,
    ["GEMINI_API_KEY=test-key", "GEMINI_MODEL=gemini-3.5-flash-lite", "NODE_OPTIONS=--require ./evil.js", "PATH=/tmp/evil"].join(
      "\n",
    ),
  );

  const previous = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GEMINI_MODEL: process.env.GEMINI_MODEL,
    NODE_OPTIONS: process.env.NODE_OPTIONS,
    PATH: process.env.PATH,
  };
  delete process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_MODEL;
  const originalNodeOptions = process.env.NODE_OPTIONS;
  const originalPath = process.env.PATH;

  try {
    loadDotEnv(filePath);
    assert.equal(process.env.GEMINI_API_KEY, "test-key");
    assert.equal(process.env.GEMINI_MODEL, "gemini-3.5-flash-lite");
    assert.equal(process.env.NODE_OPTIONS, originalNodeOptions);
    assert.equal(process.env.PATH, originalPath);
  } finally {
    restoreEnv("GEMINI_API_KEY", previous.GEMINI_API_KEY);
    restoreEnv("GEMINI_MODEL", previous.GEMINI_MODEL);
    restoreEnv("NODE_OPTIONS", previous.NODE_OPTIONS);
    restoreEnv("PATH", previous.PATH);
  }
});

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
