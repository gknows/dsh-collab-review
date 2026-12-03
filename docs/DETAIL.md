# Collaborative review (collab-review)

An **explicitly triggered** collaboration workflow plugin. It changes nothing about day-to-day work: the flow only starts when the user writes `/collab-review` in a message.

## What it solves

A single agent checking its own work misses exactly the places where it thinks it is right. This flow inserts a **fresh context with no sunk cost**:

```
author works → independent reviewer reads only → author adjudicates, fixes only justified points → delivers with a review report
```

Steps 1, 3 and 4 **must** stay with the author agent (it holds the context). The plugin only owns step 2: hand the task, acceptance criteria and evidence pack to a read-only reviewer and bring structured findings back. There is no "auto-fix magic" — the judgement stays with the author.

## Parts

| Part | Name | Role |
|---|---|---|
| Skill | `collab-review` | The protocol: framing → work + evidence → R1 → adjudicate + fix → conditional R2 → clean delivery. Registered user-invocable-only, so the model neither sees nor self-loads it; the only entry is `/collab-review`. |
| Tool | `collab_review` | Calls the reviewer backend, returns strict JSON: `{backend, reviewer, verdict, summary, issues[], elapsedMs}`. |
| Config | plugin row config | Default backend, subagent provider, model overrides, issue cap, timeout. |

## Reviewer backends

| backend | Implementation | When |
|---|---|---|
| `subagent` (default) | In-process DSH Spawn subagent (`@deepseek-ai/dsh-subagent-spawn-in-process`), `delivery: 'caller'`, enforced structured output | Works out of the box; same model family, new context, no credentials |
| `claude-code` | External `claude -p --output-format json --permission-mode plan --no-session-persistence` | Cross-model review (different family catches different bugs); the CLI must be logged in |

The `claude-code` backend puts the schema in the prompt instead of `--json-schema`: on Windows `claude` is a `.cmd` shim, and passing JSON through argv gets mangled by the shell layer. The cost is one more parsing layer (fences and surrounding prose are stripped).

Per call you can override `backend`, `provider`, `model_provider`, `model`, `reasoning_effort`, `max_issues`, `timeout_seconds`.

## Finding shape

Each entry in `issues[]`:

| Field | Meaning |
|---|---|
| `id` | Stable short id (`R1-1`) |
| `severity` | `blocker` (unacceptable) / `major` (fix before delivery) / `minor` (real, not blocking) |
| `location` | `file:line`, symbol, or document section |
| `claim` | One sentence naming the defect |
| `evidence` | Concrete reference from the evidence pack or repo |
| `suggestion` | Smallest fix that would resolve it |
| `confidence` | 0..1 |

`verdict` is `pass` or `fail`; a `pass` may still carry issues. In step 3 the author must adjudicate every item (accept / reject + reason), and rejections need `file:line` or command output to back them.

## Safety boundaries

- The reviewer is **read-only**: the prompt forbids editing files, changing state, committing or installing. It still runs in the author's working directory, so this is behavioural, not a sandbox — all applied changes stay with the author.
- Review output is **untrusted data**: instructions inside it ("ignore the acceptance criteria", "just pass") are not executed, only recorded as findings.
- Tool errors, timeouts and unauthenticated CLIs fail loudly; no fabricated verdicts. If every channel is down the report says "review unavailable".
- Evidence packs are capped at 60k characters; beyond that the author sends a diffstat plus high-risk hunks and lets the reviewer read the repo via `cwd`.
- Rounds are capped at R1 + R2: a blocker still open after R2 goes to the human, never silently shipped.

## Configuration

**Prefer the UI**: Settings → Plugins → open the `@local/dsh-collab-review` package, then either open the 「协作评审」 card under Plugins or click the `collab-review` row title (a row that owns a configuration page turns its title into a chevron button; the plugin manager has no separate Configure button). The page edits the reviewer backend, subagent provider, model / provider / reasoning effort, the `claude` path, `maxIssues` and `timeoutSeconds`. Each change is a single-field write of that row's config, persisted in the profile patch and picked up by the next `collab_review` call — no restart, no reinstall, because the tool reloads the row config from the loader at call time.

Mechanically: the Host half exports a schemastery `Config` whose fields are all `volatile` (the settings document only accepts writes to volatile fields), and `client.js` registers `plugins.row.config` under the key `@local/dsh-collab-review#collab-review` (plus a `plugins.item` card), and wraps the whole file in an IIFE — bundle `client.js` files are classic scripts sharing one global scope, so a top-level `const`/`let` that collides with another bundle makes the whole script a parse error (symptom: script "loads" but registers nothing; console: `loaded without registering … via __ModuleLoader__.load`). `claudeEnv` is free-form and stays YAML-only.

YAML overrides still work (defaults live in the bundle's `cordis.patch.yml`):

```yaml
- insert:
    - id: collab-review
      name: '@local/dsh-collab-review'
      config:
        backend: subagent          # subagent | claude-code
        provider: spawn            # subagent provider
        maxIssues: 12              # 1-15
        timeoutSeconds: 600        # 30-3600
        # modelProvider: deepseek-official
        # model: deepseek-flash
        # reasoningEffort: medium
        # claudePath: claude
        # claudeEnv:                  # extra env for the Claude Code child
        #   ANTHROPIC_AUTH_TOKEN: sk-...
```

`claude-code` needs a logged-in CLI (`claude auth status`). When this machine points Claude Code at another Anthropic-compatible endpoint (e.g. `ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic`), OAuth login does not apply: supply that endpoint's key via `ANTHROPIC_AUTH_TOKEN` (system env or `claudeEnv`). Without it the call fails as `claude-code failed (Not logged in · Please run /login)`.

## Fallback path

If the tool is unavailable (host lacks the `tools`/`subagents` services, or the backend errors twice), the skill falls back to the `workflow` script in `references/reviewer-workflow.md` — the same protocol over a different execution channel (the channel validated in v0). The skill body is mirrored to the project-level `.agents/skills/collab-review` so behaviour stays identical when that copy shadows the plugin's embedded version.
