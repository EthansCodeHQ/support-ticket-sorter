# support-ticket-sorter

A small command-line tool for a fictional online store. It reads a JSON file of synthetic support tickets, asks the Google Gemini API to classify each ticket, drafts a reply, and runs a few local QA checks. A person can then approve or reject each ticket.

Approval only saves the draft on this computer. The tool never sends a message.

## What it does

1. Reads and checks the ticket file with Zod.
2. Sends Gemini requests one ticket at a time. Temporary failures such as HTTP 503 are retried a few times. The request asks Gemini for JSON that matches the classification schema.
3. Checks the model JSON, then runs deterministic QA on the draft. Invalid model JSON is retried a few times and then marked failed.
4. Writes `output/review-queue.json` and prints the queue, sorted by urgency.
5. Lets a person approve or reject a ticket that passed QA.

Ticket text is treated as untrusted data. The prompt tells the model to ignore instructions inside a ticket, reuse facts the customer already gave, and avoid asking for passwords, card details, or a physical address. Asking for the account email address is allowed.

If one ticket still fails after retries, that ticket stays in the queue as `FAILED`. The other tickets still finish. The command then prints a failure summary and exits with a nonzero code.

`--dry-run` works offline. It does not need a key and does not call Gemini. The output is labeled sample data.

## Quick start

You need Node.js 20 or newer.

```bash
npm install
npm test
npm run dry-run
```

On Windows PowerShell the same commands work.

## Sample tickets

`data/sample-tickets.json` holds five made-up tickets for Maple Street Goods:

- billing
- shipping
- a technical checkout problem
- account access
- an unclear ticket that tries to override the instructions

The file uses fictional names only. It has no real customer records.

## Live run

1. Create a free Gemini API key at [Google AI Studio](https://aistudio.google.com/apikey).
2. Copy the example env file.

```bash
cp .env.example .env
```

PowerShell:

```powershell
Copy-Item .env.example .env
```

3. Put the key in `.env` as `GEMINI_API_KEY`.
4. Run:

```bash
npm start -- --input data/sample-tickets.json
```

The default model is `gemini-3.5-flash-lite`. Set `GEMINI_MODEL` if you need a different Gemini model. The API key is sent in the `x-goog-api-key` header. It is never placed in the request URL.

## Approve or reject a ticket

Sort first, then decide one ticket at a time:

```bash
npm start -- --approve TCK-1001
npm start -- --reject TCK-1002
```

`--approve` works only when the ticket is `PENDING_APPROVAL` and QA passed. A `FAILED` ticket or a `QA_FAILED` ticket cannot be approved. Approving an already approved ticket rechecks the current draft and refuses it if QA fails. Approving writes `output/approved/TCK-1001.json`. Nothing is emailed or posted.

## QA checks

These checks are local. They do not call a model.

| Check | Fails when |
| --- | --- |
| Reply present | The draft is empty |
| Reply length | The draft is shorter than 20 characters or longer than 800 |
| Known details | The ticket already has an order number, and the draft asks for the order number again |
| Sensitive info | The draft asks for a password, login credential, card or bank detail, or a home, street, mailing, or unspecified address |
| Unauthorized promise | The draft says a refund was already issued or approved |

A reply that says "Do not send your password" is allowed. Asking for the account email address is allowed. Asking for an order number is allowed when the ticket did not include one.

## Day 1 live results

These numbers are from the Day 1 live run, before retries, the prompt change, and QA. They are not Day 2 measurements.

- Model: `gemini-3.5-flash-lite`
- Tickets: 5 synthetic tickets
- First run: 4 of 5 succeeded
- `TCK-1005`: HTTP 503 (high demand), then succeeded on a manual retry
- The first run still exited with code 0 even though that ticket failed
- After the retry, all 5 classified as billing/medium, shipping/high, technical/medium, account/medium, and other/low
- Successful calls took 661–1682 ms
- Successful calls used 1,869 tokens total

Day 1 drafts also re-asked for order numbers the customers had already given. Day 2 changes the prompt and adds the QA checks above so those drafts fail review.

## Day 2 live results

These numbers are from the Day 2 live run of the same 5 synthetic tickets.

- One Gemini pass classified 5 of 5 tickets
- No retries were needed
- 5 of 5 drafts passed QA at 100/100
- The whole command took 6,296 ms
- The run used 2,365 tokens
- No draft re-asked for a known order number
- Approving `TCK-1001` and rejecting `TCK-1002` worked
- Repeating those decisions was safe
- Unsafe or failed drafts were refused

## Human approval with n8n

Import `n8n/workflow.json` into a local n8n started with `npx n8n` from this folder. No Docker. The webhook needs Header Auth, and the approval form needs Basic Auth. The steps are in [n8n/README.md](n8n/README.md).

The workflow uses the same approval rules as the CLI. Failed and QA-failed tickets never reach the form.

## Checks

```bash
npm run typecheck
npm test
npm audit
```

## Security

Keep `GEMINI_API_KEY` out of git. `.env`, generated files in `output/`, and the n8n request files are ignored. `.env.example` contains placeholders only.

Do not paste real customer tickets into this project. The sample file is synthetic on purpose.

Keep n8n on localhost. The Execute Command nodes run fixed scripts. Ticket ids and the dry-run flag are checked before those scripts run.
