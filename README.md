# collab-review

A DSH bundle: an explicitly triggered collaborative review workflow (`/collab-review`), plus the `collab_review` tool that gets a second, read-only opinion from a fresh context.

```
author works → reviewer (structured findings) → author adjudicates + fixes → delivers with a review report
```

## Install

1. Open the DSH desktop app → **Plugins**.
2. **Add plugin** → choose this repository's folder (the directory that contains `package.json`).
3. Installing from a local folder links the bundle into the active profile (`node_modules/@local/dsh-collab-review` → this folder), so the files stay editable in place.
4. Verify: `/collab-review` should be offered as a gesture in the composer.

After editing `index.js`, reload the plugin: turn its row off and on again in **Plugins** (or restart DSH). Edits to `skill.md` are picked up on the next session; edits to `locale/*`, `icon.svg` and `client.js` need a **page refresh** of the Plugins page (the browser artifact is fetched per page load).

## Distribution

The folder is a complete bundle. To ship it as one file:

```
npm pack          # → local-dsh-collab-review-0.1.1.tgz
```

Then install that tarball with **Plugins → Add plugin** instead of the folder. `private: true` keeps it off the npm registry; drop that field and publish to a registry if you want a shareable package name. `npm pack` needs a writable cache (`npm pack --cache <dir>` when the default `%LOCALAPPDATA%\npm-cache` is not writable in your environment).

## Use

Write `/collab-review` at the start of a message, then state the task:

```
/collab-review 给 semver.js 补上 pre-release 比较，并保证 10 个测试通过
```

The skill takes over: it frames the task, does the work, builds an evidence pack, calls `collab_review`, adjudicates every finding, fixes what is justified, re-reviews when needed, and ends with a review report. The report lists rounds, backend, fixes, rejections with reasons, remaining risks and verification.

## Tool

`collab_review` (agents call it during the flow; you can also ask for a review directly):

| parameter | required | meaning |
|---|---|---|
| `task` | yes | task + acceptance criteria + constraints |
| `artifact` | yes | self-contained evidence pack (≤60k chars) |
| `focus` | no | what to look at first this round |
| `previous_round` | no | previous adjudication table, for R2 |
| `cwd` | no | directory the reviewer may read (defaults to the author's cwd) |
| `backend` | no | `subagent` (default) or `claude-code` |
| `provider` / `model_provider` / `model` / `reasoning_effort` | no | reviewer model routing |
| `max_issues` | no | 1–15, default 12 |
| `timeout_seconds` | no | 30–3600, default 600 |

Returns JSON: `{backend, reviewer, verdict: 'pass'|'fail', summary, issues[], elapsedMs}`.

## Config in the UI

The plugin ships its own configuration page, so YAML is no longer required:

1. Settings → **Plugins** → open the **@local/dsh-collab-review** package.
2. Either open the **「协作评审」** card under Plugins, or click the `collab-review` row title (it turns into a chevron button once the row owns a configuration page — the plugin manager has no separate "Configure" button).
3. Pick the reviewer backend (`subagent` / `claude-code`), the subagent provider (`spawn` / `fork`), an optional model / provider / reasoning effort, the `claude` path, `maxIssues` and `timeoutSeconds`.
4. Each change is written as one field of this row's config, so it lands in the profile patch and applies to the next `collab_review` call — no restart, no reinstall.

How it works: `index.js` exports a schemastery `Config` whose fields are `volatile` (that is what the settings document accepts writes to), and `client.js` registers `plugins.row.config` under the key `@local/dsh-collab-review#collab-review`. The tool re-reads the row config from the loader on every call, which is why a saved change needs neither a restart nor a plugin reload. Only the fields above are editable in the UI; `claudeEnv` stays YAML-only because its shape is free-form.

Colours come from the host theme tokens (`--dsw-alias-label-primary`, `--dsw-alias-bg-layer-3`, `--dsw-alias-border-l4`, …) with neutral fallbacks, and every `<option>` sets its own background/colour — a hard-coded white or transparent control turns unreadable in the dark theme.

## Config in YAML

Defaults live in the bundle's `cordis.patch.yml`; override them in the profile patch if needed:

```yaml
- insert:
    - id: collab-review
      name: '@local/dsh-collab-review'
      config:
        backend: subagent
        provider: spawn
        maxIssues: 12
        timeoutSeconds: 600
        # claudePath: claude
        # claudeEnv:            # extra env for the Claude Code child
        #   ANTHROPIC_AUTH_TOKEN: sk-...
```

`claude-code` backend requires a working Claude Code CLI. On Windows the plugin resolves `claude` itself (PATH × `.exe/.cmd/.bat`), so the default config works without an absolute path. It runs with `--permission-mode plan` and `--no-session-persistence`, and is called without `--json-schema` on purpose (Windows argv mangling). Verified here: one review of a small JS file took ~95 s and returned a valid verdict — slower than `subagent`, but it is a genuinely different model family.

If the CLI is pointed at another Anthropic-compatible endpoint (for example `ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic`), give that endpoint's key through `ANTHROPIC_AUTH_TOKEN` (system env, or `config.claudeEnv` above). Missing credentials show up as `claude-code failed (Not logged in · Please run /login)`.

## Files

```
index.js                     plugin host code (no @deepseek-ai imports except schemastery for Config)
client.js                    browser half: the settings page (wrapped in an IIFE — see Troubleshooting)
skill.md                     the /collab-review protocol (embedded skill)
references/reviewer-workflow.md   workflow-script fallback for step 2
cordis.patch.yml             bundle row (id/name/config defaults)
locale/{en,zh}.json          Plugins page title + description
docs/DETAIL.md               English detail page
docs/DETAIL.zh.md            Chinese detail page
icon.svg                     plugin icon
```

## Troubleshooting

- **No 「协作评审」 card, and the console shows `… client.js&rev=…: loaded without registering "@local/dsh-collab-review" via __ModuleLoader__.load`.** Every bundle's `client.js` is loaded as a *classic script* — the whole combo shares one global scope. Any top-level `const`/`let`/`class` that another bundle also declares makes this script a parse error, so it "loads" and executes nothing. That is why this file is wrapped in `(function () { … })();`: keep it that way when editing, and declare nothing at top level.
- **`window.__COLLAB_REVIEW_CLIENT__` in the console** is the cheap self-check for the browser half: `undefined` means the script never started, `{loadedAt, registered: ['@local/dsh-collab-review#collab-review', 'item:collab-review'], errors: []}` means it ran and registered both entries.
- **Edits to `client.js` need a page refresh** (the browser pulls the bundle per page load, with a content revision in the URL); edits to `index.js` need the plugin to be switched off and on in Plugins (HMR does not re-apply a bundle).

## Design notes

- Step 2 only: the reviewer advises, never decides, never writes. Steps 1/3/4 stay with the author agent so context and judgement are preserved.
- Reviewer = new context (spawn provider, `delivery: 'caller'`), enforced `structured_output` via `outputSchema`, so findings are machine-checkable instead of free prose.
- Everything fails loudly: missing services, timeouts, unauthenticated CLI — no invented verdicts.
- Two rounds maximum, then remaining blockers go to the human.

## License

MIT — see [LICENSE](LICENSE).
