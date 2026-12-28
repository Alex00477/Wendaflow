# Wendaflow for Obsidian 1.1.0 升级与验收报告

2026 年 12 月 28 日　·　[下载 ZIP](downloads/wendaflow-obsidian-1.1.0.zip)　·　[操作说明](../../obsidian/README.md)　·　[逐文件 SHA-256 与宿主结果](evidence/host-v1.1.json)

Windows 桌面版 Obsidian 1.16.2 的五组隔离测试和两次重启检查均通过，插件自动化测试 **35/35**。五个隔离库加载的发行文件均与下载包逐字节一致。网页和云端回归仍有与 1.0.0 相同的四项 Windows 失败，详见下表。

## 从 1.0.0 升级

1. 等当前回答保存完毕。将原插件目录备份到库外，另行备份重要笔记、画布和用户主目录中的 `.wendaflow-obsidian`。
2. 解压 ZIP，仅将 `wendaflow/` 中的 `main.js`、`styles.css`、`manifest.json`、`README.md` 和 `LICENSE` 覆盖到 `.obsidian/plugins/wendaflow/`。保留本库的 `data.json`，无需批量迁移旧笔记。
3. 在「设置 → 第三方插件」中关闭再开启 Wendaflow，或正常重启 Obsidian。确认版本为 1.1.0，在命令面板运行「打开 Wendaflow」。如需还原插件，停用后从备份恢复旧版发行文件。还原插件不会撤销笔记编辑、改名或删除。

**发送前检查权限。** 默认「完全访问权限」允许 Codex 读写本机文件和联网。「请求批准」由用户处理沙箱外操作，「帮我批准」由 Codex 自动审查，可能拒绝请求。选择作用于插件发起的线程。**删除单个节点时默认勾选回收关联笔记**，只想移除卡片时请取消勾选。批量和整图删除默认保留笔记。

## 新功能验证

| 功能 | 在隔离库或自动化测试中观察到的结果 | 证据 |
| --- | --- | --- |
| 文本节点和继承 | 搜索导入和从文件列表拖入各创建一份副本。文本节点不发送问题。两张兄弟卡各获得一次按顺序保存的文本，下一代对话沿用已答轮次，不重复追加。重启、取消和重试保留草稿所需内容。 | [工作流](../../obsidian/test/host/workflow.cjs) · [继承测试](../../obsidian/test/iteration.test.mjs) |
| 选文引用 | 从卡片、原生编辑器、阅读视图选文后打开对话，核对引用原文、移除和草稿重开。编辑父笔记加入的无关文字没有进入子问题。 | [引用界面](evidence/v1.1-composer-quote.png) · [真实 CLI 断言](../../obsidian/test/host/cli.cjs) |
| 预制 prompt | 新增、修改、插入预制，与引用及两段文本一起存成草稿。重启后引用、文本和预制仍在，删除预制后重新读取设置确认已移除。 | [重启检查](../../obsidian/test/host/workflow-restart.cjs) |
| 文件命名与摘要 | 旧版数据可打开。卡头仅显示摘要，主干编号为 0，独占笔记随画布改名。宿主提示更新链接时选「仅此一次」，双链和重启后路径正确。共享、失联和重名冲突另有自动化覆盖。 | [改名截图](evidence/v1.1-renamed.png) · [命名测试](../../obsidian/test/iteration.test.mjs) |
| 图表和拖动 | SVG 围栏、内嵌 SVG 和本地附件在卡片与笔记阅读视图各显示三张图，缩放有效，样本脚本未执行。拖 SVG、Mermaid、PNG 和内层矩形只移动原卡，从「独立成卡」手柄拖出新增一张图卡。 | [并排截图](evidence/v1.1-three-svg-formats.png) · [鼠标操作](../../obsidian/test/host/features.cjs) |
| 删除与回收 | 验证单选、批量、整图的勾选状态，取消操作保留原内容。回收导入副本后原笔记还在，共享笔记和附件保留。 | [单选确认框](evidence/v1.1-deletion.png) · [文件断言](../../obsidian/test/host/vault.cjs) |
| 原生权限和连接 | 真实 CLI 返回三种线程策略，两个模型的指定轮次分叉均通过。四次读取核对恢复，未新发问题。自动和手动重连、停用再启用通过，恢复八条命令。审批弹窗用模拟请求验证拒绝、仅本次允许和中断。 | [服务检查](../../obsidian/test/host/service.cjs) · [权限测试](../../obsidian/test/service.test.mjs) |

第三方摘要默认关闭。本地测试服务分别模拟 Chat Completions、Responses 和 Anthropic Messages，验证首问最多传入 512 个字符、地址变更保护和异常回退。宿主使用临时密钥验证 Obsidian 密钥库，插件设置未保存该密钥明文。没有向真实第三方摘要服务提交样本。

开发阶段另用真实 Codex 完成四个合成问题、三次分叉和一次取消。第四个问题期间 CLI 发出两次可重试错误，随后完成。记录见 `developmentRealCli`。最终包在 `nativeService` 组复用上述轮次核对分叉与恢复，未重发付费问题。默认组还覆盖原生编辑、八层折叠、大图边界、文件身份、导入中断与去重，重启后恢复视口和映射，无重复笔记。

## 构建与回归

以提交 `f0f53747714b37e1142fa9c4d397c756db8d27e7` 导出的源码，在临时目录复用本地依赖和 Node.js 24.18.1 重新构建。ZIP 共 454,929 字节，与已验证的安装包完全相同。SHA-256 为 `a3cb3a44a628fd9de43c481d065ce06e52edf425791ea88a688ec9e3959a8659`。

| 检查 | 结果 | 说明 |
| --- | --- | --- |
| `npm run test:obsidian` | 35/35 | 插件自动化，包含临时文件、模拟编辑器、RPC 和本地摘要服务。 |
| `node --test src/agents/codex-session.test.mjs` | 12/12 | 共享 Codex 协议与取消流程。 |
| `npm run build` 与 `npm run test:public` | 构建通过，6/6 | 本地公开服务曾启动超时，使用独立数据目录复跑通过。 |
| `npm test` | 390/392 | 与 `6890333` 对照一致。Agent API 文件权限位断言失败，Vault Bridge 创建符号链接返回 EPERM。较早一次快照测试失败，配对复跑时通过。 |
| `npm run test:cloud` | 14/16 | 与同一基线一致。备份脚本创建符号链接返回 EPERM，Relay 文件模式为 0666，期望 0600。 |

## 复验入口

运行 `npm run build:obsidian` 构建插件。要验证指定 ZIP，先解压，将 `WENDAFLOW_PACKAGE_DIR` 指向含 `manifest.json` 的 `wendaflow` 目录。[宿主启动器](../../obsidian/test/host/launch.mjs) 需要 Windows 的 `OBSIDIAN_EXE`、`OBSIDIAN_ASAR` 和可通过 `NODE_PATH` 加载的 `obsidian-launcher`。

执行 `node obsidian/test/host/launch.mjs` 运行默认组，分别附加 `--workflow`、`--features` 和 `--interaction` 运行其余离线组。默认组和工作流组各自重启一次。服务组 `--service` 还需 `CODEX_CLI_PATH`。恢复检查使用 `WF_COMPLETED_LAB` 指向已完成的真实 CLI 合成测试目录，`WF_VERIFY_FORKS=1` 启用分叉检查。独立的 `--real-cli` 会调用模型并可能计费。

截图来自临时 Lab 库。正式库仅核对安装文件、设置与启用状态，未在其中执行测试或强制重启。其他操作系统、最低宿主版本及所有模型组合未经实测。历史数据与故障恢复步骤见 [1.0 数据、编辑和恢复](implementation-v1.0.md#数据编辑和恢复)，权限、命名和删除行为以本版说明为准。
