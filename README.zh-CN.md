# DSH-Mem0

[English](README.md) | **简体中文**

<p align="center"><img src="assets/icon.png" width="96" height="96" alt="Mem0 Memory icon"></p>

给 DeepSeek Harness（DSH）使用的通用 Mem0 长期记忆插件。

仓库：<https://github.com/light-cheng/DSH-Mem0>

支持三种后端：

- **Mem0 Platform**：使用 Mem0 托管 API，只需 API Key，适合大多数用户。
- **Self-hosted server**：连接自建 Mem0 REST 服务。
- **本地（OSS）**：记忆存在本机的一个 SQLite 文件里（`~/.dsh/mem0/memory.sqlite`），使用你自己的 embedding 模型（oMLX / LM Studio / vLLM 等 OpenAI 兼容服务，或 Ollama）和抽取 LLM。它是 Mem0 2.2.1 写入与检索流程的 Node 原生移植：不需要 Python，不需要 Qdrant，除了这两个模型不需要别的服务。

## 能力

- **自动召回**：每个回合用最近一条真实用户消息搜索相关记忆，以 `<mem0-relevant-memories>` 数据块注入模型上下文；失败或超时不会阻塞模型请求。
- **自动保存与过滤**：回合正常完成后，把本轮的用户消息和助手的最终回复（不含工具调用之间的中间叙述）交给 Mem0 做事实抽取并写入，工具调用很多的长回合也会被保存；中断、失败、被拒绝的回合不会保存。默认的启发式过滤会跳过问候、简短确认和纯命令回合，减少无价值记忆。
- **可编辑的记忆摘要**：从已存记忆中按置顶/重要度元数据、再按新鲜度（越新越靠前，约 90 天衰减；文本长度只用于平局判定）提取一份结构化摘要，在相关记忆之前注入；它有独立 token 预算，可以直接在设置页编辑，也可以由 agent 通过 `mem0_profile_get` / `mem0_profile_update` / `mem0_profile_reset` 读取或改写。手动编辑不会被周巡检覆盖；「从记忆重建」可恢复自动生成版本。
- **记忆预算与以模型为主的周巡检**：召回记忆和画像各有 token 预算；默认每 7 天巡检一次。脚本先删掉完全相同的重复项，再由你当前在 DSH 配置的模型分小组审阅新增和改过的记忆，提出合并、删除过时记忆和重要度（1–5），脚本逐条校验。巡检只会删除或合并本插件写入的记忆（`metadata.source: "dsh"`），不碰置顶的记忆；在你于设置页确认一次手动巡检之前，自动巡检只出预览。模型调用的费用记在你在 DSH 配置的 provider 上，不计入 DSH 的用量统计；每份报告都显示用了多少 token，「模型巡检」开关可以关掉它。不会因为条数多而删除记忆。
- **显式工具**：`mem0_search`、`mem0_add`、`mem0_get`、`mem0_update`、`mem0_delete`、`mem0_pin`、`mem0_status`、`mem0_apply_setup` 和 `mem0_test_embedder`（由一次性令牌保护，供 AI 配置会话使用），以及记忆摘要的 `mem0_profile_get`、`mem0_profile_update`、`mem0_profile_reset`。
- **后端可切换**：Platform、自托管 server、本地 SQLite 后端共用同一套工具与自动记忆逻辑。
- **可验证的记忆活动**：设置页显示自动保存 / 自动召回的最后状态，列出最近写入的记忆（文本、ID、时间），并可打开「记忆库」搜索当前用户的全部记忆；「上次召回的记忆」显示最近一次召回实际命中的文本。
- **前台状态图标**：对话输入框下方是一个 18 像素的点阵小球（[dissolve](https://github.com/rs-4/dissolve) 的 ThinkingOrb，MIT 许可），显示记忆在做什么：待命时缓慢转动，召回时是雷达扫描的圆盘，保存时分成三道倾斜的环，召回或保存成功后变成浅蓝色的对勾，失败时圆点落下并变红。浅色主题下是黑点，深色主题用浅色点；系统开启「减少动态效果」时保持静止。
- **中英双语界面与记忆内容**：文案跟随 DSH 的语言设置；开启 `translateMemories`（默认关闭）后，已存记忆文本会用当前 DSH 模型翻译成页面语言，带缓存，没有可用模型时回退原文。
- **安全边界**：本地后端不开端口、不起额外进程；写入/召回前做常见密钥脱敏；`mem0_status` 不输出 API key。

## 界面

安装后打开 DSH 侧栏的「插件」页，在「已安装插件」中打开「Mem0 长期记忆」，设置页就在 Bundle 详情里：顶部是页头（连接状态、后端、记忆条数和存储位置），下面是「记忆」「设置」「维护」「诊断」四个标签页。可以在这里选择后端、查看实时连接状态并保存设置：

![插件管理页](assets/screenshots/01-plugin-page.png)

**第一次使用。** 还没选后端时，页头显示「未配置」，不当成错误；标签页上方有一张配置卡片。「让 DSH 帮我装」（标着「最省事」）会先静默检查本机在跑哪些模型服务：找到了，按钮变成「让 DSH 用 <服务> 帮我配」，不用再装；检查本身失败时，按钮照旧，会话里装之前会再查一遍。旁边是「打开配置向导」和「我有 Mem0 Platform / 自建 Server」。未配置时不召回、不保存、不巡检，也不记成失败；输入框下方的状态栏显示「未配置」，悬停能看到同样的选项。配好后记忆直接生效，不用重启 DSH。

![第一次使用：未配置，以及带「让 DSH 帮我装」的配置卡片](assets/screenshots/28-first-run.png)

![自动检测与连接状态](assets/screenshots/02-settings-auto.png)

支持三种后端，每种都有对应的字段和引导：

![Mem0 Platform 配置](assets/screenshots/03-settings-platform.png)

![本地 OSS 配置](assets/screenshots/04-settings-oss.png)

页面里的「测试连接」会调用 `mem0_status` 同源的只读健康检查，显示当前后端、记忆存在哪里、存储 / embedding / 抽取 LLM 的状态，不会显示 API Key。

「记忆摘要」是召回时优先注入的可编辑摘要，按主题分节显示；点「编辑摘要」修改并保存，下一轮对话即可使用；「从记忆重建」会丢弃手动编辑，按已存记忆重新生成。

![记忆摘要](assets/screenshots/12-memory-summary.png)

「记忆」标签页里的「记忆活动」显示最近一次自动召回和自动保存：召回的查询、预算和结果，以及自动保存写入的每条记忆（后端给出时带「新增 / 更新 / 删除」标签）。这样不需要猜自动保存有没有生效。自动保存执行了但没有写入任何记忆（新增、更新、删除都是 0）时，徽章是灰色的「无新内容」而不是绿色的「已保存」，状态栏显示「无新内容可记」；Platform、server 后端的回应里没有计数时，仍显示「已保存」：

**记忆类型。** 每条记忆可以有一个类型（决策、偏好、问题、经验、事实 / 结论）或「无」；抽取现在必须为每条记忆给出类型。没有类型的记忆（0.6.0 之前写入的、Qdrant 导入的、Slate 里程碑）可以在「维护」标签的「记忆类型」卡片里点「立即补分类」，默认也会在每周巡检时顺便补。「设置」标签的「分类模型」默认「自动」（DSH 里注册的决策模型，识别方式和 DSH-Slate 一致；否则用抽取模型；再否则用 DSH 当前模型；都没有时只用很明确的关键词规则），也可以指定一个模型，或填兼容 OpenAI 的端点（key 存在 DSH 凭据库里）。你选定的模型用不了时（已不存在，或地址、名称没填全），不做分类，也不会改问别的模型，记忆正文不会发到你没选的模型；只有「自动」会按顺序换下一个。补分类只改类型（不改正文、向量、id 和更新时间），运行前先备份库文件，每 20 条一个事务，能看进度、能取消，每次运行都可以撤回。「重判『无』…」会把模型或巡检判成「无」的记忆再问一遍（你自己设的不动）；仍判为「无」或模型拿不准的保持原样，这次运行同样先备份、可撤回。你在记忆详情里手动设的类型（包括「无」）会打上标记，补分类、巡检、合并和从回收站恢复都不会覆盖。合并的几条记忆里有手动类型时，按手动类型里票数最多的那个（「无」也算一票）；手动类型之间平票时，合并后的记忆不带类型、也不带手动标记，之后可以再补分类。补分类只读、只改当前设置的 user id 的记忆；分类期间正文被改过的记忆不会拿到旧正文的类型；撤回一次运行时，之后另一次运行又写上的类型保持不变。运行中途停下（备份失败、模型拒绝等）会在卡片上写明原因。DSH-Slate 的决策模型只在 Slate 设为自有端点（custom 模式）时出现，它的 key 只发给它所属的端点；自定义端点的 key 只从 DSH 凭据库读，不会读同名环境变量。卡片里的「保存 key」把 key 和当前显示的地址作为一组保存，二者一起生效：key 只发给这个地址，而且要等带这个地址的设置保存后才启用；在那之前，正在用的地址不会收到任何 key。只保存了新地址、没保存它的 key 时，新地址也收不到 key（旧 key 不会发到新地址）；在卡片外改过的 key，要回卡片再保存一次才会发送（卡片会提示）。旧版本存的 key（还没和地址绑定）或在卡片外改过的 key，会让分类暂停：用自定义端点时，或者用「自动」、本机网关决策模型且分类模型的地址在本机时，要等在卡片里重新保存一次 key 才会分类，期间也不会改问别的模型（「分类模型」和「记忆类型」两张卡片都会提示，卡片在任何模式下都会显示 key 输入框）。卡片不会写向量模型、抽取模型、重排模型或 Platform 读 key 用的凭据名。分类请求（自定义端点、Slate 的端点、抽取模型）不跟随重定向。每周巡检进行期间你改过类型的记忆，这一轮不参与合并和删除，合并出的记忆和回收站都不会拿到旧类型。这一保护一直管到最后一步写入：写合并记忆的过程中你改了类型，这次合并会撤销；最终删除时类型已变的记忆会保留。没有正常结束的运行（超过 10 分钟没有动静）可以在卡片上撤回，包括它在最后一次记录进度之前写入的部分；撤回后它不会再写入。只有本地后端有类型。

![设置：分类模型卡片（自动）和当前使用的模型](assets/screenshots/26-type-model.png)

![维护：记忆类型卡片，含「立即补分类」和「重判「无」…」](assets/screenshots/27-memory-types.png)

「记忆库」常驻在「记忆」标签页：当前用户存储的全部记忆，按写入时间倒序，每页 20 条，可按记忆内容或 ID 搜索。本插件写入的记忆（`metadata.source = "dsh"`）有「删除」按钮：先显示这条记忆的完整内容和 ID 并要求确认，确认后才删除这一条，同时清掉它的译文缓存并刷新列表。其他应用写入的记忆、属于其他 Mem0 用户的记忆不显示按钮，插件的路由（`DELETE /dsh-mem0/gui/memories?id=…`）也会以 HTTP 403 拒绝并说明原因。本地后端的记忆库左侧有导航：「全部」「全局」和各个项目，带条数。项目下面一级是它的会话记忆（「本项目的会话记忆」），每个会话显示 DSH 里的标题，不知道标题时显示 `会话 · <时间> · <短 ID>`；不属于任何项目的会话记忆放在「全局」下面。筛选：「置顶」「高重要度」「从未召回」、类型（决策、偏好、问题、经验、无、未分类）、来源（「DSH 写入」/「外部写入」）和会话状态（「找不到会话」/「已归档」）；可以按最新、最近更新或最早排序。点一条记忆打开详情：完整内容、相关记忆、召回次数和来源会话，可以置顶、「改为全局」、「改为项目」或删除。有记忆属于找不到的会话或已归档的会话时，列表上方有一行提示，点进去就能看到它们。「选择…」进入选择模式：可以逐条勾选、整组勾选一个会话的记忆或勾选整页，然后「删除」「改为项目…」或「改为全局」；执行前的确认框会列出要改的每一条（一次最多 200 条，其他应用写入的记忆会跳过）。项目记忆也可以用同样的方式移到别的项目（「移到其他项目…」）。选中一个项目后，「合并到其他项目…」会把它的项目记忆，以及找不到或已归档会话的记忆，移到你选的项目里；旧条目随后从导航里消失，召回会在新项目下找到这些记忆，两个项目的摘要都会重建。合并不能一键撤销；仍在进行中的会话和其他应用写入的记忆会留在原处。同一个目录分别以仓库根目录和工作目录记下时显示为一个项目，同名的两个项目会带一个短标记（`app · 3f2a`）。批量操作只在本地记忆库可用。自建 server 后端的记忆库按「全部 / 全局 / 项目」筛选；每条记忆标出所在分区，本插件写入的项目记忆有「改为全局」按钮。巡检报告里的合并和重要度明细按 id 读出记忆正文显示，已经不在的显示「已删除」。记忆活动卡片的「自动召回」一侧显示最近一次自动召回命中的文本、条数、召回预算和延迟，「耗时明细」列出每一步的耗时：

![记忆库：按分区导航、筛选、会话标记和「找不到会话」提示](assets/screenshots/10-memory-library.png)

![项目下的会话记忆：按会话标题显示，标出找不到和已归档](assets/screenshots/18-explorer-sessions.png)

![批量删除：确认框列出每一条记忆和所属会话](assets/screenshots/19-batch-delete.png)

![把会话已不存在的一整组记忆改为项目](assets/screenshots/20-move-group.png)

![最近一次自动召回及耗时明细](assets/screenshots/11-recall-preview.png)

「维护」标签页可以调整记忆摘要预算、召回预算、安全上限、重要度权重和巡检间隔，开关模型巡检，并查看上次/下次巡检时间、最近一次巡检报告（扫描、重复、合并、删除、失败数量，模型调用次数和 token，以及运行时间和触发方式）和当前记忆摘要规模；「立即巡检」会先生成预览并提示「将删除 N 条」，确认后才清理本插件写入的重复项，并执行模型提出的合并和删除，不会覆盖手动编辑的记忆摘要。巡检合并或删除的记忆会在「巡检最近删掉的记忆」中保留 30 天，支持点「恢复」找回（恢复后的记忆不会再被后续巡检删掉）。记忆列表里可以「置顶」或「取消置顶」一条记忆（本地与自建 server 后端）：

![巡检、巡检最近删掉的记忆（可恢复）及巡检设置](assets/screenshots/09-maintenance.png)

「诊断」标签页展示连接详情、本地存储状态与「最近失败」（支持单条「删除」、带确认的「清空记录」，以及切换存储后端后旧后端遗留失败的「已切换后端」降噪标记）：

![诊断标签页与最近失败清理](assets/screenshots/17-diagnostics-failures.png)

输入框下方的状态小球是 dissolve 的 ThinkingOrb（18 像素、36 个点）：待命时缓慢转动，召回时扫描雷达圆盘，保存时分成三道环，成功后画出浅蓝色对勾并保持到下一次操作，失败时圆点落下再重新聚成红色的球。每次切换状态，圆点都从当前位置移动到新形状。系统开启「减少动态效果」时，每个状态都静止显示。小球的代码按固定 commit 放在 `vendor/dissolve`（见 NOTICE），不从 CDN 加载。

![状态小球：浅色与深色主题下的待命、召回、保存、成功、失败](assets/orb-states.png)

实际会话底部的状态条（截取）：

![前台状态](assets/screenshots/08-foreground-status.png)

![记忆活动：最近一次召回和自动保存](assets/screenshots/06-activity.png)

连接检查成功时，页头显示绿色的「已连接」：

![页头的已连接状态](assets/screenshots/05-test-success.png)

英文界面（跟随 DSH 语言设置）：

![English settings](assets/screenshots/en/02-settings-auto.png)

## 记忆分区

本地后端（`backend: oss`）和自建 server 后端（`backend: server`）把记忆分成三个区：**全局**（到处都用）、**项目**（一个仓库或文件夹）和**会话**（一个 DSH 会话）。

- *怎么认项目*：会话的项目按它当前的工作目录确定（DSH 的 `workingDirectory` 服务；服务没有时用会话头里的目录）。会话中途换了目录（模型用 `working_directory` 工具切换，或者 DSH 进入 git worktree），标签、召回和新记忆从下一次查询起都跟着换到新目录的项目；已经写下的记忆留在原处。仓库的子目录算这个仓库。项目 id 优先取规范化后的 git `origin` 地址的哈希（同一个远程的 ssh 和 https 写法算一个项目，去掉凭据、端口和 `.git`），没有 origin 时取仓库共用的 git 目录（同一个仓库的各个 worktree 算一个项目），再没有就取文件夹的真实路径。Windows 上盘符大小写、反斜杠和 8.3 短名都不影响结果。git 项目会把仓库和文件夹的 id 记成别名，所以加 origin 之前、或者 git 失败时写下的记忆，之后照样能读到。只保存哈希和显示名（仓库或文件夹名），不保存路径和远程地址。git 只调用一次，限时 2 秒，不继承 `GIT_DIR` 之类的环境变量；超时的结果一分钟后重试；没有 git 时文件夹就是项目。不在 git 仓库里的用户主目录不算项目（那里的记忆写入全局）；DSH 默认工作区也不算（桌面版第一次使用时建的文件夹，macOS 和 Windows 上都是 `<文稿>/deepseek-harness/default-workspace`），在那里聊天就是「不在项目里」。识别依据是 DSH 的工作区记录（DSH 首次使用时建的那个工作区，或者标题仍是 `default-workspace` 的工作区），不是只看文件夹名。旧版本为它建过的分区，在记忆页里显示为 **DSH 默认工作区**。
- *远程地址的写法*：ssh 和 https 路径不一样的托管平台会算成两个项目，比如 Azure DevOps（`ssh.dev.azure.com:v3/org/proj/repo` 和 `dev.azure.com/org/proj/_git/repo`），以及 GitHub 走 443 端口的 ssh 地址 `ssh.github.com`。同一个仓库请固定用一种写法。
- *召回*读取全局记忆，加上当前项目和当前会话的记忆，不读其他项目。项目和会话记忆的分数乘以 `projectRecallBoost`（默认 1.1，范围 1–2）；有项目时先取 4 倍 `recallTopK` 的候选，相近的全局记忆多也挤不掉项目记忆。
- *自动保存*写入当前项目。`mem0_add` 默认写入项目（用 `scope: "global"` 或 `"session"` 另选）；`mem0_search` 默认搜当前分区（用 `scope: "global"`、`"project"` 或 `"all"` 另选）。
- *不知道项目时*（后台任务、没有工作目录的会话、不带会话的工具调用）：自动保存和添加写入全局。dsh-strata 折叠一个会话的对话时，写入这个会话的项目（通过 DSH 的会话注册表查）；DSH 里已经没有这个会话时，这份折叠不保存（这些对话之前已经保存过）。巡检和摘要按每条记忆自己的分区处理。
- *旧记忆*（分区功能之前写入的、从 Qdrant 迁来的）没有分区，算作全局，不会被改写。
- 巡检只在同一分区内合并和取代（跨分区的动作丢弃并计数）。精确去重也只在同一分区内进行；跨分区只有一条规则：项目或会话里的记忆和全局记忆完全相同时，删项目里的那条，全局的那条永远不删。系统提示词里的摘要分成**全局**和当前**项目**两部分，各自单独生成（见下文）。
- Mem0 Platform 后端（`backend: platform`）没有分区：全部算全局，工具也没有 `scope` 参数。自建 `server` 模式现已通过 `metadata`（`dsh_scope`、`dsh_project_id`、`dsh_session_id`、`dsh_pinned`、`dsh_importance`）支持项目分区、置顶与重要度并在客户端过滤候选集；但仍受限于服务器的列表上限（最多 1000 条；2026-06-24 之前的官方服务器只有 20 或 100 条），且不包含本地 SQLite 的 `memory_links` 与 FTS5 混合检索。

**按项目分区**（`projectPartitions`，默认开；在设置页「记忆维护」里）。不需要单独记忆的工作可以关掉它，比如只有一轮对话的项目：

- 新记忆（自动保存、折叠、不带 `scope` 的 `mem0_add`）一律写进全局；召回和 `mem0_search` 只读全局和本会话；系统提示词里只放全局摘要。
- 已有的项目记忆不改、不移、不删，项目摘要也保留。重新打开开关后，照常召回、生成摘要和巡检。
- 关闭期间，巡检和摘要只处理全局记忆。
- 从下一轮开始生效。记忆页仍然显示所有分区。

输入框下方状态小球旁边的标签显示这个对话的新记忆存在哪里：识别到项目且开关打开时显示 **项目**，开关关闭或者对话不在项目里时显示 **全局**，选了「仅本会话」时显示 **仅本会话**。它的无障碍名称是完整的（「Mem0 记忆分区：项目 dsh-mem0」）。鼠标悬停（或用键盘聚焦）会弹出标题为 **Mem0 记忆分区** 的面板：项目名；判定依据（git `origin`、git 仓库根目录、普通文件夹，或者为什么算全局：DSH 默认工作区、主目录、开关关闭）；项目对应的文件夹和当前工作目录（主目录显示为 `~`，git worktree 还会显示它的检出目录）；分区 id（`project:p…` 或 `global`）。同名的两个文件夹（`/a/app`、`/b/app`）是两个项目，面板里的路径能把它们分开。路径只在面板里显示，不会保存。点击弹出菜单，选这个会话的新记忆存到哪里：**项目**（默认）、**全局**，或者 **仅本会话**（照常记，但其他会话用不到，本会话召回也只读自己和全局的记忆）。选择只对当前会话生效，从下一轮开始，重启后还在，分叉出来的会话不继承；设置页里的「按项目分区」开关不受影响。切到「仅本会话」时，如果这个会话已经在项目里存过记忆，会问要不要一起移过来；切回项目时，会问要不要把只在本会话可用的记忆移回原来的项目。「仅本会话」只有本地记忆库支持。切到「仅本会话」之前最近的几条消息（最多 10 条）仍可能被其他会话的抽取看到，直到被新消息挤出去。DSH 还没报告这个会话时，标签显示 **全局**，面板里说明项目会在下一轮识别。

![状态栏菜单：项目、全局或仅本会话](assets/screenshots/21-scope-menu.png)

**项目记忆不会自动进入全局。** 项目摘要不会汇总进全局摘要，巡检合并不会跨分区。只有在记忆页手动点 **改为全局**，项目记忆才会移到全局。唯一的跨分区规则（项目里的记忆和全局那条完全一样时删掉项目里的）只删项目里的副本，不会把项目内容带进全局。

## 记忆维护

设置页的「记忆维护」区域把几个容易混淆的预算分开：

- **记忆摘要预算**：`<mem0-user-profile>` 数据块的上限，默认 1375 tokens。
- **召回记忆预算**：`<mem0-relevant-memories>` 数据块的上限，默认 2200 tokens。
- **安全上限**（`storeSafetyLimit`，默认 20000 条）：超过后巡检在报告和日志里提醒，不会因为条数多而删除任何记忆。本地后端和 Platform（每页 200 条，逐页读取）最多扫描到刚超过这个上限。自建 server 最多列出 1000 条（2026-06-24 之前的官方服务器只有 20 或 100 条），而且不保证顺序，所以这个提醒在它上面无效。只要没有扫描到全部记忆，巡检报告和记忆摘要都会写明读了多少条。某一页读取失败时，整次巡检失败，不删除任何记忆。
- **召回时的重要度权重**（`importanceWeight`，默认 0.2）：召回分数乘以 0.8（重要度 1）到 1.2（重要度 5，或已置顶）。

巡检默认每 7 天一次，可改成 1–90 天；插件启动时若已到期会跑一次，之后每小时检查一次。巡检只在本插件写入的记忆（自动保存和 `mem0_add` 会写入 `metadata.source: "dsh"`）里删除，不碰置顶的记忆；同一 `userId` 下其他应用写入的记忆会参与摘要，也会作为上下文给模型看，但绝不删除、合并或评分。

**模型审阅（默认开启）。** 精确去重之后，巡检分两条队列审阅本插件写入的记忆：先审上次审阅之后新增或改过的，再用这次剩下的额度补审第一次审阅之前就有的存量（从旧到新）。每次巡检最多审 96 条、调用模型 12 次（推理强度取最低一档；temperature 为 0，路由不接受时去掉；输出最多 1536 token）。每条记忆配上最相似的记忆组成一组（本地后端用已存的向量，其他后端用检索；别的应用写入的记忆只作为上下文），小组合并到同一次调用里，最多 12 条、估算输入约 4000 token。新增或改过的记忆还有剩余、而且模型能正常回答时，下一次巡检提前到一天后，不等巡检间隔；报告和设置页会显示「还有 N 条待巡检」。存量补审不会让巡检提前；模型不可用的那次巡检之后，仍按原来的间隔。发出前先脱敏，记录作为 JSON 数据发送，提示词里写明它们是数据，不是指令。模型必须只回答一个 JSON 对象，里面是动作：`merge`（id 加合并后的正文）、`delete`（id，可以用 `by` 指出取代它们的较新记录）、`keep`、`importance`（1–5），每个动作都带理由。回答被截断时加倍输出上限和时间重试一次，格式不对时附上说明再问一次；同一组记忆连续失败两次就跳过，直到其中有记忆变动。脚本只接受这样的动作：id 都是本次调用里的记录；删除和合并只碰本插件写入、没有置顶的记忆；同一条记忆不能用两次；`by` 指的记录不比被删的旧，而且它自己必须保留；没有 `by` 的删除（噪声）最多占本次调用的三分之一；合并后的正文是纯文本；被合并的记忆里没有被脱敏的密钥。一次回答要删掉本次调用的全部记录时，整个回答丢弃。每次巡检最多执行 20 条模型发起的删除，其余留到下次，到时再复核。真正删除之前会重新列一次记忆：模型审阅期间被置顶、编辑或删掉的记忆不动；合并只有全部原记忆都没变时才执行。要留下的那条也会复核：取代它的那条（完全相同的重复则是另一条会留下的有效副本）仍能列出、没有过期、也没有变，才删除；否则留到之后的巡检。**已知限制：** 复核之后到真正删除之前的短暂间隔里发生的改动，看不到。合并时先写入合并后的记忆（`metadata.merged_from` 记下原来的 id，`metadata.fact_date` 记下原记忆里最晚的日期，免得它看起来比实际更新），能读回这条记忆之后才删除原来的几条；写入还在排队时（Platform），原记忆留到之后的巡检再删。重要度可在本地和自建 server 后端存储（本地存储不改正文和 `updated_at`，自建 server 模式通过读取原记忆后 `PUT /memories/{id}` 保留原文本并合并 metadata）；摘要排序时没评分的记忆按 3 分算，重要度只在一定范围内加权新鲜度，新事实不会被评过分的旧记忆挤掉。Mem0 Platform 后端没有置顶和重要度（该后端不提供 `mem0_pin`），合并和删除照常进行。关掉「模型巡检」，或者模型不可用（没有模型服务、没有 adapter 或 key、连不上 provider、额度用完、超时）时，本次只做脚本巡检（失败之前已经回答的调用照常使用），报告里写明原因，这不算失败。DSH 的模型服务比插件晚一点启动：到期的自动巡检会等模型服务注入、选中模型的 provider 注册之后再跑；到第一次每小时检查时模型仍然没有，才只做脚本巡检。在那之前点「立即巡检」会提示模型服务还在启动，不算失败，也不写报告。这些调用的费用记在你在 DSH 配置的 provider 上，不计入 DSH 的用量统计；每份报告都显示调用了几次、用了多少 token。另一次巡检正在进行时点「立即巡检」，会提示巡检正在进行，不会显示那次巡检的结果。 在你确认过一次手动「立即巡检」之前，自动巡检都是预览：报告标明「预览，未删除」并列出将删除的记忆，不做任何删除。每次巡检最多删除 100 条（包括被合并的原记忆）。不会清空整个库；画像和巡检历史保存在当前 DSH profile 的 `dsh-mem0/maintenance.json`，不写回 Mem0。最近一次报告会持续显示在「记忆维护」卡片中，包括扫描、重复、合并、删除和失败数量、模型状态和 token、运行时间与触发方式；手动「立即巡检」也会返回同一组数量。

**巡检删除什么，手动巡检如何确认。**

- *重复只指完全相同的内容*：完整文本做 Unicode NFC、大小写统一和空白合并后比哈希。标点、数字和长文本的结尾都算数，所以 `dose 1.5 mg` 和 `dose 15 mg` 是两条不同的事实。只是看起来像的（去掉标点后相同、或前 240 字相同）在报告里列为「疑似重复」，绝不删除。被 Slate 标为过期的记忆不算任何记忆的副本：不会因为它删掉有效的记忆，也不会和它合并，模型也看不到它。
- *手动巡检 = 预览 + 确认*。「立即巡检」先预览，得到带 `planId` 的计划（15 分钟内、本插件实例内有效）。确认时带上这个 `planId` 和一个幂等键，并且不会自动重试。确认只删除计划里仍然存在、仍是本插件写入、且预览后没有改过的记忆。同一个计划只执行一次，重复提交拿回第一次的结果。插件重载或计划过期后，需要重新预览。
- *报告按实际结果计算*：剩余数量和摘要都是「扫描到的集合减去删除成功的记忆」。预览里的数量是预计剩余。
- *一切按记忆库分开*。记忆库 = 后端 + 端点（不含凭据；OSS 用 `mem0ConfigPath`）+ OSS collection + `userId` + `agentId`。摘要、巡检历史和自动删除授权都按记忆库分开存在 `maintenance.json` 里。换了其中任何一项，旧摘要不再注入，自动巡检重新只做预览，直到你为新记忆库确认一次巡检。同一端点、同一用户但换了另一个账户的 API Key，这种情况分辨不出来。从旧版 `maintenance.json` 升级时，只保留同一用户的手动摘要；自动巡检重新只做预览，直到下一次确认巡检。
- *停止*：停用或重载插件会中止正在进行的列表和删除请求；正在跑的巡检在下一次删除前停下，不再写任何状态。重载后的新实例会等旧巡检停下再开始。

**删除或修改记忆与摘要**。删除或更新一条记忆（`mem0_delete` / `mem0_update` 工具，或记忆库里的「删除」）后，用到它的自动摘要立即停止注入，并在后台重建；关闭巡检时也一样。手动摘要是你写的内容，会继续注入；如果它是从用到这条记忆的自动摘要改出来的（或来源未知），「记忆摘要」卡片会提示摘要可能含已删除或过时的内容，直到你编辑或重建。摘要和自动保存一样脱敏：保存前一次、注入前再一次，并去掉插件自己的数据块标记。自动召回和 `mem0_search` 的查询在发给后端和显示在活动记录之前也会脱敏。

每次到期的巡检（按巡检间隔，补审期间每天一次）用你在 DSH 配置的模型写自动摘要（一份全局，每个项目一份；会话记忆不进摘要）：每次巡检最多调用 6 次，每份取该分区按重要度和新鲜度排序的记忆（脱敏，约 3000 输入 token，输出最多约 2000 token）。来源没变的摘要直接保留，不调用模型；同一组来源连续两次回答不可用的分区，改用脚本摘要，直到来源变化。除此之外不会为摘要调用模型：删除、修改或「改为全局」之后，只重建用到这条记忆的摘要，等 45 秒再做（连续删除只重建一次），用本地确定性逻辑生成（不调用模型）；每小时检查发现缺摘要时也一样。关掉模型巡检，或模型不可用、回答不可用时，也用脚本摘要。全局分区没有记忆时，保存一份空摘要。你可以随时手动编辑，内容保存在 `maintenance.json`，不会被巡检覆盖。点「从记忆重建」可恢复自动生成版本。分节标题跟随记忆的主要语言：多数记忆是中文时用中文，否则用英文。

**每轮注入的是「项目摘要」，不是聚合摘要。** 每一轮的系统提示词里放的是全局摘要和当前项目的摘要（即「项目摘要」，设计文档里的 L0：每个分区一份）。它不是设计文档里的 L1 聚合摘要：插件不生成、也不注入跨项目的汇总。每轮注入是有意的设计，保持不变。

为了让 DeepSeek 的前缀缓存持续命中，记忆摘要作为系统提示词分段（`plugin:dsh-mem0:profile`）注入，只在已保存的摘要变化时才变；每轮变化的 `<mem0-relevant-memories>` 召回块作为运行时上下文（`mem0:recall`），由 DSH 追加在最新一条用户消息旁边，不会改写之前的历史。

## 与上下文插件配合

上下文管理插件（例如 dsh-strata）可以通过下面的名字和标记识别 DSH-Mem0 注入的内容。这些名字和标记跨版本保持不变；改动任何一个都算不兼容变更，由 `test/interop-contract.test.js` 把关。

| 内容 | 放在哪里 | 名字 | 文本开头 / 结尾 | 变化频率 |
|---|---|---|---|---|
| 记忆摘要 | 系统提示段 | `plugin:dsh-mem0:profile` | `<mem0-user-profile>` … `</mem0-user-profile>` | 只在已存摘要变化时 |
| 召回的记忆 | 运行时上下文，总在最后 | `mem0:recall` | `<mem0-relevant-memories>` … `</mem0-relevant-memories>` | 通常每轮都变 |

- DSH 把所有运行时上下文拼成一个快照；只要拼接后的文本有变化，就把它作为 user 角色消息（`source.kind: "runtime-context"`）追加到历史。旧快照会留在历史里，其中的召回块已经过时：上下文插件可以直接裁掉或丢弃它们，不需要模型摘要，也不需要保留原文，因为 Mem0 随时可以重新召回。最新的那个快照不要动。
- 这个快照不是用户输入。自动保存只读取来源为 `user` 的 `user/message` 事件，所以召回块不会被再写回 Mem0。
- 自动保存在 `turn/end` 时进行，用的是 DSH-Mem0 从本轮事件里缓存的文本（用户消息和助手的最终回复），不读会话历史，也不读工具输出。所以无论在保存之前还是之后，回合结束时裁剪历史都不会改变保存的内容。
- 召回块里的记忆文本会去掉伪造的块标记，每个块只有一对开头和结尾标记。

### dsh-strata

同时安装 [dsh-strata](https://www.npmjs.com/package/@lightcheng/dsh-strata) 时，两个插件按一份共同约定配合：

- **共用召回预算。** 每次召回前，DSH-Mem0 向 Strata 的可选服务 `strataBudget` 询问本轮召回块最多能用多少 token：平时是完整的 `memoryBudgetTokens`；上下文超过 65%（`tight`）时减半；超过 75%（`critical`）时最多 512。额度为 0 时本轮不召回。召回块用 Strata 的 token 计数（和它的阈值同一套）来裁剪。没装 Strata，或者服务出错、返回不可用的值时，召回照旧使用 `memoryBudgetTokens`。记忆摘要不按轮缩减：它在有缓存的系统提示里，每轮改动的代价比省下的 token 更大。`mem0_status` 和「最近活动」卡片会显示上一次的预算，例如 `recall budget 1100 / 2200 (strata: tight)`。
- **折叠摘要作为记忆来源（`captureStrataFolds`，默认关闭）。** 打开它并且开启自动保存时，Strata 每落地一份一级折叠摘要（`strata/fold-landed`，只处理 tier 1，只处理主代理会话），就脱敏后经同一个保存队列写入 Mem0，metadata 为 `source: "dsh"`、`via: "dsh-strata"`、`fold`、`tier`、`session_id`，所以巡检会像对待其他自动保存一样处理它。这些回合已经被自动保存过一次，这里是同一段内容的第二份、更干净的摘要；重复的事实由 Mem0 自己的推理合并。空的或价值低的摘要会被跳过。召回块不会进入 Strata 的归档，Strata 会直接丢弃过时的召回快照，不会折叠它们。


### dsh-slate

同时安装 [dsh-slate](https://www.npmjs.com/package/@lightcheng/dsh-slate) 时，DSH-Mem0 给它的看板提供项目背景，并保存你在看板上存入的里程碑：

- **`mem0Context` 服务（版本 1）。** 只读服务，其他插件用 `ctx.get('mem0Context')` 取。只有本地后端且开启按项目分区（并且 Mem0 开着）时，`available()` 才为真；Platform 或服务器后端为假，Slate 会隐藏依赖它的内容。`projectOf({ session | sessionId | cwd })` 只用 DSH-Mem0 已经查过的项目结果回答（不跑 git），返回 `{ projectId, name, kind, aliases }`，名字和输入框旁的项目标签一致；`undefined` 表示还没查过。`projectBackground(projectId, { maxChars })` 返回该项目的记忆摘要（`{ text, items, updatedAt }`），已脱敏，不含路径和远程地址，截到 `maxChars`（默认 600，上限 1200）；没有摘要、摘要已过期或摘要功能关闭时返回 `null`。`accepts()` 说明是否接收里程碑。所有方法都同步执行，不读文件，不抛错。DSH-Mem0 重载或停止时，服务随之撤下。
- **`mem0Recall` 服务（版本 1）。** 异步只读检索服务（`ctx.get('mem0Recall')`），供 Slate 可选的规则学习流程使用，不改动 `mem0Context` v1 的同步、无 I/O 约定。`capabilities()`（同步、不读文件、不抛错）返回 `{ search, topics: false, maxLimit: 20, maxChars: 6000, origin: true, excludedPurposes: ['dsh-slate/'] }`（仅本地后端且开启按项目分区时 `search` 为真；其他后端或停用时服务依然注册，方便调用方区分「当前不可用」与「插件版本过旧」）。`search({ projectId, query?, limit?, maxChars?, includeGlobal?, signal? })` 永不 reject（返回 `{ available: true, items }` 或 `{ available: false, reason }`），严格限定在该项目及其已记录的别名分区内（仅 `includeGlobal: true` 时加入全局）；传入 `query` 时执行 FTS5 + 向量混合检索，否则按 `updatedAt` 倒序列出；强制 `limit <= 20`、单条 ≤ 500 字符、总计 ≤ 6000 字符和 3 秒超时；并对返回文本做密钥、召回标签与绝对路径脱敏（主目录替换为 `~`、宿主临时目录替换为 `[tmp]`、其他绝对路径替换为 `[path]`，保留项目相对路径和命令）。每条结果附带 `origin`（`user`、`extracted`、`slate`、`slate-learning`、`other`）和可选 `provenance`：`mem0_add` 写入标记 `origin: "user"`，自动保存标记 `origin: "extracted"`，巡检合并会保留 Slate 来源标记。
- **里程碑（`captureSlateMilestones`，默认开启）。** 你在 Slate 里对通过验证的里程碑点「存入记忆」时，Slate 发出 `slate/milestone-accepted`。DSH-Mem0 再脱敏一次，原样（不经过抽取，`infer: false`）写进该项目的分区，metadata 为 `source: "dsh"`、`via: "dsh-slate"`、`session`，巡检会像对待其他自动保存一样处理它。同一会话、同一时间只存一次。版本不对、字段超长、或者项目不在库里的事件，直接丢弃，不报错。写入成功或失败都会显示在输入框状态和「最近活动」卡片里。需要本地后端并开启按项目分区，和自动保存互不影响。
- **决策同步（`mem0Sync.recordDecision`，属于 `mem0Sync` v1，仍为 `compat: 1`）。** Slate（0.3.3 起，只在它的「联动 Mem0」开着时）调用它，把一条决策连同 id 存进 Mem0：`{ decisionId, projectId, text, at?, kind? }`。两个 id 都要符合 `^[A-Za-z0-9._:-]{1,128}$`；`kind` 传了就必须是 `'decision'`；文本按 `promoteRule` 的方式清洗（含不安全路径直接拒绝、脱敏、截到 500 字）。返回 `{ ok: true, event: 'ADD' | 'DEDUP' | 'QUEUED', id?, eventId?, restored?, updated? }`，失败返回 `{ ok: false, reason }`，reason 为 `unavailable`、`invalid-id`、`invalid-request`、`empty-or-unsafe` 或 `error`，不抛错。它总是写进该项目的分区，从不写进全局记忆：本地后端开启按项目分区时（类型 `decision`，记为手动设置），以及服务器后端（`dsh_scope: project`）。不能按项目分开存的情况（本地或服务器后端关闭了按项目分区，或者 Platform）不同步决策：返回 `unavailable`，什么也不写。metadata 为 `origin: "slate-decision"`、`via: "dsh-slate-decision"`、`slate_decision_id`、`slate_project_id`。同一条只存一次，而且只在该项目的分区里查（不查其他项目、会话或全局）：同一个决策 id 返回 `DEDUP`；规范化后文本相同也返回 `DEDUP`，并给已有那条补上 id，不改文本。id 和项目作为一组，在写入那一刻的记录上核对后一起写（同一用户、同样的正文、同一分区）：那条已经带着另一条决策的 id 或项目，或者查询之后被移动、改过正文，就一个字段都不写，改为另存一条新记忆；写入失败返回 `error`。已过期的记忆不参与。不做语义相似去重。Slate 报告过期的决策或规则，之后又重新存进来时（撤销删除、重新推送），`recordDecision` 清掉项目里那条的过期标记，`promoteRule` 清掉全局那条的，另一条不动；只清同一个 id 标的、而且早于这次调用 `at` 的标记（没带 `at` 就不清）；服务器上的和全局记忆里的，只在打开 `slateSupersedeGlobal` 时才清。`event` 仍是 `DEDUP`；确实清掉了标记，而且那条记忆是 Slate 写入的（`via` 为 `dsh-slate-decision` 或 `dsh-slate-promoted`，不是原本就有的），才多带 `restored: true`。已过期的记忆不算重复：文字相同或相近的规则、决策，有有效的那条就并过去，没有就另存一条（`ADD`），过期的那条不动。只有一种例外：文字完全相同，而且正是因为这个 id 才过期（规则还要不是来自别的项目），标记又没有清掉时，仍返回 `DEDUP`，免得旧请求重发时多存一条；决策 id 相同的，始终算同一条决策。只有此后同步过来的决策才带 id，历史记忆不回填。你在 Slate 里改写一条决策，或者撤销改写时，Slate 写进 Mem0 的那条会换成新文字，之后按新文字就能搜到（返回带 `updated: true`；置顶、重要度、类型和所属项目不变）。同一条决策的几次调用同时到达时，以 `at` 最晚的为准；没带 `at` 或 `at` 更早的，不改文字。嵌入服务连不上时什么都不改，返回 `error`。只在你下次改写那条决策时才更新，升级后不会批量改动。**已知限制：** 拿不准文字是否还是 Slate 写的那版时，保留旧文字（返回 `DEDUP`，不带 `updated`），包括：你原本就有、只是补上了决策 id 的；在 Mem0 里改过的，或被巡检合并过的；0.6.6 之前存入、后来从回收站恢复的；自建服务器上，0.6.6 之前存入、后来置顶过、改过重要度、移动过或标过期过的，以及附加信息（metadata）里含密码或 key 的；已过期而标记又不能清掉的。这些请在 Mem0 里自己改。另外，重发或晚到的旧请求，在重启、删除或恢复之后，可能分不清先后。
- **决策和规则被替换（`slate/decision-superseded`）。** 你替换一条决策、撤销新增决策的那次写入，或者替换、删除、撤销推送一条已推到全局的规则时，Slate 发出这个事件。DSH-Mem0 先按精确引用查找：`slate_rule_id`（`promoteRule` 写入；`promoteRule` 发现文本完全相同的记忆已经存过时，把 id 和规则所属项目作为一组补上；那条已有别的规则 id 或别的项目时一个字段都不写，仍返回 `DEDUP`；只是语义相近的记忆不会被关联；写入失败返回 `error`）和 `slate_decision_id`（`recordDecision` 写入）。事件里可选的 `kind`（`'decision'` 或 `'rule'`）和 `ruleId` 只决定先试哪一种。同一条规则可能以同一个 id 存了两份：Slate 自动记下的规则存在项目里，你把它推到全局后，全局记忆里又有一份。对规则（`kind: 'rule'`），事件里可选的 `scope` 说明哪几份过期：`'all'`（规则被删除或替换）两份都标；`'global'`（撤销推送，规则在项目里仍然有效）只标全局那份，不查项目，也不按摘要匹配；`'project'`（撤销 Slate 自动记下的规则）只标项目里这个 id 的那份，不按摘要匹配。对决策（`kind: 'decision'`），`scope` 只认 `'project'`（撤销了新增这条决策的文档写入）：只标项目里这个决策 id 的那份，不按摘要匹配，不碰全局记忆和别的项目；找不到这个 id 就什么都不标。没带 `scope` 或是其他值时，匹配方式和以前一样。全局那份，以及服务器上的任何一份，只在打开 `slateSupersedeGlobal` 时才标。**已知限制：** 两个插件要一起升级才有这个效果。配旧版 Slate 时，自建服务器在规则删除后不会标项目里那份；本地后端在只是撤销推送时，也会标项目里那份（请在记忆库里点「恢复」）。这样找到的记忆会被标为过期：召回时降低优先级，项目摘要不再收录，记忆库里显示为过期并可「恢复」；文本和向量不变，置顶的记忆从不标记。在项目分区里（本地后端），精确匹配总是开着，项目还没登记也照样匹配；找不到时，照旧按摘要匹配（只对已登记的项目，带 `scope: 'project'` 时不匹配），但不会标带有别的决策或规则 id 的记忆。
- **全局记忆和服务器后端（`slateSupersedeGlobal`，默认关闭）。** 在 设置 → 召回和保存 里打开（「Slate 替换规则时，也把全局记忆标为过期」；Platform 后端下不可用，并说明原因），也可以写在配置文件里。关闭时与 0.6.4 完全相同。打开后，精确匹配也覆盖全局记忆（你推到全局的规则，或者你写入全局的决策）和服务器后端；服务器上的过期标记写在记忆的 metadata 里。这些地方只按精确引用匹配，从不按摘要匹配，并且只处理事件所属的项目：全局记忆按匹配上的引用类型对应的 Slate 项目判断（规则看 `slate_projects`，决策看 `slate_project_id`；没有对应字段的从不标记），服务器上的项目记忆按它的分区判断。每条候选在写入前，会在最终用来更新的那份记录上再核对一遍（引用、分区、置顶、恢复状态）。自建服务器可能只列出一部分记忆，所以列表里没有的决策或规则，会再用原文搜索：先带上它的 id，再到它的项目和全局记忆里搜（全局记忆里仍带 id），并按 id 或完全相同的正文核对。正文后来改过的记忆，仍可能查不到。PostgreSQL 17.12、pgvector 1.0.0 的默认设置下，测到 100 万条，决策没有漏。旧镜像 `ankane/pgvector:v0.5.1`（2026-06-05 之前 Mem0 的 compose 文件用它）测到 30 万条：项目里的决策和全局规则都能找到。只有把规则存到全局记忆时，查「有没有同文规则」这一步，从 2 万条起会漏掉少数（2 万条时 200 条漏 2 条，120,500 条时 122 条漏 3 条，30 万条时 200 条漏 5 条），漏了就会重复保存一份。建议换成 Mem0 现在用的 PostgreSQL 17 镜像（跨大版本，要先导出再导入数据）。如果你把数据库改成用 HNSW 索引做这类搜索，少数决策或规则也可能找不到，于是重复保存，或者没能标为过期。这个功能暂不支持 Platform，直接跳过（只记一行 debug 日志）。不在覆盖范围内：从对话里自动抽取的记忆（不是 Slate 发来的），被你写入全局记忆后又被新约定替换的情况；这类记忆没有 Slate 的 id，DSH-Mem0 不在项目之外按摘要猜测。决策只有经 `recordDecision` 同步过来后才能精确匹配。

### 「联动」卡片

「设置」标签页最后一张卡片只读地列出兄弟插件：`DSH-Slate` 和 `DSH-Strata`，每行是**已联动**、**已安装**或**未安装**，后面一句说明它给 Mem0 带来什么。在 DSH 里停用的插件算未安装。Slate 装了并且 `mem0Context` 可用时算已联动；Strata 的 `strataBudget` 服务能用时算已联动。「已安装」会说明缺什么（Mem0 不是按项目分区的本地存储，或者 Strata 要更新）。版本规则三边共用（用户 2026-12-12 定）：版本号表示服务提供到哪一级，新版本只增不改，所以 Strata 或 Slate 升大版本后照常联动；只有对方用 `compat` 声明不再兼容这版 Mem0 时，才显示要更新。Mem0 自己的 `mem0Context`、`mem0Recall` 现在都声明 `compat: 1`。同样的状态会写进复制的诊断，键为 `x.family_slate` 和 `x.family_strata`（值如 `linked.v1`、`installed.old`、`absent`），放在失败块末尾和「AI 排查」的提示里。

![联动卡片：DSH-Slate 和 DSH-Strata 已联动](assets/screenshots/13-works-with.png)

## 架构

```text
DSH Agent
  ├─ system-prompt/assemble ──┐
  ├─ session/event            ├─> Node 插件（index.js + lib/）
  ├─ mem0_* tools            ─┘        │
  │                                     ▼
  │                          后端适配器（二选一）
  │                          ├─ Mem0RestClient（platform / server）
  │                          └─ Mem0NativeClient（oss）
  │                          （共用的 HTTP、超时和熔断：lib/http.js）
  │                                     │
  │                     ┌───────────────┴──────────────┐
  │                     ▼                              ▼
  │          Mem0 Platform / 自建 server      SQLite 存储（node:sqlite，WAL）
  │                                           + 你的 embedding + 你的 LLM
```

## 安装

通过 DSH Plugin Manager 安装本目录（开发/本地安装）：

```text
plugin_manager action: install_bundle
target: <本目录的绝对路径>
```

也可以用 DSH CLI：

```bash
dsh plugin --profile desktop add link:"$(pwd)"
```

发布到 npm 后可以按包名安装：

```bash
dsh plugin --profile desktop add dsh-mem0
```

安装后如果提示 `restart-required`，重启 DSH 后再验证。

> 本地 `link:` 安装时，DSH 插件详情页的「代码来源」会显示本机 checkout 路径。这是本地 profile 的安装元数据，不是插件包内容；`npm pack` 和从 npm 安装的包不包含本机路径，从 npm 安装会显示包来源。发布用的截图已避开这一行。

## 配置

安装后可以直接在 DSH 侧栏「插件」页的「Mem0 长期记忆」Bundle 详情中可视化配置（推荐）；也可以手写 profile 的 `cordis.patch.yml`。完整 YAML 示例：

```yaml
- id: dsh-mem0
  name: dsh-mem0
  config:
    backend: platform
    apiKey: "your-platform-api-key"
    userId: "your-user-id"
    agentId: "dsh"
```

### 后端模式

#### Platform（最简单，推荐新用户）

```yaml
config:
  backend: platform
  apiKey: "your-platform-api-key"
  userId: "your-user-id"
```

API Key 不必写进插件配置。推荐存到 DSH 凭据里（例如 `~/.dsh/.credentials.yaml`），这样它不会出现在 profile 配置中：

```yaml
version: 1
refs:
  MEM0_API_KEY: m0-your-key
```

然后按名字引用（这也是默认值）：

```yaml
config:
  backend: platform
  apiKeyEnv: MEM0_API_KEY
```

查找顺序：配置里的 `apiKey` → DSH 凭据里 `apiKeyEnv` 指定的名字（先查凭据文件，再查启动环境和 `.env` 文件）→ 同名环境变量。使用凭据时，更换 Key 后下一次请求就会生效，不用重启。`mem0_status` 会显示 Key 的来源（`key source: config`、`credentials`、`env` 或 `none`），不显示 Key 本身。

> **关于 `backend: auto`：** DSH 凭据里存有 `MEM0_API_KEY`（或 `apiKeyEnv` 指定的名字）时，`auto` 会选择云端 Platform，即使本地有 OSS 配置。只在 DSH 的环境变量里有这个 Key 时，只有本机没有本地配置（`~/.dsh/mem0/oss.json` 或本地记忆库）才选 Platform，否则记忆留在本机。`mem0_status` 和设置页会显示「后端选择依据」。想用特定后端请明确设置 `backend`。

#### Self-hosted Mem0 server

```yaml
config:
  backend: server
  baseUrl: "http://127.0.0.1:8888"
  authType: apiKey
  apiKey: "your-server-key"
  userId: "your-user-id"
```

`authType` 支持 `apiKey`（`X-API-Key`）、`bearer`、`token` 和 `none`（`AUTH_DISABLED=true` 的本地服务）。

**设置页分步引导。** 在设置页选择「**自建 Server**」后会提供两条路（已经配置过 server 时默认直接进入「连上它」）：
- **有，我要连上它**：精简表单只显示地址和 API Key，点「**在本机找**」会扫描本机 `8888` 和 `8000` 端口（不扫 `3000` 控制台）识别 Mem0 Server；认证方式与环境变量名收在「高级」折叠区。「**测试连接**」采用**先测后存**：先调用只测不存的 `/dsh-mem0/gui/server-probe`（未手选认证方式时自动依次试 `none` → `X-API-Key` → `Bearer`），给出五种白话结果（连上并显示真实记忆条数、需要 key、key 不对、无权限、连不上、不是 Mem0 服务/误填 3000 控制台），只有测试通过才回填试出的 `authType` 并保存，失败时不覆盖已存设置。
- **没有，想搭一个**：先提醒单机用户选「本地 OSS」更简单，再给出 4 步 Docker Compose 清单（1 装 Docker → 2 下载并填好 `.env`：随机密码、`MEM0_TELEMETRY=false`、用户自己填 LLM key → 3 启动并检查 → 4 在 `:3000` 控制台建 API Key 并连上它），附各平台可复制命令与只读检查按钮。底部「**让 DSH 帮我搭**」在所选工作区（默认「Mem0 诊断」）新开会话并直接发送携带一次性 `setupToken`（30 分钟有效、仅用一次）的搭建提示词：会话会生成随机 `POSTGRES_PASSWORD`/`JWT_SECRET` 直接写入 `.env`（绝不打印）并写入 `MEM0_TELEMETRY=false`，绝不读写 LLM key 或 Server API Key（禁止 `make bootstrap`），完成后调用 `mem0_apply_setup`（`kind: "server"`）。若服务需要 key，工具不保存配置但会暂存地址，回到设置页自动进入「连上它」并提示补填 API Key；测试通过则自动保存并显示可关闭的确认横条。

![自建 Server 分步引导：4 步 Docker Compose 清单与让 DSH 帮我搭](assets/screenshots/15-server-wizard.png)

自建 `server` 模式现已通过 `metadata` 模拟支持项目分区（`ProjectResolver`、`projectRecallBoost`）、`mem0_pin` 与重要度权重（`importanceWeight`）：写入时在 `metadata` 中记录 `dsh_scope`、`dsh_project_id`、`dsh_session_id`、`dsh_pinned`、`dsh_importance`，读出（`get` / `list` / `search`）时归一化为顶层属性。受限于 Mem0 REST 接口，列表类能力（记忆库、`partitionCounts`、巡检全量扫描）只能看到服务器列出的记忆：最多 1000 条，2026-06-24 之前的官方服务器只有 20 或 100 条，而且不一定是最新的；这时条数显示为「20+」。这个模式不包含本地 SQLite 的 `memory_links` 与 FTS5 混合检索。Mem0 2.0.10 及以上，只改元数据（置顶、重要度、范围）时不会再发送记忆正文。更旧的服务端要求带正文；这时如果已存的正文或元数据里有密码，要先升级服务端或改掉那段正文，才能置顶或换范围；密码在元数据里时，正文也改不了。记忆库页面和工具会提示原因。同一个 DSH 进程对同一条记忆的改动会依次执行。Mem0 2.0.7 之前的服务端每次更新都会替换全部元数据，所以别的电脑、别的 DSH 进程或别的客户端在同一瞬间做的改动，仍可能丢失。

<a id="local-backend"></a>
#### 本地后端（SQLite，不需要 Python）

`backend: oss` 把记忆存在一个 SQLite 文件里，默认 `~/.dsh/mem0/memory.sqlite`（Windows：`%USERPROFILE%\.dsh\mem0\memory.sqlite`）。它用 DSH 自带 Node（24.9 及以上）内置的 `node:sqlite`，什么都不用装。你需要准备两个模型：

- **embedding 模型**：任意 OpenAI 兼容的 `/embeddings` 接口（oMLX、LM Studio、vLLM、OpenAI 等），或 Ollama（`/api/embed`）；
- **抽取 LLM**：任意 OpenAI 兼容的 `/chat/completions` 接口（DeepSeek、本地网关等）。

<a id="setup-wizard"></a>
**配置向导（推荐）。** 设置页 → 本地 OSS →「**本地配置向导**」。把后端切到本地 OSS 时会先探测，缺东西就提示打开向导。步骤：

1. **Embedding 模型。** 优先用云端 API（任意 OpenAI 兼容的 `/embeddings`；推荐 OpenAI `text-embedding-3-small`、硅基流动或阿里云的 `bge-m3` 类模型）；也可以用本地模型：向导在 `127.0.0.1` 上探测 Ollama（11434、15434）、LM Studio（1234），只在 macOS 上探测 oMLX（8000），并列出可用的 embedding 模型（中英文推荐 bge-m3，1024 维）；探测到在运行的服务，就填好地址和模型（有 bge-m3 时选它）。一个都没有在运行时，可以点「让 DSH 帮我装」：在你选的工作区新开一个 DSH 会话，直接发出带一次性 `setupToken`（30 分钟有效、仅用一次）的安装提示词。会话会问你装哪个服务和模型（推荐 Ollama + bge-m3），汇总成计划，按你选的方式每步都问或者一次做完（DSH 执行每条命令前照旧会请你批准），装好后调用 `mem0_apply_setup` 跑完向导自测再写入 Mem0 配置。会话绝不直接改 `oss.json` 也不碰 key；遇到 401/403（如 oMLX 开启了 API key）不会写盘，会提示你回设置页填写。保存成功后，设置页显示可关闭的确认提示条并自动刷新向导草稿；如果会话未能保存，回到设置页后向导仍会自动重新探测（30 分钟内，最多 5 秒一次）。DSH 不能替插件开会话时，这个按钮改成复制安装提示词。试调一次得到维度。

   ![本地服务都没在运行时：让 DSH 帮我装](assets/screenshots/14-local-install.png)

   探测到本地服务时，服务列表下方有「让 DSH 帮我换嵌入模型」：会话会先列出服务和当前的 embedder，问你要换成哪个模型，测试通过后把新配置存成草稿；回到设置页会为这份草稿弹出重算确认（见下文「更换 embedding 模型」）。「列出模型」对 OpenAI 兼容网关还会多查一次 `/models?kind=embedding`，嵌入模型排在前面，其余的放在「其他模型（可能不是嵌入模型）」里。

   ![探测到本地服务：让 DSH 帮我换嵌入模型，「列出模型」里嵌入模型排在前面](assets/screenshots/24-switch-embedder.png)

   「云端 API」页签上有「不知道怎么填？让 DSH 帮我配」，每次测试失败还会出现「让 DSH 帮我排查」。两者都会新开一个 DSH 会话，带上地址、模型和最近一次报错（不带 key）。会话最多问四个小问题（想做什么、key 从哪来、用哪个模型、凭据名；从测试失败进来时跳过第一个），用 `mem0_test_embedder` 测试（只测不存），说明失败原因和该去哪里改，最后留下一份**草稿**。回到设置页，向导载入草稿并再测一次（「DSH 已填好草稿，正在自动测试…」→「这是 DSH 填好的草稿，测试已通过。」），按下「保存并迁移」之前什么都不会改。会话本身不写正式配置，也不迁移记忆。

   ![云端 API 页签：测试失败时的「让 DSH 帮我排查」和「让 DSH 帮我配」](assets/screenshots/25-cloud-assist.png)
2. **抽取 LLM。** 填地址、模型和 key；用 Mem0 的 prompt 和一段固定示例试抽一次，并给出 `max_tokens`（推理模型至少 8000）和 `reasoning_effort` 的建议。
3. **记忆文件。** 只显示，不用选：默认是 `~/.dsh/mem0/memory.sqlite`，要改在「高级」里改。检查能写入，且不在网络盘（Windows 的 UNC 路径和映射盘、macOS `/Volumes` 下的 SMB/NFS/AFP 共享、Linux 的网络文件系统）或同步目录（iCloud、OneDrive、Dropbox、Google Drive 等）上，这些位置会损坏 SQLite 文件。判断不出类型的卷需要你确认。
4. **自测并保存。** 用测试用户 `dsh-mem0-wizard-selftest` 写入一条探针记忆，检索到它，再删掉，并确认这个用户没有残留。通过后才把 key 存进 DSH 凭据库（默认名 `DSH_MEM0_EMBEDDER_API_KEY`、`DSH_MEM0_LLM_API_KEY`），写入 `oss.json` 的 `dsh_mem0` 段（原文件备份为 `oss.json.bak-<时间>`，只保留最新 5 份），并启用本地后端。失败时什么都不改。你选择移走的明文 key 会从 `oss` 段删除；备份文件里仍有，确认一切正常后请删掉备份。
5. **从旧版 Qdrant 导入**（只在找到旧版 Qdrant 配置、且还没导入过时出现，见下文）。

向导只探测 `127.0.0.1`；你手动填的地址只在点「测试」时才连接。已存的 key 只发给保存时的那个服务：换了服务商或地址，要重新填 key。向导只读写自己的凭据名或当前配置正在用的那个，要替换别的 key 会先问你。记忆文件里的向量来自另一个 embedding 时，自测改用临时文件，保存时先重算向量；在这之前当前配置照常运行。

也可以手动在 `~/.dsh/mem0/oss.json` 的 `dsh_mem0` 段里配置，DSH 不会碰这个文件（见 [examples/oss-config.example.json](examples/oss-config.example.json)）：

```json
{
  "dsh_mem0": {
    "userId": "your-user-id",
    "embedderProvider": "openai",
    "embedderBaseUrl": "http://127.0.0.1:8000/v1",
    "embedderModel": "bge-m3",
    "embedderDims": 1024,
    "embedderApiKeyRef": "MEM0_EMBEDDER_API_KEY",
    "llmBaseUrl": "https://api.deepseek.com/v1",
    "llmModel": "deepseek-chat",
    "llmApiKeyRef": "MEM0_LLM_API_KEY"
  }
}
```

密钥按名字引用（`embedderApiKeyRef`、`llmApiKeyRef`），每次请求时先查 DSH 凭据（`~/.dsh/.credentials.yaml`），再查环境变量；密钥本身不写进 `oss.json` 或 profile。Mem0 自己格式的 `oss.json`（`oss.embedder` / `oss.llm`，带明文 `api_key`）仍可作为兜底使用；`oss.vector_store` 段会被忽略。同样的字段也可以写在 profile 配置里；profile 优先于 `dsh_mem0` 段，等于默认值的视为未设置。

| `dsh_mem0` 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `storePath` | `~/.dsh/mem0/memory.sqlite` | SQLite 文件 |
| `embedderProvider` | `openai` | `openai`（任意 OpenAI 兼容服务）或 `ollama` |
| `embedderBaseUrl` | Ollama：`http://localhost:11434` | 例如 `http://127.0.0.1:8000/v1` |
| `embedderModel` | — | 例如 `bge-m3` |
| `embedderDims` | 取模型输出 | 设置后作为 `dimensions` 发送（仅 OpenAI 兼容） |
| `embedderApiKeyRef` | — | embedding 密钥的凭据名 |
| `llmProvider` | — | `"dsh"`：每次抽取使用 DSH 当时选中的模型（这里不填地址、模型和 key，由 DSH 保管）。不设置时使用 `llmBaseUrl`/`llmModel` |
| `llmBaseUrl`、`llmModel`、`llmApiKeyRef` | — | 抽取 LLM（`llmProvider` 不是 `"dsh"` 时） |
| `llmMaxTokens` | `8000` | 每次抽取调用的输出上限（Mem0 自己默认 2000，混合推理模型会把一部分花在思考上） |
| `llmTemperature` | `0` | Mem0 发 0（`top_p` 0.1） |
| `llmReasoningEffort` | 不发送 | 例如 `"none"`，在支持的网关上关闭思考 |
| `userId`、`agentId`、`translateMemories`、`captureStrataFolds` | | 插件设置，见下方总表 |

**工作方式。** 写入遵循 Mem0 2.2.1 的 V3 追加式流程：取该对话范围最近 10 条消息和最相似的 10 条记忆，用 Mem0 自己的抽取 prompt（逐字复制，开启「按输入语言回答」）调用一次 LLM，然后只做 ADD：md5 与已有记忆或同批新事实相同的会跳过。同一用户/agent 的写入依次执行。检索时把查询向量化，与所有已存向量逐一比较（余弦，暴力检索；几千条记忆只要几毫秒），在开启 `hybridSearch` 时融合 FTS5 精确词匹配，丢掉低于 0.1 的分数。向量缓存在内存里；另一个 DSH 进程写了同一个文件时，通过 SQLite 的 `data_version` 发现并经 `memory_changelog` 增量同步（大批量变更或重算向量时回退全量重载）。WAL 模式和 5 秒 busy timeout 让多个 DSH profile 可以共用这个文件。哪些部分来自 Mem0 见 [NOTICE](NOTICE)。

<a id="optional-reranker"></a>
**可选 Rerank 精排（默认关闭）。** 当记忆达到数千条、希望在粗排之上提升精细语义匹配度时，可以在 `~/.dsh/mem0/oss.json` 增加 `reranker` 配置块（也可写在 profile 配置的 `reranker` 下，profile 字段优先于 `oss.json`）：

```json
{
  "reranker": {
    "enabled": true,
    "provider": "openai",
    "baseUrl": "http://127.0.0.1:8000/v1",
    "model": "bge-reranker-v2-m3",
    "apiKeyRef": "MEM0_RERANKER_API_KEY",
    "timeoutMs": 5000
  }
}
```

- `provider`：`"openai"`（默认；支持任意 OpenAI 兼容 `/v1/rerank` 接口，含本地 oMLX / vLLM，也可填 `"vllm"` / `"omlx"`）或 `"cohere"`（Cohere `/v1/rerank`，未填 `baseUrl` 时默认 `https://api.cohere.com/v1`）。
- `apiKeyRef` / `apiKey`：优先使用 `apiKeyRef`（每次请求经 DSH 凭据 / 环境变量的 `resolveSecret` 读取）。`oss.json` 中的明文 `apiKey` 不会进入日志、报错、`config.reranker` 或 `mem0_status`；若 profile 覆盖了 `baseUrl` 或 `apiKeyRef`，`oss.json` 的明文 key 绝不会发往新地址。
- 行为说明：默认关闭（零额外请求和延迟）。仅当 `enabled` 为 `true` 且粗排候选数大于 1 时，先取 `Math.max(topK * 4, 20)` 条粗排候选，经 `/v1/rerank`（`top_n: topK`）精排并用 `relevance_score` 更新分数，再由调用方叠加 `importanceWeight` / `projectRecallBoost` / `linkedRecall` 与 token 预算裁剪；耗时记入 `timings.rerankMs`。任何超时（`timeoutMs` 默认 `5000` ms，受限于召回剩余预算）、网络错误、非 200 响应或格式异常均 **fail-open**：脱敏记录日志并回退粗排结果，不阻塞对话，也不计入熔断。

<a id="near-duplicate-check"></a>
**近重复检查（偏离 Mem0 上游）。** 上游 V3 additive 只按 md5 去掉完全相同的事实，所以同一轮里一条事实可能被存两三次：`mem0_add` 存一次，自动保存换个说法再存一次，助手的确认回复又被抽出一次。本地后端现在：

- 同一轮里 `mem0_add` 存下的记忆，会作为「已有记忆」交给这一轮的抽取，即使它不在最相似的 10 条里；
- 新事实如果只是在重复上面这些记忆，或同一批里更早的事实，就不存。判断标准有两条：余弦相似度达到 `captureTurnDedupThreshold`（默认 **0.93**；`0` 表示关闭，只剩上游的 md5 去重）；或者相似度不低于 0.75，并且去掉模型写出来的具体日期（如「2026年11月25日」）和「用户计划」之类的套话之后，这条事实里的每个字词都已经出现在那条记忆里。比较的范围只限本轮：更早的记忆不管多相似，都只做 md5 去重。V3 additive 从不更新记忆，一条更正（「出差改到下下周」）就是一条和旧事实很接近的新事实；如果拿它和旧记忆比，会被当成重复丢掉，新信息就丢了。之后几轮里换个说法的重复，留给记忆巡检去合并。用 bge-m3 在 Windows 的例子上实测（「记住：我下周三要去上海出差」）：自动保存抽出的那条和显式写入的那条相似度是 0.84–0.94，因为抽取模型会把日期写成具体日期，或者把句子拆开；而同一轮里一起说出的同话题不同事实，相似度也差不多高（「用 pnpm」和「用 npm」0.89，「深色主题」和「浅色主题」0.92）。所以单看相似度的门槛定在 0.93，高于这些；低于它的改写交给字词检查。多出任何内容的事实（换了城市、换了日子、`pnpm` 变成 `npm`、「深」变成「浅」）都会留下一个对方没有的字词，照常保存。中文的字词检查带一张固定的小词表：「前往」「去往」「赶往」「动身去」都当成「去」；「目的地」「出发」算套话；括号里如果是在解释日期（含「即」，并且带日期或「当周」「下一个」这类说法），整段去掉，其他括号只去括号、保留内容。不做英文同义词，所以换了英文用词的改写（「traveling」写成「business trip」）两条都不满足，会存下来，之后由记忆巡检合并；模型自己加了一句附注的改写（实测：「……，此事在对话中特别提出并请助手记住」，0.82）也一样；
- 助手回复里确认记忆的句子（「已记住……」「Got it, I've saved…」）和描述本轮工具调用、截图的句子（「我调用了 mem0_search」「请截个图」），不送去抽取。只是提到 mem0、记忆或截图的句子会保留，所以开发 mem0 本身时的决定也能记住。Mem0 的 prompt 逐字保留，它也会从助手消息里抽事实，所以只能在输入侧过滤；用户自己的话总是原样发送。

活动记录会写明有几条事实因为近重复没存、回复里有几句没送去抽取。Platform 和自建 server 后端用它们自己的流程，不受影响（回复过滤对它们同样生效）。

**记忆之间的关联（偏离 Mem0 上游）。** Mem0 2.2.1 的抽取 prompt 会让模型标出每条新事实和哪些已有记忆相关（`linked_memory_ids`），但 Mem0 自己从不读这个回答。本地后端会保存它：只有指向本次抽取看到的已有记忆（按 prompt 里列出的序号，或按记忆 id）的关联才会保存，其余丢弃，并在活动记录里计数。关联存在 `memory_links` 表里（存储 schema 2；旧的存储文件在打开时自动升级，之后旧版插件会把它当作更新版本的文件而拒绝打开），任一条记忆删除时关联随之删除。召回和记忆巡检都会用到它们：开启 `linkedRecall`（默认开）后，召回会为互相印证的关联记忆加权，对语义接近（余弦 ≥ 0.72）的一对关联记忆给较新的那条加权（让更正排在旧事实前面），并在剩余 token 预算内拉入 1-hop 关联记忆；巡检会把同分区内有关联的记忆分到同一组审阅，并在合并记忆删除源条目之前把关联改指到合并后的新记忆。此外，某个分区新增记忆达到 `hygienePartitionThreshold` 条（默认 20，`0` 表示关闭）时，会自动触发一次只看该分区近期条目的轻量巡检，不必等到下一次全量巡检。

**更换 embedding 模型。** 存储会记住写入向量的 embedding（模型和维度）。配置了另一个模型时，召回和保存会停下并给出明确的 `EMBEDDER_MISMATCH` 配置错误，而不是把两种向量混在一起。可以换回原模型，或用 `EMBEDDER_MISMATCH` 顶部告警与「**诊断**」卡片的一键重建按钮重算向量。换模型或改维度统一在配置向导里做，「**保存并迁移**」会先重算向量（第 1 步可选的「**输出维度**」：留空用模型原生维度，填数字则作为 `dimensions` 发送）。「**维护**」页的「**重新计算向量**」按已保存的配置重算；记忆库已与配置一致时，弹窗会说明无需迁移。正式写入前会弹出摘要确认窗（原/目标模型与维度、条数、预计批次数，且明确说明不修改正文与元数据；在配置向导里，这次确认只对弹窗显示的那份设置有效，期间改过设置会重新询问），随后自动通过 SQLite `VACUUM INTO` 生成 WAL 安全快照备份 `memory.sqlite.bak-<timestamp>`（POSIX 下从创建起权限就是 0600，只保留最新 3 份）；单批遇到 `429` / `5xx` / 网络超时会自动进行有限次指数退避重试（尊重 `Retry-After` 且支持随时取消）。空存储会直接采用新模型。

![重新计算向量摘要确认弹窗](assets/screenshots/16-vector-migration.png)

在配置向导里只改 embedding 模型时，「测试」通过后点「保存并迁移 N 条记忆」直接到第 4 步：第 2、3 步沿用现有设置；第 4 步显示旧模型和新模型及各自的维度并跑自测，点第 4 步的「保存并迁移」才先备份、再保存并重算，过程有进度。点这个按钮之前什么都不保存。

![配置向导第 4 步：新旧 embedding 模型、自测通过、保存并迁移](assets/screenshots/23-embedder-confirm.png)

**抽取失败。** 回复被截断（`finish_reason=length`）时，这次保存会用加倍的输出上限（最多 65536）、低推理强度重试一次（模型不接受推理强度参数时保持原设置）。仍被截断时，本地后端会把这一轮对话拆成两半各抽取一次，总时间不超过同一个写入超时；其中一半失败时，另一半照常保存，并记一条失败。回复不是 JSON 或为空时重试一次；模型拒答不重试。抽取失败会把 `finish_reason`、输出上限和 token 数记进失败历史和「记忆活动」卡片（只有数字，不含文本）。抽取失败不计入熔断：LLM 已经回答了，暂停记忆也没用。

**错误。** SQLite 错误归到向量库，并带一个短代码：`busy`（另一个进程占用文件太久：读取会在下次调用时重来，修改则没有保存）、`readonly`、`corrupt`、`disk_full`、`cantopen`、`ioerr`，或 `schema_newer`（由更新版本的 DSH-Mem0 写入）。配置错误（没配 embedding、embedding 不匹配、schema 更新）在设置或 `oss.json` 改动之前不会重试。

**文件权限。** 在 macOS 和 Linux 上，数据库文件及其 `-wal` / `-shm` 文件权限设为 0600。在 Windows 上它们继承 `%USERPROFILE%\.dsh\mem0` 的 ACL，默认只有你的账号、SYSTEM 和 Administrators 能读；不要把这个目录放进同步盘或共享目录。

<a id="profile-settings-lost"></a>
**profile 丢了插件设置时。** 插件设置存在 DSH profile 的 `cordis.patch.yml` 里，DSH 自己会改这个文件：

- **启动失败后点了「禁用第三方插件」。** DSH 桌面版启动失败时会弹对话框，其中一个按钮是「禁用第三方插件、备份 profile patch 并重启」。点了它，**整份** `cordis.patch.yml` 会被改名成 `cordis.patch.yml.bak-<时间戳>`（在 profile 目录里），原位置换成空文件：dsh-mem0 的设置、其他插件的设置、宿主设置（语言、主题）从此都只在这个备份里。**先选「重启」**，只有 DSH 仍然起不来时才用第三方插件那个按钮。
- **在设置页保存一次**，dsh-mem0 块里当前版本不认识的键都会被删掉，包括 `pythonPath` 这类退役的键。这是预期行为。

插件的应对：

- 每次在设置页保存后，插件把关键设置复制一份到 `~/.dsh/mem0/oss.json` 的 `dsh_mem0` 段，DSH 不会碰这个文件：`backend`、`baseUrl`、`authType`、`apiKeyEnv`、`userId`、`agentId`、`collectionName`、存储路径、embedder 和抽取 LLM 的设置、`translateMemories`、`captureStrataFolds`。profile 里设了的值始终优先，副本只补 profile 丢掉的字段，所以记忆仍写到原来的库和用户。key 本身从不复制，只写凭据名。`oss.json` 里只有这一段会变，文件整体原子替换。副本写不进去时，保存照样成功，DSH 日志里留一条警告。
- 插件记下上次正常运行时设置了哪些关键配置（只记字段名，存在 `<DSH profile>/dsh-mem0/config-fingerprint.json`）。其中有字段消失、副本也没补上时，设置页和 `mem0_status` 会提示「profile 里缺少 dsh-mem0 的设置：…」。如果是你有意删掉的，删除 `config-fingerprint.json` 即可。
- profile 目录里有比上次正常运行更新的 `cordis.patch.yml.bak-*` 时，提示里会写出这个文件名，并给出「从备份恢复 dsh-mem0 设置」按钮。它只读备份里 dsh-mem0 那一条，通过 DSH 的设置 API 写回，别的条目一律不碰；备份里的 API Key 不会复制回来（需要重新填）。备份里的宿主设置和其他插件的设置要你手动复制回 `cordis.patch.yml`。「不再提示」会隐藏这个备份的提示。

<a id="migrating-from-qdrant"></a>
**从 Python sidecar（0.3.x）升级。** 旧版的 Python sidecar、Qdrant 和旧版回退路径已移除。旧设置（`pythonPath`、`mem0ConfigPath`、`historyDbPath`、`sidecarEnv`）会被忽略，只记一条 debug 日志，不报错，也不会触发「配置疑似被重写」的提示。请用[配置向导](#setup-wizard)重新配置，它的最后一步负责导入记忆：

- 从正在运行的 Qdrant **服务端**读取一个 collection（`oss.json` 或 `collectionName` 指定的那个，没有就是 `dsh_mem0`；地址取 `oss.json` 里的值，没有就用 `127.0.0.1:6333`，Windows 上常见 `127.0.0.1:15333`），而且只读你的 `userId` 的记忆。不能选别的 collection，也不列出任何 collection，以 `mem0` 开头的名字一律拒绝。`oss.json` 里的 Qdrant API key 只发给那个 Qdrant。Qdrant 只读不写：里面的数据不改、不删，**也不做备份**。
- 新旧 embedding 是同一个模型、同样维度，并且你勾选了，就直接拷贝向量；否则用新的 embedding 重新计算。时间戳统一成 UTC（原值保留在 metadata 里）；手动编辑过的记忆摘要会一起带过来。
- 先全部写进 `memory.sqlite.importing`，在一个事务里提交，校验（条数和 Qdrant 的 count 对比、抽样读回比对、固定查询的 top-5）通过后，才成为记忆文件或合并进去。`user_id` 存成别的形式（比如数字）的点会单独计数，不导入。失败时删掉临时文件并写明失败在哪一步，记忆文件不变。导入过一次后，这一步不再出现在向导里，入口留在「维护 › 本地配置和迁移」的折叠区「从旧版 Qdrant 导入」（Qdrant 没运行时会标出来）；再次导入需要你确认：之后删掉的记忆会被导回来。
- 以前用过本地后端、但 `oss.json` 里没有 Qdrant 配置（旧版可能从别处读取配置）时，向导也会提示这一步，地址用默认值。
- 导入之后插件不再连接 Qdrant。旧数据仍在 Qdrant，不再使用；确认没问题后可以自行删除，或停掉 Qdrant 服务。
- Qdrant 起不来？见 [Windows 排障](#windows-troubleshooting)。也可以跳过导入、从空库开始，旧记忆留在 Qdrant，以后还能再导入。嵌入式 Qdrant（配置里是 `path` 而不是服务端）读不了，请启动服务端或跳过。

迁移前后可以自己核对点数（只读）。macOS / Linux：

```bash
curl -s -X POST http://127.0.0.1:6333/collections/dsh_mem0/points/count -H 'content-type: application/json' -d '{"exact":true}'
```

Windows（PowerShell）：

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:15333/collections/dsh_mem0/points/count -ContentType 'application/json' -Body '{"exact":true}'
```

#### 低配机器（embedding 只能用 CPU 跑）

记忆抽取通常在云端，所以本地 embedding 模型决定了召回能不能保持快速。

- **让 embedding 模型常驻。** Ollama 默认空闲 5 分钟就卸载模型，之后第一次召回要等冷加载：i5-13500H 上 bge-m3 约 2.5 秒，内存紧张时更久。插件现在每次向 Ollama 请求 embedding 都带上 `keep_alive`（`embedderKeepAlive`，默认 `30m`；`-1` 表示永不卸载，留空则用 Ollama 的 5 分钟），并在启动时预先加载一次本地 embedding 模型，第一次召回不用再等加载。如果经常离开更久，也可以在 Ollama 服务的环境里设置 `OLLAMA_KEEP_ALIVE=-1` 或 `24h`。Windows 上把它加为用户环境变量，然后从托盘退出 Ollama 再启动。bge-m3 加载后约占 1.2 GB 内存。
- **`recallTimeoutMs`：** 默认 5000。如果模型仍可能被卸载（没设 keep-alive，或内存紧张），用 8000。召回超时只会让这一轮没有记忆。
- **`addTimeoutMs`：** 默认 120000 足够。用云端抽取模型时，我们测试中每次保存不到 10 秒。
- **embedding 模型：** 用中文写作就保持 bge-m3。较小的英文模型（`nomic-embed-text`、`all-minilm`）对中文召回很差。换模型需要重算向量（见上文）。

<a id="slow-recall"></a>
#### 召回慢：看是哪一步慢

每次自动召回都会记下每一步用了多久。设置页在 **记忆活动 → 自动召回** 下显示，`mem0_status` 里是 `last recall:` 这一行：

```text
last recall: 10 results, 7019 ms (store open 0 ms · credential 0 ms · embedding 6990 ms · search 12 ms · inject 1 ms · other 16 ms)
```

| 步骤 | 是什么 | 预期 |
|---|---|---|
| store open（打开存储） | 打开 `memory.sqlite`（只有第一次） | 0–5 ms |
| credential（凭据查询） | 在 DSH 凭据里查 embedding 的 key（本地服务没有） | 0–5 ms |
| embedding | 把问题向量化的那次请求 | 模型已加载时 10–100 ms（Ollama 走 CPU：50–300 ms）；模型被卸载过则 1.5–3 秒或更久 |
| search（SQLite 检索和打分） | SQLite 向量扫描和打分 | 5000 条时 25 ms 以内（启动后第一次最多约 100 ms） |
| rerank（精排） | 可选的 `/v1/rerank` 精排调用（仅启用且候选 > 1 时出现） | 取决于本地或云端 rerank 服务；受 `reranker.timeoutMs` 上限控制（fail-open） |
| inject（生成注入块） | 重新排序、生成召回块 | 0–2 ms |
| other（其他） | 各步之外的时间（DSH 忙、事件循环被占） | 0–20 ms |

在 M 系列 Mac 上用 oMLX 的 bge-m3、5000 条记忆实测：热召回 36 ms（embedding 18、检索 20）；模型冷启动 1.6–1.8 秒（embedding 1.5–1.7 秒）；有启动预热时首次召回 131 ms。**embedding** 慢，说明模型被卸载了或内存紧张，按上面的办法让它常驻；**search** 慢，请连同记忆条数一起反馈；**other** 大，说明是 DSH 本身在忙。

Windows 复测（PowerShell）：

```powershell
# 1. Ollama 在运行并加载了 bge-m3；expires_at 是它何时卸载（keep_alive）
Invoke-RestMethod http://127.0.0.1:11434/api/ps | Select-Object -ExpandProperty models | Format-Table name, size_vram, expires_at
# 2. 计时一次 embedding：长时间没用后的第一次就是冷加载
Measure-Command { Invoke-RestMethod http://127.0.0.1:11434/api/embed -Method Post -ContentType 'application/json' -Body '{"model":"bge-m3","input":["test"],"keep_alive":"30m"}' } | Select-Object TotalMilliseconds
# 3. 再来一次：已经是热的（CPU 上应明显低于 300 ms）
Measure-Command { Invoke-RestMethod http://127.0.0.1:11434/api/embed -Method Post -ContentType 'application/json' -Body '{"model":"bge-m3","input":["test"],"keep_alive":"30m"}' } | Select-Object TotalMilliseconds
```

然后在 DSH 里：重启 DSH，等几秒，问一个需要记忆的问题，再调用 `mem0_status`。应能看到 `embedder warm-up at start: ok in …`，以及 `last recall:` 一行里 embedding 低于 300 ms。等 5 分钟以上再问一次：有了 `keep_alive`，embedding 仍然是热的（改动之前这里又会是一次冷加载）。


### 全部配置项

| 字段 | 默认值 | 说明 |
|---|---|---|
| `backend` | `auto` | `auto` / `platform` / `server` / `oss` |
| `apiKey` | 空 | Platform 或 server 的 API Key（建议改用 DSH 凭据，见 `apiKeyEnv`） |
| `apiKeyEnv` | `MEM0_API_KEY` | API Key 在 DSH 凭据里的名字，或环境变量名 |
| `baseUrl` | Platform 为 `https://api.mem0.ai`，server 为 `http://127.0.0.1:8888` | API 地址 |
| `authType` | `apiKey`（platform 固定 token） | `apiKey` / `bearer` / `token` / `none` |
| `storePath` | `~/.dsh/mem0/memory.sqlite` | 本地后端：SQLite 文件。embedding 和 LLM 设置见[本地后端](#local-backend) |
| `userId` | `dsh-user` | 记忆归属用户。多人共用一个 Platform 项目或服务器时每人应设置自己的 ID；之后再改会看不到旧 ID 下的记忆 |
| `agentId` | `dsh` | DSH 写入时附加的 agent 标识；当前召回只按 `userId` 过滤，不按 `agentId` 隔离 |
| `autoRecall` | `true` | 自动召回 |
| `autoCapture` | `true` | 自动保存完成回合 |
| `announceToAgent` | `true` | 向模型宣告记忆能力 |
| `includeSubagents` | `false` | 是否对子代理启用自动记忆 |
| `captureMaxChars` | `450` | 自动保存时每条消息截断上限 |
| `captureFilter` | `heuristic` | `heuristic` 跳过低价值回合；`off` 保存每个完成回合 |
| `recallTopK` | `5` | 自动召回结果数 |
| `memoryBudgetTokens` | `2200` | 召回记忆块的 token 上限，128–20000。这就是实际上限（中文约 1 字 1 token，英文约 4 字符 1 token），没有更小的字符上限 |
| `profileEnabled` | `true` | 是否生成并注入精简用户画像 |
| `profileBudgetTokens` | `1375` | 画像注入的 token 预算 |
| `storeSafetyLimit` | `20000` | 记忆超过这个条数时巡检只提醒，不会因为条数多而删除。1000–1000000 |
| `hygieneEnabled` | `true` | 是否启用记忆卫生巡检 |
| `modelHygiene` | `true` | 巡检调用你当前在 DSH 配置的模型（费用记在该 provider 上，不计入 DSH 用量统计）；`false` 时只做脚本巡检 |
| `importanceWeight` | `0.2` | 巡检评出的重要度对召回排序的影响，0–1（0 表示不用） |
| `hybridSearch` | `true` | 本地后端：召回时也按原词匹配（函数名、文件名、错误码等，用 SQLite FTS5），命中的记忆排得更靠前；`false` 只用向量相似度。`mem0_status` 会展示状态（`hybrid search: ready` / `unavailable` / `disabled`）。见 [docs/hybrid-search.md](docs/hybrid-search.md) |
| `reranker` | `{ enabled: false }` | 本地后端：可选的二阶段精排（`enabled`、`provider`：`openai` / `cohere` / `vllm` / `omlx`、`baseUrl`、`model`、`apiKeyRef`、`apiKey`、`timeoutMs` 默认 `5000`），可配在 `oss.json` 或 profile 中。见[可选 Rerank 精排](#optional-reranker) |
| `linkedRecall` | `true` | 本地后端：召回时利用 `memory_links` 在 token 预算内拉入 1-hop 关联记忆，并对语义接近的关联对里较新的那条加权；`false` 表示召回时忽略关联 |
| `progressiveTools` | `false` | 额外注册实验性的 `memory_search` / `memory_ls` / `memory_tree` / `memory_read` 工具（见 [渐进式检索工具](#渐进式检索工具实验性默认关闭)） |
| `projectRecallBoost` | `1.1` | 当前项目和会话记忆的召回分数系数，1–2（本地与自建 server 后端） |
| `hygieneIntervalDays` | `7` | 巡检间隔天数，1–90 |
| `hygienePartitionThreshold` | `20` | 某个分区新增记忆累计达到该条数时触发一次只看该分区近期条目的轻量巡检，0–500（`0` 表示关闭；仍受首次手动确认前只预览的保护） |
| `translateMemories` | `false` | 用 DSH 默认模型在设置页翻译记忆（会把记忆原文发给该模型） |
| `captureStrataFolds` | `false` | 额外保存 dsh-strata 的一级折叠摘要（需要开启 `autoCapture` 并安装 dsh-strata）。是已保存回合的第二份、更干净的副本，见 [dsh-strata](#dsh-strata) |
| `captureSlateMilestones` | `true` | 把在 dsh-slate 看板上存入的里程碑原样存进对应项目（需要本地后端并开启按项目分区），见 [dsh-slate](#dsh-slate) |
| `slateSupersedeGlobal` | `false` | Slate 替换决策或规则时，也按 Slate 的精确 id 把它写进全局记忆和服务器后端的那条标为过期（Platform 跳过）；开关在 设置 → 召回和保存，见 [dsh-slate](#dsh-slate) |
| `timeoutMs` | `30000` | 所有后端（Platform、server、OSS）每次请求的超时：工具、列表、巡检。写入和自动召回用下面两个设置 |
| `recallTimeoutMs` | `5000` | 自动召回的超时，100–60000；超时后本轮不带召回记忆继续 |
| `addTimeoutMs` | `120000` | 保存记忆（自动保存和 `mem0_add`）的超时，写入时可能调用 LLM 抽取事实，1000–600000 |
| `captureTurnDedupThreshold` | `0.93` | 本地后端：自动保存抽出的事实与同一轮 `mem0_add` 存下的记忆、或同一次保存里的其他事实，余弦相似度达到这个值就不存；字词都已包含在这类记忆里、相似度不低于 0.75 的也不存；更早的记忆只做 md5 去重；`0` 表示关闭，否则 0.5–1。见[近重复检查](#near-duplicate-check) |
| `embedderKeepAlive` | `30m` | 本地后端用 Ollama 时：每次 embedding 请求带上的 `keep_alive`（`30m`、`2h`、`300` 秒、`-1` 表示一直保留）；留空则用 Ollama 默认的 5 分钟 |
| `enabled` | `true` | 总开关 |

在设置页或 profile 配置里保存的修改会自动生效：loader 提交新配置时（`loader/volatile-update`）插件会自己重启，不需要手动重新加载插件或重启 DSH。`backend: auto` 下，在 DSH 凭据里存入或删除 Key 也会让插件重启。

<a id="windows-troubleshooting"></a>
## Windows 排障

Windows 上本地后端的故障大多来自三类原因：端口落在 Windows 保留段里、模型服务没在运行、插件配置被 DSH 重写。按这个顺序查：端口、进程、配置。

**保留端口。** 装了 Hyper-V、WSL2 或 Docker Desktop 的机器，Windows（WinNAT）每次开机会划出一些 TCP 保留端口段，位置每次不同。服务的端口落在保留段里就无法监听：进程在跑，端口却没响应，它自己的日志里会有 `os error 10013` 或「以一种访问权限不允许的方式做了一个访问套接字的尝试」。插件这时会报例如「Embedder Ollama unreachable at 127.0.0.1:11434 (connection refused)」并附上这条提示。

```powershell
netsh int ipv4 show excludedportrange protocol=tcp   # 保留端口段
netsh int ipv4 show dynamicport tcp                  # 动态端口范围（默认起点 49152）
```

如果动态端口段起点很低（比如 1024），保留段可能落到任何常用端口上（11434、8000、8080）。把 embedding 服务放到 15000 以上、不在任何保留段里的端口，例如 Ollama 用 15434：设置用户环境变量 `OLLAMA_HOST=127.0.0.1:15434`（从托盘退出 Ollama 再启动；在改动之前启动的程序，包括 DSH，要重启后才能拿到新值），并在 `oss.json` 里写 `"embedderBaseUrl": "http://127.0.0.1:15434"`。

可选，需要管理员终端：把动态端口范围改回 Windows 默认值，让保留段落在 49152 以上。这会短暂停止 Windows NAT，Hyper-V/WSL2/Docker 在它重新启动前没有网络；改过范围的那个工具以后也可能再改回去：

```powershell
net stop winnat
netsh int ipv4 set dynamicport tcp start=49152 num=16384
net start winnat
```

**服务。** 进程在跑不等于服务可用，检查端口：

```powershell
Invoke-RestMethod http://127.0.0.1:15434/api/tags   # Ollama
```

**数据库文件。** `readonly` 或 `cantopen` 表示插件写不了 `%USERPROFILE%\.dsh\mem0\memory.sqlite`：检查目录是否存在、是否属于你，并且不在 OneDrive 等同步目录里。`busy` 表示另一个 DSH 进程占用文件超过 5 秒：读取会在下次调用时重来，修改则没有保存。清理旧密码或恢复备份期间，写入会先等着：自动保存等到结束，工具和设置页最多等 60 秒。

**安装或更新插件后**，检查一次记忆：

1. 看输入框下方的记忆状态：没有红色的「记忆失败」。
2. 让 agent 运行 `mem0_status`：`status: ready`、`store: ok (sqlite)`、`embedder: ok`，并且没有 `warning: dsh-mem0 settings are missing from the profile`。
3. DSH 启动失败时，对话框里先选「重启」，不要先选「禁用第三方插件」。如果已经点过，原来的文件在 profile 目录下的 `cordis.patch.yml.bak-<时间戳>`：在插件设置页用「从备份恢复 dsh-mem0 设置」，宿主和其他插件的条目手动复制回去（见 [profile 丢了插件设置时](#profile-settings-lost)）。

## 工具

| 工具 | 用途 |
|---|---|
| `mem0_search` | 语义搜索，返回 `[mem0:<id>]` 和相关度 |
| `mem0_add` | 原样存储一条持久事实（`infer:false`） |
| `mem0_get` | 按 id 读取，或按配置用户列出；会校验归属。开启项目分区时与 `mem0_search` 一致，只读全局、本项目和本会话；`scope: "all"` 可读其他项目（只读） |
| `mem0_update` | 按 id 更新文本；会校验归属；只能改全局、本项目和本会话的记忆 |
| `mem0_delete` | 按 id 删除单条；不提供批量删除/reset；只能删全局、本项目和本会话的记忆 |
| `mem0_pin` | 置顶或取消置顶一条记忆（本地与自建 server 后端）；巡检不会删除或合并置顶的记忆 |
| `mem0_status` | 检查后端连接和存储状态 |
| `mem0_apply_setup` | 供 AI 安装/搭建会话写入 Mem0 配置：支持 `kind: "embedder"`（本地 embedding 服务）与 `kind: "server"`（自建 Mem0 REST Server）。必须携带发起会话时生成的一次性 `setupToken`（30 分钟有效、仅可使用一次；无有效令牌时对模型不可见）。写入前先跑向导自测（`embedder`）或只测不存的 Server 探测（`server`）；`server` 遇到需要 key 时不保存而暂存非敏感地址供用户回设置页补填；**拒绝接受任何 API key / 密钥 / JWT 字段**（key 请用户到 Mem0 设置页填写） |
| `mem0_test_embedder` | 供 AI 配置会话测试嵌入接口（`action: "test"` 或 `"list"`）：只收地址、模型和凭据名，不收 key；key 按凭据名读取，只发给已保存服务的同源地址或回环地址。返回维度，或失败类别和建议。什么都不保存；需要一个有效的一次性 `setupToken`（不会用掉） |
| `mem0_profile_get` | 读取可编辑的记忆摘要 |
| `mem0_profile_update` | 替换记忆摘要文本；空字符串表示清空 |
| `mem0_profile_reset` | 按已存事实重建记忆摘要 |

### 渐进式检索工具（实验性，默认关闭）

多给 agent 四个只读工具，让它一步一步看记忆：先拿一份短列表，再只读它挑中的几条全文。**不打开就不会注册**，默认不占 token，上面的 `mem0_*` 工具完全不变。在设置页「设置 → 召回和保存」里打开「渐进式检索」，从下一轮开始生效。它和 profile 的 `cordis.patch.yml` 里的 `progressiveTools` 是同一个值；手动改这个文件后要重启 DSH：

```yaml
- id: dsh-mem0
  config:
    progressiveTools: true
```

| 工具 | 用途 |
|---|---|
| `memory_search` | 搜索；每条命中一行（L0）：引用、日期、标记（`pin`、`i<重要度>`）、摘要 |
| `memory_ls` | 列出一个目录（`memory://global`、`memory://projects/<projectId>`、`memory://sessions/<sessionId>`），置顶和重要的在前；不带 `uri` 时列出可见的目录 |
| `memory_tree` | 可见目录、条数，以及每个目录按规则挑出的几条要点（先置顶，再重要度，再最新；不用模型） |
| `memory_read` | 按引用读全文（L2），一次最多 10 条，带日期和标记 |

![设置 → 召回和保存：「渐进式检索」开关和 Slate 标记过期开关，默认都关闭](assets/screenshots/22-progressive-switch.png)

形如 `memory://projects/<projectId>/<id>` 的引用是按记忆的分区和 id 拼出来的逻辑地址，不是文件路径，也不会另外存。读到的范围和自动召回、`mem0_search`（默认范围）一样：全局、当前会话所在项目、当前会话本身。别的项目的记忆不会被列出、搜到或读到，引用别的项目的记忆只会得到「没找到」。有无这些工具的合成数据对照测试在 `scripts/bench-progressive/`（不进 npm 包）。

## 测试

```bash
pnpm install --ignore-scripts
npm run check              # 对所有 .js/.mjs/.cjs 文件做 node --check
npm test                   # Node >= 24.9；需要本地端口的测试在不允许监听的环境里会跳过并说明原因
node scripts/smoke-store.mjs   # SQLite 存储端到端（临时目录；CI 在 Windows、macOS、Linux 上都跑）

# 手动：原生后端对接真实的 embedding 和 LLM 接口，使用临时 HOME
# （不碰你的 ~/.dsh）；需要的环境变量见脚本开头。
node scripts/smoke-native.mjs

# 手动：用真实的对话模型和 embedding，对约 28 条测试记忆（近似重复、矛盾、
# 一条置顶、中文、一个假密钥）跑一次模型巡检，使用临时 HOME；输出调用次数、token 和动作。
node scripts/smoke-hygiene.mjs

# mem0ai 是否发布了 prompt、辅助函数或 add/search 流程与 scripts/mem0-upstream.json
# 中参考版本不同的新版本？（需要 python3；每周的工作流对 prompt/辅助函数开 PR，对流程开 issue）
npm run upstream

# 从 mem0ai wheel 重新生成上游层（只用 ast，不运行任何代码）：
# lib/mem0-upstream.generated.js、scripts/mem0-upstream.json 和测试 fixture
python3 -I scripts/mem0-codegen.py mem0ai-X.Y.Z-py3-none-any.whl
python3 -I scripts/mem0-extraction-fixture.py mem0ai-X.Y.Z-py3-none-any.whl
```

## 隐私与数据

**哪些数据会离开本机**

| 后端 / 功能 | 发送内容 | 发往 |
|---|---|---|
| Platform | 捕获的对话文本（用户和助手消息，已脱敏并截断；开启 `captureStrataFolds` 时还有脱敏后的 dsh-strata 折叠摘要，元数据带 `via`、`fold`、`tier`）、召回查询、`userId`/`agentId`、元数据 `source`、`channel`、`session_id` | `https://api.mem0.ai`（或你的 `baseUrl`） |
| Server | 同上 | 你自建的 Mem0 服务器 |
| 本地（OSS） | 对话文本和召回查询发给抽取 LLM；记忆文本和查询发给 embedding（开启 `reranker.enabled` 时，查询和粗排候选文本发给 reranker） | `oss.json` 里配置的接口；如果它们是云端 API（如 DeepSeek、OpenAI、Cohere），文本会发到那里。除此之外不离开本机 |
| 记忆翻译（`translateMemories`，默认关闭） | 设置页上显示的记忆原文，打开记忆库时最多是整个列表 | DSH 当前默认模型，可能是云端模型 |

不会发送工作目录。`backend: auto` 下，继承来的 `MEM0_API_KEY` 只在本机没有本地配置时才会选择 Platform；可在 `mem0_status` 或设置页查看「后端选择依据」。

**哪些数据保存在本地**

- `<DSH profile>/dsh-mem0/maintenance.json`（权限 0600）：记忆摘要文本和巡检报告。报告只保留记忆 id、数量和原因，不保留被删记忆的文本。
- `<DSH profile>/dsh-mem0/session-titles.json`（权限 0600）：有会话记忆的那些会话的标题，会话找不到之后记忆库仍能显示它的名字。最多保留 2000 个，可直接删除该文件。
- `<DSH profile>/dsh-mem0/failures.json`（权限 0600）：最近 20 次记忆失败（时间、类型、后端、原因、出错组件、耗时、简短消息）。消息在保存前脱敏并截短，不含 API key、token、记忆正文和用户主目录路径。可在「**最近失败**」卡片中单条删除或带轻确认一键清空（`POST /dsh-mem0/gui/failures`），也可直接删除该文件；切换存储后端时，旧后端遗留的未恢复失败会自动标为「**已切换后端**」并视觉降噪。
- `<DSH profile>/dsh-mem0/translation-cache.json`（权限 0600，仅在开启翻译时产生）：记忆原文和译文明文。通过 `mem0_delete` 或巡检删除记忆时会同步删除对应条目；在别处删除的记忆会留到缓存淘汰为止（最多 2000 条）。删除该文件即可清空。
- 本地后端：`~/.dsh/mem0/memory.sqlite`（macOS/Linux 上权限 0600），存记忆、向量，以及每个对话范围最近 10 条消息（Mem0 用它们作为下一次抽取的上下文）。不写 `~/.mem0`，不发送遥测。

**其他说明**

- Platform/server 模式的记忆由对应服务保存；请阅读服务方的隐私和保留策略。
- 本地模式的记忆保存在 SQLite 文件里；你配置的 embedding 和 LLM 能看到它们处理的文本。
- `autoCapture` 默认开启；如果不希望自动保存，请显式设为 `false`。默认的 `captureFilter: heuristic` 只跳过明显的低价值回合；写入前仍会做常见密钥脱敏（`sk-`、`tvly-`、`AIza…` 等 API Key、JWT、`Bearer` 令牌、URL 里的密码、`password=` / `密码：` 写法、私钥），但正则表达式不能替代完整的 secret 管理。
- 周巡检会删除本插件写入的完全重复项，并在模型提出、且校验通过时合并或删除过时的记忆（不碰置顶的记忆），且只在你确认过一次手动巡检之后才会自动删除。模型巡检会把脱敏后的记忆正文发给你当前在 DSH 配置的模型，费用记在该 provider 上；想让记忆正文不出本机，可以关掉「模型巡检」。巡检合并或删除的记忆会在「巡检最近删掉的记忆」中保留 30 天供随时「恢复」（恢复后的记忆不会再被后续巡检删掉）；如果希望完全手动控制，可设 `hygieneEnabled: false`，此时仍会在画像缺失时构建画像，但不会自动删除记忆。
- 本地后端不开端口、不起进程；embedding 和 LLM 的密钥每次请求时按名字从 DSH 凭据读取；`mem0_status` 不返回 API key。

## 上架相关

- 包名：`dsh-mem0`，`private: false`，已带 `dsh.bundle` 与 `dsh-plugin` 关键词。
- 市场收录需要公开 GitHub 仓库、`dsh-plugin` topic、仓库创建满 1 天，并在 `awesome-dsh-plugin` 提交一个 `data/plugins/<owner>__<repo>.yml`，分类选 `memory`。
- 仓库已绑定 `repository` / `homepage`：`https://github.com/light-cheng/DSH-Mem0`。仓库根目录的 `screenshots.json` 提供 8 张市场截图，另有 `assets/screenshots/`（中文）和 `assets/screenshots/en/`（英文）两套界面图。市场直接读取本仓库的 `screenshots.json`；提交到 awesome-dsh-plugin 的只有插件 YAML。
- 插件自带可视化配置页（`dsh.client` + `plugins.bundle.config`），上架不要求 GUI，但本插件已提供，便于用户安装后直接配置三种后端并测试连接。
- 本地模式需要一个 embedding 模型和一个抽取 LLM 接口，README 已明确声明，不应描述成“零依赖”插件。

## 发布说明

发布说明为双语，英文在前：[RELEASE.md](RELEASE.md)。

在 GitHub 上新建 release 就会自动发到 npm：tag 写成 `vX.Y.Z`，和 `package.json` 的 `version` 一致。勾选 **pre-release** 时发布到 `next` 标签。详见 [RELEASE.md](RELEASE.md) 的「如何发布」。

## License

MIT。
