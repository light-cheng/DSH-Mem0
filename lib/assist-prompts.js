/**
 * Prompts for the settings page's "Let DSH do it" sessions: the page opens a
 * new DSH session in the workspace the user picks and sends one of these at
 * once (client.js runAssistSession). Each kind has a Chinese and an English
 * text; the page's language picks one.
 *
 * `local-embedder` ("Let DSH install it", local model page of the setup
 * wizard): set up Ollama, oMLX or LM Studio and an embedding model. The
 * session asks what to install, sums up a plan, then either runs it to the
 * end or asks before each step. It never touches DSH's settings files,
 * credentials or memories directly; once the service answers, it calls
 * `mem0_apply_setup` with the one-time `setupToken` embedded in the prompt
 * (30-minute TTL, single-use, not a secret).
 *
 * `switch-embedder` ("Let DSH switch the embedding model", shown when the
 * wizard already found a service): change the model or the address of the
 * embedder on a service that is already there. Nothing is installed or
 * stopped; `mem0_apply_setup` writes only the embedder, and when the store
 * holds vectors of another model it keeps the tested setup for the user's
 * confirmation on the settings page instead of saving.
 *
 * `cloud-embedder` ("Let DSH set it up / find out why", cloud API page):
 * four fixed questions, a test with `mem0_test_embedder`, then a draft
 * through `mem0_apply_setup` that the settings page tests and saves (with
 * the migration). Its endpoint notes are describeEndpointsForPrompt's text
 * (lib/embed-endpoints.js), the table the page reads too.
 *
 * The texts carry no key, user name, path or memory. A new kind adds an
 * entry to ASSIST_KINDS; nothing else here changes.
 */
import { EMBED_ENDPOINTS, describeEndpointsForPrompt } from './embed-endpoints.js'
import { redactSecrets } from './redact.js'
import { DEFAULT_EMBEDDER_KEY_REF } from './setup-wizard.js'

export const SETUP_TOKEN_PLACEHOLDER = '{{SETUP_TOKEN}}'
export const HOME_HINT_PLACEHOLDER = '{{HOME_HINT}}'
export const CURRENT_EMBEDDER_PLACEHOLDER = '{{CURRENT_EMBEDDER}}'
export const ENDPOINTS_PLACEHOLDER = '{{ENDPOINTS}}'
export const CONTEXT_PLACEHOLDER = '{{CONTEXT}}'
export const KEY_REF_PLACEHOLDER = '{{KEY_REF}}'
export const ROUND1_PLACEHOLDER = '{{ROUND1}}'
export const OPENING_PLACEHOLDER = '{{OPENING}}'

const LOCAL_EMBEDDER_ZH = `请帮我在这台电脑上准备一个本地 embedding 服务，给 DSH-Mem0 的本地记忆用。全程规则：
- 每次提问，都用 ask_user_question 工具（DSH 的选择框）给出选项，推荐项放第一个，标「（推荐）」，最后一项是「我不太懂，先解释一下」。如果没有这个工具，就用文字列出编号选项，请我回复编号，「我不太懂，先解释一下」也是其中一个编号。
- 我选了「我不太懂，先解释一下」，就先停下来，用白话解释这些选项的区别，再用同样的选项重新问我，推荐项仍然排第一。
- 我没选之前，不要安装或下载任何东西。
- 不需要任何 API key。不要直接读取或修改 DSH 的设置文件（如 oss.json、cordis.patch.yml）、凭据和记忆数据，也不要读取或打印 oMLX、LM Studio 的 key；写 Mem0 配置只能走第 10 步的 \`mem0_apply_setup\` 工具。
- DSH 自己对命令的权限确认不归这份说明管：照常等我在 DSH 里批准，不要想办法绕过。下面说的「全部做完」只是你不再追加提问，DSH 的权限确认照旧。

1. 确认操作系统和芯片：Windows、macOS 还是 Linux；Mac 是 Apple Silicon 还是 Intel。
2. 检查已经装了哪些本地服务（只看，不改）：
   - Ollama：\`ollama --version\` 能不能运行，http://127.0.0.1:11434/api/tags（以及 15434 端口）能不能访问。
   - oMLX（只在 Apple Silicon 的 Mac 上）：应用或 \`omlx\` 命令在不在，http://127.0.0.1:8000/v1/models 能不能访问。
   - LM Studio：应用或 \`lms\` 命令在不在，http://127.0.0.1:1234/v1/models 能不能访问。
3. 问我装哪个服务，只列这台电脑能装的：
   - 「Ollama（推荐）」：三种系统都能装，命令行最简单。
   - 「oMLX」：只在 Apple Silicon 的 Mac 上列出。
   - 「LM Studio」：带图形界面。
   - 「我不太懂，先解释一下」。
   已经装了的服务，在选项里写「已安装，只需下载模型或启动」。
4. 问我下载哪个 embedding 模型，每项写明大小和适用场景：
   - 「bge-m3（推荐）」：约 1.2 GB，中英文效果都好。
   - 「qwen3-embedding:0.6b」：约 0.6 GB，多语言，体积小。
   - 「nomic-embed-text」：约 0.3 GB，主要用于英文，最小。
   - 「mxbai-embed-large」：约 0.7 GB，英文。
   - 「我不太懂，先解释一下」。
   如果服务里已经有 embedding 模型，把它也列成一项，写「已下载，直接用」。大小以下载前实际查到的为准。
5. 把我的选择汇总成一个计划，写明每一步做什么、大概多大，例如「我将：装 Ollama → 下载 bge-m3（约 1.2 GB）→ 确认服务能用 → 写好 Mem0 配置」，再问我一次：
   - 「全部做完（推荐）」：按计划一路做到底，中间不再问我。
   - 「每一步都问我」：每次安装或下载之前，先说明要做什么、大概多大，等我同意。
   - 「我不太懂，先解释一下」。
   就算选了「全部做完」，遇到下面这些情况也要停下来问我：要重启电脑；要管理员权限（比如 sudo、Windows 的管理员确认）；计划之外的情况，比如下载失败、端口被占用、找不到对应的模型名、要装计划里没有的东西。
6. 按计划装服务：
   - Ollama：Windows 用 winget（\`winget install --id Ollama.Ollama -e\`），macOS 有 Homebrew 就用 brew，没有就让我从 https://ollama.com/download 下载；Linux 按官网说明。装完确认服务在运行。
   - oMLX：先看本机有没有 oMLX 应用或命令；没有的话，不要凭记忆猜安装命令，先在本机检查能用的方式（比如 brew 里有没有），说明你查到的来源，再问我。
   - LM Studio：先用 \`winget search "LM Studio"\` 或 \`brew info --cask lm-studio\` 查到准确的包名，和计划里说的一致才装；装完用 \`lms server start\` 或在 LM Studio 的 Developer 页启动服务。
7. 服务装好或确认能用后，下载我选的模型。模型名按服务写：Ollama 用上面的名字（如 \`ollama pull bge-m3\`）。oMLX 和 LM Studio 的模型名不一样，不要猜：oMLX 看它的模型列表或模型下载页，LM Studio 用 \`lms ls\`、\`lms get\` 的搜索结果；只找到一个对应的就照计划下载，找到好几个或者找不到，把名字给我看，我选了再下载。
8. 确认端口能访问，返回的模型列表里有我选的模型：Ollama 是 11434，oMLX 是 8000，LM Studio 是 1234。如果 oMLX 或 LM Studio 返回 401 或 403，说明开了 API key 验证：不要去读 key，直接告诉我回 Mem0 设置页处理（oMLX 那里有「从 oMLX 读取 key」）。
9. Windows 上端口不通时，运行 \`netsh interface ipv4 show excludedportrange protocol=tcp\`，看端口是否落在保留范围里。如果在，告诉我怎么改用范围外的端口（Ollama 可以用 15434，Mem0 也会探测它；其他端口要我在设置页手动填地址）。不要改系统的保留端口设置。
10. 服务和模型确认能用后，调用 \`mem0_apply_setup\` 工具把配置写进 Mem0（工具会先跑自测，通过才会保存）：
   - 参数：\`kind: "embedder"\`、\`provider\`（Ollama 填 \`"ollama"\`，oMLX 或 LM Studio 填 \`"openai"\`）、\`baseUrl\`（服务地址；oMLX、LM Studio 带 \`/v1\`，Ollama 不带）、\`model\`（刚装好的模型名）、\`setupToken: "${SETUP_TOKEN_PLACEHOLDER}"\`（本次安装专用的一次性令牌，30 分钟内有效、只能用一次，不是密钥）。不要传任何 key 或凭据字段。
   - 调用成功：告诉我已经配好且自测通过了（写出服务名、地址和模型名），并提醒我可以回到 Mem0 设置页确认。
   - 调用失败：把工具返回的白话原因转述给我，不要自己改 \`oss.json\` 或读取任何 key，并告诉我回到 Mem0 设置页处理。`

const LOCAL_EMBEDDER_EN = `Please set up a local embedding service on this computer for DSH-Mem0's local memory. Rules for the whole session:
- Every time you ask me something, use the ask_user_question tool (DSH's choice box). Put the recommended option first and mark it "(Recommended)"; make the last option "I'm not sure, explain first". If that tool is not available, list numbered options in text and ask me to reply with a number; "I'm not sure, explain first" is one of the numbers.
- If I pick "I'm not sure, explain first", stop and explain in plain words how the options differ, then ask the same question again with the recommended option still first.
- Do not install or download anything until I have chosen.
- No API key is needed. Do not directly read or edit DSH's settings files (such as oss.json or cordis.patch.yml), credentials or memory data, and do not read or print the keys of oMLX or LM Studio; only write Mem0 configuration through the \`mem0_apply_setup\` tool in step 10.
- DSH's own approval of commands is not up to these instructions: wait for my approval in DSH as usual and never try to get around it. "Do it all" below only means you stop asking me further questions; DSH's approvals stay as they are.

1. Check the operating system and chip: Windows, macOS or Linux; on a Mac, Apple Silicon or Intel.
2. Check which local services are already installed (look only, change nothing):
   - Ollama: does \`ollama --version\` run, does http://127.0.0.1:11434/api/tags (and port 15434) answer.
   - oMLX (Apple Silicon Macs only): is the app or the \`omlx\` command there, does http://127.0.0.1:8000/v1/models answer.
   - LM Studio: is the app or the \`lms\` command there, does http://127.0.0.1:1234/v1/models answer.
3. Ask me which service to install, listing only those this computer can run:
   - "Ollama (Recommended)": runs on all three systems, simplest from the command line.
   - "oMLX": listed only on an Apple Silicon Mac.
   - "LM Studio": has a graphical app.
   - "I'm not sure, explain first".
   For a service that is already installed, say "Installed, only needs a model or a start" in its option.
4. Ask me which embedding model to download, with size and use for each:
   - "bge-m3 (Recommended)": about 1.2 GB, good for both Chinese and English.
   - "qwen3-embedding:0.6b": about 0.6 GB, multilingual, small.
   - "nomic-embed-text": about 0.3 GB, mainly English, smallest.
   - "mxbai-embed-large": about 0.7 GB, English.
   - "I'm not sure, explain first".
   If the service already has an embedding model, list it too as "Already downloaded, use it". Go by the size you find right before downloading.
5. Sum up my choices as a plan, saying what each step does and roughly how big it is, for example "I will: install Ollama → download bge-m3 (about 1.2 GB) → check that the service answers → set up Mem0". Then ask me once more:
   - "Do it all (Recommended)": follow the plan to the end without asking me again.
   - "Ask me at each step": before each install or download, tell me what it does and roughly how big it is, and wait for my approval.
   - "I'm not sure, explain first".
   Even with "Do it all", stop and ask me when: the computer has to restart; administrator rights are needed (sudo, a Windows administrator prompt); anything the plan did not foresee happens, such as a failed download, a port in use, no matching model name, or something to install that is not in the plan.
6. Install the service as planned:
   - Ollama: winget on Windows (\`winget install --id Ollama.Ollama -e\`); Homebrew on macOS if it is there, else ask me to download it from https://ollama.com/download; the official instructions on Linux. Then make sure the service is running.
   - oMLX: first look for the oMLX app or command. If it is not there, do not guess an install command from memory: check what this machine offers (for example whether Homebrew has it), tell me your source, and ask me.
   - LM Studio: find the exact package with \`winget search "LM Studio"\` or \`brew info --cask lm-studio\` and install it only if it matches the plan; start the server with \`lms server start\` or on LM Studio's Developer page.
7. Once the service runs, download the model I chose. Model names depend on the service. For Ollama use the names above (e.g. \`ollama pull bge-m3\`). oMLX and LM Studio name models differently, so do not guess: for oMLX look at its model list or model download page, for LM Studio at what \`lms ls\` and \`lms get\` find. If exactly one name matches, download it as planned; if several match or none does, show me the names and download only after I choose.
8. Check that the port answers and lists the model I chose: 11434 for Ollama, 8000 for oMLX, 1234 for LM Studio. If oMLX or LM Studio answers 401 or 403, API key verification is on: do not read the key; tell me right away to handle it on the Mem0 settings page (oMLX has "Read the key from oMLX" there).
9. On Windows, if the port does not answer, run \`netsh interface ipv4 show excludedportrange protocol=tcp\` and check whether the port lies in a reserved range. If it does, tell me how to move to a port outside the ranges (Ollama can use 15434, which Mem0 also detects; any other port I have to type on the settings page). Do not change the system's reserved ranges.
10. Once the service and model answer, call the \`mem0_apply_setup\` tool to write the Mem0 configuration (it runs a self-test first and only saves if it passes):
   - Arguments: \`kind: "embedder"\`, \`provider\` (\`"ollama"\` for Ollama, \`"openai"\` for oMLX or LM Studio), \`baseUrl\` (the service address; include \`/v1\` for oMLX / LM Studio, omit \`/v1\` for Ollama), \`model\` (the installed model name), and \`setupToken: "${SETUP_TOKEN_PLACEHOLDER}"\` (one-time token for this install session, valid for 30 minutes, single-use, not a secret). Do not pass any API key or credential field.
   - If it succeeds: tell me Mem0 is configured and the self-test passed (naming the service, address and model), and let me know I can return to the Mem0 settings page to check.
   - If it fails: pass on the plain-language reason from the tool, do not edit \`oss.json\` yourself or read any key, and tell me to handle it on the Mem0 settings page.`

const SELF_HOSTED_SERVER_ZH = `请帮我在这台电脑上搭一个 Mem0 自建 Server（官方 Docker Compose 版），给 DSH-Mem0 用。全程规则：
- 每次提问，都用 ask_user_question 工具（DSH 的选择框）给出选项，推荐项放第一个，标「（推荐）」，最后一项是「我不太懂，先解释一下」。如果没有这个工具，就用文字列出编号选项，请我回复编号，「我不太懂，先解释一下」也是其中一个编号。
- 我选了「我不太懂，先解释一下」，就先停下来，用白话解释这些选项的区别，再用同样的选项重新问我，推荐项仍然排第一。
- 我没选之前，不要安装或下载任何东西。每条命令执行前，先用一句话说明它做什么。
- 关于 key：LLM key（例如 OPENAI_API_KEY）由我自己填进 server 的 .env 文件；Mem0 Server 的 API Key 由我自己在 Mem0 控制台创建，填进 DSH 的 Mem0 设置页。这两种 key 你都不要读、不要写、不要打印，也不要用 cat、type、Get-Content 这类命令显示 .env 的内容。不要读取或修改 DSH 的设置、凭据和记忆数据。

1. 确认操作系统和芯片：Windows、macOS 还是 Linux；Mac 是 Apple Silicon 还是 Intel；Windows 的版本号。
2. 检查已经有什么（只看，不改）：
   - \`docker version\`、\`docker compose version\` 能不能运行，Docker 引擎有没有在跑；
   - Windows 上看 \`wsl --version\`（Docker Desktop 要 WSL 2.1.5 或更新）；
   - \`git --version\`；
   - http://localhost:8888/openapi.json 能不能访问（是不是已经有 Mem0 Server 在跑），8888 和 3000 端口有没有被别的程序占用。
3. 问我必要的问题，只问这台电脑真的需要的：
   - 还没有 Docker 时，用哪种方式装：
     - Windows：「用 winget 装 Docker Desktop（推荐）」「从官网下载安装包」；
     - macOS：有 Homebrew 时「用 Homebrew 装 Docker Desktop（推荐）」，没有就推荐「从官网下载安装包」；
     - Linux：「用官方安装脚本 get.docker.com（推荐）」「按官网文档从软件源装」。
   - 没有 git 时，用 winget 或 Homebrew 装 git，还是从 GitHub 下载压缩包。
   - Mem0 的代码放在哪：「${HOME_HINT_PLACEHOLDER}（推荐）」「我自己指定」。
4. 把要做的事汇总成一个计划，再确认一次。计划里写清：要装什么、要下载什么（大概多大）、放在哪、会占用的端口（API 8888、控制台 3000、数据库 8432），以及哪几步要我自己做（填 LLM key、在控制台创建 API Key）。用选择框问我：「全部做完（推荐）」「每一步都问我」「我不太懂，先解释一下」。
   - 我选「全部做完」：后面照计划一路做到底，不用每步再问。但遇到这几种情况仍然要停下来问我：要重启电脑（例如装或更新 WSL2）、要管理员权限或 sudo、出了计划之外的情况（报错、端口被占用、要多装别的东西）。
   - 我选「每一步都问我」：每条安装或下载命令执行前都先问我。
   - DSH 自己弹出的命令权限确认，照常由我处理，你不要想办法绕过。
5. 装 Docker（已经能用就跳过）：
   - Windows：先看 WSL。版本低于 2.1.5 或没有 WSL，就要在管理员终端运行 \`wsl --update\`（从没装过用 \`wsl --install\`），可能要重启电脑。先告诉我这一步要管理员权限、可能要重启，等我同意。然后运行 \`winget install -e --id Docker.DockerDesktop\`，装完打开 Docker Desktop，等它显示引擎在运行。
   - macOS：\`brew install --cask docker-desktop\`，或者请我从 https://docs.docker.com/desktop/setup/install/mac-install/ 下载安装；装完打开 Docker Desktop。
   - Linux：\`curl -fsSL https://get.docker.com -o get-docker.sh\`，再 \`sudo sh get-docker.sh\`（要 sudo，先问我）。
   - 最后用 \`docker version\` 确认 Client 和 Server 两段都有输出。
6. 下载 Mem0 并准备配置：
   - \`git clone --depth 1 https://github.com/mem0ai/mem0.git mem0-server\`，进入 \`mem0-server/server\`；
   - 把 \`.env.example\` 复制成 \`.env\`；
   - \`POSTGRES_PASSWORD\` 和 \`JWT_SECRET\` 两行必须有值，否则服务起不来。用一条命令生成随机值，直接写进 \`.env\` 的这两行，绝不要把值打印出来；同时在 \`.env\` 中明确写入 \`MEM0_TELEMETRY=false\` 关闭官方遥测。
   - 告诉我：用文本编辑器打开 \`mem0-server/server/.env\`，在第 1 行 \`OPENAI_API_KEY=\` 后面填我的 OpenAI key（用 Anthropic 或 Google 的话，填 \`ANTHROPIC_API_KEY\` 或 \`GOOGLE_API_KEY\` 那一行，并删掉行首的 #），保存后告诉你。我说填好了再继续。
7. 启动：在 \`mem0-server/server\` 里运行 \`docker compose up -d --build\`。第一次要下载和构建镜像，可能要几分钟、占几 GB。macOS、Linux 上也可以用 \`make up\`；Windows 上一般没有 make。
   - 用 http://localhost:8888/openapi.json 确认 API 起来了（返回的标题是「Mem0 REST APIs」），并确认 http://localhost:3000 能打开控制台。
   - 起不来时，用 \`docker compose ps\` 和 \`docker compose logs mem0 --tail 50\` 找原因，用白话告诉我。日志里如果出现 key，不要转述。
   - 改了 .env 以后，用 \`docker compose up -d --force-recreate mem0\` 让它重新读取（\`docker compose restart\` 不会重新读 .env）。
8. 请我打开 http://localhost:3000，按页面上的向导创建管理员账号和第一个 API Key，然后把 API Key 粘贴到 DSH 的「Mem0 设置 → 存储后端 → 自建 Server → 连上它」的 API Key 框里，不要发给你。禁止使用 \`make bootstrap\`（它会把 API Key 打印在终端里），也不要设置 \`AUTH_DISABLED=true\`。
9. 写好 Mem0 配置：调用 Mem0 的工具 \`mem0_apply_setup\`，参数是 \`kind: "server"\`、\`baseUrl: "http://127.0.0.1:8888"\`、\`setupToken: "${SETUP_TOKEN_PLACEHOLDER}"\`。不要传任何 key，认证方式由插件自己试出来。
   - 返回「已保存」：告诉我已经连上、测试通过。
   - 返回「需要 key」：提醒我在设置页填好 API Key，再点「测试连接」。
   - 其他失败：转述它给的白话原因，告诉我回设置页处理。
   - 没有这个工具时，跳过这一步。

做完告诉我 API 地址（http://127.0.0.1:8888）和控制台地址（http://localhost:3000），提醒我回到 Mem0 设置页，它会自动重新检测并填好地址。`

const SELF_HOSTED_SERVER_EN = `Please set up a self-hosted Mem0 Server (the official Docker Compose setup) on this computer for DSH-Mem0. Rules for the whole session:
- Every time you ask me something, use the ask_user_question tool (DSH's choice box). Put the recommended option first and mark it "(Recommended)"; make the last option "I'm not sure, explain first". If that tool is not available, list numbered options in text and ask me to reply with a number; "I'm not sure, explain first" is one of the numbers.
- If I pick "I'm not sure, explain first", stop and explain in plain words how the options differ, then ask the same question again with the recommended option still first.
- Do not install or download anything until I have chosen. Before each command, say in one sentence what it does.
- About keys: I put the LLM key (for example OPENAI_API_KEY) into the server's .env file myself; I create the Mem0 Server API key in the Mem0 dashboard myself and enter it on DSH's Mem0 settings page. Never read, write or print either key, and do not show the contents of .env with cat, type, Get-Content or similar. Do not read or change DSH's settings, credentials or memory data.

1. Check the operating system and chip: Windows, macOS or Linux; on a Mac, Apple Silicon or Intel; the Windows version.
2. Check what is already there (look only, change nothing):
   - do \`docker version\` and \`docker compose version\` run, and is the Docker engine running;
   - on Windows, \`wsl --version\` (Docker Desktop needs WSL 2.1.5 or later);
   - \`git --version\`;
   - does http://localhost:8888/openapi.json answer (a Mem0 Server already running?), and are ports 8888 and 3000 taken by another program.
3. Ask me only the questions this computer needs:
   - Without Docker, how to install it:
     - Windows: "Install Docker Desktop with winget (Recommended)", "Download the installer from the website";
     - macOS: with Homebrew, "Install Docker Desktop with Homebrew (Recommended)"; without it, recommend "Download the installer from the website";
     - Linux: "Official install script get.docker.com (Recommended)", "Install from the package repository as the docs describe".
   - Without git: install git with winget or Homebrew, or download a zip from GitHub.
   - Where to put the Mem0 code: "${HOME_HINT_PLACEHOLDER} (Recommended)", "I'll choose".
4. Sum up what you will do as a plan and confirm it once more. The plan says what gets installed, what gets downloaded (roughly how big), where it goes, which ports it uses (API 8888, dashboard 3000, database 8432), and which steps I do myself (the LLM key, creating the API key in the dashboard). Ask me with the choice box: "Do it all (Recommended)", "Ask me at every step", "I'm not sure, explain first".
   - If I pick "Do it all", follow the plan to the end without asking at each step. Still stop and ask me when: the computer must restart (for example installing or updating WSL2), administrator rights or sudo are needed, or something outside the plan happens (an error, a port in use, something else to install).
   - If I pick "Ask me at every step", ask me before each install or download command.
   - DSH's own command permission prompts stay with me; do not try to get around them.
5. Install Docker (skip if it already works):
   - Windows: check WSL first. If it is older than 2.1.5 or missing, \`wsl --update\` (or \`wsl --install\` if it was never installed) must run in an administrator terminal and may need a restart. Tell me it needs administrator rights and may restart the computer, and wait for my OK. Then run \`winget install -e --id Docker.DockerDesktop\`, open Docker Desktop and wait until it shows the engine running.
   - macOS: \`brew install --cask docker-desktop\`, or ask me to download it from https://docs.docker.com/desktop/setup/install/mac-install/; then open Docker Desktop.
   - Linux: \`curl -fsSL https://get.docker.com -o get-docker.sh\`, then \`sudo sh get-docker.sh\` (needs sudo: ask me first).
   - Finally check that \`docker version\` prints both the Client and the Server part.
6. Download Mem0 and prepare its settings:
   - \`git clone --depth 1 https://github.com/mem0ai/mem0.git mem0-server\`, then go into \`mem0-server/server\`;
   - copy \`.env.example\` to \`.env\`;
   - the \`POSTGRES_PASSWORD\` and \`JWT_SECRET\` lines need values or the server will not start. Generate random values with one command and write them straight into those two lines of \`.env\` without ever printing them; also explicitly write \`MEM0_TELEMETRY=false\` into \`.env\` to keep official telemetry off.
   - Tell me: open \`mem0-server/server/.env\` in a text editor and put my OpenAI key after \`OPENAI_API_KEY=\` on line 1 (for Anthropic or Google, use the \`ANTHROPIC_API_KEY\` or \`GOOGLE_API_KEY\` line and remove the # at its start), save, and tell you. Continue only once I say it is done.
7. Start it: in \`mem0-server/server\`, run \`docker compose up -d --build\`. The first run downloads and builds images: several minutes and a few GB. On macOS and Linux \`make up\` also works; Windows usually has no make.
   - Check that http://localhost:8888/openapi.json answers (its title is "Mem0 REST APIs") and that http://localhost:3000 opens the dashboard.
   - If it does not start, find out why with \`docker compose ps\` and \`docker compose logs mem0 --tail 50\` and tell me in plain words. If a key shows up in the log, do not repeat it.
   - After changing .env, run \`docker compose up -d --force-recreate mem0\` so it reads the file again (\`docker compose restart\` does not).
8. Ask me to open http://localhost:3000, create the admin account and the first API key with the wizard there, and paste the API key into the API key box on DSH's "Mem0 settings → Storage backend → Self-hosted server → Connect to it", not to you. Never use \`make bootstrap\` (it prints the API key in the terminal), and do not set \`AUTH_DISABLED=true\`.
9. Set up Mem0: call Mem0's tool \`mem0_apply_setup\` with \`kind: "server"\`, \`baseUrl: "http://127.0.0.1:8888"\`, \`setupToken: "${SETUP_TOKEN_PLACEHOLDER}"\`. Pass no key; the plugin works out the authentication itself.
   - "saved": tell me it is connected and the test passed.
   - "needs a key": remind me to enter the API key on the settings page and click "Test connection".
   - Any other failure: pass on its plain-words reason and tell me to finish on the settings page.
   - If the tool is not there, skip this step.

When done, tell me the API address (http://127.0.0.1:8888) and the dashboard address (http://localhost:3000), and remind me to go back to the Mem0 settings page, which detects again and fills in the address on its own.`

const SWITCH_EMBEDDER_ZH = `请帮我给 DSH-Mem0 换一个 embedding 模型，或者改一下 embedding 服务的地址。这台电脑上已经有本地模型服务在跑，不需要安装任何东西。全程规则：
- 每次提问，都用 ask_user_question 工具（DSH 的选择框）给出选项，推荐项放第一个，标「（推荐）」，最后一项是「我不太懂，先解释一下」。如果没有这个工具，就用文字列出编号选项，请我回复编号。
- 我选了「我不太懂，先解释一下」，就先停下来，用白话解释这些选项的区别，再用同样的选项重新问我，推荐项仍然排第一。
- 不要安装、下载、停止或卸载任何东西，也不要动现有的服务。需要下载新模型时，先说明名字和大概多大，等我同意。
- 不需要任何 API key。不要直接读取或修改 DSH 的设置文件（如 oss.json、cordis.patch.yml）、凭据和记忆数据，也不要读取或打印 oMLX、LM Studio 的 key；写 Mem0 配置只能走最后一步的 \`mem0_apply_setup\` 工具，它只会改 embedding 配置。
- DSH 自己对命令的权限确认不归这份说明管：照常等我在 DSH 里批准，不要想办法绕过。

当前 Mem0 用的 embedding 配置：${CURRENT_EMBEDDER_PLACEHOLDER}

1. 看一下这台电脑上有哪些本地模型服务（只看，不改）：Ollama（http://127.0.0.1:11434/api/tags，以及 15434 端口）、oMLX（http://127.0.0.1:8000/v1/models，只在 Mac 上）、LM Studio（http://127.0.0.1:1234/v1/models）。有的服务会把 embedding 模型单独放在 \`/models?kind=embedding\` 下，也查一下。把找到的服务和它们的模型整理成一个列表，连同上面的当前配置一起告诉我。
2. 问我要换成什么：「换成同一个服务里的另一个模型」「换成另一个服务」「只改地址（服务换了端口）」，再从列表里选具体的服务和模型，推荐 bge-m3 一类的 embedding 模型（如果有）。只列 embedding 模型；列表里没有的模型，需要的话请我手填模型名。
3. 提醒我一件事再继续：如果记忆库里已有别的模型生成的向量，换模型后要重新计算这些向量。你不会直接重算——测试通过后，新配置会先保存成「待确认」，我回到 Mem0 设置页点「开始重建向量」才会真正生效。我不确认，现有配置就一直不变。问我是否继续。
4. 调用 \`mem0_apply_setup\` 工具（它会先自测，通过才会保存）：
   - 参数：\`kind: "embedder"\`、\`provider\`（Ollama 填 \`"ollama"\`，oMLX 或 LM Studio 等 OpenAI 兼容服务填 \`"openai"\`）、\`baseUrl\`（oMLX、LM Studio 带 \`/v1\`，Ollama 不带）、\`model\`、\`setupToken: "${SETUP_TOKEN_PLACEHOLDER}"\`。不要传任何 key。
   - 返回「已保存」：告诉我已经换好并通过自测（写出服务名、地址和模型名）。
   - 返回「需要重算向量、待确认」：告诉我已经测好新模型、配置还没改，请回到 Mem0 设置页点「开始重建向量」确认，30 分钟内有效。
   - 其他失败：把工具返回的白话原因转述给我，不要自己改 \`oss.json\` 或读取任何 key，并告诉我回到 Mem0 设置页处理。`

const SWITCH_EMBEDDER_EN = `Please help me switch the embedding model of DSH-Mem0, or change the address of its embedding service. A local model service is already running on this computer, so nothing needs to be installed. Rules for the whole session:
- Every time you ask me something, use the ask_user_question tool (DSH's choice box). Put the recommended option first and mark it "(Recommended)"; make the last option "I'm not sure, explain first". If that tool is not available, list numbered options in text and ask me to reply with a number.
- If I pick "I'm not sure, explain first", stop and explain in plain words how the options differ, then ask the same question again with the recommended option still first.
- Do not install, download, stop or uninstall anything, and do not touch the existing services. If a new model has to be downloaded, tell me its name and roughly how big it is first, and wait for my approval.
- No API key is needed. Do not directly read or edit DSH's settings files (such as oss.json or cordis.patch.yml), credentials or memory data, and do not read or print the keys of oMLX or LM Studio; only write Mem0 configuration through the \`mem0_apply_setup\` tool in the last step, which changes the embedding settings only.
- DSH's own approval of commands is not up to these instructions: wait for my approval in DSH as usual and never try to get around it.

The embedding setup Mem0 uses now: ${CURRENT_EMBEDDER_PLACEHOLDER}

1. Look at which local model services run on this computer (look only, change nothing): Ollama (http://127.0.0.1:11434/api/tags, and port 15434), oMLX (http://127.0.0.1:8000/v1/models, Mac only), LM Studio (http://127.0.0.1:1234/v1/models). Some services keep embedding models apart under \`/models?kind=embedding\`; check that too. Sum up the services found and their models in a list and show it to me together with the current setup above.
2. Ask me what to switch to: "Another model on the same service", "Another service", "Only the address (the service moved to another port)", then which service and model from the list, recommending an embedding model such as bge-m3 if there is one. List embedding models only; for a model that is not in the list, ask me to type its name if needed.
3. Warn me once before going on: if the memory store already holds vectors from another model, switching means recomputing them. You will not recompute anything yourself — once the test passes, the new setup is kept as "pending", and it only takes effect when I go back to the Mem0 settings page and click "Start rebuilding vectors". Until I confirm, the current setup stays as it is. Ask me whether to continue.
4. Call the \`mem0_apply_setup\` tool (it runs a self-test first and only saves if it passes):
   - Arguments: \`kind: "embedder"\`, \`provider\` (\`"ollama"\` for Ollama, \`"openai"\` for oMLX, LM Studio or another OpenAI-compatible service), \`baseUrl\` (include \`/v1\` for oMLX / LM Studio, omit it for Ollama), \`model\`, \`setupToken: "${SETUP_TOKEN_PLACEHOLDER}"\`. Pass no key.
   - If it says "Saved": tell me the switch is done and the self-test passed (naming the service, address and model).
   - If it says the vectors need recomputing and the setup is pending: tell me the new model is tested and nothing is changed yet, and ask me to go back to the Mem0 settings page and click "Start rebuilding vectors" within 30 minutes.
   - If it fails: pass on the plain-language reason from the tool, do not edit \`oss.json\` yourself or read any key, and tell me to handle it on the Mem0 settings page.`

// ---- cloud-embedder ----------------------------------------------------------
//
// "Let DSH set it up / find out why" on the wizard's cloud API page. Four
// fixed questions (intent, source, model, key), then a test with
// `mem0_test_embedder` (tests only; the plugin reads the key by its
// credential name) and a draft through `mem0_apply_setup` (a cloud-embedder
// token only keeps a draft: the settings page tests it again and saves and
// migrates the memories). The endpoint knowledge is
// describeEndpointsForPrompt's text, never a copy.

const CLOUD_EMBEDDER_ZH = `${OPENING_PLACEHOLDER}全程规则：
- 每次提问，都用 ask_user_question 工具（DSH 的选择框）给出选项，推荐项放第一个，标「（推荐）」，最后一项是「我不太懂，先解释一下」。如果没有这个工具，就用文字列出编号选项，请我回复编号。
- 我选了「我不太懂，先解释一下」，就先停下来，用白话解释这些选项的区别，再用同样的选项重新问我，推荐项仍然排第一。
- 不要读取、打印 key，也不要让我把 key 贴进对话。不要直接读取或修改 DSH 的设置文件（如 oss.json、cordis.patch.yml）、凭据和记忆数据。
- 测试只用 \`mem0_test_embedder\` 工具：它只测试、不保存，key 由插件按凭据名从 DSH 凭据库里读。不要用 curl 或别的命令带 key 去请求。
- 保存只用第 6 步的 \`mem0_apply_setup\` 工具：这次它只存草稿，不改正式配置，也不迁移记忆。
- 不要安装、下载、停止或卸载任何东西。DSH 自己对命令的权限确认照常等我批准，不要想办法绕过。

这次的情况（不含 key）：
- 现在保存的嵌入配置：${CURRENT_EMBEDDER_PLACEHOLDER}
${CONTEXT_PLACEHOLDER}
- 凭据名：${KEY_REF_PLACEHOLDER}
- 两个工具都要带的一次性配置令牌 setupToken："${SETUP_TOKEN_PLACEHOLDER}"（30 分钟内有效，不是 key）

${ENDPOINTS_PLACEHOLDER}

先按下面 4 轮固定问题问我，一轮问一个，题目写成「第 N 轮 / 共 4 轮：……」。
${ROUND1_PLACEHOLDER}
2. 第 2 轮「嵌入服务从哪来？」选项：本机网关（Magpie 等）（推荐）/ 服务商官方（OpenAI、Google AI Studio、SiliconFlow、阿里云…）/ 本地模型服务（Ollama、LM Studio）/ 不确定，帮我判断 / 我不太懂，先解释一下。
   - 本机网关：地址用上面这次填的地址；没有的话请我手填，填到 /v1 为止。
   - 服务商官方：再问是哪一家，选项按上面「服务预设」列；地址用预设里的官方地址。
   - 本地模型服务：Ollama 用 provider "ollama"、地址 http://127.0.0.1:11434；LM Studio 用 provider "openai"、地址 http://127.0.0.1:1234/v1。
   - 不确定：按上面的地址判断（127.0.0.1 或 localhost 上、不是 Ollama 或 LM Studio 端口的，多半是本机网关；和服务预设里官方地址一样的，是服务商官方），说出你的判断，再进入第 3 轮。
3. 先调用 \`mem0_test_embedder\`（action: "list"，带上 provider、baseUrl、apiKeyRef 和 setupToken；Ollama 的 provider 是 "ollama"，其余是 "openai"）列出这个地址的模型，再问第 3 轮「用哪个嵌入模型？」，选项依次是：列出的模型里最推荐的嵌入模型（推荐）/ 其他已列出的嵌入模型（最多 3 个）/ 手填其他模型 / 我不太懂，先解释一下。列不出来时，推荐项用服务预设里这家服务的模型。
4. 第 4 轮「key 怎么处理？」选项：沿用现有凭据 ${KEY_REF_PLACEHOLDER}（推荐）/ 我到设置页另填新 key / 我不太懂，先解释一下。
   - 选「我到设置页另填新 key」：跳过第 5 步，直接到第 6 步存草稿，并提醒我回设置页在 API key 框填新 key 再点「测试」。

4 轮问完后：
5. 测试和诊断：调用 \`mem0_test_embedder\`（action: "test"，provider、baseUrl、model、apiKeyRef: "${KEY_REF_PLACEHOLDER}"、setupToken）。
   - 通过：告诉我维度，进入第 6 步。
   - 失败：按工具返回的分类和建议，结合上面的端点须知，用白话说清原因，再把要改的位置写成一行路径，例如「Magpie › 供应商 › 这把 key › 协议改为任意」。然后用选择框问下一步：我改好了，再测一次（推荐）/ 改用官方地址（只在工具给出官方地址时列出，写明是哪家）/ 我到设置页自己处理 / 我不太懂，先解释一下。选「再测一次」就重做第 5 步。
6. 存草稿：调用 \`mem0_apply_setup\`（kind: "embedder"、provider、baseUrl、model、测通时的 dims、setupToken: "${SETUP_TOKEN_PLACEHOLDER}"）。不要传任何 key；凭据名沿用 ${KEY_REF_PLACEHOLDER}。它只存草稿：不改正式配置，不迁移记忆，key 只由插件按凭据名读取，不会显示。
   - 然后告诉我：回到 Mem0 设置页，向导会自动载入草稿再测一次，通过后点「保存并迁移」。换了嵌入模型，已有记忆要用新模型重新计算向量，这一步只在设置页做。
   - 工具报错时：转述它的白话原因，不要自己改任何文件，请我回设置页处理。`

const CLOUD_EMBEDDER_EN = `${OPENING_PLACEHOLDER}Rules for the whole session:
- Every time you ask me something, use the ask_user_question tool (DSH's choice box). Put the recommended option first and mark it "(Recommended)"; make the last option "I'm not sure, explain first". If that tool is not available, list numbered options in text and ask me to reply with a number.
- If I pick "I'm not sure, explain first", stop and explain in plain words how the options differ, then ask the same question again with the recommended option still first.
- Never read or print a key, and never ask me to paste a key into the chat. Do not directly read or edit DSH's settings files (such as oss.json or cordis.patch.yml), credentials or memory data.
- Test only with the \`mem0_test_embedder\` tool: it tests and saves nothing, and the plugin reads the key from DSH's credential store by its credential name. Do not send requests with a key through curl or any other command.
- Save only with the \`mem0_apply_setup\` tool in step 6: this time it keeps a draft only; it changes no saved setting and migrates no memory.
- Do not install, download, stop or uninstall anything. DSH's own approval of commands is not up to these instructions: wait for my approval in DSH as usual and never try to get around it.

What we have (no key):
- The embedding setup saved now: ${CURRENT_EMBEDDER_PLACEHOLDER}
${CONTEXT_PLACEHOLDER}
- Credential name: ${KEY_REF_PLACEHOLDER}
- The one-time setupToken both tools need: "${SETUP_TOKEN_PLACEHOLDER}" (valid for 30 minutes; not a key)

${ENDPOINTS_PLACEHOLDER}

First ask me these 4 fixed questions, one per turn, titled "Question N of 4: …".
${ROUND1_PLACEHOLDER}
2. Question 2 "Where does the embedding service come from?" Options: A gateway on this computer (Magpie etc.) (Recommended) / The provider's official API (OpenAI, Google AI Studio, SiliconFlow, Alibaba Cloud…) / A local model service (Ollama, LM Studio) / Not sure, work it out for me / I'm not sure, explain first.
   - Gateway: use the address above; if there is none, ask me to type it, up to and including /v1.
   - Official API: ask which provider, with the "Service presets" above as options; use that preset's official address.
   - Local model service: Ollama is provider "ollama" at http://127.0.0.1:11434; LM Studio is provider "openai" at http://127.0.0.1:1234/v1.
   - Not sure: judge from the address above (127.0.0.1 or localhost on a port that is not Ollama's or LM Studio's is most likely a gateway; an official address from the presets is the provider's API), tell me what you think, then go on to question 3.
3. First call \`mem0_test_embedder\` (action: "list", with provider, baseUrl, apiKeyRef and setupToken; provider is "ollama" for Ollama, "openai" otherwise) to list the models at this address, then ask question 3 "Which embedding model?" with, in order: the best embedding model in that list (Recommended) / other listed embedding models (up to 3) / Type another model / I'm not sure, explain first. If nothing can be listed, recommend the preset model of that service.
4. Question 4 "What about the key?" Options: Keep the stored credential ${KEY_REF_PLACEHOLDER} (Recommended) / I'll enter a new key on the settings page / I'm not sure, explain first.
   - "I'll enter a new key on the settings page": skip step 5, go straight to step 6, and remind me to type the new key in the API key box on the settings page and click "Test".

After the 4 questions:
5. Test and find out why: call \`mem0_test_embedder\` (action: "test", provider, baseUrl, model, apiKeyRef: "${KEY_REF_PLACEHOLDER}", setupToken).
   - Passed: tell me the dimensions and go on to step 6.
   - Failed: from the kind and advice the tool returns and the endpoint notes above, explain the cause in plain words, then write where to change it as one path, e.g. "Magpie › Providers › this key › protocol: Any". Then ask what next with a choice box: I've changed it, test again (Recommended) / Use the official address (only when the tool names one; say which provider) / I'll handle it on the settings page / I'm not sure, explain first. "Test again" repeats step 5.
6. Keep a draft: call \`mem0_apply_setup\` (kind: "embedder", provider, baseUrl, model, the dims from the passed test, setupToken: "${SETUP_TOKEN_PLACEHOLDER}"). Pass no key; the credential name stays ${KEY_REF_PLACEHOLDER}. It keeps a draft only: no saved setting changes, no memory is migrated, and the key is only read by the plugin by its credential name, never shown.
   - Then tell me: back on the Mem0 settings page the wizard loads the draft and tests it again; once it passes, click "Save and migrate". A new embedding model means the memories already stored get new vectors from it, and that happens only on the settings page.
   - If the tool reports an error: pass on its plain-words reason, change no file yourself, and ask me to handle it on the settings page.`

const CLOUD_OPENING = Object.freeze({
  failure: Object.freeze({ zh: 'Mem0 的云端嵌入测试失败了，请帮我查原因并配好。', en: 'The cloud embedding test of Mem0 failed. Please find out why and set it up.' }),
  setup: Object.freeze({ zh: '帮我配 Mem0 的云端嵌入。', en: 'Please help me set up the cloud embedding of Mem0.' }),
})

const CLOUD_ROUND1 = Object.freeze({
  setup: Object.freeze({
    zh: '1. 第 1 轮「想做什么？」选项：换嵌入服务或模型（推荐）/ 排查当前报错 / 我不太懂，先解释一下。选「排查当前报错」时，后面几轮的推荐项沿用上面的地址和模型。',
    en: '1. Question 1 "What do you want to do?" Options: Switch the embedding service or model (Recommended) / Find out why the current setup fails / I\'m not sure, explain first. With "Find out why", later questions recommend the address and model above.',
  }),
  failure: Object.freeze({
    zh: '1. 跳过第 1 轮：这次是从测试失败进来的，目的就是排查当前报错。开始时先单独写一行「已跳过『想做什么』」，然后直接问第 2 轮。',
    en: '1. Skip question 1: I came from a failed test, so the goal is to find out why it fails. Start with one line on its own, "Skipped \'What do you want to do?\'", then ask question 2 right away.',
  }),
})

const CONTEXT_MAX = Object.freeze({ baseUrl: 300, model: 200, error: 600 })

// A path segment an embedding API address is made of (`/v1`, `/v1beta/openai`, `/api/v1`, `/compatible-mode/v1`…).
const STANDARD_SEGMENT_RE = /^(?:v\d+(?:alpha\d*|beta\d*)?|api|openai|compatible-mode|inference|embeddings?|models)$/i

/**
 * An address for a prompt (P6): http(s) only, the origin (scheme, host,
 * port) and the path only when every segment is a standard API segment
 * (STANDARD_SEGMENT_RE). Any other path (a gateway that puts a token in
 * it, say) is left out and marked `/…`; no user, password, query or
 * fragment. '' otherwise. Pure.
 */
export function promptAddress(value) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) return ''
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    const segments = url.pathname.split('/').filter(Boolean)
    const path = segments.every((segment) => STANDARD_SEGMENT_RE.test(segment)) ? segments.map((segment) => `/${segment}`).join('') : '/…'
    return `${url.origin}${path}`.slice(0, CONTEXT_MAX.baseUrl)
  } catch {
    return ''
  }
}

/** One line of text for a prompt: control characters and line breaks folded to spaces, secrets redacted, at most `max`. Pure. */
function promptLine(value, max) {
  return typeof value === 'string' ? redactSecrets(value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, max) : ''
}

/**
 * An error text for a prompt (P6): every http(s) address in it cut down as
 * promptAddress cuts one, and the path segments of the page's address that
 * are not standard API segments (a token a gateway puts in its path, echoed
 * back by the server) replaced by `…`. Then one line, redacted (promptLine). Pure.
 */
export function promptErrorLine(value, baseUrl, max) {
  if (typeof value !== 'string') return ''
  let text = value.replace(/https?:\/\/(?:[^\s"'<>()[\]{}@]+@)?(?:\[[0-9a-fA-F:.%]+\]|[^\s"'<>()[\]{}]+)[^\s"'<>()[\]{}]*/gi, (url) => promptAddress(url.replace(/[.,;:!?]+$/, '')) || '…')
  let segments = []
  try {
    const url = new URL(String(baseUrl ?? '').trim())
    segments = url.pathname.split('/').filter((segment) => segment && !STANDARD_SEGMENT_RE.test(segment))
  } catch {
    segments = []
  }
  for (const segment of segments.sort((a, b) => b.length - a.length)) {
    for (const form of new Set([segment, (() => { try { return decodeURIComponent(segment) } catch { return segment } })()])) {
      if (form.length >= 3) text = text.split(form).join('…')
    }
  }
  return promptLine(text, max)
}

/**
 * The context of a cloud-embedder session as it may reach a prompt (P6), the
 * one cleaning the route and the prompt share: the entry, the address
 * (promptAddress), the model and the raw error on one line each, redacted,
 * and the HTTP status. Pure.
 */
export function cleanCloudContext(context) {
  if (!context || typeof context !== 'object') return undefined
  const status = Number(context.status)
  return {
    entry: context.entry === 'failure' ? 'failure' : 'setup',
    baseUrl: promptAddress(context.baseUrl),
    model: promptLine(context.model, CONTEXT_MAX.model),
    error: promptErrorLine(context.error, context.baseUrl, CONTEXT_MAX.error),
    ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { status } : {}),
  }
}

/**
 * The context lines of a cloud-embedder prompt: the address, model and the
 * last test's raw error the settings page sent, never a key (credentials,
 * queries and key-looking text are cut). Pure.
 */
export function cloudContextLines(context = {}, language = 'en') {
  const zh = language === 'zh'
  const none = zh ? '（没有）' : '(none)'
  const clean = cleanCloudContext(context) ?? {}
  const address = clean.baseUrl ?? ''
  const model = clean.model ?? ''
  const error = clean.error ?? ''
  return zh
    ? [`- 设置页这次填的地址：${address || none}`, `- 模型：${model || none}`, `- 最近一次测试的报错原文：${error || none}`].join('\n')
    : [`- Address on the settings page: ${address || none}`, `- Model: ${model || none}`, `- Raw error of the last test: ${error || none}`].join('\n')
}

/** Whether a cloud-embedder session starts from a failed test (question 1 skipped). */
export function cloudEntry(context) {
  return context?.entry === 'failure' ? 'failure' : 'setup'
}

/**
 * The kinds of assisted session: `{ zh, en }` prompts and the session title.
 * Frozen: the route only reads them.
 */
export const ASSIST_KINDS = Object.freeze({
  'local-embedder': Object.freeze({
    prompt: Object.freeze({ zh: LOCAL_EMBEDDER_ZH, en: LOCAL_EMBEDDER_EN }),
    title: Object.freeze({ zh: 'Mem0：安装本地 embedding 服务', en: 'Mem0: install a local embedding service' }),
  }),
  'self-hosted-server': Object.freeze({
    prompt: Object.freeze({ zh: SELF_HOSTED_SERVER_ZH, en: SELF_HOSTED_SERVER_EN }),
    title: Object.freeze({ zh: 'Mem0：搭建自建 Server', en: 'Mem0: set up self-hosted Server' }),
  }),
  'switch-embedder': Object.freeze({
    prompt: Object.freeze({ zh: SWITCH_EMBEDDER_ZH, en: SWITCH_EMBEDDER_EN }),
    title: Object.freeze({ zh: 'Mem0：更换 embedding 模型', en: 'Mem0: switch the embedding model' }),
  }),
  'cloud-embedder': Object.freeze({
    prompt: Object.freeze({ zh: CLOUD_EMBEDDER_ZH, en: CLOUD_EMBEDDER_EN }),
    title: Object.freeze({ zh: 'Mem0：配置云端嵌入', en: 'Mem0: set up cloud embedding' }),
  }),
})

/** Recommended directory for placing the self-hosted server checkout, by platform. */
export function serverHomeHint(platform = process.platform) {
  return platform === 'win32' ? '%USERPROFILE%\\mem0-server' : '~/mem0-server'
}

const PLACEHOLDER_RE = /\{\{(?:SETUP_TOKEN|HOME_HINT|CURRENT_EMBEDDER|ENDPOINTS|CONTEXT|KEY_REF|ROUND1|OPENING)\}\}/g

/**
 * Fill every placeholder of `text` in one pass (P6): a value that holds a
 * placeholder (an error text quoting `{{SETUP_TOKEN}}`, say) is not filled
 * again. A placeholder without a value stays. Pure.
 */
function fillOnce(text, values) {
  return text.replace(PLACEHOLDER_RE, (match) => (Object.hasOwn(values, match) && typeof values[match] === 'string' ? values[match] : match))
}

/**
 * `{ text, title }` of one kind in 'zh' or 'en' (anything else is English),
 * or null for an unknown kind. cloud-embedder also takes `context` (`{
 * entry: 'failure' | 'setup', baseUrl, model, error }` from the settings
 * page), `keyRef` (the credential name in use) and `endpoints` (the
 * knowledge table; lib/embed-endpoints.js by default).
 */
export function assistPrompt(kind, lang, { setupToken, platform = process.platform, currentEmbedder, context, keyRef, endpoints = EMBED_ENDPOINTS } = {}) {
  const entry = Object.hasOwn(ASSIST_KINDS, String(kind)) ? ASSIST_KINDS[kind] : null
  if (!entry) return null
  const language = lang === 'zh' ? 'zh' : 'en'
  const template = entry.prompt[language]
  const values = {
    [HOME_HINT_PLACEHOLDER]: serverHomeHint(platform),
    [CURRENT_EMBEDDER_PLACEHOLDER]: typeof currentEmbedder === 'string' && currentEmbedder.trim() ? promptLine(currentEmbedder, 600) : (language === 'zh' ? '（还没有配置）' : '(none yet)'),
    ...(typeof setupToken === 'string' && setupToken ? { [SETUP_TOKEN_PLACEHOLDER]: setupToken } : {}),
  }
  if (template.includes(ENDPOINTS_PLACEHOLDER)) {
    const start = cloudEntry(context)
    const ref = typeof keyRef === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(keyRef.trim()) ? keyRef.trim() : DEFAULT_EMBEDDER_KEY_REF
    values[OPENING_PLACEHOLDER] = `${CLOUD_OPENING[start][language]}\n\n`
    values[ROUND1_PLACEHOLDER] = CLOUD_ROUND1[start][language]
    values[CONTEXT_PLACEHOLDER] = cloudContextLines(context, language)
    values[KEY_REF_PLACEHOLDER] = ref
    values[ENDPOINTS_PLACEHOLDER] = describeEndpointsForPrompt(language, endpoints)
  }
  return { text: fillOnce(template, values), title: entry.title[language] }
}
