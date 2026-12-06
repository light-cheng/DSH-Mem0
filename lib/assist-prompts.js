/**
 * Prompts for the settings page's "Let DSH do it" sessions: the page opens a
 * new DSH session in the workspace the user picks and sends one of these at
 * once (client.js runAssistSession). Each kind has a Chinese and an English
 * text; the page's language picks one.
 *
 * `local-embedder` ("Let DSH install it", local model page of the setup
 * wizard): set up Ollama, oMLX or LM Studio and an embedding model. The
 * session asks what to install, sums up a plan, then either runs it to the
 * end or asks before each step. It never touches DSH's settings,
 * credentials or memories, and writes no Mem0 configuration: the settings
 * page detects the service again when the user comes back.
 *
 * The texts carry no key, user name, path or memory. A new kind adds an
 * entry to ASSIST_KINDS; nothing else here changes.
 */

const LOCAL_EMBEDDER_ZH = `请帮我在这台电脑上准备一个本地 embedding 服务，给 DSH-Mem0 的本地记忆用。全程规则：
- 每次提问，都用 ask_user_question 工具（DSH 的选择框）给出选项，推荐项放第一个，标「（推荐）」，最后一项是「我不太懂，先解释一下」。如果没有这个工具，就用文字列出编号选项，请我回复编号，「我不太懂，先解释一下」也是其中一个编号。
- 我选了「我不太懂，先解释一下」，就先停下来，用白话解释这些选项的区别，再用同样的选项重新问我，推荐项仍然排第一。
- 我没选之前，不要安装或下载任何东西。
- 不需要任何 API key。不要读取或修改 DSH 的设置、凭据和记忆数据，也不要读取或打印 oMLX、LM Studio 的 key。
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
5. 把我的选择汇总成一个计划，写明每一步做什么、大概多大，例如「我将：装 Ollama → 下载 bge-m3（约 1.2 GB）→ 确认服务能用」，再问我一次：
   - 「全部做完（推荐）」：按计划一路做到底，中间不再问我。
   - 「每一步都问我」：每次安装或下载之前，先说明要做什么、大概多大，等我同意。
   - 「我不太懂，先解释一下」。
   就算选了「全部做完」，遇到下面这些情况也要停下来问我：要重启电脑；要管理员权限（比如 sudo、Windows 的管理员确认）；计划之外的情况，比如下载失败、端口被占用、找不到对应的模型名、要装计划里没有的东西。
6. 按计划装服务：
   - Ollama：Windows 用 winget（\`winget install --id Ollama.Ollama -e\`），macOS 有 Homebrew 就用 brew，没有就让我从 https://ollama.com/download 下载；Linux 按官网说明。装完确认服务在运行。
   - oMLX：先看本机有没有 oMLX 应用或命令；没有的话，不要凭记忆猜安装命令，先在本机检查能用的方式（比如 brew 里有没有），说明你查到的来源，再问我。
   - LM Studio：先用 \`winget search "LM Studio"\` 或 \`brew info --cask lm-studio\` 查到准确的包名，和计划里说的一致才装；装完用 \`lms server start\` 或在 LM Studio 的 Developer 页启动服务。
7. 服务装好或确认能用后，下载我选的模型。模型名按服务写：Ollama 用上面的名字（如 \`ollama pull bge-m3\`）。oMLX 和 LM Studio 的模型名不一样，不要猜：oMLX 看它的模型列表或模型下载页，LM Studio 用 \`lms ls\`、\`lms get\` 的搜索结果；只找到一个对应的就照计划下载，找到好几个或者找不到，把名字给我看，我选了再下载。
8. 确认端口能访问，返回的模型列表里有我选的模型：Ollama 是 11434，oMLX 是 8000，LM Studio 是 1234。如果 oMLX 或 LM Studio 返回 401 或 403，说明开了 API key 验证：不要去读 key，告诉我回 Mem0 设置页处理（oMLX 那里有「从 oMLX 读取 key」）。
9. Windows 上端口不通时，运行 \`netsh interface ipv4 show excludedportrange protocol=tcp\`，看端口是否落在保留范围里。如果在，告诉我怎么改用范围外的端口（Ollama 可以用 15434，Mem0 也会探测它；其他端口要我在设置页手动填地址）。不要改系统的保留端口设置。

做完告诉我服务地址和模型名，提醒我回到 Mem0 设置页，它会自动重新探测。`

const LOCAL_EMBEDDER_EN = `Please set up a local embedding service on this computer for DSH-Mem0's local memory. Rules for the whole session:
- Every time you ask me something, use the ask_user_question tool (DSH's choice box). Put the recommended option first and mark it "(Recommended)"; make the last option "I'm not sure, explain first". If that tool is not available, list numbered options in text and ask me to reply with a number; "I'm not sure, explain first" is one of the numbers.
- If I pick "I'm not sure, explain first", stop and explain in plain words how the options differ, then ask the same question again with the recommended option still first.
- Do not install or download anything until I have chosen.
- No API key is needed. Do not read or change DSH's settings, credentials or memory data, and do not read or print the keys of oMLX or LM Studio.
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
5. Sum up my choices as a plan, saying what each step does and roughly how big it is, for example "I will: install Ollama → download bge-m3 (about 1.2 GB) → check that the service answers". Then ask me once more:
   - "Do it all (Recommended)": follow the plan to the end without asking me again.
   - "Ask me at each step": before each install or download, tell me what it does and roughly how big it is, and wait for my approval.
   - "I'm not sure, explain first".
   Even with "Do it all", stop and ask me when: the computer has to restart; administrator rights are needed (sudo, a Windows administrator prompt); anything the plan did not foresee happens, such as a failed download, a port in use, no matching model name, or something to install that is not in the plan.
6. Install the service as planned:
   - Ollama: winget on Windows (\`winget install --id Ollama.Ollama -e\`); Homebrew on macOS if it is there, else ask me to download it from https://ollama.com/download; the official instructions on Linux. Then make sure the service is running.
   - oMLX: first look for the oMLX app or command. If it is not there, do not guess an install command from memory: check what this machine offers (for example whether Homebrew has it), tell me your source, and ask me.
   - LM Studio: find the exact package with \`winget search "LM Studio"\` or \`brew info --cask lm-studio\` and install it only if it matches the plan; start the server with \`lms server start\` or on LM Studio's Developer page.
7. Once the service runs, download the model I chose. Model names depend on the service. For Ollama use the names above (e.g. \`ollama pull bge-m3\`). oMLX and LM Studio name models differently, so do not guess: for oMLX look at its model list or model download page, for LM Studio at what \`lms ls\` and \`lms get\` find. If exactly one name matches, download it as planned; if several match or none does, show me the names and download only after I choose.
8. Check that the port answers and lists the model I chose: 11434 for Ollama, 8000 for oMLX, 1234 for LM Studio. If oMLX or LM Studio answers 401 or 403, API key verification is on: do not read the key; tell me to handle it on the Mem0 settings page (oMLX has "Read the key from oMLX" there).
9. On Windows, if the port does not answer, run \`netsh interface ipv4 show excludedportrange protocol=tcp\` and check whether the port lies in a reserved range. If it does, tell me how to move to a port outside the ranges (Ollama can use 15434, which Mem0 also detects; any other port I have to type on the settings page). Do not change the system's reserved ranges.

When done, tell me the service address and the model name, and remind me to go back to the Mem0 settings page, which detects again on its own.`

/**
 * The kinds of assisted session: `{ zh, en }` prompts and the session title.
 * Frozen: the route only reads them.
 */
export const ASSIST_KINDS = Object.freeze({
  'local-embedder': Object.freeze({
    prompt: Object.freeze({ zh: LOCAL_EMBEDDER_ZH, en: LOCAL_EMBEDDER_EN }),
    title: Object.freeze({ zh: 'Mem0：安装本地 embedding 服务', en: 'Mem0: install a local embedding service' }),
  }),
})

/** `{ text, title }` of one kind in 'zh' or 'en' (anything else is English), or null for an unknown kind. */
export function assistPrompt(kind, lang) {
  const entry = Object.hasOwn(ASSIST_KINDS, String(kind)) ? ASSIST_KINDS[kind] : null
  if (!entry) return null
  const language = lang === 'zh' ? 'zh' : 'en'
  return { text: entry.prompt[language], title: entry.title[language] }
}
