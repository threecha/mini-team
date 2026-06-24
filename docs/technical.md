# miniteam 技术方案

## 架构原则

`miniteam` 第一版采用本地 CLI + Git 账本架构。

核心判断：

- Git 已经提供了同步、历史、冲突、审计和离线能力。
- 个人研发团队场景不需要第一版就引入 RPC、daemon、队列或数据库。
- agent 的长期状态不应放在进程内存或聊天历史里，而应落到账本和 checkpoint。
- 代码交付仍然走目标项目自己的 Git 分支和 commit。

## 技术栈

当前实现：

- Node.js 26
- TypeScript 源码
- 无外部 npm runtime 依赖
- Node 内置 TypeScript type stripping 直接运行 `.ts`
- Node test runner 做最小测试

选择 Node/TypeScript 的原因：

- CLI、文件和 Git 操作生态成熟。
- 跨平台安装简单。
- 后续可扩展 TUI/Web 管理台。
- 比第一版用 Scala 更适合作为个人工作流工具。

## 仓库模型

### 工具仓库

工具仓库是 `miniteam` CLI 源码仓库，只保存：

```text
src/
tests/
docs/
templates/
README.md
package.json
```

工具仓库不应保存实时账本目录，例如：

```text
issues/
runs/
contexts/
projects/
agents/
.miniteam.yml
```

CLI 通过代码检测并拒绝把工具仓库作为 ledger root。

### 账本仓库

账本仓库独立存在，可以是：

```text
~/.miniteam-ledger
~/Documents/miniteam-ledger
git@github.com:<you>/miniteam-ledger.git
```

账本目录结构：

```text
issues/
  epics/
  open/
  in-progress/
  blocked/
  review/
  closed/
projects/
runs/
contexts/
agents/
templates/
.miniteam.yml
```

## Ledger Root 解析

账本根目录解析顺序：

1. CLI 显式参数 `--home <path>`
2. 环境变量 `MINITEAM_HOME`
3. 从当前目录向上查找最近的 `.miniteam.yml`
4. 默认 `~/.miniteam-ledger`

如果解析结果看起来是 `mini-team` 工具仓库，则拒绝执行账本命令。

## 数据模型

### Issue

Issue 是 Markdown + YAML frontmatter。

关键字段：

```yaml
id: ISSUE-20260624-213000
title: Example task
status: open
type: task
project: example-project
repo: /path/to/project
branch: work/issue-xxx
priority: normal
created_at: 2026-06-24T00:00:00.000Z
updated_at: 2026-06-24T00:00:00.000Z
parent: EPIC-xxx
children:
```

正文区块：

- Goal
- Acceptance Criteria
- Context
- Questions
- Progress Log
- Delivery
- Verification
- Risks

### ProjectConfig

项目配置放在 `projects/<key>.yml`。

示例：

```yaml
key: example-project
name: Example Project
repo: /absolute/path/to/example-project
remote: origin
branch_prefix: work/
default_base_branch: main
read_first:
  - AGENTS.md
verify:
  test: npm test
commit_style: conventional
forbidden_commit_terms:
  - AI
  - Codex
```

### AgentRun

AgentRun 是一次短生命周期执行记录，存放在 `runs/<issue-id>/`。

关键字段：

```json
{
  "run_id": "run-20260624-213000",
  "issue_id": "ISSUE-xxx",
  "role": "coordinator",
  "status": "created",
  "machine": "host",
  "project": "example-project",
  "context_pack": "contexts/ISSUE-xxx/context-xxx.md",
  "input_refs": [],
  "output_refs": [],
  "started_at": "...",
  "ended_at": "..."
}
```

## AgentRun 生命周期

标准状态：

```text
created
-> context_preparing
-> lease_acquired
-> running
-> waiting_user / waiting_tool / waiting_dependency
-> checkpointing
-> completed / blocked / failed / cancelled / expired
```

当前 CLI 负责：

- 创建 AgentRun 记录
- 生成 context pack
- 获取 issue lease
- 持久化 run JSON
- 通过 `mt run exec` 调用 OpenAI Responses API 执行一次模型 run
- 保存模型输出并释放 lease
- 通过 `mt run complete` / `mt run fail` / `mt run block` 手工收尾 run

当前 CLI 不负责：

- 维持 agent daemon
- agent 间 RPC 通信
- 自动给模型暴露本地 shell、编辑器或 patch 工具

## Model Runner

`mt run exec <issue-id>` 是第一版的最小模型调用入口。

执行流程：

1. 创建 AgentRun，状态为 `running`。
2. 生成 context pack。
3. 获取 issue lease。
4. 读取 context pack 内容。
5. 调用 OpenAI Responses API。
6. 将模型输出保存到 `runs/<issue-id>/<run-id>-output.md`。
7. 更新 run JSON 为 `completed`，写入 `ended_at`、`summary`、`output_refs`。
8. 释放 issue lease。
9. 将 run 摘要 append 到 issue progress log。

配置：

```bash
export OPENAI_API_KEY=...
export MINITEAM_MODEL=gpt-5.5
mt run exec ISSUE-xxx --role developer
mt run exec ISSUE-xxx --role reviewer --model gpt-5.5
```

`OPENAI_BASE_URL` 仅用于测试或代理环境，默认是 `https://api.openai.com/v1`。

当前 runner 使用文本输入输出，不给模型提供本地工具调用能力。因此它能产出分析、计划、审查、任务拆分和建议补丁，但不能自动修改业务仓库。后续若要实现“模型直接改代码”，需要增加受控工具层，例如 patch proposal、用户确认、验证、checkpoint 的完整链路。

## 上下文策略

`mt context build <id>` 生成 bounded context pack。

包含：

- 当前 issue frontmatter 和正文
- 最近 progress log
- 项目 repo 快照
- 当前分支和 commit
- git status
- `read_first` 文件摘要
- 输出契约

控制策略：

- context pack 有字符预算。
- 超出预算会截断。
- 不自动塞入完整历史聊天。
- 不自动塞入所有旧 issue。
- 代码通过文件引用和按需读取进入上下文。

## Work 命令

### `mt work start`

职责：

- 读取 issue 和 project config。
- 计算任务分支。
- 检查目标 repo 是否 dirty。
- 必要时创建或切换任务分支。
- 把分支写回 issue。
- 记录 progress log。

安全约束：

- 默认拒绝 dirty repo。
- `--allow-dirty` 才允许继续。
- 拒绝在受保护分支上开始工作。

### `mt work resume`

职责：

- 输出 repo、branch、建议命令。
- 输出本地当前分支、commit、git status。
- 帮助换电脑后恢复现场。

### `mt work checkpoint`

职责：

- 记录当前 repo、branch、status。
- 传入 `--verify` 时执行 project config 中的 `verify` 命令。
- 传入 `--message` 时提交代码。
- 传入 `--push` 时推送当前任务分支。

安全约束：

- 没有 `--message` 不创建 commit。
- 没有 `--push` 不推送。
- 没有 `--verify` 不执行验证命令。
- commit message 必须符合约定。
- push 时拒绝受保护分支。

### `mt work deliver`

职责：

- 要求用户通过 `--business-accepted` 显式确认业务验收。
- 复用 project config 中的 product、developer、tester AgentRun 验收门禁。
- 在项目要求时强制 `--verify`，并在任务分支上执行验证命令。
- 将 issue 记录的任务分支 fast-forward 合入 `default_base_branch`，默认是 `main`。
- 传入 `--push` 时推送更新后的 base branch 到项目 remote。
- 将业务验收、source branch、base branch、交付 commit、push 状态和验证结果写回 issue。
- 传入 `--status review|closed` 时移动 issue 状态。

安全约束：

- 没有 `--business-accepted` 不执行交付。
- source branch 不能是受保护分支。
- 目标 repo 必须是干净工作树。
- 只支持 fast-forward merge；不能自动制造 merge commit 或解决冲突。
- 不能绕过项目要求的 AgentRun 验收或验证门禁。

## Git 策略

账本仓库：

- `mt sync` 执行 `git pull --rebase` 和 `git push`。
- 账本默认使用单一主分支。
- 多项目通过 issue 的 `project` 字段区分，不通过账本分支区分。

业务仓库：

- 每个业务项目使用自己的任务分支。
- AI/agent 可以提交任务分支。
- 不在验收和合入流程之外自动推主分支。
- 不自动发布。

## 主分支合入流程

当 issue 已通过 product、developer、tester 三类 AgentRun 验收，并且用户确认业务验收通过后，`miniteam` 工作流应进入目标项目的主分支合入流程。

第一版的合入流程是显式流程，不是自动化发布器。实现和操作应保持以下约束：

- 合入前必须已有通过验证的任务分支 commit。
- issue 必须记录交付 commit、验证命令、验证结果和剩余风险。
- 合入前必须确认目标 repo 工作树干净，且任务分支基于预期 base branch。
- 合入主分支必须是显式动作，可以是本地 fast-forward merge、人工 pull request，或项目配置允许的其他审核流程。
- 合入完成后应推送更新后的目标分支到远端，使远端仓库和其他电脑可以恢复到已验收状态。
- 不允许因为业务验收通过就自动发布、跳过验证或绕过受保护分支策略。
- 合入和推送完成后应把主分支 commit、远端分支状态或 PR 信息追加回 issue，并将 issue 移动到 review 或 closed，具体状态由项目策略决定。

未来如果增加 GitHub PR 集成，该命令也必须保留上述显式确认、验证记录、远端同步记录和受保护分支约束。

## 受保护分支

受保护分支包括：

- `main`
- `master`
- `trunk`
- project config 中的 `default_base_branch`

`work start` 和 `work checkpoint --push` 会拒绝这些分支。

## Commit Message 策略

默认使用轻量 Conventional Commit：

```text
feat(scope): summary
fix(scope): summary
refactor(scope): summary
test(scope): summary
chore(scope): summary
docs(scope): summary
```

禁止包含明显工具来源标记：

- AI
- Codex
- generated by
- co-authored-by
- ChatGPT
- OpenAI
- Claude
- Cursor
- Copilot

实现上使用词边界匹配，避免误杀 `repair` 这类正常单词。

## Lease 机制

Issue frontmatter 支持 lease 字段：

```yaml
lease_holder: hostname
lease_run_id: run-xxx
lease_expires_at: 2026-06-24T00:00:00.000Z
```

用途：

- 防止两个电脑同时处理同一个 issue。
- lease 过期后允许接管。
- AgentRun 创建时会获取 lease。

## 测试策略

当前测试覆盖：

- issue create/append/move/close
- epic split
- context pack
- AgentRun 创建
- commit message policy
- protected branch policy
- ledger root 解析
- tool repo 拒绝作为账本 root

命令：

```bash
npm run check
npm test
```

## 当前限制

- `mt run create` 只创建 run 记录，不调用真实模型。
- 还没有 `mt run complete` / `mt run fail`。
- 还没有 `mt run prompt`。
- 还没有 GitHub Issues 双向同步。
- YAML parser 是轻量实现，不是完整 YAML 解析器。
- `mt sync` 依赖账本仓库自身的 Git remote 和本机认证。

## 下一步技术任务

建议优先级：

1. `mt issue show <id>`
2. `mt issue status --project <project>`
3. `mt run complete` / `mt run fail`
4. `mt run prompt <id> --role <role>`
5. `mt work checkpoint` 自动写 verification 结果
6. ledger repository bootstrap 文档和命令
7. GitHub Issues 同步适配层
8. Codex runner / subagent runner 集成
