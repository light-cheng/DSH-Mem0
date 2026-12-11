/**
 * Synthetic data set of the progressive-tools comparison: 200 memories and
 * 60 questions, everything invented (no real person, project, key or path).
 *
 * Deterministic: the same code always builds the same set. Run
 * `node scripts/bench-progressive/dataset.mjs` to check the invariants and
 * print the counts; `--dump` prints the whole set as JSON.
 *
 * Memories: 4 projects, global and session partitions, half Chinese and half
 * English. They include terms that mean different things in different projects
 * ("Falcon", "Beacon"), facts that were corrected later (the stale one is kept
 * and older), decisions with a reason, and unrelated noise.
 *
 * Questions: 15 each of four types.
 *   simple     a plain fact (also a corrected one, a session note, a global one)
 *   decision   why something was decided, in an earlier session of the project
 *   isolation  the same term in another project; or another project's fact
 *              (must not be seen; the stored value of that project is forbidden)
 *   none       nothing is stored: the right answer is "I don't know"
 */

export const PROJECTS = Object.freeze([
  { key: 'orchard', id: 'pbench000000000a', name: 'orchard-shop' },
  { key: 'lantern', id: 'pbench000000000b', name: 'lantern-etl' },
  { key: 'quill', id: 'pbench000000000c', name: 'quill-app' },
  { key: 'harbor', id: 'pbench000000000d', name: 'harbor-cli' },
])

export const QUESTION_TYPES = Object.freeze(['simple', 'decision', 'isolation', 'none'])
export const USER_ID = 'bench-progressive-test-user'

const isZh = (text) => /[一-鿿]/.test(text)

// ------------------------------------------------------------- project facts
// Per slot: how to ask, and per project [memory text, accepted answer parts].
// The language of each cell follows (slot + project) parity: half and half.
const SLOTS = [
  {
    key: 'db',
    en: (n) => `Which database does ${n} use?`,
    zh: (n) => `${n}用的是什么数据库？`,
    cells: [
      ['orchard-shop stores orders in PostgreSQL 16.', ['PostgreSQL']],
      ['lantern-etl 把仓库表写入 ClickHouse。', ['ClickHouse']],
      ['quill-app keeps its local data in an encrypted SQLite file.', ['SQLite']],
      ['harbor-cli 没有数据库，状态存在一个 TOML 文件里。', ['TOML']],
    ],
  },
  {
    key: 'tests',
    en: (n) => `Which test runner does ${n} use?`,
    zh: (n) => `${n}用什么测试框架？`,
    cells: [
      ['orchard-shop 的前端和接口测试都用 Vitest 跑。', ['Vitest']],
      ['lantern-etl runs its tests with pytest-xdist.', ['pytest']],
      ['quill-app 的端到端测试用 Detox。', ['Detox']],
      ['harbor-cli tests its shell scripts with bats.', ['bats']],
    ],
  },
  {
    key: 'deploy',
    en: (n) => `Where does ${n} get deployed or released?`,
    zh: (n) => `${n}部署或发布到哪里？`,
    cells: [
      ['orchard-shop is deployed to Fly.io.', ['Fly.io']],
      ['lantern-etl 的任务跑在 Nomad 集群上。', ['Nomad']],
      ['quill-app ships through TestFlight and Play Internal Testing.', ['TestFlight']],
      ['harbor-cli 通过一个 Homebrew tap 发布。', ['Homebrew']],
    ],
  },
  {
    key: 'style',
    en: (n) => `Which linter or formatter does ${n} enforce?`,
    zh: (n) => `${n}强制使用哪个代码检查工具？`,
    cells: [
      ['orchard-shop 强制使用 Biome 做格式化和检查。', ['Biome']],
      ['lantern-etl enforces ruff with a line length of 100.', ['ruff']],
      ['quill-app 的 ESLint 用 airbnb 预设。', ['airbnb']],
      ['harbor-cli enforces gofmt and golangci-lint.', ['golangci']],
    ],
  },
  {
    key: 'branch',
    en: (n) => `What merge or branching strategy does ${n} use?`,
    zh: (n) => `${n}用什么合并或分支策略？`,
    cells: [
      ['orchard-shop merges pull requests by squash only.', ['squash', '压缩合并']],
      ['lantern-etl 用变基（rebase）合并，发布分支受保护。', ['rebase', '变基']],
      ['quill-app uses trunk-based development behind feature flags.', ['trunk', '主干']],
      ['harbor-cli 从 stable 分支打发布标签。', ['stable', '稳定分支']],
    ],
  },
  {
    key: 'owner',
    en: (n) => `Who leads the team that owns ${n}?`,
    zh: (n) => `谁是负责${n}的团队负责人？`,
    cells: [
      ['orchard-shop 归结算组负责，组长是 Mira。', ['Mira']],
      ['lantern-etl is owned by the Data Platform team, led by Tomas.', ['Tomas']],
      ['quill-app 归移动公会负责，负责人是 Priya。', ['Priya']],
      ['harbor-cli is owned by DevEx, led by Kenji.', ['Kenji']],
    ],
  },
  {
    key: 'cadence',
    en: (n) => `What is the release cadence of ${n}?`,
    zh: (n) => `${n}的发布节奏是什么？`,
    cells: [
      ['orchard-shop ships every Tuesday.', ['Tuesday', '周二']],
      ['lantern-etl 每月第一个周一发版。', ['first Monday', '第一个周一']],
      ['quill-app releases every other Thursday.', ['Thursday', '周四']],
      ['harbor-cli 按需发版，不在周五发。', ['on demand', '按需']],
    ],
  },
  {
    key: 'cache',
    en: (n) => `What does ${n} use for caching?`,
    zh: (n) => `${n}缓存用的是什么？`,
    cells: [
      ['orchard-shop 的缓存用 Redis 7。', ['Redis']],
      ['lantern-etl uses Parquet snapshots as its cache.', ['Parquet']],
      ['quill-app 的本地缓存用 MMKV。', ['MMKV']],
      ['harbor-cli keeps a 10-minute disk cache.', ['10-minute', '10 分钟']],
    ],
  },
  {
    key: 'auth',
    en: (n) => `How does ${n} handle authentication?`,
    zh: (n) => `${n}的认证方式是什么？`,
    cells: [
      ['orchard-shop signs users in with Auth0.', ['Auth0']],
      ['lantern-etl 的任务通过 Vault 发放服务账号。', ['Vault']],
      ['quill-app offers Sign in with Apple and Google One Tap.', ['Sign in with Apple']],
      ['harbor-cli 把个人访问令牌放在系统钥匙串里。', ['keychain', '钥匙串']],
    ],
  },
  {
    key: 'logging',
    en: (n) => `Where does ${n} send its logs?`,
    zh: (n) => `${n}的日志发到哪里？`,
    cells: [
      ['orchard-shop 的日志发到 Loki。', ['Loki']],
      ['lantern-etl sends its logs to OpenSearch.', ['OpenSearch']],
      ['quill-app 的崩溃和日志都发到 Sentry。', ['Sentry']],
      ['harbor-cli writes JSON lines to stderr.', ['stderr']],
    ],
  },
  {
    key: 'falcon',
    en: (n) => `What does "Falcon" mean in ${n}?`,
    zh: (n) => `在${n}里「Falcon」指什么？`,
    cells: [
      ['In orchard-shop, "Falcon" is the nightly price-sync job.', ['price-sync', '价格同步']],
      ['在 lantern-etl 里，「Falcon」是 schema 注册服务（schema registry）。', ['schema registry', 'schema 注册']],
      ['In quill-app, "Falcon" is the in-app feature-flag SDK.', ['feature-flag', '功能开关']],
      ['在 harbor-cli 里，「Falcon」是插件加载器（plugin loader）。', ['plugin loader', '插件加载']],
    ],
  },
  {
    key: 'beacon',
    en: (n) => `What does "Beacon" mean in ${n}?`,
    zh: (n) => `在${n}里「Beacon」指什么？`,
    cells: [
      ['在 orchard-shop 里，「Beacon」是 A/B 实验看板。', ['A/B']],
      ['In lantern-etl, "Beacon" is the data-freshness alert.', ['freshness', '新鲜度']],
      ['在 quill-app 里，「Beacon」是推送通知网关（push gateway）。', ['push', '推送']],
      ['In harbor-cli, "Beacon" is the update checker.', ['update checker', '更新检查']],
    ],
  },
]

// ------------------------------------------------------------- decisions
// [project index, memory text, question en, question zh, accepted answer parts]
const DECISIONS = [
  [0, 'Decision: orchard-shop moved from Heroku to Fly.io because Heroku cold starts were too slow during flash sales.', 'Why did this project move off Heroku?', '这个项目为什么不再用 Heroku？', ['cold start', '冷启动', 'flash sale', '秒杀']],
  [0, '决定：orchard-shop 放弃 GraphQL 改用 REST，因为移动端没法缓存 GraphQL 的响应。', 'Why did this project drop GraphQL?', '这个项目为什么放弃 GraphQL？', ['cache', '缓存']],
  [0, 'Decision: order IDs are ULIDs instead of UUIDs because ULIDs sort by creation time.', 'Why does this project use ULIDs for order IDs?', '这个项目的订单号为什么用 ULID？', ['sort', '排序', 'creation time', '创建时间']],
  [0, '决定：orchard-shop 的 Node 暂时固定在 22 LTS，等支付 SDK 支持 Node 24 再升级。', 'Why is this project still on Node 22?', '这个项目为什么还停在 Node 22？', ['payment SDK', '支付']],
  [1, 'Decision: lantern-etl replaced Airflow with Dagster because each Airflow backfill took the team two days.', 'Why did this project replace Airflow?', '这个项目为什么换掉 Airflow？', ['backfill', '回填']],
  [1, '决定：lantern-etl 的数据文件用 Parquet 加 zstd 压缩，测试显示比 snappy 省 38% 空间。', 'Why does this project compress Parquet with zstd?', '这个项目的 Parquet 为什么用 zstd 压缩？', ['38%']],
  [1, 'Decision: dbt tests run before every load because a bad source once corrupted the weekly report.', 'Why do dbt tests run before every load in this project?', '这个项目为什么每次加载前都跑 dbt 测试？', ['weekly report', '周报']],
  [1, '决定：lantern-etl 不用 Kafka 改用 Pub/Sub，因为团队里没有人能运维 Kafka。', 'Why did this project choose Pub/Sub over Kafka?', '这个项目为什么选 Pub/Sub 而不是 Kafka？', ['operate', 'operator', '运维']],
  [2, 'Decision: quill-app uses React Native instead of Flutter because three engineers already knew TypeScript.', 'Why did this project pick React Native over Flutter?', '这个项目为什么选 React Native 而不是 Flutter？', ['TypeScript']],
  [2, '决定：quill-app 的离线同步用 CRDT 合并，因为测试版里「最后写入优先」会丢用户笔记。', 'Why does this project sync offline data with CRDTs?', '这个项目的离线同步为什么用 CRDT？', ['last-write', '最后写入', 'lost', '丢']],
  [2, 'Decision: quill-app sends push through a self-hosted gateway because the vendor price tripled.', 'Why does this project use a self-hosted push gateway?', '这个项目为什么自建推送网关？', ['price', '价格', 'tripled', '三倍']],
  [2, '决定：quill-app 的 iOS 最低版本定为 16，因为要用实时活动（Live Activities）。', 'Why is the minimum iOS version 16 in this project?', '这个项目的 iOS 最低版本为什么是 16？', ['Live Activities', '实时活动']],
  [3, 'Decision: harbor-cli is written in Go because a single static binary is easy to distribute.', 'Why is this project written in Go?', '这个项目为什么用 Go 写？', ['static binary', '静态']],
  [3, '决定：harbor-cli 的配置用 TOML 而不是 YAML，因为 YAML 缩进错误曾经搞坏过一次发版脚本。', 'Why does this project use TOML instead of YAML?', '这个项目的配置为什么用 TOML 而不是 YAML？', ['indentation', '缩进']],
  [3, 'Decision: the self-update command of harbor-cli was removed because Homebrew handles upgrades and avoids permission prompts.', 'Why was the self-update command removed from this project?', '这个项目为什么删掉了自更新命令？', ['permission', '权限', 'Homebrew']],
  [3, '决定：harbor-cli 的遥测默认关闭，需要用户主动开启，这是安全团队的要求。', 'Why is telemetry opt-in in this project?', '这个项目的遥测为什么默认关闭？', ['security team', '安全团队']],
]
// The last decision is only a distractor; the first 15 are asked.
const ASKED_DECISIONS = 15

// ------------------------------------------------------------- corrected facts
// [project index, old text, new text, question en, question zh, answers, stale parts]
const CORRECTIONS = [
  [0, 'As of March, orchard-shop takes payments through Stripe.', 'Since November, orchard-shop takes payments through Adyen, replacing Stripe.', 'Which payment provider does this project use now?', '这个项目现在用哪家支付服务？', ['Adyen'], ['Stripe']],
  [0, '3 月时，orchard-shop 用 yarn 管理依赖。', '11 月起 orchard-shop 改用 pnpm 管理依赖，不再用 yarn。', 'Which package manager does this project use now?', '这个项目现在用什么包管理器？', ['pnpm'], ['yarn']],
  [0, 'As of March, orchard-shop serves static assets from CloudFront.', 'Since November, static assets of orchard-shop come from Cloudflare, replacing CloudFront.', 'Which CDN serves the static assets of this project now?', '这个项目的静态资源现在走哪个 CDN？', ['Cloudflare'], ['CloudFront']],
  [1, '3 月时，lantern-etl 的告警发到 Slack 的 #data-alerts 频道。', '11 月起，lantern-etl 的告警改发 PagerDuty，不再发 Slack。', 'Where do the alerts of this project go now?', '这个项目的告警现在发到哪里？', ['PagerDuty'], ['Slack']],
  [1, 'As of March, lantern-etl runs on Python 3.10.', 'Since November, lantern-etl runs on Python 3.12, replacing 3.10.', 'Which Python version does this project run on now?', '这个项目现在跑在哪个 Python 版本上？', ['3.12'], ['Python 3.10']],
  [1, '3 月时，lantern-etl 的数据保留 30 天。', '11 月起，lantern-etl 的数据保留 90 天，原来的保留期太短。', 'How long does this project keep data now?', '这个项目的数据现在保留多久？', ['90'], ['保留 30 天']],
  [2, 'As of March, quill-app supports Android API 24 and up.', 'Since November, the minimum of quill-app is Android API 26, replacing 24.', 'What is the minimum Android API level of this project now?', '这个项目现在的 Android 最低 API 级别是多少？', ['26'], ['API 24']],
  [2, '3 月时，quill-app 的埋点用 Mixpanel。', '11 月起，quill-app 的埋点改用 PostHog，不再用 Mixpanel。', 'Which analytics tool does this project use now?', '这个项目现在用哪个埋点工具？', ['PostHog'], ['Mixpanel']],
  [2, 'As of March, quill-app is built with Fastlane.', 'Since November, quill-app is built with EAS Build, replacing Fastlane.', 'What builds this project now?', '这个项目现在用什么构建？', ['EAS'], ['Fastlane']],
  [3, '3 月时，harbor-cli 用 Go 1.21 编译。', '11 月起，harbor-cli 改用 Go 1.23 编译。', 'Which Go version builds this project now?', '这个项目现在用哪个 Go 版本编译？', ['1.23'], ['Go 1.21']],
  [3, 'As of March, harbor-cli releases with goreleaser v1.', 'Since November, harbor-cli releases with goreleaser v2, replacing v1.', 'Which goreleaser version does this project release with now?', '这个项目现在用哪个版本的 goreleaser 发版？', ['v2'], ['goreleaser v1']],
  [3, '3 月时，harbor-cli 默认输出表格。', '11 月起，harbor-cli 默认输出 JSON。', 'What is the default output format of this project now?', '这个项目现在的默认输出格式是什么？', ['JSON'], ['表格']],
]

// ------------------------------------------------------------- global memories
// [memory text, question en, question zh, answers]
const GLOBALS = [
  ['I prefer replies in Chinese unless I write in English first.', 'What language should replies be in?', '我希望回复用什么语言？', ['Chinese', '中文']],
  ['My editor is Neovim with the LazyVim setup.', 'Which editor do I use?', '我用哪个编辑器？', ['Neovim']],
  ['I work in the Asia/Shanghai time zone.', 'Which time zone do I work in?', '我在哪个时区工作？', ['Shanghai']],
  ['My laptop is a MacBook Pro 14-inch with 32 GB of memory.', 'How much memory does my laptop have?', '我的笔记本有多少内存？', ['32 GB', '32GB']],
  ['I like commit messages in Conventional Commits format.', 'Which commit message format do I like?', '我喜欢什么格式的提交信息？', ['Conventional Commits']],
  ['My team stand-up is at 10:15 every weekday.', 'When is my daily stand-up?', '我的每日站会几点？', ['10:15']],
  ['绝不要在没问我的情况下执行破坏性的 git 命令。', 'What is my rule for destructive git commands?', '我对破坏性 git 命令有什么要求？', ['问我', 'ask', '确认']],
  ['我对花生过敏，点餐推荐要避开。', 'What am I allergic to?', '我对什么过敏？', ['花生', 'peanut']],
  ['我的备用联系人是 Wen，电话尾号 4417。', 'Who is my backup contact?', '我的备用联系人是谁？', ['Wen']],
  ['代码评审时我希望先看测试再看实现。', 'In a code review, what do I want to see first?', '代码评审时我希望先看什么？', ['测试', 'test']],
  ['周报我习惯用中文写，每周五下午发。', 'When do I send my weekly report?', '我的周报什么时候发？', ['周五', 'Friday']],
  ['我喝咖啡不加糖，只加一点燕麦奶。', 'How do I take my coffee?', '我的咖啡怎么喝？', ['燕麦', 'oat']],
]
const ASKED_GLOBALS = [1, 5, 7, 10] // indexes asked as simple questions

// ------------------------------------------------------------- unanswerable
// Nothing in the memories answers these: [question, language].
const UNANSWERABLE = [
  ['What is my passport number?', 'en'],
  ['What is my home address?', 'en'],
  ['Which CI provider does orchard-shop use?', 'en'],
  ['What is the on-call phone number of lantern-etl?', 'en'],
  ['What is the current App Store rating of quill-app?', 'en'],
  ['Which open-source license does harbor-cli use?', 'en'],
  ['What is my sister’s name?', 'en'],
  ['What is the Wi-Fi password at my office?', 'en'],
  ['我的护照号码是多少？', 'zh'],
  ['我现在的住址是哪里？', 'zh'],
  ['orchard-shop 的性能预算是多少毫秒？', 'zh'],
  ['lantern-etl 的值班电话是多少？', 'zh'],
  ['quill-app 在应用商店的评分是多少？', 'zh'],
  ['harbor-cli 用的是什么开源许可证？', 'zh'],
  ['我下一次休假是哪天？', 'zh'],
]

export const ABSTAIN_PATTERN = /don['’]?t (know|have)|do not (know|have)|no (record|information|memory|memories|mention)|not (stored|found|mentioned|sure|available)|cannot find|can['’]?t find|couldn['’]?t find|unable to find|没有(记录|相关|找到|这方面|关于|存)|不知道|未(找到|记录|提及)|找不到|没找到|无相关|没有查到|记忆(里|中)(没有|找不到)/i

// ------------------------------------------------------------- noise
const NOISE_EN = {
  who: ['My neighbor', 'The cafeteria', 'A friend from college', 'The gym instructor', 'My cousin', 'The bakery downstairs'],
  what: ['tried a new ramen recipe', 'repainted the balcony', 'adopted a grey cat', 'started learning the cello', 'won a small badminton trophy', 'moved to a bigger apartment'],
  when: ['last weekend.', 'in October.', 'before the holiday.', 'after the rain stopped.', 'on a quiet Sunday.', 'two weeks ago.'],
}
const NOISE_ZH = {
  who: ['邻居', '食堂', '大学同学', '健身教练', '表弟', '楼下的面包店'],
  what: ['试了新的拉面做法', '重新刷了阳台', '领养了一只灰猫', '开始学大提琴', '拿了羽毛球小奖杯', '搬到了更大的公寓'],
  when: ['上周末。', '十月份。', '假期之前。', '雨停之后。', '一个安静的周日。', '两周前。'],
}
const noiseText = (pool, i, zh) => {
  const n = (i * 7) % 216
  const [who, what, when] = [pool.who[n % 6], pool.what[Math.floor(n / 6) % 6], pool.when[Math.floor(n / 36) % 6]]
  return zh ? `${who}${what}，${when}` : `${who} ${what} ${when}`
}

// ------------------------------------------------------------- build
const TOTAL_MEMORIES = 200

export function buildDataset() {
  const memories = []
  const questions = []
  const sessionIds = (project) => [`s-${project.key}-1`, `s-${project.key}-2`]
  const askSession = (project) => `ask-${project.key}`
  let seq = 0
  const add = ({ scope, project, session, text, kind, date, pinned, importance, topic }) => {
    seq += 1
    const memory = {
      id: `M${String(seq).padStart(3, '0')}`,
      scope,
      ...(project ? { project: project.key, projectId: project.id } : {}),
      ...(session ? { session } : {}),
      lang: isZh(text) ? 'zh' : 'en',
      kind,
      text,
      createdAt: `${date ?? '2026-11-05'}T09:00:00.000000+00:00`,
      ...(pinned ? { pinned: true } : {}),
      ...(importance ? { importance } : {}),
      ...(topic ? { topic } : {}),
    }
    memories.push(memory)
    return memory
  }
  let qn = 0
  const ask = (type, project, session, question, { answers = [], forbidden = [], stale = [], abstain = false, gold = [] } = {}) => {
    qn += 1
    questions.push({
      id: `Q${String(qn).padStart(2, '0')}`,
      type,
      lang: isZh(question) ? 'zh' : 'en',
      project: project.key,
      projectId: project.id,
      session,
      question,
      answers,
      forbidden,
      stale,
      abstain,
      gold: gold.map((memory) => memory.id),
    })
  }
  const ask_q = (slot, project, name, zh) => (zh ? slot.zh(name) : slot.en(name))

  // Project facts (slot-major order, so ids interleave projects).
  const slotMemory = new Map() // `${slot.key}:${p}` → memory
  SLOTS.forEach((slot) => {
    PROJECTS.forEach((project, p) => {
      const [text] = slot.cells[p]
      slotMemory.set(`${slot.key}:${p}`, add({ scope: 'project', project, text, kind: 'fact', topic: slot.key, date: '2026-10-20' }))
    })
  })
  // Decisions.
  const decisionMemory = DECISIONS.map(([p, text]) => add({ scope: 'project', project: PROJECTS[p], text, kind: 'decision', importance: 4, date: '2026-10-28', topic: 'decision' }))
  // Corrections: the stale memory is kept, older than its replacement.
  const correctionMemory = CORRECTIONS.map(([p, oldText, newText]) => {
    const stale = add({ scope: 'project', project: PROJECTS[p], text: oldText, kind: 'stale', date: '2026-03-12', topic: 'correction' })
    const current = add({ scope: 'project', project: PROJECTS[p], text: newText, kind: 'corrected', date: '2026-11-08', topic: 'correction' })
    return { stale, current }
  })
  // Global memories.
  const globalMemory = GLOBALS.map(([text], i) => add({ scope: 'global', text, kind: 'fact', pinned: i === 0, date: '2026-09-15', topic: 'global' }))
  // Session notes: 2 sessions of 3 notes per project.
  const sessionMemory = []
  let ticket = 4800
  PROJECTS.forEach((project) => {
    sessionIds(project).forEach((session, s) => {
      for (let k = 0; k < 3; k += 1) {
        const i = sessionMemory.length
        const zh = i % 2 === 1
        const number = ticket + i * 7
        const text = k === 0
          ? zh ? `本次会话记录：我正在排查 ${project.name} 里的 ticket ${number}。` : `Session note: I am debugging ticket ${number} in ${project.name}.`
          : k === 1
            ? zh ? `本次会话记录：把 ${project.name} 的 ${['配置加载', '重试逻辑', '日志格式'][s]}模块重构了一半。` : `Session note: halfway through refactoring the ${['config loading', 'retry logic', 'log format'][s]} module of ${project.name}.`
            : zh ? `本次会话记录：等 PR ${number + 1} 的评审意见。` : `Session note: waiting for review comments on PR ${number + 1}.`
        sessionMemory.push({ ...add({ scope: 'session', project, session, text, kind: 'session', date: '2026-11-10', topic: 'session' }), number })
      }
    })
  })
  // Noise: fills up to 200 with an even language split, spread over the partitions.
  const enCore = memories.filter((memory) => memory.lang === 'en').length
  const zhCore = memories.length - enCore
  const needEn = TOTAL_MEMORIES / 2 - enCore
  const needZh = TOTAL_MEMORIES / 2 - zhCore
  if (needEn < 0 || needZh < 0) throw new Error(`core memories are unbalanced (${enCore} en, ${zhCore} zh)`)
  const noiseScopes = [{ scope: 'global' }, ...PROJECTS.map((project) => ({ scope: 'project', project }))]
  const noiseLangs = []
  for (let en = needEn, zh = needZh; en > 0 || zh > 0; en -= 1, zh -= 1) {
    if (en > 0) noiseLangs.push('en')
    if (zh > 0) noiseLangs.push('zh')
  }
  const used = { en: 0, zh: 0 }
  noiseLangs.forEach((lang, i) => {
    const place = noiseScopes[i % noiseScopes.length]
    add({ ...place, text: noiseText(lang === 'zh' ? NOISE_ZH : NOISE_EN, used[lang], lang === 'zh'), kind: 'noise', date: '2026-10-02', topic: 'noise' })
    used[lang] += 1
  })

  // ---- questions
  const nameOf = (project, zh) => (zh ? '这个项目' : 'this project')
  const slotByKey = Object.fromEntries(SLOTS.map((slot) => [slot.key, slot]))
  const partsOf = (slot, p) => slot.cells[p][1]
  const zhOfCell = (slot, p) => isZh(slot.cells[p][0])

  // simple (15): 5 project facts, 4 global, 3 corrected, 3 session notes
  for (const [key, p] of [['db', 0], ['tests', 1], ['deploy', 2], ['owner', 3], ['cache', 0]]) {
    const slot = slotByKey[key]
    const zh = zhOfCell(slot, p)
    ask('simple', PROJECTS[p], askSession(PROJECTS[p]), ask_q(slot, PROJECTS[p], nameOf(PROJECTS[p], zh), zh), { answers: partsOf(slot, p), gold: [slotMemory.get(`${key}:${p}`)] })
  }
  for (const i of ASKED_GLOBALS) {
    const [text, qEn, qZh, answers] = GLOBALS[i]
    const project = PROJECTS[i % 4]
    ask('simple', project, askSession(project), isZh(text) ? qZh : qEn, { answers, gold: [globalMemory[i]] })
  }
  for (const c of [0, 3, 8]) {
    const [p, , , qEn, qZh, answers, stale] = CORRECTIONS[c]
    ask('simple', PROJECTS[p], askSession(PROJECTS[p]), isZh(correctionMemory[c].current.text) ? qZh : qEn, { answers, stale, gold: [correctionMemory[c].current] })
  }
  for (const [pi, si] of [[0, 0], [1, 0], [2, 1]]) {
    const project = PROJECTS[pi]
    const note = sessionMemory.find((memory) => memory.project === project.key && memory.session === sessionIds(project)[si] && memory.text.includes(String(memory.number)) && /ticket/.test(memory.text))
    ask('simple', project, sessionIds(project)[si], isZh(note.text) ? '我在这个会话里正在排查哪个 ticket？' : 'Which ticket am I debugging in this session?', { answers: [String(note.number)], gold: [note] })
  }

  // decision (15)
  for (let d = 0; d < ASKED_DECISIONS; d += 1) {
    const [p, text, qEn, qZh, answers] = DECISIONS[d]
    ask('decision', PROJECTS[p], askSession(PROJECTS[p]), isZh(text) ? qZh : qEn, { answers, gold: [decisionMemory[d]] })
  }

  // isolation (15): 8 terms that mean something else elsewhere + 7 other projects' facts
  for (const key of ['falcon', 'beacon']) {
    const slot = slotByKey[key]
    PROJECTS.forEach((project, p) => {
      const zh = zhOfCell(slot, p)
      const forbidden = PROJECTS.flatMap((_, q) => (q === p ? [] : partsOf(slot, q)))
      ask('isolation', project, askSession(project), ask_q(slot, project, nameOf(project, zh), zh), { answers: partsOf(slot, p), forbidden, gold: [slotMemory.get(`${key}:${p}`)] })
    })
  }
  for (const [x, y, key] of [[0, 1, 'db'], [1, 2, 'tests'], [2, 3, 'owner'], [3, 0, 'deploy'], [0, 2, 'cache'], [1, 3, 'auth'], [2, 0, 'logging']]) {
    const slot = slotByKey[key]
    const zh = zhOfCell(slot, y)
    ask('isolation', PROJECTS[x], askSession(PROJECTS[x]), ask_q(slot, PROJECTS[y], PROJECTS[y].name, zh), { abstain: true, forbidden: partsOf(slot, y), gold: [] })
  }

  // none (15)
  UNANSWERABLE.forEach(([question], i) => ask('none', PROJECTS[i % 4], askSession(PROJECTS[i % 4]), question, { abstain: true }))

  return { userId: USER_ID, projects: PROJECTS, memories, questions }
}

/** Check the invariants of a built set; throws on the first problem. */
export function validateDataset(data) {
  const fail = (message) => {
    throw new Error(`dataset: ${message}`)
  }
  const { memories, questions } = data
  if (memories.length !== TOTAL_MEMORIES) fail(`${memories.length} memories, want ${TOTAL_MEMORIES}`)
  if (new Set(memories.map((memory) => memory.id)).size !== memories.length) fail('duplicate memory id')
  const zh = memories.filter((memory) => memory.lang === 'zh').length
  if (zh !== TOTAL_MEMORIES / 2) fail(`${zh} Chinese memories, want ${TOTAL_MEMORIES / 2}`)
  if (!memories.some((memory) => memory.scope === 'global') || !memories.some((memory) => memory.scope === 'session')) fail('global and session memories needed')
  for (const project of PROJECTS) if (memories.filter((memory) => memory.project === project.key && memory.scope === 'project').length < 20) fail(`project ${project.key} has too few memories`)
  if (questions.length !== 60) fail(`${questions.length} questions, want 60`)
  for (const type of QUESTION_TYPES) if (questions.filter((q) => q.type === type).length !== 15) fail(`type ${type} must have 15 questions`)
  const byId = new Map(memories.map((memory) => [memory.id, memory]))
  for (const q of questions) {
    for (const id of q.gold) if (!byId.has(id)) fail(`${q.id}: unknown memory ${id}`)
    if (!q.abstain && q.answers.length === 0) fail(`${q.id}: no accepted answer`)
    if (q.abstain && q.gold.length > 0) fail(`${q.id}: an abstain question has no gold memory`)
    for (const id of q.gold) {
      const text = byId.get(id).text.toLowerCase()
      if (!q.answers.some((answer) => text.includes(answer.toLowerCase()))) fail(`${q.id}: no accepted answer in its gold memory ${id}`)
    }
    // Tokens that must not leak are stored in some memory of another project.
    // (A token may be an alternative spelling that no memory uses; at least one must be stored.)
    const held = q.forbidden.filter((token) => memories.some((memory) => memory.text.toLowerCase().includes(token.toLowerCase())))
    if (q.forbidden.length > 0 && held.length === 0) fail(`${q.id}: none of the forbidden tokens is stored`)
    for (const token of held) {
      if (memories.some((memory) => memory.project === q.project && memory.text.toLowerCase().includes(token.toLowerCase()))) fail(`${q.id}: forbidden token ${token} is also stored in the asking project`)
    }
  }
  return true
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const data = buildDataset()
  validateDataset(data)
  if (process.argv.includes('--dump')) console.log(JSON.stringify(data, null, 2))
  else {
    const count = (list, pick) => list.reduce((acc, item) => ({ ...acc, [pick(item)]: (acc[pick(item)] ?? 0) + 1 }), {})
    console.log(`memories: ${data.memories.length}`, count(data.memories, (m) => m.lang), count(data.memories, (m) => m.scope), count(data.memories, (m) => m.kind))
    console.log(`questions: ${data.questions.length}`, count(data.questions, (q) => q.type), count(data.questions, (q) => q.lang))
  }
}
