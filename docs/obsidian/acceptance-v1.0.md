# Wendaflow for Obsidian 1.0.0 验收报告

2026 年 12 月 28 日　·　[规范全文](spec-v1.0.md)　·　[安装和使用](implementation-v1.0.md)　·　[正式 ZIP](downloads/wendaflow-obsidian-1.0.0.zip)　·　[宿主结果及文件哈希](evidence/host-v1.0.json)

## 结论

正式 ZIP 在全新的隔离库中加载成功，退出并重新启动 Obsidian 后，两个画布窗格、视口、折叠、笔记映射和独立图表均恢复。两次启动均无宿主测试捕获的异常。插件自动化测试 **31/31**。网页构建、CLI 协议测试 **12/12** 与公开部署测试 **6/6** 通过。Windows 网页全量测试 **390/392**，独立云端测试 **14/16**，失败项在 `e6798e9` 同环境基线逐一复现。

- **真实宿主**　Windows 桌面版 Obsidian 1.16.2，使用临时用户目录、全新库及独立测试插件。安装核验从正式 ZIP 解包，故意指定不存在的 CLI，以验证离线可用性。第二次在同一测试库重启，进程退出码为 0。交互、服务两组验证使用同版本的 `main.js`、`manifest.json` 和 `styles.css`，均已复核 SHA-256。
- **真实 CLI**　开发阶段使用合成标记完成一次根提问、两次独立子提问和一次取消。随后在正式包上读取上述真实轮次，并对两个模型分别验证线程和精确分叉。在调用 `turn/start` 之前停止，没有重复发送或为发布验证追加模型用量。
- **模拟与注入**　Node 测试使用临时文件、模拟 Vault、编辑器和 RPC。宿主中另行注入保存失败、外部版本差异、导入中断和审批请求。真实窗口负责交互，未让模型执行提权命令。
- **正式库**　隔离验收通过后才安装。核实目录无同名插件、无相同插件 ID，使用排他创建逐文件校验。仅新增发行包的五个文件，插件保持未启用。安装前后应用、核心插件与第三方插件配置摘要一致。没有对正式库笔记执行测试、删除或导入。

## 逐项验收

表中「宿主」表示在真实 Obsidian 进程中运行自动化脚本，「模拟」标出替身或人为故障。证据列链接到同版本的断言或截图。完整的脱敏数值见 [host-v1.0.json](evidence/host-v1.0.json)。

| 编号 | 输入与环境 | 观察结果 | 证据 |
| --- | --- | --- | --- |
| A01 | 宿主，空插件目录、两个画布、进程重启、停用再启用、悬浮窗口 | 恢复最后画布、视口和笔记映射，重启前共 26 篇样本笔记，重启后数量不变。命令恢复为 6 条，停用后自有子进程退出。悬浮窗口共享文档并独立选择。 | [重启](../../obsidian/test/host/restart.cjs) · [多窗口](../../obsidian/test/host/interaction.cjs) · [生命周期](../../obsidian/test/host/service.cjs) |
| A02 | 宿主创建空卡并双击标题和正文，真实 CLI 直接首问 | 内容卡有独立 Markdown，分组框无笔记。相同文件只打开一个原生窗格，正文编辑和理解程度可见。表格、公式、标注、双链和本地图片更新通过。 | [编辑](../../obsidian/test/host/editor.cjs) · [并排截图](evidence/adjacent.png) · [真实首问](../../obsidian/test/host/cli.cjs) |
| A03 | 宿主，根下两条继续两条分支，橙色节点再建两条继续和一条分支，深入八层 | 14 节点、13 条边，无可见卡片重叠。继续路径仅有直线段，橙色继续保持橙色，下一分支金黄。网页 `edgeWidth(0)` 为 6，插件在 100% 和缩小视图下主体计算线宽统一为 7 CSS px。暗色黑线有衬线。 | [网页基线](../../src/canvas/conversation-tree.mjs) · [几何断言](../../obsidian/test/host/graph.cjs) · [浅色](evidence/tree.png) · [深色](evidence/deep-dark.png) |
| A04 | 宿主，按层折叠、重新展开、整理与重启 | 根收起后保留两条继续线。橙色节点继续路径仍在，第七、八级同色时也能独立收起。重启后先展开外层，内层继续保持折叠。无分支时无收起按钮。 | [折叠](../../obsidian/test/host/graph.cjs) · [重启](../../obsidian/test/host/restart.cjs) |
| A05 | 真实 CLI，先建空子卡，编辑父笔记加入独有短语，再发送 | 拦截子进程协议核对 `input` 仅含显式问题，编辑短语未进入记录的请求。两次 `thread/fork` 都传入创建时保存的父线程及 `lastTurnId`。正式包再次核对返回的最后轮次。 | [协议断言](../../obsidian/test/host/cli.cjs) · [复核](../../obsidian/test/host/service.cjs) |
| A06 | 真实 CLI，兄弟 A 流式中移动文件，移除父卡并重新读取画布后发 B。模拟并发与重开本机记录 | 三个独立线程，A、B 均保留父标记，B 不含 A 的独有标记。父卡移除后 B 的定位不变。已回答卡不能再次发送。 | [真实兄弟](../../obsidian/test/host/cli.cjs) · [并发](../../obsidian/test/service.test.mjs) · [重载](../../obsidian/test/storage.test.mjs) |
| A07 | 宿主与真实 CLI，流式编辑、改名、取消。模拟写入失败、磁盘冲突和删除 | 实际收到 `turn/interrupt` 及中断结果。正式包通过 4 次 `thread/read` 核对和恢复，未新发问题。恢复前的原生编辑、双链和附件引用保留，重复保存仅出现一段回答。冲突阻止写入，模拟删除未重建文件。 | [恢复](../../obsidian/test/host/service.cjs) · [故障测试](../../obsidian/test/service.test.mjs) |
| A08 | 宿主中复制、移动、移入回收站、还原和手改属性 | 重复 ID 阻止写入，给副本新 ID 后原映射保留。缺失保留占位，恢复后重新定位。默认尚未理解，自有属性保留。 | [文件身份](../../obsidian/test/host/vault.cjs) · [属性断言](../../obsidian/test/graph.test.mjs) |
| A09 | 宿主中取消、快捷键和右键删除、默认保留、勾选两张卡、整图及共享笔记。模拟回收失败 | 确认前显示范围，默认不勾选。取消不删，未选子节点保留为入口。独享笔记进入库回收站，附件和共享笔记保留。模拟失败可按清单重试，版本冲突停止删除。 | [确认框](evidence/deletion.png) · [真实回收](../../obsidian/test/host/vault.cjs) · [故障](../../obsidian/test/storage.test.mjs) |
| A10 | 宿主在原生笔记运行关联命令，筛选、定位、插入并重开。模拟空结果 | 显示同画布父子等理由，预览前后原文相同。插入后再次打开时禁止重复插入。CLI 离线仍可查询。 | [本地候选](../../obsidian/test/host/vault.cjs) · [空结果](../../obsidian/test/storage.test.mjs) |
| A11 | 宿主切换模型、输入并清空工作区、取消库重叠提示。真实 CLI 验证线程策略，模拟审批事件 | 实测目录有 25 个模型，24 个标识含供应商前缀。两个模型的原生响应分别确认 low 和 ultra。只读、禁网、无自动指令及外部工具检查通过。审批窗口依次拒绝、仅本次允许、中断拒绝。系统选目录对话框未自动点击。 | [模型与工作区](../../obsidian/test/host/service.cjs) · [审批隔离](../../obsidian/test/service.test.mjs) |
| A12 | 宿主指定不存在的 CLI，真实进程退出、自动及手动重连、停用再启用 | 离线读写正常。多个视图共用一个子进程，关闭单个视图未中断服务。重连释放旧进程，停用后命令、视图与自有进程清理。插件走私有 stdio，不访问 4318 和网页发现文件，未为测试抢占或终止外部服务。 | [生命周期](../../obsidian/test/host/service.cjs) · [进程通道](../../obsidian/src/service.mjs) |
| A13 | 宿主，横向 24,000、纵向 18,000 和带负坐标、变换、箭头、文字的双向大图 | 单轴滚动分别超过 20,000 和 15,000。双向 SVG 的四角像素取样正确，拖出后原始源码和边界保留。放大图宽超过 29,000，重启后视框约为 `−384, −294, 22238, 16236.8`，末节点及箭头仍在。脚本未执行，Mermaid 成功渲染。 | [四角像素与拖出](../../obsidian/test/host/diagrams.cjs) · [单轴](../../obsidian/test/host/interaction.cjs) |
| A14 | 宿主导入脱敏 WDF ZIP，模拟中断、同名冲突、恢复和再次导入 | 6 节点、5 篇笔记、2 轮旧问答、1 个附件、1 个定位和 4 条警告。静态关系有说明。已编辑内容未覆盖，重复导入文件数不变，源包字节未变。样本定位为合成值，仅验证映射。 | [样本](../../obsidian/test/host/fixture.mjs) · [导入预览](evidence/import-preview.png) · [恢复](../../obsidian/test/host/import.cjs) |
| A15 | 独立依赖目录重建桌面包，网页生产构建、独立数据目录浏览器检查、Windows 回归对照 | 发布 ZIP 与干净构建的 ZIP 完全相同。网页通过国际化检查与构建，浏览器新建、保存和重载一张随想卡成功。已有测试失败见下表。 | [构建](../../obsidian/build.mjs) · [文件摘要](evidence/host-v1.0.json) · [回归脚本](../../package.json) |

## 回归对照及问题处理

| 检查 | 本版 | 基线及说明 |
| --- | --- | --- |
| `npm run test:obsidian` | 31/31 | 新增插件测试，包含实际文件和模拟适配器。 |
| `npm run build:obsidian` | 通过 | 源码 `6a733f36163e2310f154439beb3b4b165c827610`，Node.js 24.18.1、npm 11.16.0。以单独安装的锁定依赖重新打包。 |
| `npm run build` | 通过 | Vite 有大分块提示，产物可加载。网页回归使用单独服务和发现文件。 |
| 网页 Codex 协议 | 12/12 | 包含等待轮次 ID 时取消的新增用例。该组是自动化协议测试。 |
| `npm run test:public` | 6/6 | 独立公开部署回归。 |
| `npm test` | 390/392 | `e6798e9` 为 389/391。两版均在 `src/agent-api/api.test.mjs` 遇到 Windows 文件权限位断言差异，`src/plugins/vault-bridge/vault-bridge.test.mjs` 创建符号链接时返回 EPERM。 |
| `npm run test:cloud` | 14/16 | `e6798e9` 同为 14/16。部署备份符号链接创建返回 EPERM，`cloud/relay.test.mjs` 的文件模式为 0666，期望 0600。该组与网页全量分别统计。 |

开发中一次真实提问组在三次回答和一次取消通过后，因 Electron 窗口定时器缺少 `unref` 而在重连处失败。修复改用 Node 定时器，后续真实服务组完成自动重连、手动重连、停用和重新启用。另一次恢复测试发现编辑中笔记被误判为外部冲突，修复后用真实编辑窗格验证可追加新编辑，同时注入外部版本差异确认仍能拦截冲突。上述修复后的服务结果在 `nativeService` 字段中，真实提问和后续复核分开记录。

## 发布核对与复验入口

`wendaflow-obsidian-1.0.0.zip` 共 430,576 字节，SHA-256 为 `cf0ddd56e9739e869155447a993b5b2b960a1b85a6fb21686b60c4b2b3ff5009`。仅含 `wendaflow/` 下的 `manifest.json`、`main.js`、`styles.css`、`README.md`、`LICENSE`。插件 ID 与目录名一致。CommonJS 入口经语法检查及真实加载。ZIP 内文件、干净构建产物和安装文件逐项相符。

[宿主启动器](../../obsidian/test/host/launch.mjs) 使用 Windows 的 `OBSIDIAN_EXE` 与本机版本化 `OBSIDIAN_ASAR`，测试依赖 `obsidian-launcher@3.5.0` 安装在独立目录，通过 `NODE_PATH` 提供。执行 `node obsidian/test/host/launch.mjs` 在新临时库中运行默认组及重启组，`--interaction` 运行悬浮窗和交互组。默认组不调用模型。`--service` 需显式给出 `CODEX_CLI_PATH`。`--real-cli` 会发送合成问题并可能计费，未包含在默认测试中。宿主输出包含 `result.json`、`restart.json`、步骤与截图，仓库只保留脱敏汇总和合成样本截图。

**未覆盖范围**　其他操作系统和清单最低宿主版本未经实测。未执行真实提权命令、逐一调用所有供应商模型或在正式库批量迁移。深色主题核对了连线和衬线，未对所有用户主题下的图表文字逐像素测量对比度。只读策略不能保证文件读取隔离，工具默认关闭。跨设备恢复本机 CLI 历史不在本版范围内。
