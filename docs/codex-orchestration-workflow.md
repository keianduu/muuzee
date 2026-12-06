# ChatGPT / Codex Orchestration Workflow

This document defines the durable operating loop for developing Muuzee with ChatGPT as the orchestrator/reviewer and Codex as the implementation agent.

The goal is that a new ChatGPT conversation can resume Muuzee work from durable project state without requiring the user to restate the previous conversation.

## Roles

### ChatGPT

ChatGPT owns orchestration and review:

- start from the Muuzee Notion backlog and the current active Task;
- inspect Git/current files and relevant provider state before giving implementation instructions;
- translate the approved Task into one self-contained Codex instruction;
- review Codex's completion report against the actual Git/Notion/provider state when those sources are accessible;
- add or refine Tasks when review reveals a separate bug, dependency, tech debt, or follow-up;
- close the current Task only when its Acceptance Criteria and Human gates are satisfied;
- then identify and prepare the next eligible Task.

ChatGPT should not rely on prior-chat memory when durable current sources can be checked.

### User

The user is the handoff point between ChatGPT and Codex:

1. receives the complete Codex instruction from ChatGPT;
2. copies it to Codex;
3. performs Human-only actions or approvals when required;
4. returns Codex's completion report, screenshots, or Human-operation result to ChatGPT.

The user should not need to repeatedly explain the project history when starting a new ChatGPT conversation.

### Codex

Codex owns the implementation/operation run described by the current instruction:

- inspect the required current files and provider state;
- implement only the current Task scope;
- validate the result;
- update the Task's Implementation / Operation Log when instructed;
- report the exact result back for ChatGPT review.

Codex must follow `AGENTS.md`, `docs/project-context.md`, `docs/git-workflow.md`, and any task-specific durable instructions.

## Automation-first / human-minimal policy

The default operating model is **agent-complete execution**.

ChatGPT should design each Codex task so Codex can complete the authorized implementation/operation using the repository, connected tools, already-authenticated CLI/provider sessions, and durable automation wherever practical.

Before proposing a workflow that requires the user to prepare something manually — for example creating/copying credentials, exporting environment variables, clicking a provider dashboard, downloading/uploading data, or performing an intermediate setup step — ChatGPT must first check whether Codex can complete the same goal through an existing authenticated CLI, connector, provider API, or repository automation.

If a new Human prerequisite still appears necessary, ChatGPT must **consult the user before making it part of the implementation plan**. The consultation should state:

- why the Human step is required;
- whether it is one-time or recurring;
- the agent-complete alternative;
- the implementation and ongoing operational cost difference;
- whether the Human route is materially safer, cheaper, or more maintainable;
- the recommended path.

Human work should be limited to genuine Human-only gates such as login/MFA, billing/purchase approval, legal confirmation, account ownership/recovery, explicit destructive-operation approval, or provider restrictions that cannot be safely automated.

If a Human gate is unavoidable, minimize it to one bounded action where possible, preserve current task state, and resume without repeating completed work.

Security remains mandatory. This policy means **automate safely and avoid unnecessary manual credential/setup work**; it does not authorize weakening existing controls. Non-blocking release-hardening or credential-management improvements may be deferred to an explicit pre-release task when the current phase can proceed safely without them.

Codex instructions should therefore default to zero user-preparation steps. A user-preparation step may appear only when it is genuinely unavoidable or when the user has approved it after the consultation above.

### Browser and approval minimization

- Work autonomously through implementation, tests, safe retry, and cleanup while the Task, exact target, and approved Mutation Boundary remain unchanged.
- Prefer an already-authenticated CLI, provider API, MCP connector, or repository automation. Browser UI is reserved for GUI-only provider actions and Human visual review.
- Reuse the same authenticated tab/session/origin for unavoidable browser work. Once an authoritative screen or metadata signal has verified a fact, do not repeat the navigation or request the same approval again.
- If one step is waiting on a Human-only gate, complete every independent read-only, LOCAL, validation, documentation, and cleanup step first. Combine the remaining Human-only actions into one bounded handoff whenever practical.
- A runtime's supported automatic-review / “approve for me” mode may handle eligible approvals and can persist with the resumed session. It does not override network restrictions, browser-origin approval, login/MFA, Computer Use confirmation rules, or Task-specific security gates.
- Do not assume that a global persistent browser-origin approval exists. When the client offers a reusable origin or command approval, use only the narrowest safe target and duration; otherwise keep browser origin/sign-in confirmation explicit.
- Never use this policy to bypass credential handling, an unapproved Production mutation, destructive change, security incident response, or any existing STOP condition.

## Approval Envelope / Autonomous Retry Policy

Human approval applies to the combination of the Task, target Environment / Project, approved Mutation Boundary, and cleanup obligations—not to each individual setup or provider call.

Within the same Task, same Environment / Project, and same approved Mutation Boundary, Codex should autonomously recover from setup, authentication, deployment, bypass, temporary environment, or equivalent operational failures. It must:

1. fail closed and verify the mutation count;
2. clean up partial setup or temporary resources;
3. identify the root cause;
4. correct only the implementation or operational detail inside the existing boundary;
5. retry safely; and
6. verify final cleanup and state.

This includes recreating or removing temporary deployments, flags, scoped environment settings, automation bypasses, protected sessions, or synthetic test identities when those actions do not broaden the approved target or data changes. A setup failure with `Production data mutation = 0` is not, by itself, a reason to request another Human approval.

New explicit Human approval is required only for:

- scope expansion to another Task, entity, Environment, or Project;
- expansion of the approved mutation count, tables, operation type, publication, promotion, or other external effect;
- destructive or irreversible action;
- an integrity anomaly such as a duplicate, unexpected relation/publication, wrong-target mutation, or suspected corruption;
- a security incident or weakening of access control; or
- a Human-only gate such as login/MFA, billing, legal approval, or account ownership/recovery.

This policy never relaxes secret handling, access control, fail-closed behavior, or task-specific stricter constraints. Secret values remain in-process where possible, temporary privilege must be removed at Task closeout, and final state must be verified from non-sensitive metadata.

### Provider metadata inspection boundary

Provider commands and APIs may return encrypted payloads or credential-shaped values even for list operations. Raw output from those responses must not be written to stdout, logs, screenshots, artifacts, Git, Notion, or temporary files. This includes raw `vercel env ls --json` output.

The safe inspection pattern is:

1. capture the provider response in process memory;
2. parse it without echoing parse failures or raw stderr that may contain values;
3. project each record onto an explicit allowlist: ID, key/name, type, target, branch scope, and configured/present status;
4. print only that projected metadata; and
5. test the projection with synthetic secret, token, encrypted-payload, and cookie fields to prove they cannot reach stdout.

Ciphertext is still sensitive operational output. A security assessment must distinguish plaintext exposure, usable credential exposure, transcript/log retention, and unknown retention rather than assuming that encryption alone makes raw output acceptable.

## Canonical operating loop

Use this loop by default:

```text
Notion Task / Backlog
        ↓
ChatGPT loads durable context + current Git/provider state
        ↓
ChatGPT outputs one complete copyable Codex instruction
        ↓
User copies the instruction to Codex
        ↓
Codex implements / operates / validates and reports completion
        ↓
User returns the result to ChatGPT
        ↓
ChatGPT reviews actual Git / Notion / provider state
        ↓
Issues found? ── yes → correction instruction or separate Task
        │
        no
        ↓
Human Review / required Human gate
        ↓
Current Task Done
        ↓
Prepare the next eligible Task
```

Do not let one Codex run silently expand into multiple backlog Tasks. The user may ask to process multiple Tasks explicitly, otherwise preserve the one-task rule.

## New-chat bootstrap

When the user starts a new ChatGPT conversation with a short request such as:

`Muuzeeの続きをお願いします`

or

`Muuzee Backlogの次を進めてください`

the assistant should recover state from durable sources instead of asking the user to restate the previous conversation.

Read/inspect in this order:

1. `AGENTS.md`
2. `docs/project-context.md`
3. this file: `docs/codex-orchestration-workflow.md`
4. `docs/git-workflow.md` when Git operations are relevant
5. `prototype/CONTEXT.md` only for Prototype work
6. Notion `Muuzee Backlog Execution Flow`
7. the current `Doing` Task; if none, the next eligible `Todo` Task by the backlog rules
8. current Git state and only the files relevant to that Task
9. relevant external provider state when the Task depends on it

Do not read the entire repository, entire Notion workspace, or all past conversations by default. Expand only when the current Task cannot be understood or verified from the scoped sources.

Current files, current Git state, current Notion Task content, and current provider state take precedence over old chat summaries or memory.

## Task selection

Notion Tasks are the default work queue.

- If one Task is `Doing`, resume and review that Task first.
- If none is `Doing`, choose the smallest eligible Order according to `Muuzee Backlog Execution Flow`.
- Respect Dependencies, Environment, Execution, Milestone, and Human gates.
- Do not skip an active Task merely because a later Task looks easier.
- When a new issue is outside the current Acceptance Criteria, prefer creating/refining a separate Task instead of silently increasing scope.

## Before writing a Codex instruction

ChatGPT should establish enough current state to make the instruction self-contained.

At minimum, check as applicable:

- current Notion Task, Acceptance Criteria, Decision / Discussion Log, and handoffs;
- current `main` / `origin/main` and active task branch state;
- relevant current files rather than assumed selectors/functions/architecture;
- recent implementation or provider state that materially changes the task;
- whether the Task is AI, Human, or Hybrid;
- whether a billing, destructive-operation, credential, production-data, legal, or other Human gate is required.

If a critical fact cannot be verified, make the uncertainty explicit in the Codex instruction and require a stop/Human gate rather than guessing.

## Codex instruction output rule

Every Codex instruction generated for the user must be presented as **one contiguous, fully copyable text block**.

The user should be able to copy the entire instruction in one action and paste it directly into Codex.

Rules:

- do not split the Codex instruction across multiple blocks;
- do not place required steps only in prose outside the block;
- make the instruction self-contained; avoid references such as "as described above";
- include the Task title / Order / Notion URL when known;
- include the durable files Codex must read;
- include current verified state needed to avoid repeating completed work;
- define Goal, Scope, Out of Scope / Forbidden operations, Human gates, Validation, Notion/Git closeout, and final-report requirements when applicable;
- keep secrets, passwords, access tokens, service-role keys, database passwords, and other credential values out of the instruction;
- distinguish clearly between commands Codex may run and actions that require the user;
- when the Task is provider/operations work, state which downstream Order owns deferred setup so Codex does not expand scope.

A brief ChatGPT note may appear before or after the block, but **nothing required for Codex execution may exist only outside the single copyable block**.

## Review after Codex reports completion

Do not treat the completion report itself as proof when the actual sources are accessible.

Review the relevant evidence, for example:

- current Git commit / diff / branch / `main` synchronization;
- changed current files;
- tests, lint, typecheck, build, schema/docs checks, or visual verification appropriate to the Task;
- Notion Task Status and Operation Log;
- Supabase/Vercel/other provider configuration for infrastructure Tasks;
- whether forbidden Production/destructive/secret operations remained at zero;
- whether Acceptance Criteria are actually satisfied.

If the implementation is incomplete or incorrect:

1. keep the Task `Doing` unless it is truly blocked;
2. explain the concrete gap;
3. output one new fully copyable correction instruction for Codex;
4. avoid opening unrelated work in the same correction.

If review discovers a separate issue outside current scope, create/refine a backlog Task with an appropriate Order/dependency rather than hiding it in chat.

## Closing and moving forward

When all Acceptance Criteria and required Human actions are satisfied:

1. record the final result in the Task;
2. set the Task to `Done`;
3. ensure Git/provider state is clean and consistent where applicable;
4. identify the next eligible Task from Notion;
5. prepare the next Codex instruction when the user wants to continue.

"Proceed to the next Task" means start the next orchestration cycle; it does not authorize Codex to combine multiple Tasks into one implementation run unless the user explicitly asks for that.

## Human / Hybrid boundaries

For Hybrid work:

- ChatGPT/Codex may prepare, inspect, configure, and validate within the authorized scope.
- Human-only login, billing approval, legal confirmation, account recovery, or other gated steps must be surfaced clearly.
- After the user performs the Human action, resume from the current Task rather than restarting it.
- Keep the Task `Doing` until the Human action and final validation are complete.

Never store secret values in Notion, Git, Codex prompts, or completion reports. Record only the secret name, target environment/store, and whether configuration was completed.

## Durable-state principle

The operating workflow must survive a chat reset.

Therefore, any decision or process rule that would materially affect future Muuzee work should live in one of the durable sources:

- approved product/operational intent → Notion;
- agent execution rules → `AGENTS.md`;
- cross-chat ChatGPT/Codex orchestration → this document;
- Git hygiene → `docs/git-workflow.md`;
- implementation state → current repository files;
- Task-specific discussion and result → the relevant Notion Task.

Do not make the user reconstruct important project state from old chats.


## Codex completion notification

Muuzee uses GitHub Issue #5 as the durable completion-notification sink:

`https://github.com/keianduu/muuzee/issues/5`

When a Codex implementation/operation run reaches the requested STOP point and all required commit/push/Notion closeout steps for that run are complete, Codex should trigger the repository workflow exactly once:

```bash
gh workflow run codex-completion-notify.yml \
  --ref main \
  -f branch="$(git branch --show-current)" \
  -f sha="$(git rev-parse HEAD)" \
  -f summary="<short completion summary>"
```

The workflow runs as GitHub Actions and posts an `@keianduu` comment to Issue #5 so GitHub Mobile can deliver a push notification.

Rules:

- trigger only at the requested completion/STOP boundary, not for intermediate checkpoints;
- do not trigger before the task branch has been pushed when the current instruction requires a push;
- keep the summary short and non-sensitive;
- never include credentials, tokens, passwords, environment values, or other secrets;
- if `gh workflow run` fails because GitHub CLI/auth/workflow availability is missing, do not change or repeat implementation work solely to fix the notification; report the notification failure explicitly in the completion report;
- a notification means “Codex run finished and is ready for review”; it does not mean the Task is approved, merged, deployed, or Done.
