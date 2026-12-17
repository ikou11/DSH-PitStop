# DSH-PitStop

为 DeepSeek Harness（dsh）开发的插件诊断与恢复工具。目标是让用户在升级前发现功能退化，在启动失败时定位故障插件，并恢复到验证过的环境。

**项目状态**　Phase 2 候选版 0.1.0-rc.1，未发布到插件市场。目标为 macOS 上的 dsh 0.3.0-rc.2 Web profile。

![DSH-PitStop 插件管理页](docs/results/zh-light.png)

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

## 在隔离的 Web 环境试用

从项目根目录执行。使用临时 DSH_HOME，避免改动日常配置。样例为可选，仅用于演示。请只在本机打开启动输出中的登录地址。

```sh
export DSH_BIN="/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
export DSH_HOME="$(mktemp -d)"
export PATH="$PWD/dist/bin:$PATH"
"$DSH_BIN" web --dump-config >/dev/null
"$DSH_BIN" plugin --profile web add "$PWD/dist/dsh-pitstop.tgz" "$PWD/dist/fixtures/dsh-pitstop-fixture-1.0.0.tgz"
"$DSH_BIN" web --host 127.0.0.1 --port 0 --no-open
```

打开「插件 → dsh-pitstop」查看清单。可用独立 CLI 执行 `dsh-pitstop doctor --profile web`。Agent 调用需要可用模型，试问“调用 dsh_pitstop_scan，列出已启用的包”。更多操作见[演示指南](docs/演示指南.md)。

停止服务后，在同一终端执行以下命令卸载。历史及快照仍在该临时 DSH_HOME 内，卸载不会删除恢复资料。

```sh
"$DSH_BIN" plugin --profile web remove dsh-pitstop dsh-pitstop-fixture
```

**使用限制**　预演会执行副本内的插件，临时目录不提供操作系统沙箱。只使用已审阅的包，避免真实凭据、外部数据库和生产环境。Web 端准备与预演计划，正式应用需停止宿主并通过 CLI 确认。未验证原生 Desktop profile、其他平台和公网更新。

## 开发路线

| 阶段 | 交付目标 |
| --- | --- |
| M0 | 安装最小插件，在 Web 页面和 Agent 会话验证接入 |
| M1 | 扫描依赖、管理版本、保存快照和修复缺失依赖 |
| M2 | 在独立环境预演升级、对比能力、定位故障并恢复 |
| M3 | 完成中英文交互与全部实机验收 |

依次运行 `pnpm test`、`pnpm test:m0`、`pnpm test:m1`、`pnpm test:m2`、`pnpm test:m3`。任何阶段失败均应停下排查。测试会重复启动本机 Web 服务，M2 包括多轮故障复现。

## 项目文档

- [M0 接入](docs/M0.md) · [M1 诊断](docs/M1.md) · [M2 救援](docs/M2.md) · [M3 验收](docs/M3.md)
- [架构决策](docs/架构决策.md) 记录授权、隔离和恢复边界。

- [开发文档](docs/开发文档.md) 定义功能范围、模块接口和执行规则。
- [实机测试手册](docs/实机测试手册.md) 列出 T00–T14 的测试步骤、通过标准和证据要求。
- [选题调研](dsh-market-research.md) 记录早期方案及竞品比较。

## 版本管理

主分支为 `main`。功能开发使用短期分支，例如 `codex/m0-host-probe`。每次提交聚焦一项可验证的改动，使用 `feat`、`fix`、`test`、`docs` 或 `chore` 前缀。合并前记录关联的功能和测试编号、实际结果及未测项。发布版本通过验收后再打 `vX.Y.Z` 标签。

## 贡献者

- [@ikou11](https://github.com/ikou11)
