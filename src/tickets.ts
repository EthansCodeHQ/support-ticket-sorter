import { readFileSync, statSync } from "node:fs";
import {
  MAX_TICKET_FILE_BYTES,
  TicketFileSchema,
  formatZodError,
  type TicketFile,
} from "./schema.js";

export function readTicketFile(filePath: string): TicketFile {
  let size = 0;
  try {
    size = statSync(filePath).size;
  } catch {
    throw new Error(`Could not read ticket file: ${filePath}`);
  }

  if (size > MAX_TICKET_FILE_BYTES) {
    throw new Error(`Ticket file is larger than ${MAX_TICKET_FILE_BYTES} bytes.`);
  }

  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    throw new Error(`Could not read ticket file: ${filePath}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Ticket file is not valid JSON.");
  }

  const result = TicketFileSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Ticket file failed validation: ${formatZodError(result.error)}`);
  }
  return result.data;
}
