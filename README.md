# DSH-PitStop

为 DeepSeek Harness（dsh）开发的插件诊断与恢复工具。目标是让用户在升级前发现功能退化，在启动失败时定位故障插件，并恢复到验证过的环境。

**项目状态**　M0 接入已在真实 Web 宿主验证，功能仍在开发，尚未发布。首个实机测试目标为 macOS 上的 dsh 0.3.0-rc.2 Web profile。

## 本地构建与接入测试

在装有 Node.js 24+、pnpm 11、Chrome 和 dsh Desktop 0.3.0-rc.2 的 macOS 上运行以下命令。可通过 DSH_BIN 指定同版本 CLI。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm fixtures:pack
dist/bin/dsh-pitstop host
pnpm test:m0
```

M0 测试在临时目录启动两个独立的 Web 环境和本地脚本模型，通过无头 Chrome 发送会话请求。无需个人 API 密钥。查看 [M0 结果与技术约定](docs/M0.md)。

## 开发路线

| 阶段 | 交付目标 |
| --- | --- |
| M0 | 安装最小插件，在 Web 页面和 Agent 会话验证接入 |
| M1 | 扫描依赖、管理版本、保存快照和修复缺失依赖 |
| M2 | 在独立环境预演升级、对比能力、定位故障并恢复 |
| M3 | 完成中英文交互与全部实机验收 |

## 项目文档

- [开发文档](docs/开发文档.md) 定义功能范围、模块接口和执行规则。
- [实机测试手册](docs/实机测试手册.md) 列出 T00–T14 的测试步骤、通过标准和证据要求。
- [选题调研](dsh-market-research.md) 记录早期方案及竞品比较。

## 版本管理

主分支为 `main`。功能开发使用短期分支，例如 `codex/m0-host-probe`。每次提交聚焦一项可验证的改动，使用 `feat`、`fix`、`test`、`docs` 或 `chore` 前缀。合并前记录关联的功能和测试编号、实际结果及未测项。发布版本通过验收后再打 `vX.Y.Z` 标签。

## 贡献者

- [@ikou11](https://github.com/ikou11)
