# miniteam 产品文档

## 产品定位

`miniteam` 是一个个人 AI 研发团队 CLI。它服务的是“一个人同时管理多个软件项目、多个 AI/Codex 工作线程、多个电脑环境”的真实研发场景。

工具源码放在 `threecha/mini-team`。运行时任务账本放在独立 Git 仓库中，例如 `threecha/miniteam-ledger` 或本地 `~/.miniteam-ledger`。工具仓库只做 CLI 迭代，账本仓库只保存任务、进展、上下文、AgentRun 和交付记录。

第一版目标不是做 Web 管理台，也不是做实时 agent runtime，而是把一个稳定的个人研发团队工作流落地：

- 用户输入需求。
- CLI 创建或读取账本 issue。
- CLI 生成 bounded context pack。
- Codex/agent 以短生命周期 run 执行任务。
- 进展、问题、checkpoint 写回账本。
- 代码在业务项目自己的任务分支中提交。
- 用户在家里或公司电脑都能通过账本和业务分支恢复现场。

## 目标用户

第一版主要面向软件研发人员，尤其是：

- 在公司项目和个人项目之间切换的人。
- 经常使用 Codex/AI 辅助开发的人。
- 需要在多台电脑之间恢复任务现场的人。
- 希望用 issue/checkpoint 管理 AI 工作流，而不是依赖聊天历史的人。

当前首个真实适配项目是 `facos-apis`，但产品设计是多项目通用的。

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

- `projects/facos-apis.yml`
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
mt context build <id>
mt run create <id> --role coordinator
mt work start <id>
mt work resume <id>
mt work checkpoint <id>
```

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
- 不自动推主分支。
- 不自动发布。
- `mt work checkpoint` 只有传入 `--message` 才提交。
- `mt work checkpoint` 只有传入 `--push` 才推送。
- commit message 不允许包含 AI/Codex/generated/co-authored 等工具来源标记。
- `work start` 和 `work checkpoint --push` 拒绝受保护分支。

## 非目标

第一版不做：

- Web 管理台
- 多用户权限系统
- 实时在线 agent 编排
- agent 间 RPC
- 自动发布流水线
- 企业级任务看板
- 向量数据库检索

这些可以作为后续阶段演进。

## 后续方向

可能的下一阶段：

- `mt issue show`
- `mt issue status --project`
- `mt run complete` / `mt run fail`
- `mt run prompt`
- `mt run exec`
- Codex 子线程/agent runner 集成
- GitHub Issues 双向同步
- TUI 工作台
- Web 管理台
