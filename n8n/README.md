# Human approval in n8n

This workflow runs the ticket sorter, then stops for a person before a passing draft is marked approved. It is meant to run with `npx n8n` on the same computer as the repo. Docker is not required.

Failed tickets and tickets that fail QA never reach the approval form. Approval only saves the draft locally. No message is sent.

## Start n8n on localhost

From the repo root:

```bash
npx n8n
```

On Windows PowerShell, use the same command. The first launch asks you to create a local owner account. Open the UI at `http://localhost:5678`.

Keep n8n on localhost. Do not bind it to a public address, and do not forward port 5678. The webhook can start a local command, so it should stay on your machine.

Start n8n from the repo root. The Execute Command nodes run fixed scripts in that folder.

n8n 2 disables the Execute Command and Local File Trigger nodes by default. `NODES_EXCLUDE` replaces that default list. This workflow needs Execute Command, and it does not need Local File Trigger. It also writes `.n8n-request.json` and `.n8n-decision.json` in the repo root, while n8n 2 otherwise limits file writes to `~/.n8n-files`.

From the repo root, start n8n 2 in PowerShell like this:

```powershell
$env:NODES_EXCLUDE = '["n8n-nodes-base.localFileTrigger"]'
$env:N8N_RESTRICT_FILE_ACCESS_TO = (Get-Location).Path
$env:N8N_LISTEN_ADDRESS = "127.0.0.1"
npx n8n
```

That keeps Local File Trigger blocked, allows this workflow to run its fixed commands, limits file writes to this folder, and listens on localhost only. Do not set `NODES_EXCLUDE` to `[]` unless you also want Local File Trigger enabled. Do not bind n8n to a public address.

## Set the webhook header token

The Webhook node requires Header Auth. The workflow file names a credential, `Support ticket webhook`. It does not contain the token.

1. In n8n, open **Credentials** and create a **Header Auth** credential.
2. Name it `Support ticket webhook`.
3. Set **Name** to `X-Ticket-Token`.
4. Set **Value** to a long random token that you generate on this machine. Do not commit that token, and do not paste it into `workflow.json`.
5. Open the imported workflow, open the **Webhook** node, and attach that credential if n8n asks you to pick one.

A request without that header is rejected. Manual runs from the editor do not use the webhook.

## Set the approval form login

The **Human Approval** form requires Basic Auth. The workflow file names a credential, `Support ticket approval form`. It does not contain the username or password. n8n 2.50 Wait forms support Basic Auth. If that credential is missing, n8n rejects the form request instead of opening the form.

1. In n8n, open **Credentials** and create a **Basic Auth** credential.
2. Name it `Support ticket approval form`.
3. Set a username and a long random password that you generate on this machine. Do not commit them, and do not paste them into `workflow.json`.
4. Open the imported workflow, open the **Human Approval** node, and attach that credential if n8n asks you to pick one.

The signed form link is not enough by itself. The browser asks for this login before the form is shown or submitted.

## Import the workflow

1. In n8n, open **Workflows** and choose **Import from File**.
2. Select `n8n/workflow.json`.
3. Confirm the **Webhook** node uses Header Auth and the `Support ticket webhook` credential.
4. Confirm the **Human Approval** node uses Basic Auth and the `Support ticket approval form` credential.
5. Keep the workflow inactive until both credentials are set.

## Request checks

**Validate Request** accepts only `dryRun` true or false. If `dryRun` is omitted, the workflow uses dry-run. It does not accept a file path, a shell command, or ticket text.

The workflow writes `{ "dryRun": true }` or `{ "dryRun": false }` to `.n8n-request.json`. That file is gitignored. `node n8n/run-cli.mjs` reads the file, checks it again, and starts the CLI with a fixed argument list. The shell command itself stays fixed.

Approval uses the same pattern. The form supplies Approve or Reject. The ticket id comes from the queue item, not from a free-text field. **Validate Decision** rejects a bad ticket id or a ticket that is not `PENDING_APPROVAL`. `node n8n/decide.mjs` checks `.n8n-decision.json` again and calls the same CLI approval rules.

Run one execution at a time. Each run writes the same request and decision files.

## Run it

Manual run: open the workflow and click **Execute workflow**. The default is dry-run, so no Gemini key is required.

Webhook run, after you activate the workflow. Replace `YOUR_WEBHOOK_TOKEN` with the header value from the credential:

```bash
curl -X POST http://localhost:5678/webhook/support-ticket-sorter \
  -H "Content-Type: application/json" \
  -H "X-Ticket-Token: YOUR_WEBHOOK_TOKEN" \
  -d "{\"dryRun\":true}"
```

The webhook answers as soon as the run is accepted. The approval happens inside the execution, not in that HTTP response.

While you are testing and the workflow is not active, n8n uses the test URL shown on the Webhook node, usually `http://localhost:5678/webhook-test/support-ticket-sorter`, and only while **Listen for test event** is on. The test URL also requires the header.

For a live sort, send `"dryRun": false` and keep `GEMINI_API_KEY` in the environment of the n8n process.

## What the person sees

If a ticket is `PENDING_APPROVAL`, the **Human Approval** Wait node shows a form with the ticket id, subject, and draft reply. The decision is **Approve** or **Reject**.

- **Approve** writes `output/approved/<ticketId>.json` and sets the queue item to `APPROVED`.
- **Reject** sets the queue item to `REJECTED`.

The form URL is on the waiting execution in n8n. Open that execution, then open the resume link and sign in with the approval form credential. Keep that link and login on this machine.

If a ticket is `FAILED` or `QA_FAILED`, it is skipped. It cannot be approved.

If every ticket failed, `node n8n/run-cli.mjs` exits 1 and the execution stops with the failure summary. If only some tickets failed, the successful tickets can still be reviewed, and the failed ticket ids stay visible on the execution.

Repeating the same decision is safe when the draft still passes QA. A second Approve rechecks the current draft and refuses it if that draft now asks for sensitive information.
