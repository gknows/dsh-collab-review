# collab-review

DeepSeek Harness 的协作评审插件：只有你显式写 `/collab-review` 才会触发。触发后主 agent 干活，再由一个**只读的独立评审者**返回结构化的问题清单，主 agent 逐条裁决、修掉站得住的问题，最后带着评审记录交付。

```
主 agent 干活 → 评审者（结构化 findings）→ 主 agent 裁决 + 修复 → 带评审报告交付
```

## 安装

从 GitHub 直接安装，不需要克隆仓库，也不需要本地目录：

1. 打开 DSH 桌面端 → **设置 → 插件（Settings → Plugins）**。
2. 点 **添加插件（Add plugin）**。
3. 粘贴仓库地址：

   ```
   https://github.com/gknows/dsh-collab-review
   ```

   也可以写 `github:gknows/dsh-collab-review`。
4. 安装完成后，插件列表里会出现 **「协作评审」** 卡片；在输入框里打 `/collab-review` 能补全出这个手势，就说明装好了。

> 包名仍是 `@local/dsh-collab-review`（`@local` 只是包名的一部分，不是"必须本地安装"的意思）。安装方式以上面的 GitHub 地址为准。

### 升级

用同一个入口重新添加一遍 GitHub 地址即可拿到 `main` 上的最新版本；配置写在 profile 的 patch 里，不会因为升级丢失。

## 使用

在消息开头写 `/collab-review`，后面跟上任务：

```
/collab-review 给 semver.js 补上 pre-release 比较，并保证 10 个测试通过
```

技能接管之后的流程：

1. **立项**：复述任务、验收标准、约束和"什么算做完"。
2. **干活 + 证据包**：主 agent 完成工作，把 `git status`/`git diff`/产物/变更文件清单打包成自包含证据（≤60k 字符）。
3. **评审**：调用 `collab_review`，评审者只读、不写、不做决定，返回 `{verdict, issues[]}`。
4. **裁决 + 修复**：对每条问题先复现、再判断——接受就修，驳回要给出文件:行号和理由（不扩大范围、不改需求）。
5. **必要时复审**：有 blocker/major 被接受并修复才做第二轮，最多 R1 + R2。
6. **交付**：输出评审报告——轮次与后端、已修复项、驳回项及理由、遗留风险、验证方式。

## 工具

`collab_review`（流程里由 agent 调用，你也可以直接要求评审一次）：

| 参数 | 必填 | 含义 |
|---|---|---|
| `task` | 是 | 任务 + 验收标准 + 约束 |
| `artifact` | 是 | 自包含证据包（≤60k 字符），从磁盘 dump，不要凭记忆重打 |
| `focus` | 否 | 本轮优先看什么 |
| `previous_round` | 否 | 上一轮裁决表，供第二轮使用 |
| `cwd` | 否 | 评审者可以读的目录（默认主 agent 的当前目录） |
| `backend` | 否 | `subagent`（默认）或 `claude-code` |
| `provider` / `model_provider` / `model` / `reasoning_effort` | 否 | 评审者的模型路由 |
| `max_issues` | 否 | 1–15，默认 12 |
| `timeout_seconds` | 否 | 30–3600，默认 600 |

返回 JSON：`{backend, reviewer, verdict: 'pass'|'fail', summary, issues[], elapsedMs}`，每条 issue 含 `severity`（blocker/major/minor）、`location`、`claim`、`evidence`、`suggestion`、`confidence`。

## 在界面里配置

插件自带配置页，**不需要改 YAML**：

1. 设置 → **插件** → 打开 **@local/dsh-collab-review** 包页。
2. 点开 **「协作评审」** 卡片；或点 `collab-review` 那一行的标题（这一行拥有配置页后，标题会变成带 `›` 的可点按钮——插件管理页没有单独的 "Configure" 按钮）。
3. 选择评审后端（`subagent` / `claude-code`）、子 agent provider（`spawn` / `fork`）、可选的模型 / 供应商 / 推理强度、`claude` 可执行文件路径、每轮最多问题数、超时。
4. 每次修改只写这一行的单个字段，落到 profile 的 patch 里，**下一轮 `collab_review` 立即生效**——不用重启、不用重装。

实现上：`index.js` 导出一个 schemastery `Config`，字段都是 `volatile`（设置文档只接受对 volatile 字段的写入）；`client.js` 用 key `@local/dsh-collab-review#collab-review` 注册 `plugins.row.config`。工具每次调用都会重新从 loader 读这一行的配置，所以保存后既不需要重启也不需要重载插件。只有上面这些字段能在界面改；`claudeEnv` 结构自由，仍走 YAML。

颜色全部取自宿主主题 token（`--dsw-alias-label-primary`、`--dsw-alias-bg-layer-3`、`--dsw-alias-border-l4` 等），每个 `<option>` 也单独设了背景/字色——硬编码白底或透明底在深色主题下会看不清。

## 用 YAML 配置

默认值在插件的 `cordis.patch.yml` 里；需要覆盖时改 profile 的 patch：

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
        # claudeEnv:            # 传给 Claude Code 子进程的额外环境变量
        #   ANTHROPIC_AUTH_TOKEN: sk-...
```

## 两个评审后端

| 后端 | 视角 | 能做什么 | 何时用 |
|---|---|---|---|
| `subagent`（默认） | 同模型、全新上下文 | 可以只读翻仓库、跑测试，能核对"代码到底长什么样" | 写代码类任务的默认选择 |
| `claude-code` | 另一个模型族 | `--permission-mode plan` 下只能读，跑不了测试 | 评审方案/文档，或想要跨模型的第二意见 |

`claude-code` 需要可用的 Claude Code CLI。Windows 下插件会自己解析 `claude`（PATH × `.exe/.cmd/.bat`），默认配置不用填绝对路径；调用带 `--permission-mode plan` 与 `--no-session-persistence`，并且刻意**不用** `--json-schema`（Windows 上 argv 里的 JSON 会被 shell 层撕碎）。本机实测：评审一个小 JS 文件约 95 秒，能给出有效结论——比 `subagent` 慢，但确实是另一个模型族。

如果 CLI 指向别的 Anthropic 兼容端点（例如 `ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic`），通过 `ANTHROPIC_AUTH_TOKEN`（系统环境变量，或上面的 `config.claudeEnv`）给那个端点的 key。凭证缺失时会明确报 `claude-code failed (Not logged in · Please run /login)`，不会伪造结论。

## 文件

```
index.js                     插件 Host 侧（除 Config 需要的 schemastery 外不 import @deepseek-ai 包）
client.js                    浏览器侧：配置页（整体包在 IIFE 里，原因见"故障排查"）
skill.md                     /collab-review 协议（内嵌技能）
references/reviewer-workflow.md   第 2 步的 workflow 脚本兜底
cordis.patch.yml             bundle 行（id/name/默认 config）
locale/{en,zh}.json          插件页标题与描述
docs/DETAIL.md               英文详情页
docs/DETAIL.zh.md            中文详情页
icon.svg                     插件图标
```

## 本地开发

改代码时用本地目录安装最方便：**添加插件** 选这个仓库的文件夹（含 `package.json` 的那一层）。本地安装会把 bundle 软链进当前 profile（`node_modules/@local/dsh-collab-review` → 这个目录），文件就地可改。

- 改 `index.js` 后：在 **插件** 里把这一行关掉再打开（HMR 不会重新应用 bundle），或重启 DSH。
- 改 `skill.md`：下一次会话生效。
- 改 `client.js` / `locale/*` / `icon.svg`：**刷新页面**（浏览器产物按页面加载，URL 里带内容 revision）。

打包成单个文件：`npm pack`（`private: true` 让它不进 npm registry；`npm pack --cache <dir>` 用于默认缓存目录不可写的情况）。

## 故障排查

- **没有「协作评审」卡片，控制台报 `… client.js&rev=…: loaded without registering "@local/dsh-collab-review" via __ModuleLoader__.load`。** 所有 bundle 的 `client.js` 都是以 *classic script* 加载的，整个组合共用一个全局作用域。任何顶层 `const`/`let`/`class` 与别的 bundle 重名，都会让这个脚本变成解析错误——于是它"加载成功"却一条语句都没执行。所以本文件整体包在 `(function () { … })();` 里：改动时保持这个形状，不要在顶层声明变量。
- **在控制台看 `window.__COLLAB_REVIEW_CLIENT__`** 是最便宜的自检：`undefined` 表示脚本根本没启动；`{loadedAt, registered: ['@local/dsh-collab-review#collab-review', 'item:collab-review'], errors: []}` 表示已执行并注册了两个入口。
- **改 `client.js` 必须刷新页面**，改 `index.js` 必须在插件页关/开一次。

## 设计取舍

- 只做第 2 步：评审者只给意见，不做决定、不写代码。第 1/3/4 步留在主 agent 手里，上下文和判断力都在。
- 评审者是全新上下文（`spawn` provider，`delivery: 'caller'`），通过 `outputSchema` 强制走 `structured_output`，所以结论是机器可核对的，不是一段散文。
- 所有失败都明确报错：缺服务、超时、CLI 未登录——绝不编造结论。
- 最多两轮，剩下的 blocker 交给人类。

## 许可

MIT，见 [LICENSE](LICENSE)。
