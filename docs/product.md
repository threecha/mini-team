# miniteam 产品文档

## 产品定位

`miniteam` 是一个个人 AI 研发团队 CLI。它服务的是“一个人同时管理多个软件项目、多个 AI/Codex 工作线程、多个电脑环境”的真实研发场景。

工具源码放在独立的 `miniteam` 工具仓库。运行时任务账本放在独立 Git 仓库中，例如 `<you>/miniteam-ledger` 或本地 `~/.miniteam-ledger`。工具仓库只做 CLI 迭代，账本仓库只保存任务、进展、上下文、AgentRun 和交付记录。

第一版目标不是做 Web 管理台，也不是做实时 agent runtime，而是把一个稳定的个人研发团队工作流落地。CLI 支持显式的一次性模型调用，但不维持长期在线 agent：

- 用户输入需求。
- CLI 创建或读取账本 issue。
- CLI 生成 bounded context pack。
- coordinator 判断当前任务是否可开发；如果不可开发，记录问题并等待用户决策。
- 如果可开发，CLI 通过 `mt run exec` 调用 product、developer、tester 等短生命周期 run 推进任务。
- 进展、问题、checkpoint 写回账本。
- 审核后的 patch proposal 可以显式应用、验证，并在业务项目自己的任务分支中 checkpoint。
- product、developer、tester 验收通过后，任务进入交付收口。
- 用户在家里或公司电脑都能通过账本和业务分支恢复现场。

产品目标不是只记录 agent 活动，而是让一个小型 AI 团队在安全边界内持续推进开发闭环。默认体验应尽量接近“用户提出目标，团队完成可验收交付”；只有遇到业务决策、安全确认、权限凭据、不可恢复验证失败、受保护分支合入或发布边界时，才停下来等待用户。

## 目标用户

第一版主要面向软件研发人员，尤其是：

- 在公司项目和个人项目之间切换的人。
- 经常使用 Codex/AI 辅助开发的人。
- 需要在多台电脑之间恢复任务现场的人。
- 希望用 issue/checkpoint 管理 AI 工作流，而不是依赖聊天历史的人。

项目配置是多项目通用的；初始化时只生成一个可重命名的 `example-project` 示例配置。

## 核心问题

普通 AI 编程工作流有几个痛点：

- 聊天上下文越积越长，agent 容易上下文过载。
- 换电脑或换线程后，任务状态丢失。
- 多个 agent/线程之间缺少共享任务账本。
- 大需求很难拆成可验收、可恢复的小任务。
- AI 修改代码后，缺少统一的验证、提交和交付记录。
- 工具代码和运行时任务数据容易混在一起。

`miniteam` 的产品核心是用 Git 账本和短生命周期 AgentRun 来解决这些问题。

## 产品能力

### 任务账本

任务账本使用 Markdown issue 文件：

- `issues/open/`
- `issues/in-progress/`
- `issues/blocked/`
- `issues/review/`
- `issues/closed/`
- `issues/epics/`

每个 issue 包含 YAML frontmatter 和正文区块，记录：

- 任务目标
- 所属项目
- 类型和状态
- 需求来源
- 验收标准
- 开放问题
- 进展日志
- 交付 commit
- 验证结果
- 剩余风险

### 多项目管理

一个账本可以管理多个项目。项目配置放在账本仓库的 `projects/` 下，例如：

- `projects/example-project.yml`
- `projects/mini-team.yml`
- `projects/personal-site.yml`

issue 使用 `project` 字段关联具体项目。账本不通过分支区分项目，而是通过项目配置和 issue metadata 区分项目。

### 大任务拆分

大需求作为 Epic，小任务作为 Issue。

推荐流程：

```text
大需求
-> Epic
-> discovery run
-> 澄清问题
-> 任务合同
-> 最小可验收子 Issue
-> 开发 / 测试 / 审查
-> 集成验证
-> 总交付
```

大任务可以大，但每个 AgentRun 和每次代码提交必须小。

coordinator 的产品职责不是只生成一个计划后结束，而是持续把 Epic 推进到下一个最小可验收 Issue：发现缺口时进入 discovery，信息足够时创建任务合同，子 Issue 完成后更新 Epic 进度，并选择下一个可执行子 Issue。除非遇到明确阻塞，系统不应在“刚拆完任务”或“刚跑完一个开发 run”后无理由停住。

### 自动推进闭环

`miniteam` 的默认目标闭环是：

```text
需求输入
-> coordinator run 判定范围
-> product run 固化验收标准
-> developer run 生成 patch proposal
-> apply-patch 显式应用并可选验证
-> tester run 验证验收标准和回归风险
-> product/developer/tester 验收通过
-> checkpoint 提交任务分支
-> deliver 进入业务验收后的合入收口
```

该闭环强调“少干预”，但不是无限自动化。系统应自动推进可判断、可恢复、可验证的步骤；以下情况必须停下来：

- 缺少业务规则或验收标准，agent 无法可靠推断。
- 需要破坏性操作、凭据、外部权限或发布动作。
- 验证失败且没有新的诊断信息或明确修复路径。
- 即将触碰受保护分支、主分支合入或业务验收确认。
- 项目配置要求用户确认或组织审核。

### 跨电脑恢复

跨电脑恢复依赖两类 Git 仓库：

- 账本仓库：同步 issue、checkpoint、context、AgentRun。
- 业务仓库：同步实际代码分支和 commit。

典型流程：

```bash
mt sync
mt issue status
mt work resume ISSUE-xxx
```

用户在另一台电脑拉取账本和业务分支后，就能继续检查、开发或追问。

### 业务验收与合入

当一个最小可验收 Issue 已经完成产品、开发、测试三个 agent 验收，并且用户确认业务验收没有问题时，任务不应停留在开发分支上。此时工作流进入主分支合入流程。

合入流程的产品语义是“开始交付收口”，不是“自动改写主分支”。进入该流程前必须满足：

- issue 的验收标准已经通过。
- product、developer、tester 的 AgentRun 都已完成并接受。
- 项目配置要求的验证命令已经执行并记录。
- 交付 commit、验证结果、剩余风险已经写回 issue。
- 用户明确确认业务验收通过。

进入合入流程后，可以根据项目策略选择本地 fast-forward merge、pull request、或其他显式审核流程。第一版通过 `mt work deliver` 支持本地 fast-forward merge、可选 push、issue 记录和状态收口。合入完成后，应把更新后的目标分支推送到远端，并把远端分支、commit 或 PR 状态写回 issue。无论采用哪种方式，都不能绕过受保护分支、安全默认值、验证记录或用户确认。

### AgentRun 生命周期

agent 不是长期在线角色，而是一次短生命周期执行。

长期存在的是：

- issue 账本
- 项目配置
- checkpoint
- 代码分支和 commit
- 角色定义

短期存在的是：

- coordinator run
- developer run
- tester run
- reviewer run

当前 runner 的目标是让 `mt` 支持可记录、可恢复、可审查的一次性模型执行。`mt run exec <issue-id>` 会创建 AgentRun、读取 context pack、调用 OpenAI Responses API、把输出保存到 `runs/<issue-id>/`，并把摘要 append 到 issue。`mt run prompt <issue-id> --patch-proposal` 可以只导出提示词，让用户在外部工具中获得 patch proposal。

当前 runner 仍然不是在线 agent runtime，也不会把本地 shell、编辑器或 patch 工具直接暴露给模型。模型只能产出文本或 patch proposal。用户审查后，可以显式运行 `mt run apply-patch <run-id>` 应用 proposal；传入 `--verify` 时会执行项目验证命令，失败则记录 blocked follow-up AgentRun。

coordinator run 是团队入口。它的职责是读取 issue、项目配置、最近 checkpoint 和子 run 结果，决定下一步应该启动 product、developer、tester、reviewer 中的哪类 run，或把任务标记为 blocked/review/deliver-ready。长期状态必须写回账本，不能靠某个聊天窗口记住。

### 上下文控制

CLI 不把完整聊天历史塞给 agent，而是生成 bounded context pack：

- 当前 issue 摘要
- 最近 checkpoint
- 项目配置
- 业务 repo 当前分支和状态
- 必读规则文件摘要
- 输出契约

历史任务默认不进入上下文，除非当前任务明确需要。

## 第一版命令

```bash
mt home
mt init --home <ledger-repo>
mt sync
mt issue create
mt issue append <id>
mt issue status
mt issue close <id>
mt issue move <id> --status <status>
mt epic create
mt epic split <id>
mt epic summary <id>
mt context build <id>
mt run create <id> --role coordinator
mt run prompt <id> --role developer --patch-proposal
mt run exec <id> --role developer
mt run apply-patch <run-id> --verify
mt run complete <run-id> --summary <text>
mt run fail <run-id> --summary <text>
mt work start <id>
mt work resume <id>
mt work checkpoint <id> --verify
mt work deliver <id> --business-accepted --verify --push --status closed
```

### 目标编排命令

自动团队闭环的目标命令是：

```bash
mt work execute <id> --until review
```

该命令尚未实现。它应在同一个显式用户动作内按策略推进 coordinator/product/developer/tester run，直到达到 `blocked`、`review`、`deliver-ready` 或用户指定的停止点。第一版可以分阶段实现，但产品设计必须以这个闭环为目标，而不是停留在单次 run 记录器。

## 工具仓库与账本仓库

`mini-team` 工具仓库只放：

- CLI 源码
- 测试
- 模板
- 产品/技术文档

运行时账本不应放在工具仓库里。账本路径解析顺序：

1. `--home <path>`
2. `MINITEAM_HOME`
3. 当前目录向上查找 `.miniteam.yml`
4. 默认 `~/.miniteam-ledger`

CLI 会拒绝把 `mini-team` 工具仓库本身当成账本根目录。

## 安全默认值

- 不做 daemon。
- 不做 RPC。
- 不做消息队列。
- 不做向量数据库。
- 不在验收和合入流程之外自动推主分支。
- 不自动发布。
- 业务验收通过后进入主分支合入流程；合入完成后，推送远端是交付闭环的一部分，但仍不能自动发布。
- `mt run exec` 需要显式配置 `OPENAI_API_KEY`，默认模型可通过 `MINITEAM_MODEL` 调整。
- `mt run prompt --patch-proposal` 只导出受控提示词，不修改业务仓库。
- `mt run apply-patch` 只在用户显式调用时应用 patch proposal，并拒绝在受保护分支上应用。
- `mt run apply-patch --verify` 运行项目验证；验证失败会记录 blocked follow-up AgentRun。
- 自动推进只能在当前任务分支和显式 issue 范围内发生。
- 自动推进不得绕过 product、developer、tester 验收门禁。
- `mt work checkpoint` 只有传入 `--message` 才提交。
- `mt work checkpoint` 只有传入 `--push` 才推送。
- `mt work checkpoint --verify` 才执行项目配置中的验证命令。
- commit message 不允许包含 AI/Codex/generated/co-authored 等工具来源标记。
- `work start` 和 `work checkpoint --push` 拒绝受保护分支。

## 非目标

第一版不做：

- Web 管理台
- 多用户权限系统
- 实时在线 agent 编排
- agent 间 RPC
- 模型自动调用本地编辑/patch/shell 工具
- 自动发布流水线
- 企业级任务看板
- 向量数据库检索

这些可以作为后续阶段演进。

## 后续方向

可能的下一阶段：

- `mt issue show`
- 基于 Codex/Agents SDK 的工具调用 runner
- Codex 子线程/agent runner 集成
- GitHub Issues 双向同步
- TUI 工作台
- Web 管理台
