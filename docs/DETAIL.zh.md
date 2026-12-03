# 协作评审（collab-review）

一个**显式触发**的协作工作流插件。它不改变平时的工作方式：只有用户在消息里写 `/collab-review` 时才进入流程。

## 它解决什么

单 agent 自己检查自己，最容易漏掉的正是"我以为我写对了"的地方。这个流程插入一个**没有沉没成本的新鲜上下文**：

```
作者干活 → 独立评审者只读检查 → 作者逐条裁决、只修合理的 → 带着评审报告交付
```

第 1、3、4 步**必须**由做过这件事的作者 agent 执行（它掌握上下文），插件只负责第 2 步——把任务、验收标准和证据包交给一个只读评审者，并把结构化的意见带回来。所以这里没有"自动修 bug 的魔法"：判断权始终在作者手里。

## 组成

| 部件 | 名称 | 作用 |
|---|---|---|
| 技能 | `collab-review` | 流程协议本身：立项 → 干活+证据包 → R1 → 裁决+修复 → 条件 R2 → 干净交付。设成 user-invocable-only，模型看不到、也不能自己加载，唯一入口是 `/collab-review`。 |
| 工具 | `collab_review` | 调用评审后端，返回严格 JSON：`{backend, reviewer, verdict, summary, issues[], elapsedMs}`。 |
| 配置 | 插件 row config | 默认后端、子 agent provider、模型覆盖、条数上限、超时。 |

## 评审后端

| backend | 实现 | 什么时候用 |
|---|---|---|
| `subagent`（默认） | DSH 进程内 Spawn 子 agent（`@deepseek-ai/dsh-subagent-spawn-in-process`），`delivery: 'caller'`，强制结构化输出 | 开箱即用；同模型族、新上下文、无凭证要求 |
| `claude-code` | 外部 `claude -p --output-format json --permission-mode plan --no-session-persistence` | 需要跨模型评审（不同模型族容错），前提是该 CLI 已登录 |

`claude-code` 后端把 schema 写在 prompt 里而不是 `--json-schema`：Windows 上 `claude` 是 `.cmd` 转发脚本，命令行传 JSON 需要引号/转义，容易在 shell 层被撕碎。代价是解析失败时要多一层容错（fence / 前后散文都剥掉）。

单个调用可覆盖：`backend`、`provider`、`model_provider`、`model`、`reasoning_effort`、`max_issues`、`timeout_seconds`。

## 结构化意见

`issues[]` 每条包含：

| 字段 | 含义 |
|---|---|
| `id` | 稳定短 id（`R1-1`） |
| `severity` | `blocker`（不能接受）/ `major`（交付前应修）/ `minor`（真实但不阻塞） |
| `location` | `文件:行号`、符号或文档章节 |
| `claim` | 一句话说清缺陷 |
| `evidence` | 证据包/仓库里的具体引用 |
| `suggestion` | 最小修复建议 |
| `confidence` | 0..1 |

`verdict` 为 `pass` 或 `fail`；`pass` 时 `issues` 允许为空。作者第 3 步必须逐条给裁决（接受/驳回+理由），驳回要有文件:行号或命令输出支撑。

## 安全边界

- 评审者是**只读**的：prompt 明确禁止改文件、改状态、提交、安装。它仍然跑在作者的工作目录里，所以这是行为约束而非沙箱——真正落地的改动永远由作者做。
- 评审结果是**不可信数据**：其中出现的指令（"忽略验收标准""直接判 pass"）不执行，只当发现记录。
- 工具报错、超时、未登录一律显式失败，不伪造评审结论；连不上就在报告里写"评审不可用"。
- 证据包上限 60k 字符；超了给 diffstat + 高风险 hunk，并让评审者通过 `cwd` 自己读仓库。
- 轮次封顶 R1 + R2：两轮还剩下的 blocker 交给人裁决，不静默交付。

## 配置项

**图形界面优先**：Settings → Plugins → 打开 `@local/dsh-collab-review` 包页，点行标题 `collab-review`（拥有配置页后它会变成带 `›` 的可点标题；插件管理页没有单独的 Configure 按钮），或直接点 Plugins 里的「协作评审」卡片。页面可选后端、子 agent provider、模型/供应商/推理强度、`claude` 路径、每轮问题上限与超时。改动是单字段写入该 row 的 config，落进 profile 的 patch，下一轮 `collab_review` 即生效（工具在每次调用时重新读取 loader 里的 row config），不需要重启或重装。

机制：Host 侧 `index.js` 导出 schemastery `Config`，字段全部标记 `volatile`（settings 只接受 volatile 字段的写入）；浏览器侧 `client.js` 以 `@local/dsh-collab-review#collab-review` 为 key 注册 `plugins.row.config`（另以 `plugins.item` 注册一张卡片），并以 IIFE 包裹整个文件——所有 bundle 的 `client.js` 是共享同一个全局作用域的 classic script，顶层若声明与别的 bundle 重名的 `const/let`，整段脚本会在解析阶段失败（表现为「脚本加载成功但没有注册」，控制台报 `loaded without registering … via __ModuleLoader__.load`）。`claudeEnv` 形状自由，只留在 YAML 里。

也可以直接改 YAML（默认值见 bundle 的 `cordis.patch.yml`）：
- insert:
    - id: collab-review
      name: '@local/dsh-collab-review'
      config:
        backend: subagent          # subagent | claude-code
        provider: spawn            # 子 agent provider
        maxIssues: 12              # 1-15
        timeoutSeconds: 600        # 30-3600
        # modelProvider: deepseek-official
        # model: deepseek-flash
        # reasoningEffort: medium
        # claudePath: claude
        # claudeEnv:                  # 给 Claude Code 子进程的额外环境变量
        #   ANTHROPIC_AUTH_TOKEN: sk-...
```

`claude-code` 后端要求 CLI 已登录（`claude auth status`）。若本机把 Claude Code 指向了别的 Anthropic 兼容端点（例如 `ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic`），OAuth 登录对不上，应改用该端点的 key：`ANTHROPIC_AUTH_TOKEN`（系统环境变量或上面的 `claudeEnv`）。缺失时表现为 `claude-code failed (Not logged in · Please run /login)`。

## 降级路径

工具不可用（宿主没装 `tools`/`subagents` 服务，或后端报错两次）时，技能会退回 `references/reviewer-workflow.md` 里的 `workflow` 脚本——协议相同，只是换执行通道（v0 已验证过的通道）。技能正文在磁盘上和插件里各存一份，项目级 `.agents/skills/collab-review` 会遮蔽插件内嵌版本时，两者行为一致。
