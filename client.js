window.__ModuleLoader__.load({
  id: 'dsh-mem0',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } = React

    /** Browser locale namespace owned by this page. */
    const NS = 'dsh-mem0.settings'
    const PKG = 'dsh-mem0'
    /** Host plugin entry id declared by cordis.patch.yml. */
    const ENTRY_ID = 'dsh-mem0'
    /** Relative routes registered by lib/gui-routes.js. */
    const STATUS_PATH = 'dsh-mem0/gui/status'
    const TEST_PATH = 'dsh-mem0/gui/test'
    const ACTIVITY_PATH = 'dsh-mem0/gui/activity'
    const HYGIENE_PATH = 'dsh-mem0/gui/hygiene'
    const MEMORIES_PATH = 'dsh-mem0/gui/memories'
    const PROFILE_PATH = 'dsh-mem0/gui/profile'
    const SETUP_PATH = 'dsh-mem0/gui/setup'
    const PROFILE_PATCH_PATH = 'dsh-mem0/gui/profile-patch'
    const FAILURES_PATH = 'dsh-mem0/gui/failures'
    const SESSION_SCOPE_PATH = 'dsh-mem0/gui/session-scope'
    /** Kind classification: the model in force, runs, undo, a memory's kind by hand (lib/kind-routes.js). */
    const KIND_PATH = 'dsh-mem0/gui/kind'
    const SERVER_PROBE_PATH = 'dsh-mem0/gui/server-probe'
    const SERVER_SETUP_CHECK_PATH = 'dsh-mem0/gui/server-setup-check'
    /** "Ask DSH to diagnose" and "Copy diagnosis" (lib/diagnose-routes.js). */
    const DIAGNOSE_PATH = 'dsh-mem0/gui/diagnose'

    // The settings page's UI strings live only here (en + zh, same keys;
    // test/client.test.js checks parity). locale/*.json carry just the package
    // title and description the host shows in its plugin list, so they do not
    // duplicate these. The host loader runs one self-contained client.js per
    // plugin (sibling files only arrive as async build chunks), which is why
    // the page stays one file without a build step.
    const en = {
      title: 'Mem0 Memory',
      storageHint: 'Choose where memories are stored. Changes apply immediately after saving.',
      checkAgain: 'Check again',
      checking: 'Checking connection…',
      statusReady: 'Connected',
      statusDegraded: 'Not connected',
      statusUnknown: 'Status unavailable',
      statusBackend: 'Backend',
      statusEndpoint: 'Endpoint',
      statusBackendChoice: 'Why this backend',
      backendChoiceAutoEnv: 'Auto: {env} is set in the environment, so memories are sent to the Mem0 Platform ({endpoint}). Pick a backend below to override.',
      backendChoiceAutoKey: 'Auto: an API key is configured, so memories are sent to the Mem0 Platform ({endpoint}).',
      backendChoiceAutoCredentials: 'Auto: {env} is stored in DSH credentials, so memories are sent to the Mem0 Platform ({endpoint}).',
      backendChoiceAutoUrl: 'Auto: a custom server address is configured ({endpoint}).',
      backendChoiceAutoOss: 'Auto: a local Mem0 OSS config was found; memories stay on this machine.',
      backendChoiceAutoOssEnv: 'Auto: a local Mem0 OSS config was found; memories stay on this machine. {env} is set in the environment but is not used; pick Mem0 Platform below to use it.',
      backendChoiceAutoDefault: 'Auto: nothing else is configured, so the Mem0 Platform ({endpoint}) is used. It needs an API key.',
      translateMemories: 'Translate memories on this page',
      translateMemoriesHint: 'Off by default. When on, memory text shown here is sent to DSH’s current default model (which may be a cloud model) for translation, and translations are cached in the profile folder.',
      progressiveTools: 'Layered memory lookup',
      progressiveToolsHint: 'Off by default. When on, the model can fetch memories in layers: a short list first, then the full text of the ones it picks. Takes effect from the next turn. Same setting as progressiveTools in the config file.',
      captureStrataFolds: 'Save dsh-strata fold summaries',
      captureStrataFoldsHint: 'Off by default. Needs Automatic capture and the dsh-strata plugin. Also saves each first-level fold summary that Strata writes, a cleaner second copy of turns already captured; Mem0 dedupes repeated facts.',
      captureSlateMilestones: 'Save milestones from dsh-slate',
      captureSlateMilestonesHint: 'On by default. Needs the local backend with project partitions on. When you click "Save to memory" on a verified milestone in Slate, it is stored as written (no extraction) in that project. Separate from Automatic capture.',
      slateSupersedeGlobal: 'Also mark global memories outdated when Slate replaces a rule',
      slateSupersedeGlobalHint: 'Off by default; with it off, nothing changes from 0.6.4. When Slate supersedes, deletes or un-promotes a rule or decision, also mark the matching global memory and the matching memory on the self-hosted server as outdated. Matched by exact Slate id only, never by summary. Platform is not supported yet and is skipped.',
      slateSupersedeGlobalPlatformHint: 'This feature does not support Platform yet. Switch to the local or server backend to use it.',
      familyTitle: 'Works with',
      familyState_linked: 'Linked',
      familyState_installed: 'Installed',
      familyState_absent: 'Not installed',
      familySlate_linked: "Slate's board shows this project's background",
      familySlate_installed: 'Slate shows the project background only with per-project local storage',
      familySlate_absent: 'install it to see the project background on its board',
      familyStrata_linked: 'recall shrinks when the context is tight',
      familyStrata_linkedFolds: "recall shrinks when the context is tight; Strata's fold summaries are saved to memory",
      familyStrata_installed: 'recall limits apply once Strata is updated',
      familyStrata_installedError: 'Strata could not be read; it is checked again on the next refresh',
      familyStrata_absent: 'with it installed, recall shrinks when the context is tight',
      activityBudget: 'recall budget',
      hygieneItemDuplicate: 'duplicate',
      hygieneItemModel: 'outdated (model)',
      hygieneItemMerged: 'merged',
      hygieneItemImportance: 'importance {level}',
      statusCollection: 'Collection',
      statusUser: 'User',
      statusAgent: 'Agent',
      statusMem0: 'Mem0',
      statusMem0Native: 'native port of mem0 {version}',
      statusStore: 'Memory store',
      statusVectorStore: 'Vector store',
      statusLlm: 'Extraction LLM',
      statusLlmMissing: 'not configured',
      statusEmbedder: 'Embedder',
      statusKey: 'API key',
      keySet: 'configured',
      keyUnset: 'not configured',
      backendTitle: 'Backend',
      backendAuto: 'Auto detect',
      backendPlatform: 'Mem0 Platform',
      backendServer: 'Self-hosted server',
      backendOss: 'Local OSS',
      backendAutoHint: 'API key → Platform; custom base URL → Server; local Mem0 config → OSS.',
      backendPlatformHint: 'Use the managed Mem0 Platform API. All you need is an API key.',
      backendServerHint: 'Connect to a self-hosted Mem0 REST server.',
      backendOssHint: 'Keep memories in a local SQLite file, with your own embedding model and extraction LLM. No Python, no Qdrant.',
      apiKey: 'API key',
      apiKeyHint: 'Stored as a secret. Leave blank to keep the current key.',
      apiKeySet: 'A key is configured. Leave blank to keep it.',
      apiKeyUnset: 'No key configured.',
      clearKey: 'Clear saved key',
      apiKeyEnv: 'API key environment variable',
      apiKeyEnvHint: 'Used when the API key field is empty: looked up in DSH credentials (~/.dsh/.credentials.yaml), then in the environment.',
      baseUrl: 'Base URL',
      baseUrlPlatformHint: 'Leave blank for https://api.mem0.ai.',
      baseUrlServerHint: 'Example: http://127.0.0.1:8888',
      authType: 'Authentication',
      authApiKey: 'X-API-Key',
      authBearer: 'Bearer token',
      authToken: 'Token',
      authNone: 'No authentication',
      storePath: 'Memory database file',
      storePathHint: 'Leave blank to use the default path.',
      ossConfigHint: 'The embedding model and the extraction LLM are set with the local setup wizard; it writes the "dsh_mem0" block of ~/.dsh/mem0/oss.json and stores keys in DSH credentials.',
      identityTitle: 'Memory owner',
      userId: 'User ID',
      userIdHint: 'Memories belong to this id (default dsh-user). If several people share one Mem0 Platform project or server, give each person their own id. Changing it later hides the memories stored under the old id.',
      agentId: 'Agent ID',
      autoRecall: 'Automatic recall',
      autoRecallHint: 'Search relevant memories before each model request.',
      autoCapture: 'Automatic capture',
      autoCaptureHint: 'Save facts from completed turns in the background.',
      announceToAgent: 'Tell the agent memory is available',
      announceToAgentHint: 'Adds a short memory capability note to the system prompt.',
      includeSubagents: 'Include subagents',
      includeSubagentsHint: 'Allow automatic memory for delegated agents too.',
      maintenanceHint: 'A compact profile is rebuilt from stored facts, and a weekly hygiene pass removes duplicates and keeps the plugin’s own memories within budget (memories from other apps are never deleted). No extra model calls are made.',
      captureFilter: 'Capture filter',
      captureFilterHint: 'Heuristic skips greetings, short acknowledgements and command-only turns.',
      captureFilterHeuristic: 'Heuristic (recommended)',
      captureFilterOff: 'Capture every completed turn',
      profileEnabled: 'Build a compact user profile',
      profileEnabledHint: 'Derive a short profile from memories and inject it before relevant memories.',
      profileBudgetTokens: 'Profile budget (tokens)',
      profileBudgetTokensHint: 'Upper bound for the injected profile, 128–8000.',
      memoryBudgetTokens: 'Recall memory budget (tokens)',
      memoryBudgetTokensHint: 'Token limit for the recalled memories injected each turn, 128–20000 (CJK ≈ 1 token per character, Latin ≈ 4 characters per token).',
      storeSafetyLimit: 'Safety limit (memories)',
      storeSafetyLimitHint: 'Above this count hygiene warns; it never deletes for size. Default 20000.',
      importanceWeight: 'Importance weight in recall',
      importanceWeightHint: 'How much the importance rated by hygiene reorders recall, 0–1 (0 = off). Default 0.2.',
      projectPartitions: 'Partition by project',
      projectPartitionsHint: 'On: memories made in a project stay in that project, and recall reads the current project, this session and global. Off: new memories all go to global and recall reads only global and this session; existing project memories are kept unchanged and come back when you turn this on again. Project memories never move to global on their own. Takes effect from the next turn.',
      projectRecallBoost: 'Current project weight in recall',
      projectRecallBoostHint: 'Recall reads the current project and global memories together; the project’s scores are multiplied by this, 1–2 (1 = no preference). Default 1.1.',
      modelHygiene: 'Model-led hygiene',
      modelHygieneHint: 'Hygiene asks the model currently set in DSH to merge, retire and rate memories; scripts dedupe and check every action. The calls are billed to your provider in DSH and do not appear in DSH usage statistics; each report shows the tokens used. Off: script checks only.',
      hygieneEnabled: 'Weekly memory hygiene',
      hygieneEnabledHint: 'Runs at startup when due and hourly checks afterwards. Automatic passes only preview deletes and merges until you confirm a manual run; while previewing they still rate importance, which only changes the order.',
      hygieneIntervalDays: 'Hygiene interval (days)',
      hygieneIntervalDaysHint: 'Default 7 days, 1–90.',
      hygieneLastRun: 'Last run',
      hygieneNextRun: 'Next run',
      hygieneNever: 'never',
      hygieneDue: 'due now',
      hygieneProfile: 'Profile',
      hygieneRun: 'Run hygiene now',
      hygieneRunning: 'Running…',
      hygieneOk: 'Hygiene completed',
      hygieneFailed: 'Hygiene failed',
      hygieneReport: 'Scanned {scanned}, duplicates {duplicates}, merged {merged}, deleted {deleted}, failed {failed}.',
      hygieneModelOk: 'Model review: {calls} {calls|call|calls}, {tokens} {tokens|token|tokens}.',
      hygieneModelOff: 'Model review is off: script checks only.',
      hygieneModelDegraded: 'This pass ran the script checks only: {reason}.',
      hygieneModelReason_NO_SERVICE: 'DSH model service not available',
      hygieneModelReason_NO_MODEL: 'no model is selected in DSH',
      hygieneModelReason_NO_ADAPTER: 'the selected provider is not set up',
      hygieneModelReason_MISSING_CREDENTIAL: 'the provider has no API key',
      hygieneModelReason_AUTH: 'the provider refused the API key',
      hygieneModelReason_INVALID_CREDENTIAL: 'the provider refused the API key',
      hygieneModelReason_TRANSPORT: 'the provider could not be reached',
      hygieneModelReason_TIMEOUT: 'the model did not answer in time',
      hygieneModelReason_RATE_LIMIT: 'rate limited by the provider',
      hygieneModelReason_QUOTA: 'the provider quota is used up',
      hygieneModelReason_ACCOUNT_QUOTA: 'the provider account has no balance',
      hygieneModelReason_BAD_JSON: 'the model did not answer in the required format',
      hygieneModelReason_UNKNOWN_MODEL: 'the model selected in DSH does not exist',
      hygieneModelReason_CONTEXT_WINDOW_EXCEEDED: 'a group of memories is too long for the model',
      hygieneModelReason_UNSUPPORTED_REASONING_EFFORT: 'the model refused the reasoning setting',
      hygieneModelReason_MAX_TOKENS: 'the model answer was cut off',
      hygieneModelReason_LLM_FAILED: 'the model call failed',
      hygieneModelReasonOther: 'the model call failed (code {code})',
      hygieneModelPartial: 'Calls answered before that were used.',
      hygieneModelBad: '{count} {count|call|calls} answered in the wrong format and {count|was|were} skipped.',
      hygieneModelSkipped: '{count} {count|call|calls} failed twice and {count|is|are} skipped until {count|its|their} memories change.',
      hygieneModelUnmetered: 'Some calls reported no token usage; the total is incomplete.',
      hygieneModelSuspicious: '{count} {count|answer|answers} wanted to delete a whole group and {count|was|were} dropped.',
      hygieneModelDeferred: '{count} {count|delete waits|deletes wait} for the next pass (at most 20 per pass).',
      hygienePending: '{count} new or changed {count|memory|memories} still to review; the next pass comes in a day.',
      hygienePendingSlow: '{count} new or changed {count|memory|memories} still to review.',
      hygieneMergesPending: '{count} {count|merge is|merges are} written but not confirmed yet; {count|its|their} sources stay until a later pass.',
      hygieneScanLimited: 'Only the {limit} {limit|memory|memories} the backend listed {limit|was|were} checked; there may be others.',
      hygieneBusy: 'A hygiene pass is running. Try again when it has finished.',
      hygieneModelStarting: 'The model service is still starting. Please try again shortly.',
      hygieneUnconfigured: 'Mem0 is not set up yet; run hygiene once it is. Set it up with the card at the top.',
      hygieneOverLimit: 'More than {limit} memories are stored (the safety limit). Nothing was deleted for size; review them in the memory list.',
      hygieneMergeDetails: 'Merges',
      hygieneImportanceDetails: 'Importance',
      hygieneLastReport: 'Last hygiene report',
      hygieneReasonSchedule: 'Scheduled',
      hygieneReasonStartup: 'Startup',
      hygieneReasonManual: 'Manual',
      hygieneDetails: 'Report details',
      hygieneReportWindow: 'Run time',
      hygieneReportDuration: 'Duration',
      hygieneReportStore: 'Stored memories',
      hygieneReportStoreTokens: 'Stored tokens',
      hygieneReportListed: 'Listed memories',
      hygieneReportListedTokens: 'Listed tokens',
      hygieneReportProfile: 'Memory summary',
      hygieneDuplicateDetails: 'Duplicate details',
      hygienePrunedDetails: 'Budget-pruned details',
      hygieneDeletedDetails: 'Deleted details',
      hygieneFailedDetails: 'Failed details',
      hygieneNoDetails: 'None',
      hygieneLegacyDetails: 'This report was created by an older version; only summary counts are available.',
      hygienePreviewing: 'Checking…',
      hygieneConfirm: 'Hygiene will permanently delete {planned} {planned|memory|memories} written by this plugin ({merges} {merges|merge|merges}: each writes one merged memory and deletes its sources). Memories from other apps and pinned memories are never deleted. This cannot be undone. Continue?',
      hygieneNothingToDelete: 'Nothing to delete.',
      hygieneCancelled: 'Cancelled, nothing deleted.',
      hygienePreviewTag: 'Preview, nothing deleted',
      hygienePlannedDetails: 'Would delete',
      hygieneForeign: '{foreign} {foreign|memory|memories} from other apps {foreign|was|were} left untouched.',
      advanced: 'Advanced options',
      captureMaxChars: 'Capture length limit',
      captureMaxCharsHint: 'Characters per message when capturing, 50–4000.',
      recallTopK: 'Recall results',
      recallTopKHint: 'Number of memories returned per automatic recall, 1–20.',
      timeoutMs: 'Request timeout (ms)',
      timeoutMsHint: 'Timeout for each backend request on every backend (tools, listing, hygiene), 1–300000. Memory writes and automatic recall have their own limits.',
      recallTimeoutMs: 'Recall timeout (ms)',
      recallTimeoutMsHint: 'Automatic recall gives up after this and the turn continues without memories, 100–60000.',
      captureTurnDedupThreshold: 'Same-turn duplicate threshold',
      captureTurnDedupThresholdHint: 'Local backend: a captured fact at least this similar (cosine, 0.5–1) to a memory mem0_add stored in the same turn, or to another fact of the same capture, is not stored; nor is one that only restates such a memory (every word already in it, cosine at least 0.75). Older memories are checked for exact copies only, so corrections are kept. 0 = off (exact duplicates only, like Mem0). Default 0.93.',
      embedderKeepAlive: 'Ollama keep_alive',
      embedderKeepAliveHint: 'Local backend with Ollama: how long Ollama keeps the embedding model loaded, e.g. 30m, 2h, -1 (always). Empty = Ollama default (5m). Default 30m.',
      addTimeoutMs: 'Write timeout (ms)',
      addTimeoutMsHint: 'Timeout for storing memories, which may run LLM fact extraction, 1000–600000.',
      embedderColdStartTimeoutMs: 'Local embedder cold-start timeout (ms)',
      embedderColdStartTimeoutMsHint: 'Local backend: timeout for start-up warm-up and the first embedding of a write while a local model (e.g. Ollama bge-m3) loads, 1000–300000. Default 90000.',
      enabled: 'Enable Mem0 memory',
      enabledHint: 'Turn the whole plugin off without uninstalling it.',
      save: 'Save settings',
      saving: 'Saving…',
      saved: 'Saved. Applying…',
      test: 'Test connection',
      testing: 'Testing…',
      testOk: 'Connection successful',
      testFailed: 'Connection failed',
      unsaved: 'Unsaved changes',
      unavailable: 'This plugin is not active, so its settings cannot be edited.',
      readOnly: 'This profile does not accept configuration writes.',
      saveFailed: 'Could not save settings.',
      invalidNumber: 'Please enter a valid whole number.',
      loadFailed: 'Could not read plugin settings.',
      whatNext: 'After saving, use the memories tools in chat, or open a new conversation to start automatic recall.',
      activityTitle: 'Memory activity',
      activityCapture: 'Automatic capture',
      activityRecall: 'Automatic recall',
      activityQueued: 'Queued',
      activitySaving: 'Saving',
      activitySaved: 'Saved',
      activityNothingNew: 'Nothing new',
      activityExtracting: 'Extracting',
      activitySkipped: 'Skipped',
      activityStarting: 'Opening the memory store',
      skipReason_low_value: 'Too short or not worth remembering (capture filter)',
      skipReason_empty: 'Nothing left to save after redaction',
      skipReason_queue_full: 'Capture queue full (3 waiting)',
      skipReason_budget: 'No recall budget left this turn (dsh-strata)',
      skipReason_circuit_open: 'Paused after repeated failures (circuit breaker)',
      circuitRemaining: 'resumes in {time}',
      circuitTrippedBy: 'Tripped by: {kind} · {component} · {message} ({at})',
      captureFacts: 'Extracted {facts}: added {add}, updated {update}, already known {none}',
      captureFactsDeleted: ', deleted {delete}',
      captureFactsSimilar: ' ({similar} of them close to a memory written this turn, not stored again)',
      captureMetaDropped: '{count} {count|sentence|sentences} of the reply (memory confirmations, tool or screenshot notes) {count|was|were} not sent to extraction',
      recallTimings: 'Time per step: {steps}',
      recallTimingsTotal: '{total} ms in all',
      timingStep_openMs: 'store open',
      timingStep_credentialMs: 'key lookup',
      timingStep_embedMs: 'embedding',
      timingStep_searchMs: 'SQLite search',
      timingStep_rerankMs: 'rerank',
      timingStep_injectMs: 'build block',
      timingStep_otherMs: 'other',
      recallSlowEmbed: 'Most of the time went to the embedding model. A local model may have been unloaded: see "Slow recall" in the README.',
      captureNoFacts: 'No new facts extracted (nothing worth keeping, or already known)',
      captureEvents: 'added {add}, updated {update}, deleted {delete}',
      retryPending: 'Not delivered; retrying once',
      retryPendingColdStart: 'Embedding model may still be loading; retrying once',
      retryPendingExtraction: 'LLM answer unusable ({reason}); retrying once',
      retryPendingBudget: 'LLM answer cut off at its output limit; retrying once with max_tokens {tokens}',
      extractStatsOutput: 'output {completion}/{max} tokens',
      extractStatsReasoning: '{reasoning} thinking',
      retrySaved: 'Saved after one retry',
      retryPartial: 'The LLM answer was cut off twice, so the turn was read in two halves; one half could not be read and was not saved',
      retryFailed: 'Retry failed too',
      dockCircuitOpen: 'Memory paused',
      dockCaptureSkippedShort: 'Capture skipped (too short)',
      sidecarExitCode: 'code {code}',
      sidecarExitSignal: 'signal {signal}',
      storeTitle: 'Local memory store',
      storeFile: 'File: {path}',
      storeOpen: 'Open',
      storeClosed: 'Not open yet (opens with the next memory call)',
      storeLastFailure: 'Last failure to open ({at}, {code}): {reason}',
      storeConfigErrorNoRetry: 'Configuration error: not retried until the settings or oss.json change.',
      storeConfigHint: 'Embedder and LLM: "dsh_mem0" block of ~/.dsh/mem0/oss.json.',
      failureExit: 'process exit {how}, up {uptime}',
      failureRetryFailed: 'retry failed',
      activitySearching: 'Searching',
      activityOk: 'Recalled',
      activityError: 'Failed',
      activityNever: 'Not yet',
      activityErrorCapture: 'This automatic save failed: {reason}.',
      activityErrorRecall: 'This automatic recall failed: {reason}.',
      activityErrorDetails: 'Details',
      activityMessages: 'messages',
      activityWritten: 'written',
      activityReturned: 'returned',
      activityEvent: 'event',
      activityEmpty: 'No automatic memory activity yet. Finish one conversation and capture/recall results will appear here.',
      dockIdle: 'Mem0 ready',
      dockDisabled: 'Mem0 off',
      dockCaptureSaving: 'Saving memory',
      dockCaptureQueued: 'Memory queued',
      dockCaptureExtracting: 'Extracting memory',
      dockCaptureSaved: 'Memory saved',
      dockCaptureNothingNew: 'Nothing new to remember',
      dockCaptureSkipped: 'Capture skipped',
      dockRecallSearching: 'Recalling memory',
      dockRecallOk: 'Memory recalled',
      dockError: 'Memory failed',
      dockStatusUnavailable: 'Status unavailable',
      dockStatusUnavailableDetail: 'Could not read the Mem0 plugin status from DSH. This is not a memory failure: the plugin or DSH did not answer.',
      dockLatestFailure: 'Latest memory failure',
      dockNoFailureDetail: 'No failure details recorded.',
      failuresTitle: 'Recent failures',
      failuresHint: 'The last 20 failures, newest first. Kept across restarts; once the same kind of call succeeds, a failure is marked recovered and its record stays.',
      failureRecovered: 'Recovered · {time}',
      failuresEmpty: 'No memory failures recorded.',
      failureKind_capture: 'Capture',
      failureKind_recall: 'Recall',
      failureKind_summary: 'Summary',
      failureKind_maintenance: 'Maintenance',
      failureCause_timeout: 'Timeout',
      failureCause_connection: 'Connection failed',
      failureCause_auth: 'Auth or quota',
      failureCause_circuit: 'Circuit breaker skip',
      failureCause_extraction: 'LLM extraction failed',
      extractReason_not_json: 'answer was not JSON',
      extractReason_empty: 'empty answer',
      extractReason_truncated: 'answer cut off (truncated JSON)',
      extractReason_refusal: 'model refused',
      failureCause_other: 'Other error',
      failureCause_startup: 'Local backend failed to start',
      failureCause_config: 'Configuration error',
      failureHintUnreachable: '{component} unreachable at {endpoint}. Is it running? On Windows, a port in a reserved range fails to bind (os error 10013 in the service log): see the README, Windows troubleshooting.',
      failureHintOutputLimit: "The LLM answer reached its output limit (max_tokens {n}): reasoning used up the output. Raise Mem0's llmMaxTokens (8000 or more), or set llmReasoningEffort to low; this is not DSH's model setting. Gateway: {detail}",
      configWarning: 'dsh-mem0 settings are missing from the profile: {fields}.',
      configWarningMissingBackup: 'dsh-mem0 settings are missing from the profile ({fields}): DSH desktop crash recovery moved cordis.patch.yml to {file} in the profile folder.',
      configWarningBackup: 'DSH desktop crash recovery moved cordis.patch.yml to {file} in the profile folder.',
      configWarningRestore: '"Restore dsh-mem0 settings from the backup" brings back only this plugin\'s settings; the host settings (language, theme) and other plugins\' settings are in that backup too and have to be copied back by hand.',
      bannerRestore: 'Restore dsh-mem0 settings from the backup',
      bannerDismiss: 'Dismiss',
      restoreDone: 'Restored {count} dsh-mem0 {count|setting|settings} from {file}.',
      restoreApiKey: 'The backup held an API key; it was not copied: enter it again.',
      restoreNothing: '{file} holds no dsh-mem0 settings to restore.',
      restoreFailed: 'Could not restore from the backup: {error}',
      upgradeLegacyQdrant: "Earlier memories are still in Qdrant ({endpoint}, collection {collection}). This version keeps memories in SQLite and does not read them; import them with the local setup wizard (step \"Import from old Qdrant\").",
      upgradeNoLocalConfig: 'No local backend settings were found in ~/.dsh/mem0/oss.json. Earlier versions fell back to reading settings from elsewhere; this one does not. Set it up again with the setup wizard.',
      wzOpen: "Local setup wizard",
      wzTitle: "Local setup wizard",
      wzIntro: "Set up the embedding model, the extraction LLM and the memory file. Nothing is saved until the self-test passes.",
      wzClose: "Close",
      wzDone: "Done",
      wzNext: "Next",
      wzBack: "Back",
      wzStepEmbedder: "Embedding model",
      wzStepLlm: "Extraction LLM",
      wzStepStore: "Memory file",
      wzStepSelfTest: "Self-test and save",
      wzStepMigrate: "Import from old Qdrant",
      wzCloud: "Cloud API (recommended)",
      wzLocal: "Local model",
      wzCloudHint: "Any OpenAI-compatible /embeddings API. The key is stored in DSH credentials, never in oss.json.",
      wzLocalHint: "A model served on this computer (Ollama or LM Studio). Nothing leaves the machine.",
      wzLocalHintMac: "A model served on this computer (Ollama, LM Studio or oMLX). Nothing leaves the machine.",
      wzPreset: "Suggested service",
      wzPresetCustom: "Other (type below)",
      wzProvider: "Server type",
      wzOpenAiCompatible: "OpenAI-compatible (LM Studio, oMLX, vLLM…)",
      wzBaseUrl: "Address",
      wzModel: "Model",
      wzModelTyped: "Model name",
      wzKey: "API key",
      wzKeyHint: "Stored in DSH credentials under the name below, never in oss.json.",
      wzKeyNewServer: "The server changed: type the key for this one. A stored key is only sent to the server it was saved for.",
      wzKeyStored: "A key is stored in DSH credentials as {ref}. Leave blank to keep it.",
      wzKeyRef: "Credential name",
      wzLiteral: "oss.json holds a plain-text key for this server: on save, store it in DSH credentials and remove it from oss.json",
      wzBackupHasKeys: "The backup {backup} still holds the plain-text key; delete it once everything works.",
      wzRefExists: "{ref} in DSH credentials already holds another key.",
      wzRefReplace: "Replace {ref}",
      wzDetect: "Detect local services",
      wzDetecting: "Detecting…",
      wzServiceUp: "{label} on port {port}: running, {count} {count|model|models}",
      wzServiceDown: "{label} on port {port}: {error}",
      wzUse: "Use",
      wzRecommended: "Suggested local models",
      wzModelDims: "{model} ({dims} dims)",
      wzModelDimsBest: "{model} ({dims} dims, recommended for Chinese and English)",
      wzReserved: "Windows: a service cannot listen on a port inside a range Windows reserved (Hyper-V, WSL, Docker) and fails with os error 10013. List the ranges in PowerShell, then pick a port outside them (for example above 15000):",
      wzTest: "Test",
      wzTesting: "Testing…",
      wzListModels: "List models",
      wzModelsEmbeddingGroup: "Embedding models",
      wzModelsOtherGroup: "Other models (may not be embedding models)",
      wzCheck: "Check",
      wzEmbedOk: "Works: {dims} dimensions.",
      wzStepCarried: "{name} · ✓ Keeping current settings",
      wzStepSelfTestMigrate: "Self-test, save and migrate memories",
      wzSaveMigrate: "Save and migrate {count} {count|memory|memories}",
      wzJumpHint: "Only the embedding model changed: steps 2 and 3 keep their current settings, so this goes straight to step 4.",
      wzRemindMigrate: "After a model change, save and migrate {count} {count|memory|memories} in step 4.",
      wzMigrateStepHint: "Self-test, then save, then recompute {count} {count|memory|memories} with the new model.",
      wzModelChange: "Embedding model: ",
      wzMigrateProgress: "Migrating: {done} / {total}",
      wzMigrateDone: "Saved. {count} {count|memory|memories} now use the new model's vectors.",
      wzDetails: "Details",
      wzDetailBackup: "Backup",
      wzDetailModel: "Model",
      wzDetailSaved: "Saved",
      wzDetailSelfTest: "What the self-test does",
      wzDetailMigrate: "What migration does",
      wzDetailMigrateText: "Backs up memory.sqlite first, then embeds 32 memories per call. Text and metadata stay the same.",
      reembedGoWizard: "Save and migrate in the wizard",
      reembedGoWizardHint: "The wizard has an unsaved new model; migration will use it.",
      qdrantFoldTitle: "Import from old Qdrant ({count} imported)",
      qdrantNotRunning: "Qdrant not running",
      qdrantAgainHint: "Importing again brings back memories deleted since.",
      qdrantAgain: "Import from Qdrant again",
      wzDimsDiffer: "The server returned {actual} dimensions, not {expected}.",
      wzOutDims: "Output dimensions (optional)",
      wzOutDimsHint: "Leave empty for the model's own size (no dimensions sent). A number from 1 to 65536 asks a model that can shorten its vectors (text-embedding-3, gemini-embedding) for that size.",
      wzOutDimsInvalid: "Enter a whole number from 1 to 65536, or leave it empty.",
      wzOutDimsProfile: "The DSH profile sets the output dimensions to {dims}; change it there. Tests and recomputing use {dims}.",
      wzErr_DIMS_INVALID: "Output dimensions must be a whole number from 1 to 65536, or empty",
      wzStoreMismatch: "The memory file holds {memories} {memories|memory|memories} embedded with {model} ({dims} dimensions). Switch back to that model, or keep this one: saving then recomputes {memories|its vector|their vectors}.",
      wzReembedOnSave: "Saving recomputes the {memories|vector|vectors} of {memories} {memories|memory|memories} first (the text is not changed; one embedder call per 32 memories). Until then everything keeps running as it is; the self-test uses a temporary file.",
      wzReembedDone: "Vectors recomputed: {count}.",
      wzProgress: "Working… {done}/{total}",
      wzCancel: 'Cancel',
      wzErr_CANCELLED: 'Cancelled; nothing was changed',
      wzErr_SAVE_OTHER_DONE: 'A save started earlier was still running; it has finished, but this draft was not saved. Check the settings and save again.',
      wzFailed: "Failed: {error}",
      wzAuthFailed: "The server refused the key (HTTP 401/403).",
      wzFail_authOmlx: "oMLX has API key verification on (HTTP {status}). Either: (1) put the value of auth.api_key in {file} into the API key field below, or click \"Read the key from oMLX\"; or (2) stop oMLX, set auth.skip_api_key_verification to true in that file, and start it again (this works only while oMLX listens on this computer only).",
      wzFail_authKeyOmlx: "oMLX refused this API key (HTTP {status}). Check that it matches auth.api_key in {file} (if oMLX was started with --api-key or OMLX_API_KEY, that key counts); or stop oMLX, set auth.skip_api_key_verification to true and start it again.",
      wzFail_authLmStudio: "LM Studio has Require Authentication on (HTTP {status}). Either: (1) create an API token in LM Studio under Developer → Server Settings and put it into the API key field below; or (2) turn off Require Authentication in the same place.",
      wzFail_authKeyLmStudio: "LM Studio refused this API token (HTTP {status}). A token is shown only once, when it is created: create a new one in LM Studio under Developer → Server Settings and put it into the API key field below.",
      wzFail_authOllama: "Ollama itself needs no API key: this HTTP {status} comes from a proxy or another program in front of it. Put the key that layer wants into the API key field below, or connect to Ollama's own port.",
      wzFail_authAny: "The service needs an API key (HTTP {status}). Put it into the API key field below.",
      wzFail_authKeyAny: "The server refused this API key (HTTP {status}). Check the key and its credential name.",
      wzOmlxRead: "Read the key from oMLX",
      wzOmlxReveal: "Show the settings file in Finder",
      wzOmlxRevealOther: "Show where the settings file is",
      wzOmlxReadOk: "Read the key from {file} (not shown). It is used for this setup only and stored in DSH credentials when you save.",
      wzOmlxRead_missing_file: "{file} was not found. If oMLX's base path was changed (or OMLX_BASE_PATH is set), the file is elsewhere. Put the value of auth.api_key into the API key field below yourself.",
      wzOmlxRead_no_permission: "No permission to read {file}. Put the value of its auth.api_key into the API key field below yourself.",
      wzOmlxRead_bad_json: "{file} is not valid JSON, so no key could be read. Put the value of auth.api_key into the API key field below yourself.",
      wzOmlxRead_no_field: "{file} has no auth.api_key. oMLX may have been started with --api-key or OMLX_API_KEY: put that key into the API key field below yourself.",
      wzOmlxRead_read_error: "Could not read {file} ({code}). Put the value of auth.api_key into the API key field below yourself.",
      wzOmlxRead_not_omlx: "Only an oMLX address (port 8000 on this computer) can have its key read.",
      wzOmlxRevealed: "{file} is shown in Finder.",
      wzOmlxFileAt: "Settings file: {file}",
      wzOmlxReveal_missing_file: "{file} was not found.",
      wzFail_notFoundSuggest: "Wrong address path (HTTP 404). An OpenAI-compatible address usually ends with /v1, for example {example}.",
      wzFail_notFound: "{service} answered HTTP 404{detail}. Check the address path and the model name: an OpenAI-compatible address usually ends with /v1, for example {example}.",
      wzFail_notFoundAny: "The server answered HTTP 404{detail}. Check the address path and the model name: an OpenAI-compatible address usually ends with /v1, for example {example}.",
      wzFail_notFoundOllama: "Ollama answered HTTP 404{detail}. Check the model name (download it with ollama pull first); an Ollama address has no path, for example http://127.0.0.1:11434.",
      wzFail_refused: "Nothing is running on {endpoint} (connection refused). Start {service} first, then try again.",
      wzFail_refusedAny: "Nothing is running on {endpoint} (connection refused). Start {starters} first, then try again.",
      wzFail_refusedRemote: "Cannot reach {endpoint} (connection refused). Check the address and port.",
      wzFail_timeout: "{service} ({endpoint}) did not answer within {seconds} s: nothing may be running on the port, or it is still loading a model. Make sure {service} is started, then try again.",
      wzFail_timeoutAny: "{endpoint} did not answer within {seconds} s: nothing may be running on the port, or it is still loading a model. Start {starters} first, then try again.",
      wzFail_timeoutRemote: "{endpoint} did not answer within {seconds} s. Check the network and the address, then try again.",
      wzFail_http: "{service} answered HTTP {status}{detail}.",
      wzFail_httpAny: "The server answered HTTP {status}{detail}.",
      wzFail_network: "Cannot reach {endpoint}{detail}. Check the address and the network.",
      wzFail_badResponse: "{endpoint} answered in an unexpected shape{detail}. Check that the address is an OpenAI-compatible (or Ollama) API and the model name is right.",
      wzFail_badUrl: "The address must start with http:// or https://.",
      wzFailDetail: ": {detail}",
      wzStarters: "Ollama or LM Studio",
      wzStartersMac: "oMLX, Ollama or LM Studio",
      wzUseSuggested: "Change to {url}",
      wzProbeRefused: "not running. To use it, start {label} first.",
      wzProbeTimeout: "no answer: nothing may be running on the port, or {label} is stuck. Restart {label}, then detect again.",
      wzLocalKeyHint: "Optional: only needed when the local service has API key verification on. Stored in DSH credentials, never in oss.json.",
      wzLlmHint: "An OpenAI-compatible chat API that turns conversations into facts. The test sends a fixed sample conversation, not your data.",
      wzLlmViaDsh: "DSH's current model",
      wzLlmViaManual: "Set a model myself",
      wzLlmDshHint: "Extraction uses the model selected in DSH right now and follows it when you switch models in DSH. DSH keeps that model's address and key; nothing about them is stored here. The test sends a fixed sample conversation, not your data.",
      wzLlmDshNow: "Current model: {model}",
      wzLlmDshNone: "No model is selected in DSH. Pick one in DSH first, then test again.",
      wzLlmDshNoService: "DSH's model service is not available yet. Wait a few seconds; if this stays, restart DSH.",
      wzLlmDshBilling: "Cost: every captured turn calls this model once more. The conversation and similar memories are sent to it (secrets removed first). It is billed to your provider in DSH and not counted in DSH usage statistics; mem0_status shows the tokens of the last extraction.",
      wzLlmDshUsed: "model {model}",
      wzLlmDshModelAny: "DSH's model",
      wzAdviceOtherModel: "The model did not answer JSON. Select another model in DSH, or set a model yourself.",
      wzCheckModel: "Extraction model {model} answers",
      wzFailDsh_NO_SERVICE: "DSH's model service is not available yet. Wait a few seconds and test again; if this stays, restart DSH.",
      wzFailDsh_NO_MODEL: "No model is selected in DSH. Pick a model in DSH, then test again.",
      wzFailDsh_NO_ADAPTER: "The provider of {model} is not loaded in DSH. Check DSH's model settings, or select another model.",
      wzFailDsh_MISSING_CREDENTIAL: "{model} has no API key in DSH. Add it in DSH's model settings, then test again.",
      wzFailDsh_INVALID_CREDENTIAL: "The API key of {model} in DSH is not valid. Correct it in DSH's model settings, then test again.",
      wzFailDsh_AUTH: "{model} refused the API key DSH sent. Update the key in DSH's model settings, then test again.",
      wzFailDsh_RATE_LIMIT: "{model} is rate limited right now. Wait a moment and test again.",
      wzFailDsh_QUOTA: "{model} has no quota left. Top up with its provider, or select another model in DSH.",
      wzFailDsh_ACCOUNT_QUOTA: "{model} has no balance left. Top up the account, or select another model in DSH.",
      wzFailDsh_CONTEXT_WINDOW_EXCEEDED: "The extraction prompt is longer than the context window of {model}. Select a model with a larger context window in DSH.",
      wzFailDsh_TIMEOUT: "{model} did not answer in time. Test again, or select a faster model in DSH.",
      wzFailDsh_other: "{model} failed ({code}). Check the model in DSH, then test again.",
      statusLlmDsh: "Extraction follows DSH's current model: {model}",
      statusLlmDshLabel: "Extraction LLM · follows DSH",
      statusLlmDshNone: "no model selected in DSH",
      wzHygieneBilling: 'Memory hygiene is separate: by default it uses the model currently set in DSH (not this one), billed to your provider in DSH and not counted in DSH usage statistics. Each hygiene report shows the tokens used; switch "Model-led hygiene" off in the settings to run script checks only.',
      wzMaxTokens: "Output budget (max_tokens)",
      wzEffort: "reasoning_effort (optional)",
      wzEffortHint: "For reasoning models: \"low\", or \"none\" if the gateway supports it. Leave blank for other models.",
      wzLlmOk: "Works: {facts} {facts|fact|facts} extracted ({stats}).",
      wzLlmBad: "The answer could not be used ({reason}; {stats}).",
      wzAdviceRaise: "The answer ran into its output budget. Use max_tokens of at least 8000, or lower reasoning_effort.",
      wzAdviceEffort: "This is a reasoning model: its thinking counts against max_tokens. Keep max_tokens at 8000 or more, or set reasoning_effort to \"low\" (\"none\" if supported).",
      wzAdviceJson: "The model did not answer JSON. Pick a model that supports JSON output.",
      wzLlmPassed: "Test passed",
      wzLlmFailed: "Test failed",
      wzLlmUntestedBadge: "Not tested yet",
      wzLlmFacts: "{facts} {facts|fact|facts} extracted from the sample conversation",
      wzLlmFinish: "finish_reason: {reason}",
      wzLlmOutput: "output {used} / {max} tokens",
      wzLlmReasoning: " ({tokens} of them reasoning)",
      wzLlmPrompt: "prompt {tokens} tokens",
      wzLlmTime: "{ms} ms",
      wzLlmReason: "Why: {reason}",
      wzLlmSuggest: "What to do: {advice}",
      wzLlmKeep: "This result stays until you change a setting of this step.",
      wzReason_truncated: "the answer was cut off before the JSON ended",
      wzReason_not_json: "the answer was not JSON",
      wzReason_empty: "the answer was empty",
      wzReason_refusal: "the model refused the task",
      wzAdviceEmpty: "The model returned nothing. Check that the model name is a chat model, and raise max_tokens if it is a reasoning model.",
      wzAdviceRefusal: "The model refused to extract facts. Pick another model; a general chat model works best.",
      wzAdviceAuth: "Check the API key (or its credential name) for this server.",
      wzAdviceNetwork: "Check the address and port, and that the server is running.",
      wzAdviceTimeout: "The server did not answer in time. Try again, or pick a faster model.",
      wzAdviceNotFound: "Check the model name and that the address ends with the API path (often /v1).",
      wzAdviceGeneric: "Check the address, model and key, then test again.",
      wzLlmUntested: "The LLM test has not passed yet. Without a working LLM, automatic capture stores nothing. Test it first, or press \"Next anyway\".",
      wzNextAnyway: "Next anyway",
      wzStorePath: "Memory database file",
      wzStoreHint: "Leave blank for ~/.dsh/mem0/memory.sqlite. It must be on a local disk: not a network drive, not a synced folder (iCloud, OneDrive, Dropbox…).",
      wzStoreWhere: "Memories are kept in {path}.",
      wzStoreChange: "Change the location (advanced)",
      wzStoreUnverified: "{path}: the disk type could not be confirmed ({reason}).",
      wzStoreConfirm: "This is a disk of this computer, not a network share",
      wzStoreOk: "{path}: writable, on a local disk.",
      wzStoreExternal: "{path}: writable, but on another volume. Keep it attached while DSH runs.",
      wzStoreSync: "{path} is inside a {provider} folder. Synced folders damage SQLite files; choose a local folder.",
      wzStoreNetwork: "{path} is on a network drive. SQLite needs a local disk; choose a local folder.",
      wzStoreNotWritable: "{path}: {error}",
      wzStoreHas: "The memory file already holds {count} {count|memory|memories}.",
      wzSelfTestHint: "Writes one probe memory for the test user {user}, finds it, deletes it and checks nothing is left. Your own memories are not touched. Saving needs a passed self-test.",
      wzRunSelfTest: "Run self-test",
      wzCheckWrite: "write",
      wzCheckSearch: "search",
      wzCheckDelete: "delete",
      wzCheckLeftover: "nothing left",
      wzCheckCredentials: "credentials",
      wzSelfTestOk: "Self-test passed.",
      wzMismatchGoBack: "Go back to step 1 to recompute the vectors or switch the model back.",
      wzSaveEnable: "Save and switch on",
      wzSaving: "Saving…",
      wzSaved: "Saved to {path}{backup}. Keys stored in DSH credentials: {refs}.",
      wzBackup: " (previous file kept as {backup})",
      wzNone: "none",
      wzShadowed: "These settings are set in the DSH profile and win over the wizard: {fields}.",
      wzCredNoService: "The key could not be stored: this DSH has no credential store the plugin can write to. Add it in DSH credentials as {ref}, then save again.",
      wzMigrateIntro: "Your old memories are still in Qdrant. Import them once; nothing in Qdrant changes. (User {user}, collection {collection}; other collections are never read.)",
      wzQdrantUrl: "Qdrant address",
      wzQdrantHint: "Default 127.0.0.1:6333; on Windows often 127.0.0.1:15333.",
      wzCollection: "Collection",
      wzPreflight: "Check Qdrant",
      wzPreflightOk: "Found {points} {points|memory|memories} of {user} ({dims} dimensions).",
      wzCopyVectors: "Copy the vectors as they are (same model {model}, {dims} dimensions)",
      wzRecompute: "The vectors will be recomputed with {model}: the old ones came from another model or dimension.",
      wzMigrate: "Import memories",
      wzMigrating: "Importing… {phase} {done}/{total}",
      wzPhaseRead: "reading",
      wzPhaseEmbed: "computing vectors",
      wzMigrated: "Imported {imported} {imported|memory|memories} ({vectors}; {skipped} already there, {empty} without text). The old data is still in Qdrant and no longer used: you may delete it or stop the Qdrant service.",
      wzForeign: "{count} {count|point|points} whose user id is stored in another form (for example as a number) {count|was|were} not imported.",
      wzMigrateAgain: "Import again (memories deleted since the first import come back)",
      wzLegacyPossible: "If you used the local mode before, your memories may still be in Qdrant ({endpoint}): import them in step 5.",
      wzRefusedSummary: "Not running: {list}. If one of them is running, its port may lie in a range Windows reserved:",
      wzVectorsCopied: "vectors copied",
      wzVectorsRecomputed: "vectors recomputed",
      wzMigrateFailed: "The import failed at step \"{step}\": {error}. Nothing was written; the memory file is as it was.",
      wzQdrantDown: "Start Qdrant again the way you ran it before (for example docker start, or the qdrant command), then check again.",
      wzQdrantDownWin: "Start Qdrant again the way you ran it before (README, \"Windows troubleshooting\"), then check again.",
      wzStepName_preflight: "check",
      wzStepName_read: "reading Qdrant",
      wzStepName_map: "reading the memories",
      wzStepName_embed: "computing vectors",
      wzStepName_write: "writing",
      wzStepName_verify: "verifying",
      wzStepName_switch: "switching",
      wzStepName_merge: "merging",
      wzStepName_embedder: "embedding model",
      wzStepName_store: "memory file",
      wzStepName_credentials: "credentials",
      wzStepName_reembed: "recomputing vectors",
      wzErr_LOCAL_BACKEND_OFF: "Finish the setup first: save it and switch the local backend on.",
      wzErr_ALREADY_MIGRATED: "This memory file was imported from Qdrant already.",
      wzErr_FORBIDDEN_COLLECTION: "This collection belongs to another app and is never read.",
      wzErr_COLLECTION_NOT_ALLOWED: "Only the collection of this setup is read.",
      wzErr_COLLECTION_NOT_FOUND: "Qdrant has no such collection.",
      wzErr_QDRANT_UNREACHABLE: "Qdrant is not reachable at this address.",
      wzErr_QDRANT_AUTH: "Qdrant refused the request (API key).",
      wzErr_QDRANT_EMBEDDED_UNSUPPORTED: "oss.json names an embedded Qdrant folder; importing needs a Qdrant server.",
      wzErr_VERIFY_FAILED: "A check after copying failed.",
      wzErr_EMBEDDER_MISMATCH: "The memory file holds vectors of another embedding model.",
      wzErr_BAD_VECTOR: "A memory in Qdrant has no vector of the expected size.",
      wzErr_CONFIG_INVALID: "A setting is not valid.",
      wzErr_REF_NOT_ALLOWED: "The wizard uses only its own credential names or the one in use.",
      wzErr_EMBEDDER_FAILED: "The embedding model does not answer.",
      wzErr_REEMBED_CONFLICT: "Memories kept changing while the vectors were recomputed; try again when DSH is idle.",
      wzErr_REEMBED_IN_PROGRESS: "Another vector migration or save job is already running.",
      wzErr_STORE_REFUSED: "The memory file cannot be kept there.",
      wzReembedBackup: "Snapshot backup saved at: {path}",
      bannerEmbedderMismatch: "The memory file holds vectors from another embedding model ({from}), while the current configuration uses {to}. Rebuild vectors to restore search and capture.",
      bannerEmbedderMismatchGeneric: "The memory file holds vectors from another embedding model. Rebuild vectors with the current configuration to restore search and capture.",
      reembedRecompute: "Recompute vectors",
      reembedOneClick: "Rebuild vectors with current config (auto-backup)",
      reembedTitle: "Recompute vectors",
      reembedChecking: "Probing current embedder and inspecting memory database…",
      reembedSummaryModels: "Embedding model & dimensions",
      reembedSummaryUnknown: "Unrecorded / none",
      reembedSummaryDims: "{model} ({dims} dims)",
      reembedSummaryCount: "Memories to recompute",
      reembedSummaryBatches: "Estimated batches",
      reembedSummaryBatchesValue: "{batches} batch(es) ({batchSize} memories per batch)",
      reembedSummaryStore: "Memory database",
      reembedNoMismatch: "The memory store already matches the configured model and dimensions: nothing needs migrating. Recompute only if you suspect the vectors are wrong.",
      reembedBackupNote: "A consistent snapshot backup (memory.sqlite.bak-<timestamp>) will be created automatically before writing vectors. The 3 newest snapshots are kept. Memory text and metadata will not be modified.",
      reembedConfirm: "Start rebuilding vectors",
      reembedCancel: "Cancel",
      reembedClose: "Close",
      reembedRetry: "Try again",
      reembedProgress: "Recomputing vectors: {done} / {total}",
      reembedRetrying: "Rate limited or transient error — retrying ({attempt}/{max}) in {seconds} s…",
      reembedCancelling: "Cancelling…",
      reembedCancelled: "Cancelled; nothing was changed.",
      reembedDone: "Recomputed {count} {count|vector|vectors} with {model} ({dims} dims).",
      reembedBackupSaved: "Snapshot backup saved at: {path}",
      reembedFailed: "Vector migration failed: {error}",
      failureDelete: "Delete",
      failureClearAll: "Clear all",
      failureClearConfirm: "Confirm clear",
      failureClearCancel: "Cancel",
      failureBackendSwitched: "Backend switched",
      failureBackendSwitchedAt: "Backend switched · {time}",
      wzSkip: "Skip, start empty",
      wzSkipHint: "Skipping leaves the old memories in Qdrant and recall starts from an empty store. You can still import them later (Maintenance › Local setup and migration).",
      wzSkipped: "Import skipped.",
      wzAlreadyMigrated: "Imported on {at}: {imported} {imported|memory|memories} from {endpoint}.",
      wzNeedEnable: "Save and switch on the local backend first (step 4).",
      wzSwitchMissing: "The local backend is not set up yet ({missing} missing).",
      wzSwitchOpen: "Open wizard",
      wzSwitchAnyway: "Switch anyway",
      wzMissingEmbedder: "embedding model",
      wzMissingLlm: "extraction LLM",
      upgradeQdrantMigrated: "The old data is still in Qdrant and no longer used: you may delete it or stop the Qdrant service.",
      configWarningFix: 'Fill them in above and save.',
      failureRepeated: '{count} times since {since}',
      failureComponent_llm: 'LLM',
      failureComponent_embedder: 'Embedder',
      failureComponent_vector_store: 'Vector store',
      failureComponent_sidecar: 'Python sidecar (earlier version)',
      failureComponent_mem0_api: 'Mem0 API',
      failureComponent_unknown: 'Unknown component',
      failureStep_embed: 'embedding',
      failureStep_search: 'vector search',
      failureStep_llm_extract: 'fact extraction',
      failureStep_store: 'storing',
      failureStepRunning: '{step} still running after {ms} ms',
      diagnoseAsk: 'Ask DSH to diagnose',
      diagnoseAskHint: 'Opens a new conversation about this failure (redacted, no key or memory text): the AI asks you first, then checks, and changes things only with your OK.',
      diagnoseOpenSession: 'Open diagnosis session',
      diagnoseGeneral: 'AI troubleshoot',
      diagnoseGeneralHint: 'Not sure which failure it is? Describe what you see and let DSH find out.',
      diagnoseCopy: 'Copy diagnosis',
      diagnoseCopied: 'Copied. Paste it into a new session.',
      diagnoseCopyFailed: 'Could not copy: {reason}',
      diagnoseCopyOnly: 'This DSH version cannot open a session for a plugin: copy the diagnosis and paste it into a new session.',
      diagnoseOpened: 'Diagnosis session opened; the prompt was sent.',
      diagnoseReopened: 'Back to the diagnosis session already open for this problem.',
      diagnoseFailed: 'Could not open a diagnosis session ({reason}). Use Copy diagnosis and paste it into a new session instead.',
      diagnoseFailedGeneral: 'Could not open a troubleshooting session ({reason}). Use Copy diagnosis and paste it into a new session instead.',
      diagnoseReason_prepare: 'the plugin did not answer',
      diagnoseReason_create: 'DSH did not create the session',
      diagnoseReason_register: 'the plugin could not record it',
      diagnoseReason_permission: 'the session permissions could not be set',
      diagnoseReason_model: 'the chosen model could not be set',
      diagnoseReason_send: 'the prompt could not be sent',
      dlgIntro: 'This starts a new conversation. The AI asks you first, then gets to work.',
      dlgLoading: 'Getting ready…',
      dlgExisting: 'This problem already has a diagnosis session.',
      dlgExistingGeneral: 'Your last AI troubleshoot session is still there. Continue it, or start a new one?',
      dlgContinue: 'Continue last diagnosis',
      dlgNew: 'Start another',
      dlgWorkspace: 'Workspace',
      dlgModel: 'Model',
      dlgModelDefault: '{name} (DSH default)',
      dlgSkip: 'No confirmation for each change',
      dlgSkipRisk: 'When ticked, the AI changes settings, runs commands and edits memories without asking you each time; a wrong change may need undoing by hand. Deleting memories and rebuilding the summary still ask.',
      dlgStart: 'Start troubleshooting',
      dlgClose: 'Close',
      dlgOpening: 'Opening the session…',
      asstInstallButton: 'Let DSH install it',
      asstInstallNote: 'DSH opens a new conversation in the workspace you pick, asks which local service and model to install (Ollama + bge-m3 recommended), then installs them and sets up Mem0 for you.',
      asstInstallNoteCopy: 'This DSH version cannot open a conversation for a plugin: copy the install prompt, paste it into a new DSH conversation and send it.',
      asstInstallIntro: 'A new conversation starts in the chosen workspace and the install prompt is sent right away. DSH still asks for your approval before it runs each command.',
      asstInstallStart: 'Start installing',
      asstInstallCopy: 'Copy install prompt',
      asstInstallFailed: 'Could not start the install conversation ({reason}). Use Copy install prompt and paste it into a new conversation instead.',
      asstInstallCopied: 'Install prompt copied. Paste it into a new DSH conversation and send it; when you come back here, the page detects again on its own.',
      asstCopyFailed: 'Could not copy: {reason}',
      asstInstallFound: 'Detected again when you came back: {label} is running. The address and the model are filled in below. Click Test to confirm.',
      asstAppliedBanner: 'Configured by the AI install session: {service} · {model}, self-test passed ({time})',
      asstAppliedServerBanner: 'Configured by the AI setup session: Self-hosted server · {endpoint}, test passed ({time})',
      asstAppliedDismiss: 'Dismiss',
      asstAppliedOpenAi: 'OpenAI-compatible',
      asstDraftRefreshed: 'Configuration was updated by the AI install session; your unsaved wizard draft has been replaced with the latest saved settings.',
      asstSwitchButton: 'Let DSH switch the embedding model',
      asstSwitchIntro: 'A new conversation starts in the chosen workspace and the prompt is sent right away. It lists the services found, asks which model or address to switch to, tests it, then changes only the embedder in oss.json. If the memory store already holds vectors from another model, nothing is saved: you confirm the re-embedding back on this settings page. Existing services are not stopped or changed. DSH still asks for your approval before it runs each command.',
      asstSwitchStart: 'Start',
      asstSwitchCopy: 'Copy prompt',
      asstSwitchFailed: 'Could not start the conversation ({reason}). Use Copy prompt and paste it into a new conversation instead.',
      asstSwitchCopied: 'Prompt copied. Paste it into a new DSH conversation and send it; when you come back here, the settings page asks you to confirm if vectors have to be recomputed.',
      asstCloudAsk: 'Not sure what to fill in?',
      asstCloudButton: 'Let DSH set it up',
      asstCloudFixButton: 'Let DSH find out why',
      asstCloudIntro: 'A new DSH conversation starts with this address, model and error. The key is not sent.',
      asstCloudStart: 'Start',
      asstCloudCopy: 'Copy prompt',
      asstCloudFailed: 'Could not start the conversation ({reason}). Use Copy prompt and paste it into a new conversation instead.',
      asstCloudCopied: 'Prompt copied. Paste it into a new DSH conversation and send it; once DSH keeps a draft, come back here and the wizard loads and tests it.',
      wzDshDraftTesting: 'DSH filled in a draft; testing it…',
      wzDshDraftOk: 'This is the draft DSH filled in; the test passed.',
      wzDshDraftFailed: 'This is the draft DSH filled in; the test did not pass, see below.',
      reembedPendingNote: 'Tested in a DSH conversation but not applied yet. Click the button to switch to the new model and recompute the vectors; Cancel keeps your current settings.',
      wzErr_PENDING_EMBEDDER_GONE: 'The new embedding model is no longer waiting for confirmation (it was used, cancelled or expired). Ask DSH to switch it again.',
      wzErr_PENDING_EMBEDDER_CHANGED: 'Another new embedding model was kept while this dialog was open. Close it and open it again to see that one.',
      wzErr_PENDING_ID_REQUIRED: 'Which waiting embedding model to drop was not said; nothing was dropped. Close the dialog and open it again.',
      wzErr_PENDING_EMBEDDER_INVALID: 'The pending embedding setup can no longer be applied. Ask DSH to switch it again.',
      asstServerButton: 'Let DSH set it up',
      asstServerIntro: 'DSH opens a new conversation in the chosen workspace and sends the setup prompt right away. It asks a few necessary questions, sums up a plan for your approval, and asks before installs, downloads, admin rights or restarts. You enter the LLM key and API key yourself.',
      asstServerStart: 'Start setting up',
      asstServerCopy: 'Copy setup prompt',
      asstServerFailed: 'Could not start the setup conversation ({reason}). Use Copy setup prompt and paste it into a new conversation instead.',
      asstServerCopied: 'Setup prompt copied. Paste it into a new DSH conversation and send it; when you come back here, the page detects again on its own.',
      srvAsk: 'Do you already have a Mem0 Server?',
      srvPathHave: 'Yes, connect to it',
      srvPathHaveSub: 'Enter the address and API key. Authentication is detected automatically when you test.',
      srvPathNew: 'No, I want to set one up',
      srvPathNewSub: 'Follow the checklist step by step to install Docker and Mem0 Server, or let DSH set it up for you.',
      srvSwitchPath: 'Switch path',
      srvFindLocal: 'Find on this computer',
      srvFindingLocal: 'Finding…',
      srvFindHint: 'Checks ports 8888 and 8000 on this computer for a Mem0 Server.',
      srvFindNone: 'No Mem0 Server was found on local ports 8888 or 8000.',
      srvFindOne: 'Found Mem0 Server at {url} and filled in the address.',
      srvFindMany: 'Found multiple Mem0 Servers on this computer. Pick one:',
      srvFindError: 'Could not scan local ports: {error}',
      srvApiKeyHint: 'Stored as a secret. Leave blank if the server has authentication turned off.',
      srvAdvanced: 'Advanced',
      srvAdvancedMeta: 'Authentication · API key environment variable',
      srvPendingKeyNotice: 'The AI setup session staged {url}, which requires an API key. Enter the API key above and click "Test connection" to save.',
      srvRecheckFound: 'Detected a Mem0 Server on this computer ({url}) when you came back. The address is filled in below — enter the API key if needed and click "Test connection".',
      srvResOk: 'Connected, {count} {count|memory|memories} found. Authentication: {auth}{auto}.',
      srvResOkCapped: 'Connected, at least {count} {count|memory|memories} found. Authentication: {auth}{auto}.',
      srvResOkNoCount: 'Connected. Authentication: {auth}{auto}.',
      srvResAuthAuto: ' (auto-detected)',
      srvResNeedsKey: 'This server needs an API key: enter it above and click "Test connection". Create a key on the Mem0 dashboard (usually http://localhost:3000) under API Keys.',
      srvResKeyWithheld: 'The saved key was not sent, because this address is neither the server saved in settings nor on this computer. To use it here, enter the key above.',
      srvResBadKey: 'Invalid API key: the server rejected this key (tried both X-API-Key and Bearer). Create a new one in the Mem0 dashboard.',
      srvResBadKeyManual: 'Invalid API key: the server rejected this key with {auth}. Check the key or switch Authentication under Advanced.',
      srvResForbidden: 'The key is valid, but this account does not have permission to read memories for this user ID.',
      srvResUnreachable: 'Cannot reach this address: check the address and make sure the server is running (run docker compose ps in the server folder).',
      srvResNotMem0: 'Not a Mem0 Server: something answered at this address, but it is not Mem0 Server. The Mem0 API defaults to port 8888; port 3000 is the dashboard.',
      srvResDashboard: 'This is the Mem0 dashboard, not the API server. The Mem0 API usually listens on port 8888 (http://127.0.0.1:8888).',
      srvResSaved: ' Settings saved.',
      srvOssTip: 'Using this on one computer only? "Local OSS" is simpler and needs no server.',
      srvOssBtn: 'Use Local OSS',
      srvStepsTitle: 'Setup steps',
      srvStepsMetaWin: 'Commands for Windows',
      srvStepsMetaMac: 'Commands for macOS',
      srvStepsMetaLinux: 'Commands for Linux',
      srvStepStatePass: 'Passed',
      srvStepStateFail: 'Not ready',
      srvStepStateTodo: 'Not started',
      srvCopy: 'Copy',
      srvCopied: 'Copied',
      srvCheck: 'Check',
      srvChecking: 'Checking…',
      srvStep1Title: 'Install Docker',
      srvStep1DescWin: 'Mem0 Server runs in Docker. On Windows, Docker Desktop needs WSL 2.1.5 or newer (updating WSL may require a restart).',
      srvStep1DescMac: 'Mem0 Server runs in Docker. Install Docker Desktop via Homebrew or docker.com, then open Docker Desktop.',
      srvStep1DescLinux: 'Mem0 Server runs in Docker. Install Docker Engine and the Compose plugin, then make sure the Docker daemon is running.',
      srvStep1Pass: 'Passed: Docker is running (engine {version}).',
      srvStep1NotInstalled: 'docker command not found: Docker is not installed yet, or DSH needs to be reopened after installing Docker.',
      srvStep1NotInstalledWin: 'docker command not found: Docker is not installed yet, or DSH needs to be reopened after installing Docker Desktop (on Windows, PATH updates take effect in newly opened apps).',
      srvStep1NotRunning: 'Docker is installed, but the engine is not running: open Docker Desktop and wait until it shows Engine running.',
      srvStep1NoCompose: 'Docker engine ({version}) is running, but the Docker Compose plugin (docker compose) was not found.',
      srvStep2Title: 'Download and fill in .env',
      srvStep2Desc: 'Clone the official repo, copy .env.example to .env, set random values for POSTGRES_PASSWORD and JWT_SECRET, set MEM0_TELEMETRY=false (telemetry off), and put your LLM key after OPENAI_API_KEY= on line 1 (or uncomment ANTHROPIC_API_KEY / GOOGLE_API_KEY). Mem0 never reads this .env file.',
      srvStep2Btn: 'I filled it in',
      srvStep2Done: 'Marked done. Proceed to start the server below.',
      srvStep3Title: 'Start and check Mem0 Server',
      srvStep3Desc: 'Run docker compose up -d --build inside mem0-server/server. The first run downloads and builds images, which takes a few minutes.',
      srvStep3Pass: 'Passed: Mem0 Server is responding at {url}.',
      srvStep3Starting: 'Mem0 container is running, but port 8888 is not answering yet (still building or failed to start). Wait a couple of minutes and click Check again, or inspect logs with:',
      srvStep3NotRunning: 'No Mem0 Server answered on {url} and no mem0 container is running. Run the start command above, or inspect logs with:',
      srvStep3Other: 'Another program answered on {url}, not Mem0 Server.',
      srvStep4Title: 'Create an API key in the dashboard and connect',
      srvStep4Desc: 'Open http://localhost:3000, follow the wizard to create an admin account and your first API key (do not use make bootstrap), then go to "Connect to it", paste the API key, and click "Test connection".',
      srvStep4Btn: 'Go to Connect',
      srvAiTitle: 'Rather not type commands yourself?',
      srvAiText: 'DSH opens a new conversation in the workspace you pick: asks a few necessary questions (how to install Docker, where to put the code), sums up a plan for your approval, then sets it up and configures Mem0. You enter the LLM key and API key yourself — the session never reads or writes them.',
      srvAiTextCopy: 'This DSH version cannot open a conversation for a plugin: copy the setup prompt, paste it into a new DSH conversation and send it.',
      restoreSwitchedOff: 'The backup had dsh-mem0 switched off, so it is switched off again.',
      restoreSwitchedOn: 'The backup had dsh-mem0 switched on, so it is switched on again.',
      restoreSwitchFailed: 'The backup had dsh-mem0 switched {state}, but the switch could not be set here: set it on the plugin\'s page under Plugins.',
      restoreStateOff: 'off',
      restoreStateOn: 'on',
      adviceAuthKey: 'The API key was refused (invalid, expired or without access). Check the key.',
      adviceQuota: 'Quota used up or rate-limited by the provider. Wait and retry, or check the account balance and limits.',
      adviceTimeout: 'The call timed out. Saves are limited by Write timeout, recall by Recall timeout, other requests by Request timeout; if the service is just slow, raise the one that applies.',
      adviceTimeoutBudget: 'A save gets {budget} s in all (Write timeout, addTimeoutMs). Earlier steps used {prior} s ({slowest} took {slowestSec} s), leaving {step} only {limit} s, and it was cut off when that ran out. Find out why the earlier step was slow; raising the timeout only hides it.',
      adviceTimeoutLimit: '{step} ran for {elapsed} s and hit its {limit} s limit ({settingLabel}, {setting}). If the service is just slow, raise that setting.',
      adviceTimeoutColdStart: 'Local embedding model cold start ran for {elapsed} s and hit its {limit} s limit ({settingLabel}, {setting}). Raise this setting if first-load takes longer, and keep embedderKeepAlive long enough to avoid repeated reloads.',
      timeoutSetting_addTimeoutMs: 'Write timeout',
      timeoutSetting_timeoutMs: 'Request timeout',
      timeoutSetting_recallTimeoutMs: 'Recall timeout',
      timeoutSetting_embedderColdStartTimeoutMs: 'Local embedder cold-start timeout',
      writeStep_storeMs: 'reading the store',
      writeStep_embedMs: 'embedding',
      writeStep_llmKeyMs: 'the LLM key lookup',
      writeStep_llmMs: 'fact extraction',
      writeStep_factsEmbedMs: 'embedding the facts',
      adviceConnection: 'The service did not answer. Check that it runs and that the address in the settings is right.',
      adviceConfig: 'The settings cannot be used as they are; retrying does not help until they are fixed.',
      adviceCircuit: 'Skipped after repeated failures; the earlier failure in this list is the cause.',
      adviceTruncated: 'The extraction answer hit its output limit: raise llmMaxTokens, or set llmReasoningEffort to low.',
      adviceExtractionModel: 'The extraction model returned nothing usable. Another model usually fixes this.',
      adviceNotJson: 'The extraction model did not answer in JSON. Often the model choice; if another model does not help, ask DSH to diagnose.',
      adviceStartup: 'The local memory store could not start. Check the store path in the setup wizard; if that looks right, ask DSH to diagnose.',
      dockOpen: 'Open Mem0 settings',
      dockDetails: 'Show details in the status bar',
      dockDetailsHint: 'When on, the status bar always shows the full details; when off it shows a short state, and a new notice stays for 8 seconds before it moves into the panel you see on hover. Display only. Applies at once.',
      dockShortRecalled: 'Recalled {count}',
      dockShortRecalledPlain: 'Recalled',
      dockShortRecalling: 'Recalling',
      dockShortSaving: 'Saving',
      dockShortQueued: 'Queued',
      dockShortExtracting: 'Extracting',
      dockShortSaved: 'Saved {count}',
      dockShortSavedPlain: 'Saved',
      dockShortNothingNew: 'Nothing new',
      dockShortSkipped: 'Skipped',
      dockShortFailed: 'Failed',
      dockShortPaused: 'Paused',
      dockShortIdle: 'Ready',
      dockShortDisabled: 'Off',
      dockFullRecalled: 'Recalled {count} {count|memory|memories}',
      dockFullSaved: 'Saved {count} new {count|memory|memories}',
      dockFullSavedUpdated: '{update} updated',
      dockFullUpdated: 'Updated {count} {count|memory|memories}',
      dockFullSavedCount: 'Saved {count} {count|memory|memories}',
      dockFullFailed: 'Memory failed: {reason}',
      dockFullPaused: 'Memory paused · {left}',
      dockPopTitle: 'Mem0 · Latest activity',
      dockPopRecent: 'Recent',
      dockPopEmpty: 'No activity in this session yet.',
      dockPopFooter: 'Click an entry for details',
      dockPopSettings: 'Open settings',
      dockPopQuery: 'Query: {query}',
      dockPopReturned: '{count} returned',
      dockFailNext: 'All failures: Mem0 settings › Diagnostics.',
      scopeChipLong: 'Project {name}',
      scopeChipProject: 'Project',
      scopeChipGlobal: 'Global',
      scopeChipAria: 'Mem0 memory partition: {where}',
      scopeChipAriaProject: 'project {name}',
      scopeChipAriaGlobal: 'global',
      scopePopTitle: 'Mem0 memory partition',
      scopePopProject: 'Project: {name}',
      scopePopGlobal: 'Global (shared by every project)',
      scopePopBasis: 'Decided by: {basis}',
      scopeBasis_gitOrigin: 'git repository, by its origin remote',
      scopeBasis_gitRoot: 'git repository root (no origin remote)',
      scopeBasis_folder: 'folder (not in a git repository)',
      scopeBasis_defaultWorkspace: 'DSH default workspace, so global',
      scopeBasis_home: 'home folder outside git, so global',
      scopeBasis_none: 'no working directory, so global',
      scopeBasis_off: '"Partition by project" is off, so global',
      scopeBasis_pending: 'not identified yet (DSH reports this conversation at its next turn), global until then',
      scopePopWorktree: 'git worktree: shares the main checkout\'s partition',
      scopePopCheckout: 'Worktree: {path}',
      scopePopPath: 'Path: {path}',
      scopePopCwd: 'Working directory: {path}',
      scopePopPartition: 'Partition id: {id}',
      scopePopWhenOn: 'With the switch on: project {name}',
      scopePopGitError: 'git did not answer ({error}); treated as a plain folder',
      scopeChipPendingHint: 'This conversation\'s project is identified at its next turn; until then new memories go to global. Click to choose another place for this conversation.',
      dshDefaultWorkspace: 'DSH default workspace',
      scopeChipOnHint: 'New memories from this conversation stay in its project; recall reads this project, this session and global. Click to choose another place for this conversation.',
      scopeChipOnNoProjectHint: 'This conversation is not in a project folder, so its new memories go to global. Click to choose another place for this conversation.',
      scopeChipOffHint: 'Partition by project is off in Mem0 settings: new memories go to global, and recall reads only global and this session. Click to choose another place for this conversation.',
      scopeChipSaveFailed: 'Could not change where this session\'s memories go.',
      scopeChipSession: 'This session',
      scopeChipAriaSession: 'this session only',
      scopeChipSessionHint: 'Only this session can use its new memories; recall reads this session and global, not the project. Click to change.',
      scopeChipGlobalHint: 'Chosen for this conversation: its new memories go to global. Recall is unchanged. Click to change.',
      scopePopSession: 'This session only',
      scopeBasis_chosen: 'chosen for this session',
      scopeMenuTitle: 'Where this session’s new memories go',
      scopeMenuProjectDesc: 'Other sessions in this project can use them.',
      scopeMenuProjectNone: 'This session is not in a project folder.',
      scopeMenuProjectOff: '“Partition by project” is off in Mem0 settings.',
      scopeMenuProjectPending: 'Identified at the next turn.',
      scopeMenuGlobalDesc: 'Sessions in every project can use them.',
      scopeMenuSession: 'This session only',
      scopeMenuSessionDesc: 'Still remembered, but only this session can use them.',
      scopeMenuSessionLocal: 'Needs the local memory store.',
      scopeMenuOther: 'Another project…',
      scopeMenuOtherDesc: 'Coming later.',
      scopeMenuFoot: 'Applies to this session only, from the next turn.',
      scopeAskWaiting: 'Waiting for this session’s last save to finish…',
      scopeAskMove: 'This session has saved {count} memories in the project. Move them to this session too?',
      scopeAskMoveOne: 'This session has saved 1 memory in the project. Move it to this session too?',
      scopeAskMaybe: 'Some project memories may come from this session. Move them to this session too?',
      scopeAskMaybeTag: 'may be from this session',
      scopeAskMoveBody: 'Other {name} sessions will no longer use the {count} selected.',
      scopeAskBack: 'This session has {count} memories that only it can use. Move them back to the project too?',
      scopeAskBackOne: 'This session has 1 memory that only it can use. Move it back to the project too?',
      scopeAskBackBody: 'Other {name} sessions will be able to use {count|this memory|these memories}. Only what this session saved is moved; existing project memories stay as they are.',
      scopeAskProject: 'project',
      scopeAskLeave: 'Leave in project',
      scopeAskMoveYes: 'Move them too',
      scopeAskKeep: 'Keep in this session',
      scopeAskBackYes: 'Move them back',
      scopeAskMoving: 'Moving…',
      scopeAskPartial: 'Moved {moved}; {rest} could not be moved.',
      scopeAskFailed: 'Could not check or move this session’s memories: {error}',
      scopeAskClose: 'Close',

      activityAsyncHint: 'Platform extraction runs in the background. Queued memories can take a few seconds before they appear in the list below.',
      memoryBrowserTitle: 'Memory library',
      memorySearchPlaceholder: 'Search memory text or ID…',
      memoryLoading: 'Loading memories…',
      memoryEmpty: 'No memories match this search.',
      memoryEmptyListed: 'No match among the memories the backend listed. There may be others it did not list.',
      memoryBrowserError: 'Could not read memories',
      memoryDelete: 'Delete',
      memoryPin: 'Pin',
      memoryUnpin: 'Unpin',
      memoryPinnedTag: 'Pinned',
      memorySupersededTag: 'Outdated',
      memorySupersededReason: 'Outdated decision: {reason}',
      memoryRestoreNormal: 'Restore',
      memoryRestoring: 'Restoring…',
      memoryRestoredNormal: 'Restored to active memories',
      memoryRestoreNormalError: 'Could not restore the memory',
      drawerSupersededAt: 'Marked outdated',
      drawerSupersededReason: 'Reason',
      memoryImportance: 'Importance {level}',
      memoryPinError: 'Could not change the pin',
      memoryOldServerSecret: 'the memory holds a secret, and this Mem0 server would need it sent back; update the server to Mem0 2.0.10 or later',
      memoryMakeGlobal: 'Make global',
      memoryMakeGlobalError: 'Could not move the memory',
      memoryMakeGlobalNotProject: 'only a project memory can be made global',
      memoryMakeGlobalNotOwn: 'only memories this plugin wrote can be moved',
      memoryMakeGlobalNotFound: 'the memory no longer exists',
      memoryMakeGlobalOtherUser: 'the memory belongs to another Mem0 user',
      tokUnit: 'tok',
      sessionAt: 'Session · {time} · {id}',
      memorySource: 'source {source}',
      treeAll: 'All',
      treeProjects: 'Projects',
      treeSessions: 'Sessions without a project',
      scopeGlobal: 'Global',
      scopeProject: 'Project {name}',
      scopeSession: 'Session {id}',
      reportDeleted: 'deleted',
      reportPending: 'merge pending',
      projectSummaries: 'Project summaries: {list}',
      projectSummaryStale: 'being rebuilt',
      memoryDeleting: 'Deleting…',
      memoryDeleteConfirm: 'Permanently delete this memory? This cannot be undone.\n\nID: {id}\n\n{memory}',
      memoryDeleted: 'Deleted',
      memoryDeleteError: 'Could not delete the memory',
      memoryDeleteReason_foreign_source: 'it was written by another app, and only memories written by DSH-Mem0 can be deleted here',
      memoryDeleteReason_other_user: 'it belongs to another Mem0 user',
      memoryDeleteReason_not_found: 'it no longer exists',
      memoryDeleteReason_unproven_owner: 'the backend did not confirm it belongs to the configured Mem0 user',
      profileSourcesChanged: 'A memory this summary was built from was deleted or changed; the summary may contain outdated or deleted content. Edit or reset it.',
      profileStale: 'A memory this summary was built from was deleted or changed; the summary is not injected until it is rebuilt.',
      profileSummaryTitle: 'Memory summary',
      profileSummaryHint: 'Editable global memory summary, injected with the current project’s summary during recall. Hygiene has the model rewrite summaries whose memories changed; a delete or an edit stops a summary until it is rebuilt.',
      profileSummaryEmpty: 'No memory summary yet. It is generated after the next maintenance pass.',
      profileSummaryDisabled: 'Memory summary is disabled.',
      profileSummaryItems: 'items',
      profileSummaryUpdated: 'Updated',
      profileEditHint: 'Edit the summary and save. The new text is used on the next turn. Markdown headings and bullets are supported.',
      profileEdit: 'Edit summary',
      profileCancel: 'Cancel',
      profileSave: 'Save memory summary',
      profileSaving: 'Saving…',
      profileSaved: 'Saved',
      profileReset: 'Rebuild from memories',
      profileResetHint: 'Discard manual edits and rebuild from stored memories.',
      profileManual: 'Edited manually',
      profileScanLimited: 'Built from the {limit} {limit|memory|memories} the backend listed; there may be others.',
      profileGenerated: 'Generated',
      profileTooLong: 'Memory summary is too long.',
      recallPreviewEmpty: 'The last recall returned no memory text.',
      memoryScore: 'score',
      memoryId: 'ID',
      statusOff: 'Off',
      statusMemoryCount: '{count} {count|memory|memories}',
      statusStoredAt: 'stored at',
      masterSwitch: 'Memory on',
      tabMemories: 'Memories',
      tabSettings: 'Settings',
      tabMaintenance: 'Maintenance',
      tabDiagnostics: 'Diagnostics',
      bannerNotConnected: 'Not connected to the memory backend: {error}',
      bannerNotConnectedNoReason: 'Not connected to the memory backend. Diagnostics has the details.',
      bannerReasonEmbedder: 'the embedding service ({model}) does not answer',
      bannerReasonEmbedderNoModel: 'the embedding service does not answer',
      bannerReasonEmbedderConfig: 'the embedding settings are not valid (see Diagnostics)',
      bannerReasonStore: 'the local memory file could not be opened',
      bannerReasonLlm: 'the extraction model is not available',
      statusUnconfigured: 'Not configured',
      statusUnconfiguredHint: 'choose where memories are kept; conversations work as usual',
      statusNoEmbedderHint: 'choose an embedding model; conversations work as usual',
      diagMetaUnconfigured: 'Not configured yet',
      diagUnconfiguredLead: 'Mem0 is not set up yet, so there is nothing to diagnose. Use the card above to set it up.',
      diagUnconfiguredLeadFailures: 'Mem0 is not set up yet. Below are failures recorded before.',
      diagUnconfiguredNoFailures: 'No failures recorded. Until Mem0 is set up it does not recall, save or run hygiene, so nothing is recorded as failed.',
      libraryUnconfigured: 'Once Mem0 is set up, the memories it keeps show here.',
      guideTitle: 'One step left: choose where memories are kept',
      guideTitleNoEmbedder: 'One step left: choose an embedding model',
      guideLead: 'Mem0 is installed but does not know which embedding model to use yet. Until then conversations work as usual; they are just not recalled or saved.',
      guideLeadFound: '{service} is already running on this computer: Mem0 can use it, nothing to install.',
      guideUseService: 'Let DSH set it up with {service}',
      guideEasiest: 'Easiest',
      guideProbing: 'Checking this computer…',
      guideProbeFailed: 'Could not check which model services run on this computer. DSH checks again in the conversation before it installs anything.',
      guideOther: 'I have Mem0 Platform / a self-hosted server ›',
      dockUnconfigured: 'Memory not set up',
      dockShortUnconfigured: 'Not set up',
      dockSetupTitle: 'Mem0 is not set up yet',
      dockSetupText: 'This conversation is not recalled or saved. Once Mem0 is set up it starts on its own.',
      dockSetupAssist: 'Let DSH set it up',
      dockViewDiagnostics: 'View diagnostics',
      bannerCircuit: 'Automatic memory is paused after repeated failures.',
      bannerFailuresOne: '{count} memory problem not recovered yet.',
      bannerFailuresMany: '{count} memory problems not recovered yet.',
      bannerAcknowledge: 'Got it',
      bannerWizard: 'Open setup wizard',
      bannerDiagnostics: 'View diagnostics',
      bannerSettings: 'Open settings',
      activityHint: 'Recall and capture of the latest turn. Click a memory to find it in the library below.',
      activityRefresh: 'Refresh',
      recallQuery: 'Query: {query}',
      recallReturnedShown: '{count} returned, first {shown} shown below',
      recallTimingDetails: 'Timing details',
      captureTag_ADD: 'New',
      captureTag_UPDATE: 'Updated',
      captureTag_DELETE: 'Removed',
      captureLastWrite: 'Last write · {time}',
      captureLastWriteCount: '{count} written',
      capturePending: 'Platform is processing this save in the background.',
      capturePendingEvent: 'Platform is processing this save in the background (event {id}).',
      captureOssOnlyAdd: 'The local backend only adds memories; merging and cleanup happen in the weekly check.',
      jumpToLibrary: 'Find in the memory library',
      jumpNotFound: 'This memory is no longer in the library.',
      libraryHint: 'Every memory, newest first.',
      libraryHintPartitioned: 'Every memory, newest first. The local backend keeps memories by project.',
      libraryServerCap: 'The backend listed {count} {count|memory|memories}. There may be more, and {count|this|these} may not be the newest.',
      librarySemantic: 'Platform search finds memories by meaning, sorted by relevance.',
      libraryEmpty: 'No memories yet. With automatic capture on, facts from your chats show up here; the agent can also save one with mem0_add.',
      filterAll: 'All',
      filterGlobal: 'Global',
      filterProject: 'Project',
      filterAllProjects: 'All projects',
      filterProjectCount: '{name} ({count})',
      filterProjectSessions: '{name} ({count}, {sessions} from sessions)',
      orderNewest: 'Newest first',
      orderOldest: 'Oldest first',
      orderUpdated: 'Recently updated',
      navProjects: 'Projects',
      navProjectSessions: 'Session memories in this project {count}',
      navLooseSessions: 'Session memories outside any project {count}',
      crumbBack: 'All sessions',
      navMissingMark: 'not found',
      navArchivedMark: 'archived',
      facetPinned: 'Pinned',
      facetHighImportance: 'High importance',
      facetNeverRecalled: 'Never recalled',
      kindAll: 'All types',
      kindDecision: 'Decision',
      kindPreference: 'Preference',
      kindProblem: 'Problem',
      kindLesson: 'Lesson',
      kindFact: 'Fact / finding',
      kindNone: 'Uncategorized',
      kindNoKind: 'None',
      kindManualTag: 'Set by you',
      kindEditSaved: 'Type saved.',
      kindEditFailed: 'Could not save the type',
      kmTitle: 'Type model',
      kmHint: 'The model that files memories as decision, preference, problem, lesson or fact / finding. It only sees the memory text.',
      kmModeAuto: 'Auto',
      kmModeModel: 'Pick a model',
      kmModeCustom: 'Custom endpoint',
      kmInUse: 'In use: {name} ({source})',
      kmInUseRules: 'In use: keyword rules (no model available)',
      kmInUseNone: 'In use: none. The chosen model cannot be used, so memories are not classified and no other model is asked',
      kmInUseKeyHold: 'In use: none. The type model key must be saved again first, so memories are not classified and no other model is asked',
      kmKeyMigrate: 'Save the key again: the key under {name} was stored by an earlier version (or changed outside this card) and is not tied to {address} yet. Type it here and press Save key; until then nothing is classified and no other model is asked.',
      kmInUseSlate: 'In use: Slate decision model: {name}',
      kmGroupDecision: 'Decision models',
      kmGroupChat: 'Chat models',
      kmItemSlate: 'from Slate',
      kmItemMagpie: 'from local gateway',
      kmMagpieManualOption: 'Local gateway decision model (type a name)',
      kmMagpieNameLabel: 'Local gateway decision model name',
      kmMagpieNameHint: 'Asked at /v1/systemone on the local decision-model gateway Mem0 found on this machine. The key is the one saved for that gateway.',
      kmMagpieNone: 'No local gateway decision model was detected. Type a name below (check your local gateway\'s System One / decision model list for available names).',
      kmMagpieKeyHint: 'If the gateway key is limited to some models, also tick the model under {path}.',
      kmMagpiePath: 'Gateway › Gateway keys › this key › Models',
      kmMagpieNameMissing: 'Type a local gateway decision model name.',
      kmMagpieFailed: 'The local decision-model gateway could not be asked that model at /v1/systemone; Auto\'s next choice is used.',
      kmMagpieGone: 'No local decision-model gateway address is known on this machine.',
      kmSrcMagpie: 'local gateway decision model',
      kmItemDsh: 'from DSH',
      kmSlateGone: "Slate's decision model is no longer available.",
      kmSlateOption: 'Slate decision model',
      kmSrcDecision: 'decision model',
      kmSrcExtraction: 'extraction model',
      kmSrcDsh: 'DSH current model',
      kmSrcSelected: 'chosen model',
      kmSrcCustom: 'custom endpoint',
      kmAutoOrder: 'Auto uses a decision model if a local gateway or DSH has one, else the extraction model, else the DSH current model. With none of them, only clear keyword rules apply.',
      kmSelectLabel: 'Model',
      kmSelectPlaceholder: 'Choose a model…',
      kmSelectMissing: 'That model is not available now.',
      kmCustomIncomplete: 'The address or model name is missing.',
      kmCustomKey: 'Key',
      kmCustomKeyHint: 'Stored in DSH credentials, never in these settings. Leave blank if the endpoint needs none.',
      kmKeySave: 'Save key',
      kmKeySaved: 'Key saved.',
      kmKeySavedUnder: 'Key saved under {name} (the name was changed meanwhile; save the key again for the new name).',
      wzKeyLiteralKept: 'The key written in the settings file is kept (type one to replace it).',
      kmKeyFailed: 'Could not save the key',
      kmKeySavedPending: 'Key saved for this address. It is used once you save the settings; until then the saved address is sent no key.',
      kmKeySavedPendingOther: 'Key saved under {name} for this address. It is used once you save the settings with this address and name; until then the settings in force keep their own key.',
      kmKeySavedForAddress: 'Key saved for {address} (the address was changed meanwhile; save the key again for the new one).',
      kmKeyNotForAddress: 'No key is sent: the key under {name} was not saved for this address here. Type it and press Save key.',
      kmKeyInUse: '{name} holds the key of another part of Mem0 (embedding, extraction, reranking or Platform). Pick another name.',
      kmSaveToApply: 'Save to apply this change.',
      kindModelMode: 'Type model',
      kindModelSelection: 'Model',
      kindBaseUrl: 'Address',
      kindBaseUrlHint: 'OpenAI-compatible, up to /v1. https, or http on this machine only.',
      kindModel: 'Model name',
      kindApiKeyRef: 'Credential name',
      kindApiKeyRefHint: 'The DSH credential that holds the key.',
      kindPatrolFill: 'Classify during the check',
      kindPatrolFillHint: 'The memory check also files memories that have no type. Types you set are never changed. Each run is logged and can be undone.',
      kbTitle: 'Memory types',
      kbHint: 'Files memories that have no type. Only the type changes, never the text. A copy of the store is made first, and you can undo a run.',
      kbCount: '{count} without a type',
      kbAllDone: 'Every memory has a type.',
      kbModel: 'Model: {name}',
      kbStart: 'Classify now',
      kbRecheck: 'Re-classify "None"',
      kbRecheckHint: '{count} memories were filed as "None" by a model or the check (never the ones you set). They are asked again with the current type wording. A memory that is still "None", or that the model is unsure about, stays as it is. Only the type changes; a copy is made first and you can undo the run.',
      kbRecheckGo: 'Re-classify {count}',
      kbRecheckKeep: 'Not now',
      kbRecheckNothing: 'No memory is filed as "None" by a model.',
      kbTriggerRecheck: 're-classify',
      kbCancel: 'Cancel',
      kbCancelling: 'Cancelling…',
      kbProgress: '{done} / {total} checked · {changed} filed',
      kbDone: 'Done: {changed} filed, {left} still without a type.',
      kbCancelled: 'Cancelled: {changed} filed so far.',
      kbFailed: 'Stopped: {error} ({changed} filed so far.)',
      kbStale: 'Stopped without finishing: no word from this run for over 10 minutes (Mem0 was closed or crashed). {changed} filed; they can be undone.',
      kbStaleNone: 'Stopped without finishing: no word from this run for over 10 minutes (Mem0 was closed or crashed). Nothing was filed.',
      kbKeyMigrate: 'Classification is on hold: the type model key must be saved again. In Settings › Type model, type the key and press Save key.',
      kbCancelFailed: 'Could not stop the run',
      kbRevert: 'Undo this run',
      kbReverting: 'Undoing…',
      kbReverted: 'Undone: {count} restored.',
      kbRevertSkipped: '{skipped} were changed since and left as they are.',
      kbRevertFailed: 'Could not undo',
      kbStartFailed: 'Could not start',
      kbUnsupported: 'Memory types need the local memory backend.',
      kbTriggerManual: 'by hand',
      kbTriggerPatrol: 'by the check',
      kbTriggerLlmReview: 'LLM review',
      kbTriggerDeleteCategory: 'delete category',
      kbTriggerSuggestion: 'category suggestion',
      kbLastRun: 'Last run ({trigger}, {time}): {changed} of {total} filed.',
      kbLastRunUncertain: 'Last run ({trigger}, {time}): {changed} of {total} filed, {uncertain} uncertain.',
      kbBackup: 'Copy made: {path}',
      kindCustomGroup: 'Custom categories',
      kbCategoriesTitle: 'Categories',
      kbCoreLabel: 'Core',
      kbCustomLabel: 'Custom',
      kbAddCategory: '+ Add category',
      kbCatName: 'Name',
      kbCatNamePlaceholder: 'e.g. Paper notes (1–20 chars)',
      kbCatDesc: 'Description',
      kbCatDescPlaceholder: 'One sentence sent to the classifier (1–80 chars)',
      kbCatSave: 'Save',
      kbCatSaving: 'Saving…',
      kbCatCancel: 'Cancel',
      kbCatRename: 'Rename',
      kbCatDelete: 'Delete',
      kbCatDeleteConfirm: 'Delete "{name}"? {count} {count|memory|memories} will return to Unclassified ({manual} set by you). You can undo this within 30 days.',
      kbCatDeleteConfirmEmpty: 'Delete "{name}"? No memories use it right now. You can undo this within 30 days.',
      kbCatDeleteGo: 'Delete category',
      kbDeletionHistory: 'Category deletions in the last 30 days',
      kbCatInUse: 'This category cannot be deleted in the current scope.',
      kbCatDeleting: 'Deleting…',
      kbCatCreated: 'Added category "{name}".',
      kbCatUpdated: 'Updated category "{name}".',
      kbCatDeleted: 'Deleted "{name}" ({count} {count|memory|memories} returned to Unclassified). You can undo this below within 30 days.',
      kbCatWarnThreshold: '{count} custom categories (over {threshold}). More categories make classification slower and less accurate, though you can still add more.',
      kbCatEmpty: 'No custom categories yet.',
      kbCatCount: '{count} {count|memory|memories}',
      kbCatErrNameEmpty: 'Enter a category name.',
      kbCatErrNameTooLong: 'Name must be at most 20 characters.',
      kbCatErrNameControl: 'Name cannot contain line breaks or control characters.',
      kbCatErrDescEmpty: 'Enter a short description (the model uses it to classify).',
      kbCatErrDescTooLong: 'Description must be at most 80 characters.',
      kbCatErrDescControl: 'Description cannot contain line breaks or control characters.',
      kbCatErrConflict: 'A category with that name already exists (or matches a built-in name).',
      kbCatErrGone: 'That target category no longer exists. Dismiss this suggestion or check again.',
      kbCatFailed: 'Category update failed',
      kbLlmReview: 'Review with chat model',
      kbLlmReviewUsing: 'Review chat model: {label}',
      kbLlmReviewUnavailable: 'Chat-model review unavailable: configure an extraction model or DSH default chat model.',
      kbRevertNameConflict: 'Cannot undo: an active category named "{name}" already exists. Rename or delete it first.',
      kbRevertCategoryGone: 'Cannot undo: the deleted category passed the 30-day retention window and can no longer be restored.',
      kbRevertCategoryKeptInUse: 'The category stays active because other memories still use it.',
      kbRevertCategoryRestored: 'Custom category restored.',
      kbSuggestTitle: 'Category suggestions',
      kbSuggestCheck: 'Check for new categories',
      kbSuggestChecking: 'Checking…',
      kbSuggestTooFew: 'Not enough candidate memories yet ({pool} available; need at least {min}).',
      kbSuggestNoneFound: 'Checked {pool} candidate memories; no cohesive new category cluster was found.',
      kbSuggestCoveredByExisting: 'Checked {pool} candidate memories; no new category is needed — existing categories already cover them. Use "Classify now" or "Review with chat model" above.',
      kbSuggestNoLlm: 'Cannot suggest categories: no Chat LLM is configured (set an extraction model or DSH default chat model).',
      kbSuggestFailed: 'Could not check category suggestions',
      kbSuggestCount: '{count} {count|memory|memories} matched',
      kbSuggestSameAs: '{count} {count|memory|memories} look close to existing category "{target}".',
      kbSuggestAccept: 'Create & assign',
      kbSuggestAcceptSameAs: 'Assign to existing',
      kbSuggestRename: 'Rename first…',
      kbSuggestRenameSave: 'Save & assign',
      kbSuggestDismiss: 'Dismiss',
      kbSuggestDismissPermanent: 'Don’t suggest again',
      kbSuggestAccepted: 'Assigned {count} {count|memory|memories} to "{name}". You can undo this below.',
      kbSuggestDismissed: 'Suggestion dismissed.',
      kbSuggestDismissedPermanent: 'Dismissed; similar clusters will not be suggested again.',
      kbSuggestAcceptFailed: 'Could not apply suggestion',
      kbSuggestDismissFailed: 'Could not dismiss suggestion',
      reportKindFill: 'Types filed: {changed}',
      reportKindFillUncertain: '{uncertain} uncertain',
      reportKindSuggestions: 'Found {count} new category {count|suggestion|suggestions} — review them in Memory types below.',
      sourceLabel: 'Source',
      sourceAll: 'All sources',
      sourceDsh: 'Written by DSH',
      sourceExternal: 'Written elsewhere',
      sessionMissingTag: 'Session not found',
      sessionArchivedTag: 'Archived session',
      missingBanner: '{count} {count|memory belongs|memories belong} to sessions that can’t be found. Show {count|it|them}.',
      missingBannerClose: 'Dismiss',
      missingFilterActive: 'Showing memories whose session can’t be found.',
      missingFilterClear: 'Show all',
      reportMissingSessions: '{memories} {memories|memory belongs|memories belong} to {sessions} {sessions|session|sessions} that can’t be found (nothing was changed).',
      drawerTitle: 'Memory details',
      drawerClose: 'Close',
      drawerLoading: 'Loading…',
      drawerError: 'Could not load this memory',
      drawerType: 'Type',
      drawerImportance: 'Importance',
      drawerCreated: 'Created',
      drawerUpdated: 'Updated',
      drawerRelated: 'Related memories',
      drawerRecall: 'Recalled',
      drawerRecallCount: '{count} {count|time|times}',
      drawerRecallNone: 'Not recalled yet',
      drawerRecallLast: 'last {time}',
      drawerRecallSince: 'counting since {date}',
      drawerSession: 'Source session',
      drawerSessionMissing: 'This session can’t be found',
      drawerSessionArchived: 'This session is archived',
      memoryMakeProject: 'Move to its project',
      memoryMakeProjectError: 'Could not move this memory',
      selectStart: 'Select…',
      selectExit: 'Exit selection',
      selectAll: 'Select all on this page ({count})',
      selectedCount: '{count} selected',
      selectCap: 'At most 200 memories can be selected at a time.',
      sessionFilterLabel: 'Session state',
      sessionFilterAll: 'All',
      sessionFilterMissing: 'Session not found',
      sessionFilterArchived: 'Archived',
      archivedBanner: '{count} {count|memory belongs|memories belong} to archived sessions. Show {count|it|them}.',
      archivedFilterActive: 'Showing memories of archived sessions.',
      reportArchivedSessions: '{memories} {memories|memory belongs|memories belong} to {sessions} archived {sessions|session|sessions}. Show {memories|it|them}.',
      reportShowMissing: 'Show them',
      groupOther: 'Not from a session',
      batchMoveProject: 'Move to project…',
      batchMoveOwn: 'Move to project',
      batchMoveGlobal: 'Move to global',
      batchDelete: 'Delete',
      batchDeleteTitle: 'Delete {count} {count|memory|memories}?',
      batchDeleteTitleNone: 'These memories can’t be deleted',
      batchDeleteMore: '{count} more',
      batchDeleteForeign: '{foreign} written by other apps will be skipped, so {actual} will be deleted.',
      batchDeleteNothing: 'No memories to delete: the selected ones were all written by other apps.',
      batchSkipTag: 'will be skipped',
      batchIrreversible: 'This can’t be undone.',
      batchArchivedWarn: 'Once these sessions are restored, these memories won’t come back either.',
      batchDeleteConfirm: 'Delete {count}',
      batchMoveTitleProject: 'Move {count} {count|memory|memories} to a project?',
      batchMoveTitleOwn: 'Move {count} {count|memory|memories} back to {count|its project|their projects}?',
      batchMoveTitleGlobal: 'Move {count} {count|memory|memories} to global?',
      batchMoveBody: 'The text stays the same and the memories no longer belong to a session. Memories written by other apps are skipped.',
      batchMovePick: 'Project',
      batchMovePickNone: 'Pick a project…',
      batchMoveConfirm: 'Move {count}',
      batchDoneDelete: 'Deleted {done}, skipped {skipped}.',
      batchDoneMove: 'Moved {done}, skipped {skipped}.',
      batchFailedPart: ' {failed} failed.',
      batchTopReason: ' Most common reason: {reason}.',
      batchError: 'The batch action failed',
      batchSkip_foreign_source: 'written by another app',
      batchSkip_other_user: 'belongs to another user',
      batchSkip_unproven_owner: 'owner not confirmed',
      batchSkip_not_found: 'not found',
      batchSkip_invalid_id: 'not a valid id',
      batchSkip_no_project: 'no original project',
      batchSkip_session_exists: 'its session still exists',
      batchSkip_not_session: 'not a session memory',
      batchSkip_not_project: 'not a project memory',
      batchSkip_same_project: 'already in that project',
      batchMoveOtherProject: 'Move to another project…',
      batchMoveTitleOtherProject: 'Move {count} {count|memory|memories} to another project?',
      batchMoveBodyProject: 'The text stays the same; the memories become project memories of the project you pick. Memories written by other apps are skipped.',
      mergeProjectOpen: 'Merge into another project…',
      mergeProjectTitle: 'Merge "{name}" into another project?',
      mergeProjectPick: 'Merge into',
      mergeProjectBody: 'For a project whose folder was renamed or moved, or the same project listed twice. Its project memories, and the memories of its sessions that ended or were archived, move to the project you pick. Memories of sessions still running and memories written by other apps stay where they are.',
      mergeProjectAfter: 'From then on the two count as one project: recall in either folder reads both, and the old entry leaves the list (any memories kept in place stay listed under the target project). The merge cannot be undone in one step; you can still move memories back.',
      mergeProjectConfirm: 'Merge',
      mergeProjectDone: 'Merged into "{name}": moved {done}, kept {skipped} in place.',
      mergeProjectError: 'Could not merge the projects',
      pageLine: 'Page {page} of {pages} · {count} {count|memory|memories}',
      pageLineOpen: 'Page {page}',
      pagePrev: 'Previous',
      pageNext: 'Next',
      memoryMore: 'Show more',
      memoryLess: 'Show less',
      memoryFromOtherApp: 'From another app',
      deleteTitle: 'Delete this memory?',
      deleteBody: 'This can’t be undone. The memory summary is rebuilt at the next check.',
      deleteCancel: 'Cancel',
      summaryMeta: 'Global summary · {items} {items|item|items} · {tokens} tok',
      summaryProjects: '{count} project {count|summary|summaries}',
      commonTitle: 'Common switches',
      storageTitle: 'Storage backend',
      recallCaptureTitle: 'Recall and capture',
      settingsCount: '{count} settings',
      advancedMetaOss: 'Timeouts, dedup',
      advancedMeta: 'Timeouts',
      hygieneTitle: 'Memory check',
      hygieneSettingsTitle: 'Check settings',
      recycleTitle: 'Recently removed by checks',
      recycleHint: 'Memories that checks merged or deleted are kept here for 30 days. Restore one to bring it back; a restored memory is not removed by later checks.',
      recycleEmpty: 'Nothing removed by checks in the last 30 days.',
      recycleCount: '{count} can be restored',
      recycleRestore: 'Restore',
      recycleRestoring: 'Restoring…',
      recycleRestored: 'Restored.',
      recycleQueued: 'Restore queued; it appears once the server saves it.',
      recycleFailed: 'Could not restore',
      recycleLoad: 'Show',
      recycleReasonMerged: 'merged',
      recycleReasonDuplicate: 'duplicate',
      recycleReasonModel: 'outdated',
      localTitle: 'Local setup and migration',
      localHint: "Embedding model and extraction LLM are set in the wizard; keys go to the DSH credential store.",
      localEmbedder: 'Embedding',
      localLlm: 'Extraction LLM',
      localMigration: "Import from Qdrant",
      migrationDone: 'Done',
      migrationPending: 'Pending',
      migrationNone: 'Not needed',
      localStoreFile: 'Memory database file',
      copyPath: 'Copy path',
      pathCopied: 'Copied',
      diagTitle: 'Diagnostics',
      duplicateEntriesLead: 'cordis.patch.yml has {count} dsh-mem0 entries: {list}.',
      duplicateEntriesItem: 'no. {n} (line {line})',
      duplicateEntriesItemNoLine: 'no. {n}',
      duplicateEntriesConfig: 'The settings in use are those of {entry}; when you edit the file by hand, only changes to that entry take effect.',
      duplicateEntriesNoConfig: 'None of them holds settings; to add some by hand, put them in the last one, {entry}.',
      duplicateEntriesSwitch: 'Whether the plugin is on is decided by {entry}.',
      duplicateEntriesListSeparator: ', ',
      duplicateEntriesSentenceSeparator: ' ',
      diagHint: 'Connection details, the local store and recent memory failures. Known causes come with a fixed hint; anything else can be handed to DSH to diagnose.',
      diagMetaIssue: 'Connection details, store, recent failures',
      diagMetaOk: 'All good',
      diagMetaRecoveredOne: 'All good · {count} recovered failure',
      diagMetaRecoveredMany: 'All good · {count} recovered failures',
      diagMetaIgnoredOne: '{count} unrecovered problem ignored',
      diagMetaIgnoredMany: '{count} unrecovered problems ignored',
      discard: 'Discard',
    }

    const zh = {
      title: 'Mem0 长期记忆',
      storageHint: '选择记忆的存储位置。保存后立即生效。',
      checkAgain: '重新检查',
      checking: '正在检查连接…',
      statusReady: '已连接',
      statusDegraded: '未连接',
      statusUnknown: '状态未知',
      statusBackend: '后端',
      statusEndpoint: '地址',
      statusBackendChoice: '后端选择依据',
      backendChoiceAutoEnv: '自动：环境变量 {env} 已设置，因此记忆会发送到 Mem0 Platform（{endpoint}）。可在下方明确选择后端来改变。',
      backendChoiceAutoKey: '自动：已配置 API Key，因此记忆会发送到 Mem0 Platform（{endpoint}）。',
      backendChoiceAutoCredentials: '自动：DSH 凭据里存有 {env}，因此记忆会发送到 Mem0 Platform（{endpoint}）。',
      backendChoiceAutoUrl: '自动：已配置自定义服务器地址（{endpoint}）。',
      backendChoiceAutoOss: '自动：找到了本地 Mem0 OSS 配置，记忆留在本机。',
      backendChoiceAutoOssEnv: '自动：找到了本地 Mem0 OSS 配置，记忆留在本机。环境变量 {env} 已设置，但不会因此改用云端；要用 Mem0 Platform 请在下方明确选择。',
      backendChoiceAutoDefault: '自动：没有其他配置，因此使用 Mem0 Platform（{endpoint}），需要 API Key。',
      translateMemories: '在本页翻译记忆',
      translateMemoriesHint: '默认关闭。开启后，本页显示的记忆原文会发送给 DSH 当前默认模型（可能是云端模型）进行翻译，译文缓存在 profile 目录中。',
      progressiveTools: '渐进式检索',
      progressiveToolsHint: '默认关闭。打开后，模型可以分层取回记忆：先看简短列表，再按需读全文。从下一轮开始生效。和配置文件里的 progressiveTools 是同一个值。',
      captureStrataFolds: '保存 dsh-strata 折叠摘要',
      captureStrataFoldsHint: '默认关闭。需要开启自动保存并安装 dsh-strata。额外保存 Strata 写下的每份一级折叠摘要，相当于已保存回合的一份更干净的副本；重复的事实由 Mem0 自己去重。',
      captureSlateMilestones: '保存 dsh-slate 的里程碑',
      captureSlateMilestonesHint: '默认开启。需要本地后端并开启按项目分区。在 Slate 里对通过验证的里程碑点「存入记忆」时，原样存进该项目（不经过抽取）。和自动保存互不影响。',
      slateSupersedeGlobal: 'Slate 替换规则时，也把全局记忆标为过期',
      slateSupersedeGlobalHint: '默认关闭；关闭时与 0.6.4 完全相同。Slate 作废、删除或撤回规则或决策时，也把对应的全局记忆和自建 Server 上的对应记忆标为过期。只按 Slate 的 id 精确匹配，从不按摘要猜测。暂不支持 Platform，会跳过。',
      slateSupersedeGlobalPlatformHint: '这个功能暂不支持 Platform。改用本地或 Server 后端后才能开启。',
      familyTitle: '联动',
      familyState_linked: '已联动',
      familyState_installed: '已安装',
      familyState_absent: '未安装',
      familySlate_linked: 'Slate 看板显示本项目的背景摘要',
      familySlate_installed: '本地存储并按项目分区时，Slate 才能显示项目背景',
      familySlate_absent: '安装后，在 Slate 看板上看项目背景',
      familyStrata_linked: '上下文紧张时，召回自动缩减',
      familyStrata_linkedFolds: '上下文紧张时，召回自动缩减；Strata 的折叠摘要会存入记忆',
      familyStrata_installed: '召回缩减等 Strata 更新后自动生效',
      familyStrata_installedError: '暂时读不到 Strata，下次刷新再试',
      familyStrata_absent: '安装后，上下文紧张时召回自动缩减',
      activityBudget: '召回预算',
      hygieneItemDuplicate: '重复',
      hygieneItemModel: '过时（模型判断）',
      hygieneItemMerged: '已合并',
      hygieneItemImportance: '重要度 {level}',
      statusCollection: '集合',
      statusUser: '用户',
      statusAgent: 'Agent',
      statusMem0: 'Mem0',
      statusMem0Native: 'mem0 {version} 的原生移植',
      statusStore: '记忆存储',
      statusVectorStore: '向量库',
      statusLlm: '抽取 LLM',
      statusLlmMissing: '未配置',
      statusEmbedder: 'Embedder',
      statusKey: 'API Key',
      keySet: '已配置',
      keyUnset: '未配置',
      backendTitle: '后端',
      backendAuto: '自动检测',
      backendPlatform: 'Mem0 Platform',
      backendServer: '自建 Server',
      backendOss: '本地 OSS',
      backendAutoHint: '有 API Key → Platform；自定义 Base URL → Server；找到本地 Mem0 配置 → OSS。',
      backendPlatformHint: '使用 Mem0 托管平台，只需要一个 API Key。',
      backendServerHint: '连接自建的 Mem0 REST 服务。',
      backendOssHint: '记忆存进本地 SQLite 文件，使用你自己的 embedding 模型和抽取 LLM。不需要 Python，也不需要 Qdrant。',
      apiKey: 'API Key',
      apiKeyHint: '作为密钥保存。留空表示保持当前 Key。',
      apiKeySet: '已配置 Key，留空保持不变。',
      apiKeyUnset: '尚未配置 Key。',
      clearKey: '清除已保存的 Key',
      apiKeyEnv: 'API Key 环境变量名',
      apiKeyEnvHint: 'API Key 输入框为空时使用：先在 DSH 凭据（~/.dsh/.credentials.yaml）里找这个名字，再找同名环境变量。',
      baseUrl: 'Base URL',
      baseUrlPlatformHint: '留空使用 https://api.mem0.ai。',
      baseUrlServerHint: '例如 http://127.0.0.1:8888',
      authType: '认证方式',
      authApiKey: 'X-API-Key',
      authBearer: 'Bearer token',
      authToken: 'Token',
      authNone: '无认证',
      storePath: '记忆数据库文件',
      storePathHint: '留空则使用默认路径。',
      ossConfigHint: 'embedding 模型和抽取 LLM 用本地配置向导设置：向导写入 ~/.dsh/mem0/oss.json 的 "dsh_mem0" 段，key 存进 DSH 凭据库。',
      identityTitle: '记忆归属',
      userId: '用户 ID',
      userIdHint: '记忆按这个 ID 归属（默认 dsh-user）。多人共用一个 Mem0 Platform 项目或服务器时，请每人设置自己的 ID。之后再改会看不到旧 ID 下的记忆。',
      agentId: 'Agent ID',
      autoRecall: '自动召回',
      autoRecallHint: '每次模型请求前搜索相关记忆。',
      autoCapture: '自动保存',
      autoCaptureHint: '在回合完成后后台保存事实。',
      announceToAgent: '向 Agent 宣告记忆能力',
      announceToAgentHint: '在系统提示中加入一段记忆能力说明。',
      includeSubagents: '包含子代理',
      includeSubagentsHint: '允许被委派的子代理也使用自动记忆。',
      maintenanceHint: '从已存事实重建精简画像，并按周清理重复项、把本插件写入的记忆控制在预算内（其他应用的记忆不会被删除）。不会额外调用模型。',
      captureFilter: '保存过滤',
      captureFilterHint: '启发式会跳过问候、简短确认和纯命令回合。',
      captureFilterHeuristic: '启发式（推荐）',
      captureFilterOff: '保存每个已完成回合',
      profileEnabled: '生成精简用户画像',
      profileEnabledHint: '从记忆中提取短画像，并在相关记忆之前注入。',
      profileBudgetTokens: '画像预算（tokens）',
      profileBudgetTokensHint: '注入画像的上限，128–8000。',
      memoryBudgetTokens: '召回记忆预算（tokens）',
      memoryBudgetTokensHint: '每轮注入的召回记忆 token 上限，128–20000（中文约 1 字 1 token，英文约 4 字符 1 token）。',
      storeSafetyLimit: '安全上限（条）',
      storeSafetyLimitHint: '超过后巡检只提醒，不会因为条数多而删除记忆。默认 20000。',
      importanceWeight: '召回时的重要度权重',
      importanceWeightHint: '巡检评出的重要度对召回排序的影响，0–1（0 表示不用）。默认 0.2。',
      projectPartitions: '按项目分区',
      projectPartitionsHint: '开启：在项目里产生的记忆只存在这个项目，召回时读取当前项目、本会话和全局的记忆。关闭：新记忆一律写进全局，召回只读全局和本会话；已有的项目记忆原样保留，重新开启后照常能用。项目记忆不会自动进入全局。从下一轮开始生效。',
      projectRecallBoost: '召回时当前项目的权重',
      projectRecallBoostHint: '召回同时读取当前项目和全局的记忆，当前项目的分数乘以这个系数，1–2（1 表示不偏向）。默认 1.1。',
      modelHygiene: '模型巡检',
      modelHygieneHint: '巡检会调用你当前在 DSH 配置的模型，判断哪些记忆该合并、删除，并评出重要度；脚本负责去重，并逐条校验模型给出的动作。费用记在你在 DSH 配置的 provider 上，不计入 DSH 的用量统计；每次巡检报告都会显示用了多少 token。关闭后只做脚本巡检。',
      hygieneEnabled: '每周记忆卫生巡检',
      hygieneEnabledHint: '到期时在启动后运行，之后每小时检查。确认过一次手动巡检之前，自动巡检只出预览，不删除也不合并；预览期间会评重要度，只影响排序。',
      hygieneIntervalDays: '巡检间隔（天）',
      hygieneIntervalDaysHint: '默认 7 天，范围 1–90。',
      hygieneLastRun: '上次运行',
      hygieneNextRun: '下次运行',
      hygieneNever: '尚未运行',
      hygieneDue: '现在到期',
      hygieneProfile: '画像',
      hygieneRun: '立即巡检',
      hygieneRunning: '正在巡检…',
      hygieneOk: '巡检完成',
      hygieneFailed: '巡检失败',
      hygieneReport: '扫描 {scanned}，重复 {duplicates}，合并 {merged}，删除 {deleted}，失败 {failed}。',
      hygieneModelOk: '模型审阅：调用 {calls} 次，用了 {tokens} tokens。',
      hygieneModelOff: '模型巡检已关闭，只做了脚本巡检。',
      hygieneModelDegraded: '本次只做了脚本巡检：{reason}。',
      hygieneModelReason_NO_SERVICE: 'DSH 的模型服务不可用',
      hygieneModelReason_NO_MODEL: 'DSH 里没有选模型',
      hygieneModelReason_NO_ADAPTER: '所选的 provider 没有配置好',
      hygieneModelReason_MISSING_CREDENTIAL: 'provider 没有配置 API key',
      hygieneModelReason_AUTH: 'provider 拒绝了 API key',
      hygieneModelReason_INVALID_CREDENTIAL: 'provider 拒绝了 API key',
      hygieneModelReason_TRANSPORT: '连不上 provider',
      hygieneModelReason_TIMEOUT: '模型没有按时回答',
      hygieneModelReason_RATE_LIMIT: 'provider 限流',
      hygieneModelReason_QUOTA: 'provider 额度已用完',
      hygieneModelReason_ACCOUNT_QUOTA: 'provider 账户余额不足',
      hygieneModelReason_BAD_JSON: '模型没有按要求的格式回答',
      hygieneModelReason_UNKNOWN_MODEL: 'DSH 里选的模型不存在',
      hygieneModelReason_CONTEXT_WINDOW_EXCEEDED: '这组记忆超出了模型的上下文',
      hygieneModelReason_UNSUPPORTED_REASONING_EFFORT: '模型不接受这个推理强度',
      hygieneModelReason_MAX_TOKENS: '模型的回答被截断了',
      hygieneModelReason_LLM_FAILED: '模型调用失败',
      hygieneModelReasonOther: '模型调用失败（代码 {code}）',
      hygieneModelPartial: '在这之前已经回答的调用照常使用。',
      hygieneModelBad: '其中 {count} 次回答格式不对，已跳过。',
      hygieneModelSkipped: '{count} 次调用连续失败两次，在相关记忆有变动之前不再调用。',
      hygieneModelUnmetered: '部分调用没有返回 token 用量，总数不完整。',
      hygieneModelSuspicious: '{count} 次回答要删掉整组记忆，已整组丢弃。',
      hygieneModelDeferred: '还有 {count} 条删除留到下次（每次最多 20 条）。',
      hygienePending: '还有 {count} 条待巡检，下次巡检提前到一天后。',
      hygienePendingSlow: '还有 {count} 条待巡检。',
      hygieneMergesPending: '{count} 组合并已写入但还没确认，原记忆保留，下次巡检再处理。',
      hygieneScanLimited: '只检查了后端列出的 {limit} 条，可能还有没列出的。',
      hygieneBusy: '巡检正在进行，请等它结束后再试。',
      hygieneModelStarting: '模型服务还在启动，请稍后再试。',
      hygieneUnconfigured: 'Mem0 还没配置，配好后再巡检。用顶部的卡片配置。',
      hygieneOverLimit: '记忆超过 {limit} 条（安全上限）。不会因为条数多而删除，请在记忆列表里自行查看。',
      hygieneMergeDetails: '合并明细',
      hygieneImportanceDetails: '重要度',
      hygieneLastReport: '上次巡检报告',
      hygieneReasonSchedule: '定时',
      hygieneReasonStartup: '启动检查',
      hygieneReasonManual: '手动',
      hygieneDetails: '巡检详情',
      hygieneReportWindow: '运行时间',
      hygieneReportDuration: '耗时',
      hygieneReportStore: '存储记忆',
      hygieneReportStoreTokens: '存储 tokens',
      hygieneReportListed: '列出的记忆',
      hygieneReportListedTokens: '列出的 tokens',
      hygieneReportProfile: '记忆摘要',
      hygieneDuplicateDetails: '重复明细',
      hygienePrunedDetails: '预算清理明细',
      hygieneDeletedDetails: '删除明细',
      hygieneFailedDetails: '失败明细',
      hygieneNoDetails: '无',
      hygieneLegacyDetails: '该报告由旧版本生成，只有汇总数量。',
      hygienePreviewing: '正在检查…',
      hygieneConfirm: '巡检将永久删除 {planned} 条本插件写入的记忆（其中合并 {merges} 组：每组先写入一条合并后的记忆，再删除原来的几条）。其他应用写入的记忆和置顶的记忆不会被删除。删除后无法恢复，继续吗？',
      hygieneNothingToDelete: '没有需要删除的记忆。',
      hygieneCancelled: '已取消，未删除任何记忆。',
      hygienePreviewTag: '预览，未删除',
      hygienePlannedDetails: '将删除明细',
      hygieneForeign: '其他应用写入的 {foreign} 条记忆未被处理。',
      advanced: '高级选项',
      captureMaxChars: '单条保存长度上限',
      captureMaxCharsHint: '自动保存时每条消息截断的字符数，50–4000。',
      recallTopK: '召回条数',
      recallTopKHint: '每次自动召回返回的记忆数量，1–20。',
      timeoutMs: '请求超时（毫秒）',
      timeoutMsHint: '所有后端每次请求的超时（工具、列表、巡检），1–300000。写入记忆和自动召回另有单独的超时。',
      recallTimeoutMs: '召回超时（毫秒）',
      recallTimeoutMsHint: '自动召回超过这个时间就放弃，本轮不带记忆继续，100–60000。',
      captureTurnDedupThreshold: '本轮近重复阈值',
      captureTurnDedupThresholdHint: '本地后端：自动保存抽出的事实和同一轮 mem0_add 存下的记忆、或同一次保存里的其他事实，相似度（余弦，0.5–1）达到这个值就不存；只是把这类记忆换个说法、内容都已包含在内的（相似度不低于 0.75）也不存。更早的记忆只查完全相同的，所以更正不会丢。0 表示关闭（只去掉完全相同的，和 Mem0 一样）。默认 0.93。',
      embedderKeepAlive: 'Ollama keep_alive',
      embedderKeepAliveHint: '本地后端用 Ollama 时：Ollama 把 embedding 模型留在内存里多久，例如 30m、2h、-1（一直保留）。留空则用 Ollama 默认的 5m。默认 30m。',
      addTimeoutMs: '写入超时（毫秒）',
      addTimeoutMsHint: '保存记忆的超时，写入时可能要调用 LLM 抽取事实，1000–600000。',
      embedderColdStartTimeoutMs: '本地嵌入冷启动超时（毫秒）',
      embedderColdStartTimeoutMsHint: '本地后端：启动预热与每次写入首次向量化的冷启动上限（用于加载 Ollama bge-m3 等本地模型），不影响普通请求，1000–300000。默认 90000。',
      enabled: '启用 Mem0 记忆',
      enabledHint: '关闭整个插件但保留安装。',
      save: '保存设置',
      saving: '正在保存…',
      saved: '已保存，正在应用…',
      test: '测试连接',
      testing: '正在测试…',
      testOk: '连接成功',
      testFailed: '连接失败',
      unsaved: '有未保存的修改',
      unavailable: '插件当前未激活，无法编辑设置。',
      readOnly: '当前 profile 不接受配置写入。',
      saveFailed: '保存设置失败。',
      invalidNumber: '请输入有效的整数。',
      loadFailed: '读取插件设置失败。',
      whatNext: '保存后即可在对话中使用记忆工具，或开启新对话体验自动召回。',
      activityTitle: '记忆活动',
      activityCapture: '自动保存',
      activityRecall: '自动召回',
      activityQueued: '排队中',
      activitySaving: '保存中',
      activitySaved: '已保存',
      activityNothingNew: '无新内容',
      activityExtracting: '后台抽取中',
      activitySkipped: '已跳过',
      activityStarting: '正在打开记忆存储',
      skipReason_low_value: '内容太短或不值得记（保存过滤）',
      skipReason_empty: '脱敏后没有可保存的内容',
      skipReason_queue_full: '保存队列已满（已有 3 条在等）',
      skipReason_budget: '本轮召回预算为 0（dsh-strata）',
      skipReason_circuit_open: '连续失败后暂停（熔断中）',
      circuitRemaining: '{time} 后恢复',
      circuitTrippedBy: '触发熔断的失败：{kind} · {component} · {message}（{at}）',
      captureFacts: '抽取 {facts} 条：新增 {add}，更新 {update}，已存在 {none}',
      captureFactsDeleted: '，删除 {delete}',
      captureFactsSimilar: '（其中 {similar} 条与本轮刚写入的记忆过于相近，没有再存）',
      captureMetaDropped: '回复里有 {count} 句是记忆确认或工具、截图说明，没有送去抽取',
      recallTimings: '各步耗时：{steps}',
      recallTimingsTotal: '共 {total} ms',
      timingStep_openMs: '打开存储',
      timingStep_credentialMs: '凭据查询',
      timingStep_embedMs: 'embedding',
      timingStep_searchMs: 'SQLite 检索和打分',
      timingStep_rerankMs: '精排',
      timingStep_injectMs: '生成注入块',
      timingStep_otherMs: '其他',
      recallSlowEmbed: '大部分时间花在 embedding 模型上。本地模型可能已被卸载，见 README 的「召回慢」。',
      captureNoFacts: '没有抽取到新内容（不值得记，或已经记过）',
      captureEvents: '新增 {add}，更新 {update}，删除 {delete}',
      retryPending: '未送达，正在重试一次',
      retryPendingColdStart: '嵌入模型正在加载，正在自动重试一次',
      retryPendingExtraction: 'LLM 回复不可用（{reason}），正在重试一次',
      retryPendingBudget: 'LLM 回复达到输出上限被截断，正在以 max_tokens {tokens} 重试一次',
      extractStatsOutput: '输出 {completion}/{max} token',
      extractStatsReasoning: '其中思考 {reasoning}',
      retrySaved: '重试后已保存',
      retryPartial: 'LLM 回复两次被截断，已把这一轮拆成两半分别抽取；其中一半抽取失败，没有保存',
      retryFailed: '重试仍失败',
      dockCircuitOpen: '记忆已暂停',
      dockCaptureSkippedShort: '保存已跳过（内容太短）',
      sidecarExitCode: '退出码 {code}',
      sidecarExitSignal: '信号 {signal}',
      storeTitle: '本地记忆存储',
      storeFile: '文件：{path}',
      storeOpen: '已打开',
      storeClosed: '尚未打开（下次读写记忆时打开）',
      storeLastFailure: '最近一次打开失败（{at}，{code}）：{reason}',
      storeConfigErrorNoRetry: '这是配置错误：设置或 oss.json 改动之前不会再重试。',
      storeConfigHint: 'embedding 模型和 LLM：~/.dsh/mem0/oss.json 的 "dsh_mem0" 段。',
      failureExit: '进程退出（{how}），运行了 {uptime}',
      failureRetryFailed: '重试仍失败',
      activitySearching: '召回中',
      activityOk: '已召回',
      activityError: '失败',
      activityNever: '未发生',
      activityErrorCapture: '这次自动保存失败：{reason}。',
      activityErrorRecall: '这次自动召回失败：{reason}。',
      activityErrorDetails: '详情',
      activityMessages: '条消息',
      activityWritten: '条写入',
      activityReturned: '条返回',
      activityEvent: '事件',
      activityEmpty: '还没有自动记忆活动。完成一轮对话后，这里会显示自动保存和自动召回的结果。',
      dockIdle: 'Mem0 待命',
      dockDisabled: 'Mem0 已关闭',
      dockCaptureSaving: '保存记忆中',
      dockCaptureQueued: '记忆排队中',
      dockCaptureExtracting: '后台抽取中',
      dockCaptureSaved: '已保存记忆',
      dockCaptureNothingNew: '无新内容可记',
      dockCaptureSkipped: '保存已跳过',
      dockRecallSearching: '召回记忆中',
      dockRecallOk: '已召回记忆',
      dockError: '记忆失败',
      dockStatusUnavailable: '状态读取失败',
      dockStatusUnavailableDetail: '无法从 DSH 读取 Mem0 插件状态。这不是记忆操作失败，而是插件或 DSH 没有响应。',
      dockLatestFailure: '最近一次记忆失败',
      dockNoFailureDetail: '没有记录到失败详情。',
      failuresTitle: '最近失败',
      failuresHint: '最近 20 次失败，最新的在前。重启后仍保留；之后同类操作成功会标为已恢复，记录本身不删。',
      failureRecovered: '已恢复 · {time}',
      failuresEmpty: '没有记忆失败记录。',
      failureKind_capture: '自动保存',
      failureKind_recall: '自动召回',
      failureKind_summary: '记忆摘要',
      failureKind_maintenance: '记忆整理',
      failureCause_timeout: '超时',
      failureCause_connection: '连接失败',
      failureCause_auth: '认证或额度',
      failureCause_circuit: '熔断跳过',
      failureCause_extraction: 'LLM 抽取失败',
      extractReason_not_json: '回复不是 JSON',
      extractReason_empty: '回复为空',
      extractReason_truncated: '回复被截断（JSON 不完整）',
      extractReason_refusal: '模型拒答',
      failureCause_other: '其他错误',
      failureCause_startup: '本地后端启动失败',
      failureCause_config: '配置错误',
      failureHintUnreachable: '{component}不可达：{endpoint}。请确认服务在运行；Windows 上端口落在系统保留段时服务会绑定失败（服务日志里有 os error 10013），见 README「Windows 排障」。',
      failureHintOutputLimit: 'LLM 回复达到输出上限（max_tokens {n}），推理把输出用完了。请调高 Mem0 的 llmMaxTokens（建议 ≥ 8000），或把 llmReasoningEffort 设成 low；这不是 DSH 的模型设置。网关原话：{detail}',
      configWarning: 'profile 里缺少 dsh-mem0 的设置：{fields}。',
      configWarningMissingBackup: 'profile 里缺少 dsh-mem0 的设置（{fields}）：DSH 桌面版的崩溃恢复把 cordis.patch.yml 移成了 profile 目录下的 {file}。',
      configWarningBackup: 'DSH 桌面版的崩溃恢复把 cordis.patch.yml 移成了 profile 目录下的 {file}。',
      configWarningRestore: '「从备份恢复 dsh-mem0 设置」只找回本插件的设置；宿主设置（语言、主题）和其他插件的设置也在这个备份里，需要你手动找回。',
      bannerRestore: '从备份恢复 dsh-mem0 设置',
      bannerDismiss: '不再提示',
      restoreDone: '已从 {file} 恢复 {count} 项 dsh-mem0 设置。',
      restoreApiKey: '备份里有 API Key，没有复制回来，请重新填写。',
      restoreNothing: '{file} 里没有可恢复的 dsh-mem0 设置。',
      restoreFailed: '从备份恢复失败：{error}',
      upgradeLegacyQdrant: "旧记忆仍在 Qdrant（{endpoint}，collection {collection}）。这个版本把记忆存在 SQLite，不读取它们；请用本地配置向导的「从旧版 Qdrant 导入」一步导入。",
      upgradeNoLocalConfig: '在 ~/.dsh/mem0/oss.json 里没有找到本地后端配置。旧版本会从其他位置回退读取配置，这个版本不会，请用设置向导重新配置。',
      wzOpen: "本地配置向导",
      wzTitle: "本地配置向导",
      wzIntro: "依次配置 embedding 模型、抽取 LLM 和记忆文件。自测通过之前不会保存任何内容。",
      wzClose: "关闭",
      wzDone: "完成",
      wzNext: "下一步",
      wzBack: "上一步",
      wzStepEmbedder: "Embedding 模型",
      wzStepLlm: "抽取 LLM",
      wzStepStore: "记忆文件",
      wzStepSelfTest: "自测并保存",
      wzStepMigrate: "从旧版 Qdrant 导入",
      wzCloud: "云端 API（推荐）",
      wzLocal: "本地模型",
      wzCloudHint: "任何 OpenAI 兼容的 /embeddings 接口。key 只存进 DSH 凭据库，不写进 oss.json。",
      wzLocalHint: "本机运行的模型（Ollama 或 LM Studio），数据不出本机。",
      wzLocalHintMac: "本机运行的模型（Ollama、LM Studio 或 oMLX），数据不出本机。",
      wzPreset: "推荐服务",
      wzPresetCustom: "其他（在下面填写）",
      wzProvider: "服务类型",
      wzOpenAiCompatible: "OpenAI 兼容（LM Studio、oMLX、vLLM 等）",
      wzBaseUrl: "地址",
      wzModel: "模型",
      wzModelTyped: "模型名",
      wzKey: "API key",
      wzKeyHint: "存进 DSH 凭据库（名称见下一项），不写进 oss.json。",
      wzKeyNewServer: "服务地址变了：请填写这个服务的 key。已存的 key 只会发给保存时的那个服务。",
      wzKeyStored: "DSH 凭据库里已有 {ref}。留空即沿用。",
      wzKeyRef: "凭据名",
      wzLiteral: "oss.json 里有这个服务的明文 key：保存时存进 DSH 凭据库，并从 oss.json 删除",
      wzBackupHasKeys: "备份文件 {backup} 里仍有明文 key，确认一切正常后可以删除。",
      wzRefExists: "DSH 凭据库里的 {ref} 已经存了另一个 key。",
      wzRefReplace: "替换 {ref}",
      wzDetect: "探测本地服务",
      wzDetecting: "探测中…",
      wzServiceUp: "{label}（端口 {port}）：运行中，{count} 个模型",
      wzServiceDown: "{label}（端口 {port}）：{error}",
      wzUse: "使用",
      wzRecommended: "推荐的本地模型",
      wzModelDims: "{model}（{dims} 维）",
      wzModelDimsBest: "{model}（{dims} 维，中英文都推荐）",
      wzReserved: "Windows：端口落在系统保留段（Hyper-V、WSL、Docker 占用）时，服务无法监听，会报 os error 10013。在 PowerShell 里查看保留段，再换一个段外的端口（例如 15000 以上）：",
      wzTest: "测试",
      wzTesting: "测试中…",
      wzListModels: "列出模型",
      wzModelsEmbeddingGroup: "嵌入模型",
      wzModelsOtherGroup: "其他模型（可能不是嵌入模型）",
      wzCheck: "检查",
      wzEmbedOk: "可用：{dims} 维。",
      wzStepCarried: "{name} · ✓ 沿用现有设置",
      wzStepSelfTestMigrate: "自测、保存并迁移记忆",
      wzSaveMigrate: "保存并迁移 {count} 条记忆",
      wzJumpHint: "只改了嵌入模型：第 2、3 步沿用现有设置，直接到第 4 步。",
      wzRemindMigrate: "换模型后需在第 4 步保存并迁移 {count} 条记忆。",
      wzMigrateStepHint: "先自测，通过后保存，再用新模型重新计算 {count} 条记忆的向量。",
      wzModelChange: "嵌入模型：",
      wzMigrateProgress: "正在迁移：{done} / {total}",
      wzMigrateDone: "已保存，{count} 条记忆已换成新模型的向量。",
      wzDetails: "详情",
      wzDetailBackup: "备份",
      wzDetailModel: "模型",
      wzDetailSaved: "已写入",
      wzDetailSelfTest: "自测做了什么",
      wzDetailMigrate: "迁移做了什么",
      wzDetailMigrateText: "先自动备份 memory.sqlite，再每 32 条调用一次嵌入，正文和元数据不变。",
      reembedGoWizard: "去向导保存并迁移",
      reembedGoWizardHint: "向导里有未保存的新模型，迁移会用新模型。",
      qdrantFoldTitle: "从旧版 Qdrant 导入（已导入 {count} 条）",
      qdrantNotRunning: "Qdrant 未运行",
      qdrantAgainHint: "再次导入会把之后删掉的记忆加回来。",
      qdrantAgain: "再次从 Qdrant 导入",
      wzDimsDiffer: "服务返回 {actual} 维，不是 {expected} 维。",
      wzOutDims: "输出维度（可选）",
      wzOutDimsHint: "留空即用模型原生维度（不传 dimensions）。填 1–65536 的整数时，会让支持截断的模型（text-embedding-3、gemini-embedding 等）按这个维度输出。",
      wzOutDimsInvalid: "请填 1–65536 的整数，或者留空。",
      wzOutDimsProfile: "DSH profile 把输出维度固定成了 {dims}，要改请到 profile 里改。测试和重算都按 {dims} 维。",
      wzErr_DIMS_INVALID: "输出维度必须是 1–65536 的整数，或者留空",
      wzStoreMismatch: "记忆文件里有 {memories} 条记忆，向量来自 {model}（{dims} 维）。可以换回那个模型；或者继续用现在这个，保存时会重新计算这些向量。",
      wzReembedOnSave: "保存时会先重新计算 {memories} 条记忆的向量（正文不变，每 32 条调用一次 embedding）。在这之前一切照常运行；自测用的是临时文件。",
      wzReembedDone: "已重新计算 {count} 条向量。",
      wzProgress: "处理中… {done}/{total}",
      wzCancel: '取消',
      wzErr_CANCELLED: '已取消，没有做任何改动',
      wzErr_SAVE_OTHER_DONE: '之前开始的一次保存还在进行，现在已结束，但这份草稿没有保存。请核对设置后再保存一次。',
      wzFailed: "失败：{error}",
      wzAuthFailed: "服务拒绝了这个 key（HTTP 401/403）。",
      wzFail_authOmlx: "oMLX 开启了 API key 验证（HTTP {status}）。你可以：① 把 {file} 里 auth.api_key 的值填到下面的 API key 栏，或者点「从 oMLX 读取 key」；② 或者停掉 oMLX，把这个文件里的 auth.skip_api_key_verification 改成 true，再重启（只在 oMLX 只监听本机时有效）。",
      wzFail_authKeyOmlx: "oMLX 拒绝了这个 API key（HTTP {status}）。请核对它和 {file} 里 auth.api_key 的值是否一致（oMLX 用 --api-key 或 OMLX_API_KEY 启动时，以启动时给的 key 为准）；或者停掉 oMLX，把 auth.skip_api_key_verification 改成 true，再重启。",
      wzFail_authLmStudio: "LM Studio 开启了 Require Authentication（HTTP {status}）。你可以：① 在 LM Studio 的 Developer → Server Settings 里新建一个 API token，填到下面的 API key 栏；② 或者在同一处关掉 Require Authentication。",
      wzFail_authKeyLmStudio: "LM Studio 拒绝了这个 API token（HTTP {status}）。token 只在创建时显示一次：请在 LM Studio 的 Developer → Server Settings 里新建一个，填到下面的 API key 栏。",
      wzFail_authOllama: "Ollama 本身不需要 API key，这个 HTTP {status} 来自它前面的反向代理或其他程序。请把那一层要求的 key 填到下面的 API key 栏，或者直接连 Ollama 自己的端口。",
      wzFail_authAny: "服务需要 API key（HTTP {status}）。请填到下面的 API key 栏。",
      wzFail_authKeyAny: "服务拒绝了这个 API key（HTTP {status}）。请核对 key 和凭据名。",
      wzOmlxRead: "从 oMLX 读取 key",
      wzOmlxReveal: "在 Finder 中显示配置文件",
      wzOmlxRevealOther: "显示配置文件位置",
      wzOmlxReadOk: "已从 {file} 读取 key（不显示），只在这次设置里使用；保存时存进 DSH 凭据库。",
      wzOmlxRead_missing_file: "没有找到 {file}。如果改过 oMLX 的 Base Path（或者设了 OMLX_BASE_PATH），配置文件在别处。请手动把 auth.api_key 的值填到下面的 API key 栏。",
      wzOmlxRead_no_permission: "没有权限读取 {file}。请手动把其中 auth.api_key 的值填到下面的 API key 栏。",
      wzOmlxRead_bad_json: "{file} 不是有效的 JSON，读不出 key。请手动把 auth.api_key 的值填到下面的 API key 栏。",
      wzOmlxRead_no_field: "{file} 里没有 auth.api_key。oMLX 可能是用 --api-key 或 OMLX_API_KEY 启动的，请手动把那个 key 填到下面的 API key 栏。",
      wzOmlxRead_read_error: "读取 {file} 失败（{code}）。请手动把 auth.api_key 的值填到下面的 API key 栏。",
      wzOmlxRead_not_omlx: "只有 oMLX 的地址（本机 8000 端口）才能读取它的 key。",
      wzOmlxRevealed: "已在 Finder 中显示 {file}。",
      wzOmlxFileAt: "配置文件位置：{file}",
      wzOmlxReveal_missing_file: "没有找到 {file}。",
      wzFail_notFoundSuggest: "地址路径不对（HTTP 404）。OpenAI 兼容的地址通常以 /v1 结尾，比如 {example}。",
      wzFail_notFound: "{service} 返回 HTTP 404{detail}。请核对地址路径和模型名：OpenAI 兼容的地址通常以 /v1 结尾，比如 {example}。",
      wzFail_notFoundAny: "服务返回 HTTP 404{detail}。请核对地址路径和模型名：OpenAI 兼容的地址通常以 /v1 结尾，比如 {example}。",
      wzFail_notFoundOllama: "Ollama 返回 HTTP 404{detail}。请核对模型名（先用 ollama pull 下载）；Ollama 的地址不带路径，比如 http://127.0.0.1:11434。",
      wzFail_refused: "{endpoint} 端口上没有服务在跑（连接被拒）。先启动 {service}，再试一次。",
      wzFail_refusedAny: "{endpoint} 端口上没有服务在跑（连接被拒）。先启动 {starters}，再试一次。",
      wzFail_refusedRemote: "连不上 {endpoint}（连接被拒）。请检查地址和端口。",
      wzFail_timeout: "{service}（{endpoint}）没有在 {seconds} 秒内回应：端口上可能没有服务在跑，或者还在加载模型。确认 {service} 已启动，再试一次。",
      wzFail_timeoutAny: "{endpoint} 没有在 {seconds} 秒内回应：端口上可能没有服务在跑，或者还在加载模型。先启动 {starters}，再试一次。",
      wzFail_timeoutRemote: "{endpoint} 没有在 {seconds} 秒内回应。请检查网络和地址，稍后再试。",
      wzFail_http: "{service} 返回 HTTP {status}{detail}。",
      wzFail_httpAny: "服务返回 HTTP {status}{detail}。",
      wzFail_network: "连不上 {endpoint}{detail}。请检查地址和网络。",
      wzFail_badResponse: "{endpoint} 的回答格式不对{detail}。请确认地址是 OpenAI 兼容（或 Ollama）接口，模型名也正确。",
      wzFail_badUrl: "地址要以 http:// 或 https:// 开头。",
      wzFailDetail: "：{detail}",
      wzStarters: "Ollama 或 LM Studio",
      wzStartersMac: "oMLX、Ollama 或 LM Studio",
      wzUseSuggested: "改成 {url}",
      wzProbeRefused: "没有运行。要用它，先启动 {label}。",
      wzProbeTimeout: "没有回应：端口上可能没有服务，或者 {label} 卡住了。重启 {label} 后再探测一次。",
      wzLocalKeyHint: "可选：本地服务开启了 API key 验证时才需要填。key 存进 DSH 凭据库，不写进 oss.json。",
      wzLlmHint: "用来从对话里抽取事实的 OpenAI 兼容聊天接口。测试时发送一段固定的示例对话，不发送你的数据。",
      wzLlmViaDsh: "使用 DSH 当前配置的模型",
      wzLlmViaManual: "自己填写模型",
      wzLlmDshHint: "抽取使用 DSH 里当前选中的模型；在 DSH 里换了模型，这里也跟着换。这个模型的地址和 key 由 DSH 保管，这里不保存任何相关信息。测试时发送一段固定的示例对话，不发送你的数据。",
      wzLlmDshNow: "当前模型：{model}",
      wzLlmDshNone: "DSH 里还没有选中模型。请先在 DSH 里选一个模型，再测试。",
      wzLlmDshNoService: "DSH 的模型服务还没就绪。请等几秒；如果一直这样，重启 DSH。",
      wzLlmDshBilling: "费用：每记住一轮对话，会额外调用一次这个模型，发送的是这轮对话和相似的已有记忆（先去掉密钥等敏感内容）。费用记在你在 DSH 配置的 provider 上，不计入 DSH 的用量统计；mem0_status 会显示最近一次抽取用了多少 token。",
      wzLlmDshUsed: "模型 {model}",
      wzLlmDshModelAny: "DSH 的模型",
      wzAdviceOtherModel: "模型没有返回 JSON。请在 DSH 里换一个模型，或者改成自己填写模型。",
      wzCheckModel: "抽取模型 {model} 能正常回答",
      wzFailDsh_NO_SERVICE: "DSH 的模型服务还没就绪。请等几秒再测；如果一直这样，重启 DSH。",
      wzFailDsh_NO_MODEL: "DSH 里还没有选中模型。请在 DSH 里选一个模型，再测试。",
      wzFailDsh_NO_ADAPTER: "DSH 没有加载 {model} 的 provider。请检查 DSH 的模型设置，或者换一个模型。",
      wzFailDsh_MISSING_CREDENTIAL: "{model} 在 DSH 里没有填 API key。请在 DSH 的模型设置里填上，再测试。",
      wzFailDsh_INVALID_CREDENTIAL: "{model} 在 DSH 里的 API key 格式不对。请在 DSH 的模型设置里改正，再测试。",
      wzFailDsh_AUTH: "{model} 拒绝了 DSH 发送的 API key。请在 DSH 的模型设置里更新 key，再测试。",
      wzFailDsh_RATE_LIMIT: "{model} 现在被限流了。请稍等一会儿再测。",
      wzFailDsh_QUOTA: "{model} 的额度用完了。请到它的服务商那里充值，或者在 DSH 里换一个模型。",
      wzFailDsh_ACCOUNT_QUOTA: "{model} 的账户余额不足。请充值，或者在 DSH 里换一个模型。",
      wzFailDsh_CONTEXT_WINDOW_EXCEEDED: "抽取用的提示词超出了 {model} 的上下文长度。请在 DSH 里换一个上下文更长的模型。",
      wzFailDsh_TIMEOUT: "{model} 没有及时回答。请再测一次，或者在 DSH 里换一个更快的模型。",
      wzFailDsh_other: "{model} 调用失败（{code}）。请检查 DSH 里的这个模型，再测试。",
      statusLlmDsh: "抽取跟随 DSH 当前模型：{model}",
      statusLlmDshLabel: "抽取 LLM · 跟随 DSH",
      statusLlmDshNone: "DSH 里没有选中模型",
      wzHygieneBilling: '记忆巡检是另一回事：默认调用你当前在 DSH 配置的模型（不是这里填的模型），费用记在你在 DSH 配置的 provider 上，不计入 DSH 的用量统计。每次巡检报告都会显示用了多少 token；在设置里关掉「模型巡检」后只做脚本巡检。',
      wzMaxTokens: "输出上限（max_tokens）",
      wzEffort: "reasoning_effort（可选）",
      wzEffortHint: "推理模型可填 \"low\"，网关支持的话填 \"none\"；其他模型留空。",
      wzLlmOk: "可用：抽出 {facts} 条事实（{stats}）。",
      wzLlmBad: "回复无法使用（{reason}；{stats}）。",
      wzAdviceRaise: "回复用完了输出上限。建议 max_tokens 至少 8000，或调低 reasoning_effort。",
      wzAdviceEffort: "这是推理模型，思考过程也计入 max_tokens。建议 max_tokens 不低于 8000，或把 reasoning_effort 设成 \"low\"（支持的话设 \"none\"）。",
      wzAdviceJson: "模型没有返回 JSON，请换一个支持 JSON 输出的模型。",
      wzLlmPassed: "测试通过",
      wzLlmFailed: "测试失败",
      wzLlmUntestedBadge: "还没测试",
      wzLlmFacts: "从示例对话里抽出 {facts} 条事实",
      wzLlmFinish: "finish_reason：{reason}",
      wzLlmOutput: "输出 {used} / {max} tokens",
      wzLlmReasoning: "（其中推理 {tokens}）",
      wzLlmPrompt: "提示 {tokens} tokens",
      wzLlmTime: "{ms} ms",
      wzLlmReason: "原因：{reason}",
      wzLlmSuggest: "建议：{advice}",
      wzLlmKeep: "这个结果会一直显示，直到你改了这一步的设置。",
      wzReason_truncated: "回复在 JSON 结束前被截断",
      wzReason_not_json: "回复不是 JSON",
      wzReason_empty: "回复是空的",
      wzReason_refusal: "模型拒绝了这个任务",
      wzAdviceEmpty: "模型什么也没返回。请确认模型名是对话模型；如果是推理模型，调高 max_tokens。",
      wzAdviceRefusal: "模型拒绝抽取事实，请换一个模型，通用对话模型最合适。",
      wzAdviceAuth: "请检查这个服务的 API key（或凭据名）。",
      wzAdviceNetwork: "请检查地址和端口，并确认服务正在运行。",
      wzAdviceTimeout: "服务没有及时回复。请再试一次，或者换一个更快的模型。",
      wzAdviceNotFound: "请检查模型名，并确认地址带上了 API 路径（通常是 /v1）。",
      wzAdviceGeneric: "请检查地址、模型和 key，然后再测一次。",
      wzLlmUntested: "LLM 测试还没有通过。没有可用的 LLM，自动保存什么也存不下。请先点「测试」，或者点「仍然下一步」。",
      wzNextAnyway: "仍然下一步",
      wzStorePath: "记忆数据库文件",
      wzStoreHint: "留空即 ~/.dsh/mem0/memory.sqlite。必须在本机磁盘上，不能放在网络盘或同步目录（iCloud、OneDrive、Dropbox 等）。",
      wzStoreWhere: "记忆保存在 {path}。",
      wzStoreChange: "更改位置（高级）",
      wzStoreUnverified: "{path}：无法确认所在磁盘的类型（{reason}）。",
      wzStoreConfirm: "这是本机的磁盘，不是网络共享",
      wzStoreOk: "{path}：可写，在本机磁盘上。",
      wzStoreExternal: "{path}：可写，但在另一个卷上。DSH 运行时请保持它连接。",
      wzStoreSync: "{path} 在 {provider} 同步目录里。同步目录会损坏 SQLite 文件，请换到本机目录。",
      wzStoreNetwork: "{path} 在网络盘上。SQLite 需要本机磁盘，请换到本机目录。",
      wzStoreNotWritable: "{path}：{error}",
      wzStoreHas: "记忆文件里已有 {count} 条记忆。",
      wzSelfTestHint: "用测试用户 {user} 写入一条探针记忆，检索到它，再删掉，最后核对没有残留。你自己的记忆不会被动到。自测通过才能保存。",
      wzRunSelfTest: "运行自测",
      wzCheckWrite: "写入",
      wzCheckSearch: "检索",
      wzCheckDelete: "删除",
      wzCheckLeftover: "无残留",
      wzCheckCredentials: "凭据",
      wzSelfTestOk: "自测通过。",
      wzMismatchGoBack: "请回到第 1 步重新计算向量，或换回原来的模型。",
      wzSaveEnable: "保存并启用",
      wzSaving: "保存中…",
      wzSaved: "已写入 {path}{backup}。存进 DSH 凭据库的 key：{refs}。",
      wzBackup: "（原文件备份为 {backup}）",
      wzNone: "无",
      wzShadowed: "这些设置在 DSH profile 里另有值，会覆盖向导的设置：{fields}。",
      wzCredNoService: "key 没能存进凭据库：当前 DSH 没有插件可写的凭据库。请在 DSH 的凭据设置里自己添加 {ref}，再保存一次。",
      wzMigrateIntro: "旧版的记忆还在 Qdrant 里，导入一次就行，Qdrant 里的数据不会改动。（用户 {user}，collection {collection}；其他 collection 一概不读。）",
      wzQdrantUrl: "Qdrant 地址",
      wzQdrantHint: "默认 127.0.0.1:6333；Windows 上常见的是 127.0.0.1:15333。",
      wzCollection: "Collection",
      wzPreflight: "检查 Qdrant",
      wzPreflightOk: "找到 {user} 的 {points} 条记忆（{dims} 维）。",
      wzCopyVectors: "直接拷贝向量（模型同为 {model}，{dims} 维）",
      wzRecompute: "向量会用 {model} 重新计算：旧向量来自别的模型或维度。",
      wzMigrate: "导入记忆",
      wzMigrating: "导入中… {phase} {done}/{total}",
      wzPhaseRead: "读取",
      wzPhaseEmbed: "计算向量",
      wzMigrated: "已导入 {imported} 条记忆（{vectors}；已存在而跳过 {skipped} 条，无正文 {empty} 条）。旧数据仍在 Qdrant，不再使用，可以自行删除或停掉 Qdrant 服务。",
      wzForeign: "有 {count} 个点的用户 id 存成了别的形式（比如数字），没有导入。",
      wzMigrateAgain: "再导入一次（第一次导入后删掉的记忆会回来）",
      wzLegacyPossible: "如果以前用过本地模式，记忆可能还在 Qdrant（{endpoint}）里，可以在第 5 步导入。",
      wzRefusedSummary: "没有运行：{list}。如果其中某个其实在运行，它的端口可能落在 Windows 保留的范围里：",
      wzVectorsCopied: "向量直接拷贝",
      wzVectorsRecomputed: "向量重新计算",
      wzMigrateFailed: "导入在「{step}」这一步失败：{error}。没有写入任何内容，记忆文件保持原样。",
      wzQdrantDown: "请按之前的方式重新启动 Qdrant（比如 docker start 或 qdrant 命令），再检查一次。",
      wzQdrantDownWin: "请按之前的方式重新启动 Qdrant（见 README 的「Windows 排障」），再检查一次。",
      wzStepName_preflight: "检查",
      wzStepName_read: "读取 Qdrant",
      wzStepName_map: "整理记忆",
      wzStepName_embed: "计算向量",
      wzStepName_write: "写入",
      wzStepName_verify: "核对",
      wzStepName_switch: "切换",
      wzStepName_merge: "合并",
      wzStepName_embedder: "embedding 模型",
      wzStepName_store: "记忆文件",
      wzStepName_credentials: "凭据",
      wzStepName_reembed: "重新计算向量",
      wzErr_LOCAL_BACKEND_OFF: "请先完成设置：保存并启用本地后端。",
      wzErr_ALREADY_MIGRATED: "这个记忆文件已经从 Qdrant 导入过一次。",
      wzErr_FORBIDDEN_COLLECTION: "这个 collection 属于别的应用，不会读取。",
      wzErr_COLLECTION_NOT_ALLOWED: "只读取这套配置用的 collection。",
      wzErr_COLLECTION_NOT_FOUND: "Qdrant 里没有这个 collection。",
      wzErr_QDRANT_UNREACHABLE: "这个地址连不上 Qdrant。",
      wzErr_QDRANT_AUTH: "Qdrant 拒绝了请求（API key）。",
      wzErr_QDRANT_EMBEDDED_UNSUPPORTED: "oss.json 里配的是嵌入式 Qdrant 目录，导入需要 Qdrant 服务。",
      wzErr_VERIFY_FAILED: "复制后的核对没有通过。",
      wzErr_EMBEDDER_MISMATCH: "记忆文件里的向量来自另一个 embedding 模型。",
      wzErr_BAD_VECTOR: "Qdrant 里有记忆的向量维度不对。",
      wzErr_CONFIG_INVALID: "有一项设置无效。",
      wzErr_REF_NOT_ALLOWED: "向导只使用自己的凭据名，或者当前配置正在用的那个。",
      wzErr_EMBEDDER_FAILED: "embedding 模型没有响应。",
      wzErr_REEMBED_CONFLICT: "重新计算向量期间记忆一直在变，请在 DSH 空闲时再试。",
      wzErr_REEMBED_IN_PROGRESS: "已有向量迁移或保存任务正在运行。",
      wzErr_STORE_REFUSED: "记忆文件不能放在这里。",
      wzReembedBackup: "快照备份已保存至：{path}",
      bannerEmbedderMismatch: "记忆数据库中的向量来自另一个 embedding 模型（{from}），当前配置为 {to}。重建向量即可恢复召回与写入。",
      bannerEmbedderMismatchGeneric: "记忆数据库中的向量来自另一个 embedding 模型。按当前配置重建向量即可恢复召回与写入。",
      reembedRecompute: "重新计算向量",
      reembedOneClick: "按当前配置重建向量（自动先备份）",
      reembedTitle: "重新计算向量",
      reembedChecking: "正在探测当前 embedding 模型并读取记忆库信息…",
      reembedSummaryModels: "向量模型与维度",
      reembedSummaryUnknown: "未记录 / 无",
      reembedSummaryDims: "{model}（{dims} 维）",
      reembedSummaryCount: "待重算记忆条数",
      reembedSummaryBatches: "预计请求批次数",
      reembedSummaryBatchesValue: "约 {batches} 批（每批 {batchSize} 条）",
      reembedSummaryStore: "记忆数据库",
      reembedNoMismatch: "当前记忆库已与配置的模型和维度一致，无需迁移，仅在怀疑向量异常时重算。",
      reembedBackupNote: "写回向量前会自动创建一致性快照备份（memory.sqlite.bak-<时间戳>），只保留最新的 3 份。不会修改记忆正文与元数据。",
      reembedConfirm: "开始重建向量",
      reembedCancel: "取消",
      reembedClose: "关闭",
      reembedRetry: "重试",
      reembedProgress: "正在重新计算向量：{done} / {total}",
      reembedRetrying: "遇到限流或瞬时错误，正在进行第 {attempt}/{max} 次重试（约 {seconds} 秒后）…",
      reembedCancelling: "正在取消…",
      reembedCancelled: "已取消，未修改任何向量。",
      reembedDone: "已完成 {count} 条记忆的向量重建（{model}，{dims} 维）。",
      reembedBackupSaved: "快照备份已保存至：{path}",
      reembedFailed: "向量迁移失败：{error}",
      failureDelete: "删除",
      failureClearAll: "清空记录",
      failureClearConfirm: "确认清空",
      failureClearCancel: "取消",
      failureBackendSwitched: "已切换后端",
      failureBackendSwitchedAt: "已切换后端 · {time}",
      wzSkip: "跳过，从空库开始",
      wzSkipHint: "跳过的话旧记忆留在 Qdrant，召回从空库开始。以后仍可以在「维护 › 本地配置和迁移」里导入。",
      wzSkipped: "已跳过导入。",
      wzAlreadyMigrated: "已于 {at} 从 {endpoint} 导入 {imported} 条记忆。",
      wzNeedEnable: "请先保存并启用本地后端（第 4 步）。",
      wzSwitchMissing: "本地后端还没配置好（缺少：{missing}）。",
      wzSwitchOpen: "打开向导",
      wzSwitchAnyway: "仍然切换",
      wzMissingEmbedder: "embedding 模型",
      wzMissingLlm: "抽取 LLM",
      upgradeQdrantMigrated: "旧数据仍在 Qdrant，不再使用，可以自行删除或停掉 Qdrant 服务。",
      configWarningFix: '在上方补回并保存。',
      failureRepeated: '自 {since} 起共 {count} 次',
      failureComponent_llm: 'LLM',
      failureComponent_embedder: '向量模型',
      failureComponent_vector_store: '向量库',
      failureComponent_sidecar: 'Python sidecar（旧版本）',
      failureComponent_mem0_api: 'Mem0 API',
      failureComponent_unknown: '未知组件',
      failureStep_embed: '向量化',
      failureStep_search: '向量检索',
      failureStep_llm_extract: '事实抽取',
      failureStep_store: '写入',
      failureStepRunning: '{step}已运行 {ms} ms 仍未完成',
      diagnoseAsk: '让 DSH 诊断',
      diagnoseAskHint: '就这条失败新开一段对话（已脱敏，不含 key 和记忆正文）：AI 先问清楚再查，改动前先征得你同意。',
      diagnoseOpenSession: '打开诊断会话',
      diagnoseGeneral: 'AI 排查',
      diagnoseGeneralHint: '说不清是哪条失败？描述一下现象，让 DSH 帮你查。',
      diagnoseCopy: '复制诊断信息',
      diagnoseCopied: '已复制，粘贴到新会话里即可。',
      diagnoseCopyFailed: '复制失败：{reason}',
      diagnoseCopyOnly: '当前 DSH 版本不支持插件新开会话：请复制诊断信息，粘贴到新会话里。',
      diagnoseOpened: '诊断会话已打开，提示词已发出。',
      diagnoseReopened: '已回到这个问题之前打开的诊断会话。',
      diagnoseFailed: '诊断会话没能打开（{reason}）。可以用「复制诊断信息」，粘贴到新会话里。',
      diagnoseFailedGeneral: '排查会话没能打开（{reason}）。可以用「复制诊断信息」，粘贴到新会话里。',
      diagnoseReason_prepare: '插件没有响应',
      diagnoseReason_create: 'DSH 没有建好会话',
      diagnoseReason_register: '插件没能记下这个会话',
      diagnoseReason_permission: '会话权限没能设好',
      diagnoseReason_model: '选的模型没能设上',
      diagnoseReason_send: '提示词没能发出去',
      dlgIntro: '会新建一段对话，AI 先问清再动手。',
      dlgLoading: '正在准备…',
      dlgExisting: '这个问题已经有诊断会话了。',
      dlgExistingGeneral: '上次的 AI 排查会话还在，接着用还是新开一个？',
      dlgContinue: '继续上次的诊断',
      dlgNew: '另开一个',
      dlgWorkspace: '工作区',
      dlgModel: '模型',
      dlgModelDefault: '{name}（DSH 默认）',
      dlgSkip: '修改时不用逐项确认',
      dlgSkipRisk: '勾选后，AI 会直接修改配置、执行命令、改动记忆，不再逐项问你；改错了可能需要你手动恢复。删除记忆和重建概要仍会确认。',
      dlgStart: '开始排查',
      dlgClose: '关闭',
      dlgOpening: '正在开会话…',
      asstInstallButton: '让 DSH 帮我装',
      asstInstallNote: 'DSH 会在你选的工作区新开一个会话，先问你装哪个本地服务和模型（推荐 Ollama + bge-m3），然后帮你装好并写好 Mem0 配置。',
      asstInstallNoteCopy: '这个版本的 DSH 不能替插件开会话：复制安装提示词，粘贴到新的 DSH 会话里发送。',
      asstInstallIntro: '会在选定的工作区新开一个会话，直接发出安装提示词。DSH 执行每条命令前，照旧会请你批准。',
      asstInstallStart: '开始安装',
      asstInstallCopy: '复制安装提示词',
      asstInstallFailed: '安装会话没能打开（{reason}）。可以用「复制安装提示词」，粘贴到新会话里发送。',
      asstInstallCopied: '安装提示词已复制。新开一个 DSH 会话，粘贴后发送；装好后回到这里，设置页会自动重新探测。',
      asstCopyFailed: '没能复制：{reason}',
      asstInstallFound: '回到设置页时重新探测：找到了 {label}，下面已填好地址和模型。点「测试」确认可用。',
      asstAppliedBanner: '已由 AI 安装会话配置：{service} · {model}，自测通过（{time}）',
      asstAppliedServerBanner: '已由 AI 搭建会话配置：自建 Server · {endpoint}，测试通过（{time}）',
      asstAppliedDismiss: '关闭',
      asstAppliedOpenAi: 'OpenAI 兼容',
      asstDraftRefreshed: '配置已由 AI 安装会话更新，向导中原有的未保存草稿已作废并刷新为最新保存的配置。',
      asstSwitchButton: '让 DSH 帮我换嵌入模型',
      asstSwitchIntro: '会在选定的工作区新开一个会话，直接发出提示词。它先列出找到的服务，问你换成哪个模型或地址，测试通过后只改 oss.json 里的 embedder。如果记忆库里已有别的模型生成的向量，不会直接保存：要回到这个设置页确认重算。不会停用或改动现有服务。DSH 执行每条命令前，照旧会请你批准。',
      asstSwitchStart: '开始',
      asstSwitchCopy: '复制提示词',
      asstSwitchFailed: '会话没能打开（{reason}）。可以用「复制提示词」，粘贴到新会话里发送。',
      asstSwitchCopied: '提示词已复制。新开一个 DSH 会话，粘贴后发送；如果需要重算向量，回到设置页会请你确认。',
      asstCloudAsk: '不知道怎么填？',
      asstCloudButton: '让 DSH 帮我配',
      asstCloudFixButton: '让 DSH 帮我排查',
      asstCloudIntro: '新开一个 DSH 会话，带上这次的地址、模型和报错，不带 key。',
      asstCloudStart: '开始',
      asstCloudCopy: '复制提示词',
      asstCloudFailed: '会话没能打开（{reason}）。可以用「复制提示词」，粘贴到新会话里发送。',
      asstCloudCopied: '提示词已复制。新开一个 DSH 会话，粘贴后发送；DSH 存好草稿后回到这里，向导会自动载入并测试。',
      wzDshDraftTesting: 'DSH 已填好草稿，正在自动测试…',
      wzDshDraftOk: '这是 DSH 填好的草稿，测试已通过。',
      wzDshDraftFailed: '这是 DSH 填好的草稿，测试没通过，原因见下面。',
      reembedPendingNote: '这是在 DSH 会话里测好、还没生效的新模型。点按钮才会换成新模型并重算向量；取消则保持现有配置不变。',
      wzErr_PENDING_EMBEDDER_GONE: '待确认的新嵌入模型已经不在了（已用过、已取消或已过期）。请让 DSH 重新换一次。',
      wzErr_PENDING_EMBEDDER_CHANGED: '这个对话框打开后，又暂存了另一个新的嵌入模型。请关掉对话框再打开，看新的那个。',
      wzErr_PENDING_ID_REQUIRED: '没有指明要丢弃哪个待确认的嵌入模型，所以什么都没丢弃。请关掉对话框再打开。',
      wzErr_PENDING_EMBEDDER_INVALID: '待确认的嵌入配置已经无法应用。请让 DSH 重新换一次。',
      asstServerButton: '让 DSH 帮我搭',
      asstServerIntro: 'DSH 会在你选的工作区新开一个会话，直接发出搭建提示词。会话先问几个必要的问题，汇总成计划请你确认；装软件、下载、要管理员权限或重启的步骤都会先问你。LLM key 和 API Key 由你自己填。',
      asstServerStart: '开始搭建',
      asstServerCopy: '复制搭建提示词',
      asstServerFailed: '搭建会话没能打开（{reason}）。可以用「复制搭建提示词」，粘贴到新会话里发送。',
      asstServerCopied: '搭建提示词已复制。新开一个 DSH 会话，粘贴后发送；搭好后回到这里，设置页会自动重新检测。',
      srvAsk: '你已经有 Mem0 Server 了吗？',
      srvPathHave: '有，我要连上它',
      srvPathHaveSub: '填地址和 API Key。测试连接时自动试出认证方式。',
      srvPathNew: '没有，想搭一个',
      srvPathNewSub: '照清单一步步装 Docker 和 Mem0 Server，也可以让 DSH 帮你搭。',
      srvSwitchPath: '换一条路',
      srvFindLocal: '在本机找',
      srvFindingLocal: '正在找…',
      srvFindHint: '会在本机找 8888、8000 端口上的 Mem0 Server。',
      srvFindNone: '本机 8888、8000 上没有找到 Mem0 Server。',
      srvFindOne: '找到了本机 Mem0 Server（{url}），已填入地址。',
      srvFindMany: '本机找到多个 Mem0 Server，选一个填入：',
      srvFindError: '扫描本机端口失败：{error}',
      srvApiKeyHint: '作为密钥保存。服务没开认证可以不填。',
      srvAdvanced: '高级',
      srvAdvancedMeta: '认证方式 · API Key 环境变量名',
      srvPendingKeyNotice: 'AI 搭建会话已为你填好地址（{url}），该服务需要 API Key。在上面粘贴 API Key 后点「测试连接」即可保存。',
      srvRecheckFound: '回到设置页时在本机找到了 Mem0 Server（{url}），已填入地址。如需认证请粘贴 API Key 后点「测试连接」。',
      srvResOk: '连上了，已有 {count} 条记忆。认证方式：{auth}{auto}。',
      srvResOkCapped: '连上了，至少有 {count} 条记忆。认证方式：{auth}{auto}。',
      srvResOkNoCount: '连上了。认证方式：{auth}{auto}。',
      srvResAuthAuto: '（自动试出）',
      srvResNeedsKey: '这个服务要 key：在上面填 API Key，再点「测试连接」。Key 在 Mem0 控制台（通常是 http://localhost:3000）的 API Keys 页创建。',
      srvResKeyWithheld: '已保存的 key 没有发出去，因为这个地址既不是设置里保存的服务，也不在本机。要在这里用，请在上面填 key。',
      srvResBadKey: 'key 不对：服务拒绝了这个 key（X-API-Key 和 Bearer 都试过）。到 Mem0 控制台重新创建一个。',
      srvResBadKeyManual: 'key 不对：服务拒绝了这个 key（使用 {auth}）。请检查 key 或在「高级」中更换认证方式。',
      srvResForbidden: 'key 有效，但这个账号没有权限读这个用户 ID 的记忆。',
      srvResUnreachable: '连不上这个地址：检查地址，或者服务有没有启动（在 server 目录运行 docker compose ps 查看）。',
      srvResNotMem0: '这不是 Mem0 服务：这个地址有程序在回应，但不是 Mem0 Server。Mem0 的 API 默认在 8888 端口，3000 是它的控制台。',
      srvResDashboard: '这是 Mem0 的控制台，不是 API 服务。Mem0 的 API 一般在 8888 端口（http://127.0.0.1:8888）。',
      srvResSaved: ' 已保存配置。',
      srvOssTip: '只在这台电脑上用？选「本地 OSS」更简单，不用搭服务。',
      srvOssBtn: '改用本地 OSS',
      srvStepsTitle: '搭建步骤',
      srvStepsMetaWin: '按 Windows 给出命令',
      srvStepsMetaMac: '按 macOS 给出命令',
      srvStepsMetaLinux: '按 Linux 给出命令',
      srvStepStatePass: '已通过',
      srvStepStateFail: '没通过',
      srvStepStateTodo: '未开始',
      srvCopy: '复制',
      srvCopied: '已复制',
      srvCheck: '检查',
      srvChecking: '正在检查…',
      srvStep1Title: '装 Docker',
      srvStep1DescWin: 'Mem0 Server 跑在 Docker 里。Windows 上 Docker Desktop 要 WSL 2.1.5 或更新，更新 WSL 可能要重启电脑。',
      srvStep1DescMac: 'Mem0 Server 跑在 Docker 里。用 Homebrew 或官网安装包安装 Docker Desktop，装完打开它。',
      srvStep1DescLinux: 'Mem0 Server 跑在 Docker 里。安装 Docker 引擎和 Compose 插件，并确认 Docker 服务在运行。',
      srvStep1Pass: '已通过：Docker 正在运行（引擎 {version}）。',
      srvStep1NotInstalled: '没找到 docker 命令：Docker 还没装，或者装完没重新打开 DSH。',
      srvStep1NotInstalledWin: '没找到 docker 命令：Docker 还没装，或者装完 Docker Desktop 后没重新打开 DSH（Windows 上新 PATH 需要重启应用才生效）。',
      srvStep1NotRunning: 'Docker 装好了，但没在运行：打开 Docker Desktop，等它显示 Engine running。',
      srvStep1NoCompose: 'Docker 引擎（{version}）在运行，但没找到 Docker Compose 插件（docker compose）。',
      srvStep2Title: '下载并填好配置',
      srvStep2Desc: '下载官方代码并复制 .env.example 为 .env；给 POSTGRES_PASSWORD 和 JWT_SECRET 各填一长串随机字符；写入 MEM0_TELEMETRY=false 关闭遥测；再在第 1 行 OPENAI_API_KEY= 后面填你的 LLM key（用 Anthropic 或 Google 就填对应那一行并删掉行首的 #）。Mem0 插件不读这个文件。',
      srvStep2Btn: '我填好了',
      srvStep2Done: '已标记完成，继续下一步启动服务。',
      srvStep3Title: '启动并检查',
      srvStep3Desc: '在 mem0-server/server 目录运行 docker compose up -d --build。第一次要下载和构建镜像，需要几分钟。',
      srvStep3Pass: '已通过：Mem0 Server 已在 {url} 正常响应。',
      srvStep3Starting: 'Mem0 容器在运行，但 8888 端口还没有回应（还在构建或启动失败）。过两三分钟再点「检查」，一直不行请运行下面命令看原因：',
      srvStep3NotRunning: '在 {url} 没有检测到 Mem0 Server，也没有正在运行的 mem0 容器。请先运行上面的启动命令，或运行下面命令看原因：',
      srvStep3Other: '有其他程序在 {url} 回应，但不是 Mem0 Server。',
      srvStep4Title: '在控制台建 API Key 并连上它',
      srvStep4Desc: '打开 http://localhost:3000，按页面向导创建管理员和第一个 API Key（不要用 make bootstrap）；然后点下面按钮进入「连上它」，粘贴 API Key 后点「测试连接」。',
      srvStep4Btn: '去连上它',
      srvAiTitle: '不想自己敲命令？',
      srvAiText: 'DSH 会在你选的工作区新开一个会话：先问几个必要的问题（Docker 怎么装、代码放哪），汇总成计划给你确认，然后帮你搭好并写好 Mem0 配置。LLM key 和 API Key 由你自己填，会话不读也不写。',
      srvAiTextCopy: '这个版本的 DSH 不能替插件开会话：复制搭建提示词，粘贴到新的 DSH 会话里发送。',
      restoreSwitchedOff: '备份里 dsh-mem0 是关闭的，已重新关闭。',
      restoreSwitchedOn: '备份里 dsh-mem0 是开启的，已重新开启。',
      restoreSwitchFailed: '备份里 dsh-mem0 是{state}的，但这里没能改过来：请到「插件」里它的页面上手动设置。',
      restoreStateOff: '关闭',
      restoreStateOn: '开启',
      adviceAuthKey: 'API key 被拒绝（无效、过期或没有权限）。请检查 key。',
      adviceQuota: '服务商的额度用完了，或者触发了限流。稍后重试，或检查账户余额和限额。',
      adviceTimeout: '调用超时了。保存受「写入超时」控制，召回受「召回超时」控制，其它请求受「请求超时」控制；如果只是服务慢，可以调高对应的那一项。',
      adviceTimeoutBudget: '这次保存总共只能用 {budget} 秒（设置里的「写入超时」addTimeoutMs）。前面的步骤已经用了 {prior} 秒（最慢的是{slowest}，{slowestSec} 秒），留给{step}的只有 {limit} 秒，到点就被中断了。应该先查前面那步为什么慢，调高超时只能掩盖问题。',
      adviceTimeoutLimit: '{step}用了 {elapsed} 秒，达到上限 {limit} 秒（设置里的「{settingLabel}」{setting}）。如果只是服务慢，可以调高这一项。',
      adviceTimeoutColdStart: '本地嵌入模型冷启动用了 {elapsed} 秒，达到上限 {limit} 秒（设置里的「{settingLabel}」{setting}）。如果首次加载模型较慢，可以调高这一项，并确认 embedderKeepAlive 足够长以减少反复冷启动。',
      timeoutSetting_addTimeoutMs: '写入超时',
      timeoutSetting_timeoutMs: '请求超时',
      timeoutSetting_recallTimeoutMs: '召回超时',
      timeoutSetting_embedderColdStartTimeoutMs: '本地嵌入冷启动超时',
      writeStep_storeMs: '读取记忆库',
      writeStep_embedMs: '向量化',
      writeStep_llmKeyMs: '读取 LLM 的 key',
      writeStep_llmMs: '事实抽取',
      writeStep_factsEmbedMs: '事实向量化',
      adviceConnection: '服务没有响应。请确认它在运行，设置里的地址也正确。',
      adviceConfig: '当前设置没法使用，改好之前重试也没用。',
      adviceCircuit: '连续失败后被跳过；原因是列表里更早的那条失败。',
      adviceTruncated: '抽取回复达到输出上限：调高 llmMaxTokens，或把 llmReasoningEffort 设成 low。',
      adviceExtractionModel: '抽取模型没有给出可用的结果，换一个模型通常就好。',
      adviceNotJson: '抽取模型没有按 JSON 回答，多半是模型选择的问题；换模型仍不行，再让 DSH 诊断。',
      adviceStartup: '本地记忆库没能启动。先在配置向导里检查存储路径；路径没问题的话，让 DSH 诊断。',
      dockOpen: '打开 Mem0 设置',
      dockDetails: '底部栏显示详情',
      dockDetailsHint: '打开后底部栏一直显示完整详情；关闭时只显示简短状态，新提示会先停留 8 秒，再收进悬停时的浮窗。只影响显示。立即生效。',
      dockShortRecalled: '已召回 {count}',
      dockShortRecalledPlain: '已召回',
      dockShortRecalling: '召回中',
      dockShortSaving: '保存中',
      dockShortQueued: '排队中',
      dockShortExtracting: '抽取中',
      dockShortSaved: '已保存 {count}',
      dockShortSavedPlain: '已保存',
      dockShortNothingNew: '无新内容',
      dockShortSkipped: '已跳过',
      dockShortFailed: '记忆失败',
      dockShortPaused: '记忆已暂停',
      dockShortIdle: '待命',
      dockShortDisabled: '已关闭',
      dockFullRecalled: '已召回记忆 {count}',
      dockFullSaved: '已保存 {count} 条新记忆',
      dockFullSavedUpdated: '更新 {update} 条',
      dockFullUpdated: '已更新 {count} 条记忆',
      dockFullSavedCount: '已保存 {count} 条记忆',
      dockFullFailed: '记忆失败：{reason}',
      dockFullPaused: '记忆已暂停 · {left}',
      dockPopTitle: 'Mem0 · 最近一轮',
      dockPopRecent: '最近 5 条',
      dockPopEmpty: '这个会话还没有动态。',
      dockPopFooter: '点一条看详情',
      dockPopSettings: '打开设置',
      dockPopQuery: '查询：{query}',
      dockPopReturned: '返回 {count} 条',
      dockFailNext: '全部失败记录：Mem0 设置 › 诊断。',
      scopeChipLong: '项目 {name}',
      scopeChipProject: '项目',
      scopeChipGlobal: '全局',
      scopeChipAria: 'Mem0 记忆分区：{where}',
      scopeChipAriaProject: '项目 {name}',
      scopeChipAriaGlobal: '全局',
      scopePopTitle: 'Mem0 记忆分区',
      scopePopProject: '项目：{name}',
      scopePopGlobal: '全局（所有项目共用）',
      scopePopBasis: '判定依据：{basis}',
      scopeBasis_gitOrigin: 'git 仓库（按远程 origin 识别）',
      scopeBasis_gitRoot: 'git 仓库根目录（没有远程 origin）',
      scopeBasis_folder: '文件夹（不在 git 仓库里）',
      scopeBasis_defaultWorkspace: 'DSH 默认工作区，所以算全局',
      scopeBasis_home: '主目录（不在 git 仓库里），所以算全局',
      scopeBasis_none: '没有工作目录，所以算全局',
      scopeBasis_off: '「按项目分区」已关闭，所以算全局',
      scopeBasis_pending: '还没识别（DSH 会在下一轮报告这个对话），在那之前算全局',
      scopePopWorktree: 'git worktree：和主仓库共用分区',
      scopePopCheckout: 'worktree 目录：{path}',
      scopePopPath: '路径：{path}',
      scopePopCwd: '当前工作目录：{path}',
      scopePopPartition: '分区 id：{id}',
      scopePopWhenOn: '开启后：项目 {name}',
      scopePopGitError: 'git 没有响应（{error}），按普通文件夹处理',
      scopeChipPendingHint: '这个会话的项目会在下一轮识别出来，在那之前新记忆存进全局。点击可以给这个会话换地方。',
      dshDefaultWorkspace: 'DSH 默认工作区',
      scopeChipOnHint: '这个会话的新记忆存在它所在的项目，召回时读取这个项目、本会话和全局的记忆。点击可以给这个会话换地方。',
      scopeChipOnNoProjectHint: '这个会话不在项目文件夹里，新记忆存进全局。点击可以给这个会话换地方。',
      scopeChipOffHint: 'Mem0 设置里的「按项目分区」已关闭：新记忆存进全局，召回只读全局和本会话。点击可以给这个会话换地方。',
      scopeChipSaveFailed: '没能切换这个会话的记忆存放位置。',
      scopeChipSession: '仅本会话',
      scopeChipAriaSession: '仅本会话',
      scopeChipSessionHint: '新记忆只有这个会话能用到；召回时读本会话和全局，不读项目。点击可以更改。',
      scopeChipGlobalHint: '这个会话选了全局：新记忆存进全局，召回范围不变。点击可以更改。',
      scopePopSession: '仅本会话',
      scopeBasis_chosen: '给这个会话选的',
      scopeMenuTitle: '这个会话的新记忆存到哪里',
      scopeMenuProjectDesc: '这个项目的其他会话也能用到。',
      scopeMenuProjectNone: '这个会话不在项目文件夹里。',
      scopeMenuProjectOff: 'Mem0 设置里关闭了「按项目分区」。',
      scopeMenuProjectPending: '下一轮识别出项目。',
      scopeMenuGlobalDesc: '所有项目的会话都能用到。',
      scopeMenuSession: '仅本会话',
      scopeMenuSessionDesc: '照常记，但只有这个会话能用到。',
      scopeMenuSessionLocal: '只有本地记忆库支持。',
      scopeMenuOther: '归到其他项目…',
      scopeMenuOtherDesc: '以后支持。',
      scopeMenuFoot: '只对当前会话生效，从下一轮开始。',
      scopeAskWaiting: '正在等本会话上一轮保存完…',
      scopeAskMove: '本会话已在项目里存了 {count} 条，要一起移到本会话吗？',
      scopeAskMoveOne: '本会话已在项目里存了 1 条，要一起移到本会话吗？',
      scopeAskMaybe: '项目里有些记忆可能来自本会话，要一起移到本会话吗？',
      scopeAskMaybeTag: '可能来自本会话',
      scopeAskMoveBody: '移走后，{name} 的其他会话就用不到选中的这 {count} 条了。',
      scopeAskBack: '本会话存了 {count} 条只在本会话可用的记忆，要一起移回项目吗？',
      scopeAskBackOne: '本会话存了 1 条只在本会话可用的记忆，要一起移回项目吗？',
      scopeAskBackBody: '移回后，{name} 的其他会话也能用到这 {count} 条。只移本会话存的，不动项目里原有的记忆。',
      scopeAskProject: '这个项目',
      scopeAskLeave: '留在项目里',
      scopeAskMoveYes: '一起移',
      scopeAskKeep: '留在本会话',
      scopeAskBackYes: '一起移回',
      scopeAskMoving: '正在移…',
      scopeAskPartial: '移了 {moved} 条，{rest} 条没移成。',
      scopeAskFailed: '没能查看或移动本会话的记忆：{error}',
      scopeAskClose: '关闭',

      activityAsyncHint: 'Platform 的事实抽取在后台进行；显示“后台抽取中”时，稍等几秒再刷新最近记忆。',
      memoryBrowserTitle: '记忆库',
      memorySearchPlaceholder: '搜索记忆内容或 ID…',
      memoryLoading: '正在读取记忆…',
      memoryEmpty: '没有匹配的记忆。',
      memoryEmptyListed: '后端列出的记忆里没有匹配的，可能还有没列出的。',
      memoryBrowserError: '读取记忆失败',
      memoryDelete: '删除',
      memoryPin: '置顶',
      memoryUnpin: '取消置顶',
      memoryPinnedTag: '已置顶',
      memorySupersededTag: '已过时',
      memorySupersededReason: '已作废的决定：{reason}',
      memoryRestoreNormal: '恢复正常',
      memoryRestoring: '正在恢复…',
      memoryRestoredNormal: '已恢复为正常记忆',
      memoryRestoreNormalError: '恢复记忆失败',
      drawerSupersededAt: '标为过时',
      drawerSupersededReason: '原因',
      memoryImportance: '重要度 {level}',
      memoryPinError: '置顶操作失败',
      memoryOldServerSecret: '这条记忆里有密码，而当前的 Mem0 服务端要求把它原样发回才能修改；请把服务端升级到 Mem0 2.0.10 或更高版本',
      memoryMakeGlobal: '改为全局',
      memoryMakeGlobalError: '移动记忆失败',
      memoryMakeGlobalNotProject: '只有项目记忆可以改为全局',
      memoryMakeGlobalNotOwn: '只能移动本插件写入的记忆',
      memoryMakeGlobalNotFound: '这条记忆已经不存在',
      memoryMakeGlobalOtherUser: '这条记忆属于另一个 Mem0 用户',
      tokUnit: 'token',
      sessionAt: '会话 · {time} · {id}',
      memorySource: '来源 {source}',
      treeAll: '全部',
      treeProjects: '项目',
      treeSessions: '不属于项目的会话',
      scopeGlobal: '全局',
      scopeProject: '项目 {name}',
      scopeSession: '会话 {id}',
      reportDeleted: '已删除',
      reportPending: '合并待完成',
      projectSummaries: '项目摘要：{list}',
      projectSummaryStale: '重建中',
      memoryDeleting: '正在删除…',
      memoryDeleteConfirm: '永久删除这条记忆吗？删除后无法恢复。\n\nID：{id}\n\n{memory}',
      memoryDeleted: '已删除',
      memoryDeleteError: '删除记忆失败',
      memoryDeleteReason_foreign_source: '这条记忆由其他应用写入，这里只能删除 DSH-Mem0 写入的记忆',
      memoryDeleteReason_other_user: '这条记忆属于另一个 Mem0 用户',
      memoryDeleteReason_not_found: '这条记忆已不存在',
      memoryDeleteReason_unproven_owner: '后端没有确认这条记忆属于当前配置的 Mem0 用户',
      profileSourcesChanged: '生成这份摘要的记忆中有被删除或修改的，摘要可能含已删除或过时的内容，请编辑或重置。',
      profileStale: '生成这份摘要的记忆中有被删除或修改的，摘要重建前不会注入。',
      profileSummaryTitle: '记忆摘要',
      profileSummaryHint: '可编辑的全局记忆摘要，召回时和当前项目的摘要一起注入。巡检时由模型重写记忆有变化的摘要；删改记忆后，相关摘要会先停用，等待重建。',
      profileSummaryEmpty: '尚未生成记忆摘要；下次维护后会自动生成。',
      profileSummaryDisabled: '记忆摘要已关闭。',
      profileSummaryItems: '条',
      profileSummaryUpdated: '更新于',
      profileEditHint: '编辑记忆摘要并保存，下一轮对话即可使用；支持 Markdown 标题和列表。',
      profileEdit: '编辑摘要',
      profileCancel: '取消',
      profileSave: '保存记忆摘要',
      profileSaving: '正在保存…',
      profileSaved: '已保存',
      profileReset: '从记忆重建',
      profileResetHint: '丢弃手动编辑，按已存记忆重新生成。',
      profileManual: '手动编辑',
      profileScanLimited: '只根据后端列出的 {limit} 条记忆生成，可能还有没列出的。',
      profileGenerated: '自动生成',
      profileTooLong: '记忆摘要内容超出预算。',
      recallPreviewEmpty: '上次召回没有返回可展示的记忆内容。',
      memoryScore: '相关度',
      memoryId: 'ID',
      statusOff: '已停用',
      statusMemoryCount: '{count} 条记忆',
      statusStoredAt: '存储在',
      masterSwitch: '启用记忆',
      tabMemories: '记忆',
      tabSettings: '设置',
      tabMaintenance: '维护',
      tabDiagnostics: '诊断',
      bannerNotConnected: '还没连上记忆后端：{error}',
      bannerNotConnectedNoReason: '还没连上记忆后端，详情见「诊断」。',
      bannerReasonEmbedder: 'embedding 服务（{model}）没有响应',
      bannerReasonEmbedderNoModel: 'embedding 服务没有响应',
      bannerReasonEmbedderConfig: 'embedding 设置有误（详见诊断）',
      bannerReasonStore: '本地记忆文件打不开',
      bannerReasonLlm: '抽取模型不可用',
      statusUnconfigured: '未配置',
      statusUnconfiguredHint: '还没选记忆存在哪，对话照常可用',
      statusNoEmbedderHint: '还没选嵌入模型，对话照常可用',
      diagMetaUnconfigured: '还没配置',
      diagUnconfiguredLead: 'Mem0 还没配置，所以这里没有可诊断的内容。用上方的卡片选一种方式配好。',
      diagUnconfiguredLeadFailures: 'Mem0 还没配置。下面是之前的失败记录。',
      diagUnconfiguredNoFailures: '没有失败记录。未配置时不做召回、保存和巡检，也就不会记成失败。',
      libraryUnconfigured: '配好以后，Mem0 记下的记忆会显示在这里。',
      guideTitle: '还差一步：选好记忆存在哪',
      guideTitleNoEmbedder: '还差一步：选一个嵌入模型',
      guideLead: 'Mem0 已经装好，但还不知道该用哪个嵌入模型。配好之前，对话照常进行，只是不会召回和保存记忆。',
      guideLeadFound: '这台电脑上已经有 {service} 在运行，Mem0 可以直接用它，不用再装。',
      guideUseService: '让 DSH 用 {service} 帮我配',
      guideEasiest: '最省事',
      guideProbing: '正在检查本机的模型服务…',
      guideProbeFailed: '没能检查本机有哪些模型服务。DSH 会在会话里先查一遍，再决定要不要装。',
      guideOther: '我有 Mem0 Platform / 自建 Server ›',
      dockUnconfigured: '记忆未配置',
      dockShortUnconfigured: '未配置',
      dockSetupTitle: 'Mem0 还没配置',
      dockSetupText: '这轮对话不会召回或保存记忆。配好以后自动生效。',
      dockSetupAssist: '让 DSH 帮我配好',
      dockViewDiagnostics: '查看诊断',
      bannerCircuit: '连续失败后，自动记忆暂时停用。',
      bannerFailuresOne: '有 {count} 个记忆问题还没恢复。',
      bannerFailuresMany: '有 {count} 个记忆问题还没恢复。',
      bannerAcknowledge: '知道了',
      bannerWizard: '打开配置向导',
      bannerDiagnostics: '查看诊断',
      bannerSettings: '去设置',
      activityHint: '最近一轮对话的召回和保存。点一条记忆，会在下面的记忆库里定位到它。',
      activityRefresh: '刷新',
      recallQuery: '查询：{query}',
      recallReturnedShown: '返回 {count} 条，下面显示前 {shown} 条',
      recallTimingDetails: '耗时明细',
      captureTag_ADD: '新增',
      captureTag_UPDATE: '更新',
      captureTag_DELETE: '删除',
      captureLastWrite: '上次写入 · {time}',
      captureLastWriteCount: '写入 {count} 条',
      capturePending: 'Platform 正在后台处理这次保存。',
      capturePendingEvent: 'Platform 正在后台处理这次保存（事件 {id}）。',
      captureOssOnlyAdd: '本地后端只新增记忆；合并和清理在每周巡检里做。',
      jumpToLibrary: '在记忆库中定位',
      jumpNotFound: '记忆库里已经没有这条记忆。',
      libraryHint: '所有记忆都在这里，按写入时间倒序。',
      libraryHintPartitioned: '所有记忆都在这里，按写入时间倒序。本地后端按项目分区保存。',
      libraryServerCap: '后端只列出了 {count} 条，可能没有列全，也不一定是最新的。',
      librarySemantic: 'Platform 按语义搜索，结果按相关度排序。',
      libraryEmpty: '还没有记忆。开启自动保存后，对话里的事实会出现在这里；也可以让 Agent 用 mem0_add 记一条。',
      filterAll: '全部',
      filterGlobal: '全局',
      filterProject: '项目',
      filterAllProjects: '全部项目',
      filterProjectCount: '{name}（{count}）',
      filterProjectSessions: '{name}（{count}，含 {sessions} 条会话记忆）',
      orderNewest: '最新在前',
      orderOldest: '最早在前',
      orderUpdated: '最近更新',
      navProjects: '项目',
      navProjectSessions: '本项目的会话记忆 {count}',
      navLooseSessions: '不属于任何项目的会话记忆 {count}',
      crumbBack: '全部会话',
      navMissingMark: '找不到',
      navArchivedMark: '已归档',
      facetPinned: '置顶',
      facetHighImportance: '高重要度',
      facetNeverRecalled: '从未召回',
      kindAll: '全部类型',
      kindDecision: '决策',
      kindPreference: '偏好',
      kindProblem: '问题',
      kindLesson: '经验',
      kindFact: '事实 / 结论',
      kindNone: '未分类',
      kindNoKind: '无',
      kindManualTag: '手动',
      kindEditSaved: '类型已保存。',
      kindEditFailed: '没能保存类型',
      kmTitle: '分类模型',
      kmHint: '给记忆归类（决策、偏好、问题、经验、事实 / 结论）的模型。它只看到记忆正文。',
      kmModeAuto: '自动',
      kmModeModel: '指定模型',
      kmModeCustom: '自定义端点',
      kmInUse: '当前使用：{name}（{source}）',
      kmInUseRules: '当前使用：关键词规则（没有可用的模型）',
      kmInUseNone: '当前使用：无。选定的模型用不了，所以不做分类，也不会改问别的模型',
      kmInUseKeyHold: '当前使用：无。要先重新保存一次分类 key，在那之前不做分类，也不会改问别的模型',
      kmKeyMigrate: '需要重新保存一次 key：{name} 里的 key 是旧版本存的（或在这张卡片以外改过），还没和 {address} 绑定。请在这里输入 key 后点「保存 key」；在那之前不做分类，也不会改问别的模型。',
      kmInUseSlate: '当前使用：Slate 决策模型：{name}',
      kmGroupDecision: '决策模型',
      kmGroupChat: '对话模型',
      kmItemSlate: '来自 Slate',
      kmItemMagpie: '来自本机网关',
      kmMagpieManualOption: '本机网关决策模型（手动输入名称）',
      kmMagpieNameLabel: '本机网关决策模型名称',
      kmMagpieNameHint: '调用本机决策模型网关的 /v1/systemone，地址用 Mem0 在本机探测到的网关，key 用该网关已保存的那把。',
      kmMagpieNone: '没有探测到本机决策模型网关的模型。可以在下面手动输入名称（在本机网关的 System One / 决策模型列表里能看到可用的模型名）。',
      kmMagpieKeyHint: '如果这把 key 限定了模型，还要到 {path} 里勾选它。',
      kmMagpiePath: '本机网关 › Gateway keys › 这把 key › Models',
      kmMagpieNameMissing: '请填一个本机网关决策模型名称。',
      kmMagpieFailed: '没能在本机决策模型网关的 /v1/systemone 上问到这个模型，已按「自动」的顺序改用下一个。',
      kmMagpieGone: '本机没有已知的决策模型网关地址。',
      kmSrcMagpie: '本机网关决策模型',
      kmItemDsh: '来自 DSH',
      kmSlateGone: 'Slate 的决策模型已不可用。',
      kmSlateOption: 'Slate 决策模型',
      kmSrcDecision: '决策模型',
      kmSrcExtraction: '抽取模型',
      kmSrcDsh: 'DSH 当前模型',
      kmSrcSelected: '指定的模型',
      kmSrcCustom: '自定义端点',
      kmAutoOrder: '自动：本机决策模型网关或 DSH 里有决策模型就用它，否则用抽取模型，再否则用 DSH 当前模型。都没有时，只用很明确的关键词规则。',
      kmSelectLabel: '模型',
      kmSelectPlaceholder: '选一个模型…',
      kmSelectMissing: '这个模型现在不可用。',
      kmCustomIncomplete: '地址或模型名没填全。',
      kmCustomKey: 'Key',
      kmCustomKeyHint: '存进 DSH 凭据库，不会写进这里的设置。端点不需要 key 就留空。',
      kmKeySave: '保存 key',
      kmKeySaved: 'Key 已保存。',
      kmKeySavedUnder: 'Key 已保存到 {name}（保存期间改了凭据名；要用新名字请再保存一次 key）。',
      wzKeyLiteralKept: '沿用设置文件里写着的密钥（输入新的就替换）。',
      kmKeyFailed: '没能保存 key',
      kmKeySavedPending: 'Key 已和这个地址一起保存。保存设置后才会启用；在那之前，已保存的地址不会收到任何 key。',
      kmKeySavedPendingOther: 'Key 已和这个地址一起保存在 {name} 下。保存了带这个地址和名称的设置后才会启用；在那之前，正在用的设置照旧用它自己的 key。',
      kmKeySavedForAddress: 'Key 已保存，对应地址 {address}（保存期间改了地址；要用新地址请再保存一次 key）。',
      kmKeyNotForAddress: '现在不会发送 key：{name} 里的 key 不是在这里为这个地址保存的。请输入 key 后点「保存 key」。',
      kmKeyInUse: '{name} 存的是 Mem0 其他部分（向量、抽取、重排或 Platform）的 key，请换个名字。',
      kmSaveToApply: '保存后这项改动才生效。',
      kindModelMode: '分类模型',
      kindModelSelection: '模型',
      kindBaseUrl: '地址',
      kindBaseUrlHint: '兼容 OpenAI 的地址，写到版本号那段（如 /v1）。用 https；http 只能指向本机。',
      kindModel: '模型名',
      kindApiKeyRef: '凭据名',
      kindApiKeyRefHint: '存放 key 的 DSH 凭据名。',
      kindPatrolFill: '巡检时顺便补分类',
      kindPatrolFillHint: '巡检时也给没有类型的记忆补上类型。你手动设的类型不会被改。每次运行都有记录，可以撤回。',
      kbTitle: '记忆类型',
      kbHint: '给还没有类型的记忆补分类。只改类型，不改正文。运行前会先备份库文件，每次运行都可以撤回。',
      kbCount: '{count} 条没有类型',
      kbAllDone: '每条记忆都有类型了。',
      kbModel: '使用：{name}',
      kbStart: '立即补分类',
      kbRecheck: '重新分类「无类型」',
      kbRecheckHint: '有 {count} 条被模型或巡检判为「无」（不含你手动标的）。会用现在的类型说明再判一次；仍是「无」、或模型没把握的，保持原样。只改类型，运行前先备份，可以撤回。',
      kbRecheckGo: '重新分类 {count} 条',
      kbRecheckKeep: '先不',
      kbRecheckNothing: '没有被模型判为「无」的记忆。',
      kbTriggerRecheck: '重新分类',
      kbCancel: '取消',
      kbCancelling: '正在取消…',
      kbProgress: '已看 {done} / {total} 条 · 已归类 {changed} 条',
      kbDone: '完成：归类 {changed} 条，仍有 {left} 条没有类型。',
      kbCancelled: '已取消：已归类 {changed} 条。',
      kbFailed: '已停止：{error}（已归类 {changed} 条）',
      kbStale: '没有正常结束：这次运行已超过 10 分钟没有动静（Mem0 被关闭或崩溃）。已归类 {changed} 条，可以撤回。',
      kbStaleNone: '没有正常结束：这次运行已超过 10 分钟没有动静（Mem0 被关闭或崩溃）。没有归类任何记忆。',
      kbKeyMigrate: '分类已暂停：分类 key 需要重新保存一次。请到「设置 › 分类模型」输入 key 后点「保存 key」。',
      kbCancelFailed: '没能停止这次运行',
      kbRevert: '撤回这次补分类',
      kbReverting: '正在撤回…',
      kbReverted: '已撤回：恢复 {count} 条。',
      kbRevertSkipped: '另有 {skipped} 条之后被改过，保持原样。',
      kbRevertFailed: '撤回失败',
      kbStartFailed: '没能开始',
      kbUnsupported: '记忆类型需要本地记忆后端。',
      kbTriggerManual: '手动',
      kbTriggerPatrol: '巡检',
      kbTriggerLlmReview: 'LLM 复核',
      kbTriggerDeleteCategory: '删除类别',
      kbTriggerSuggestion: '采纳建议',
      kbLastRun: '上次（{trigger}，{time}）：{total} 条里归类 {changed} 条。',
      kbLastRunUncertain: '上次（{trigger}，{time}）：{total} 条里归类 {changed} 条，{uncertain} 条模型拿不准。',
      kbBackup: '已备份：{path}',
      kindCustomGroup: '自定义类别',
      kbCategoriesTitle: '类别',
      kbCoreLabel: '核心类别',
      kbCustomLabel: '自定义类别',
      kbAddCategory: '+ 添加类别',
      kbCatName: '名称',
      kbCatNamePlaceholder: '例如：论文笔记（1–20 字）',
      kbCatDesc: '说明',
      kbCatDescPlaceholder: '一句话说明，会发给分类模型（1–80 字）',
      kbCatSave: '保存',
      kbCatSaving: '正在保存…',
      kbCatCancel: '取消',
      kbCatRename: '改名',
      kbCatDelete: '删除',
      kbCatDeleteConfirm: '删除「{name}」？该类别下的 {count} 条记忆会回到「未分类」（其中 {manual} 条是你手动标的）。可以在 30 天内撤回。',
      kbCatDeleteConfirmEmpty: '删除「{name}」？目前没有记忆使用该类别。可以在 30 天内撤回。',
      kbCatDeleteGo: '确认删除',
      kbDeletionHistory: '最近 30 天的类别删除记录',
      kbCatInUse: '当前范围内无法删除此类别。',
      kbCatDeleting: '正在删除…',
      kbCatCreated: '已添加类别「{name}」。',
      kbCatUpdated: '已更新类别「{name}」。',
      kbCatDeleted: '已删除「{name}」（{count} 条记忆已回到「未分类」），可在下方 30 天内撤回。',
      kbCatWarnThreshold: '已有 {count} 个自定义类别（超过 {threshold} 个）。类别越多，分类越慢也越容易不准，但不限制继续添加。',
      kbCatEmpty: '还没有自定义类别。',
      kbCatCount: '{count} 条',
      kbCatErrNameEmpty: '请填写类别名称。',
      kbCatErrNameTooLong: '名称不能超过 20 个字。',
      kbCatErrNameControl: '名称不能包含换行或控制字符。',
      kbCatErrDescEmpty: '请填写一句话说明（模型靠它分类）。',
      kbCatErrDescTooLong: '说明不能超过 80 个字。',
      kbCatErrDescControl: '说明不能包含换行或控制字符。',
      kbCatErrConflict: '该名称与已有类别或核心类别重名。',
      kbCatErrGone: '该目标类别已不存在，请忽略此建议或重新检查。',
      kbCatFailed: '类别操作失败',
      kbLlmReview: '用对话模型复核未分类',
      kbLlmReviewUsing: '复核用对话模型：{label}',
      kbLlmReviewUnavailable: '暂不可用对话模型复核：需先配置抽取模型或 DSH 默认对话模型。',
      kbRevertNameConflict: '无法撤回：已存在同名的启用类别「{name}」，请先改名或删除后再试。',
      kbRevertCategoryGone: '无法撤回：该已删除类别已超过 30 天保留期并被永久清理，无法恢复。',
      kbRevertCategoryKeptInUse: '因仍有记忆使用该类别，类别保持启用。',
      kbRevertCategoryRestored: '已恢复该自定义类别。',
      kbSuggestTitle: '新分类建议',
      kbSuggestCheck: '检查并推荐新分类',
      kbSuggestChecking: '正在检查…',
      kbSuggestTooFew: '候选记忆不足 {min} 条（当前 {pool} 条），暂不生成新分类建议。',
      kbSuggestNoneFound: '已检查 {pool} 条候选记忆，暂未发现高内聚的新分类簇。',
      kbSuggestCoveredByExisting: '已检查 {pool} 条候选记忆，未发现需要新建的类别——已有类别已可覆盖这些记忆，请使用上方「立即补分类」或「用对话模型复核未分类」。',
      kbSuggestNoLlm: '无法生成建议：未配置可用的对话模型（需配置抽取模型或 DSH 默认对话模型）。',
      kbSuggestFailed: '检查新分类建议失败',
      kbSuggestCount: '命中 {count} 条',
      kbSuggestSameAs: '这 {count} 条记忆与已有类别「{target}」很接近。',
      kbSuggestAccept: '新建并归入',
      kbSuggestAcceptSameAs: '归入已有类别',
      kbSuggestRename: '先改名…',
      kbSuggestRenameSave: '确认新建并归入',
      kbSuggestDismiss: '不要',
      kbSuggestDismissPermanent: '不要再提这一类',
      kbSuggestAccepted: '已归入「{name}」（{count} 条），可在下方撤回。',
      kbSuggestDismissed: '已忽略这条建议。',
      kbSuggestDismissedPermanent: '已忽略，后续不再推荐这一类。',
      kbSuggestAcceptFailed: '采纳建议失败',
      kbSuggestDismissFailed: '忽略建议失败',
      reportKindFill: '补分类：{changed} 条',
      reportKindFillUncertain: '{uncertain} 条模型拿不准',
      reportKindSuggestions: '发现 {count} 个新分类建议，可在下方「记忆类型」中查看。',
      sourceLabel: '来源',
      sourceAll: '全部来源',
      sourceDsh: 'DSH 写入',
      sourceExternal: '外部写入',
      sessionMissingTag: '找不到会话',
      sessionArchivedTag: '已归档会话',
      missingBanner: '有 {count} 条记忆的会话找不到了，点这里查看。',
      missingBannerClose: '关闭',
      missingFilterActive: '正在显示会话找不到的记忆。',
      missingFilterClear: '显示全部',
      reportMissingSessions: '有 {memories} 条记忆属于 {sessions} 个找不到的会话（没有改动任何记忆）。',
      drawerTitle: '记忆详情',
      drawerClose: '关闭',
      drawerLoading: '加载中…',
      drawerError: '读取这条记忆失败',
      drawerType: '类型',
      drawerImportance: '重要度',
      drawerCreated: '创建',
      drawerUpdated: '更新',
      drawerRelated: '关联记忆',
      drawerRecall: '召回',
      drawerRecallCount: '{count} 次',
      drawerRecallNone: '尚未被召回',
      drawerRecallLast: '最近 {time}',
      drawerRecallSince: '从 {date} 开始统计',
      drawerSession: '来源会话',
      drawerSessionMissing: '找不到这个会话',
      drawerSessionArchived: '这个会话已归档',
      memoryMakeProject: '改为项目',
      memoryMakeProjectError: '无法移动这条记忆',
      selectStart: '选择…',
      selectExit: '退出选择',
      selectAll: '全选本页（{count} 条）',
      selectedCount: '已选 {count} 条',
      selectCap: '一次最多选 200 条。',
      sessionFilterLabel: '会话状态',
      sessionFilterAll: '全部',
      sessionFilterMissing: '找不到会话',
      sessionFilterArchived: '已归档',
      archivedBanner: '有 {count} 条记忆属于已归档的会话，点这里查看。',
      archivedFilterActive: '正在显示已归档会话的记忆。',
      reportArchivedSessions: '有 {memories} 条记忆属于 {sessions} 个已归档的会话，点这里查看。',
      reportShowMissing: '点这里查看',
      groupOther: '非会话记忆',
      batchMoveProject: '改为项目…',
      batchMoveOwn: '改为项目',
      batchMoveGlobal: '改为全局',
      batchDelete: '删除',
      batchDeleteTitle: '删除 {count} 条记忆？',
      batchDeleteTitleNone: '无法删除所选记忆',
      batchDeleteMore: '还有 {count} 条',
      batchDeleteForeign: '其中 {foreign} 条由其他应用写入，将跳过，实际删除 {actual} 条。',
      batchDeleteNothing: '没有可删的记忆：选中的都由其他应用写入。',
      batchSkipTag: '将跳过',
      batchIrreversible: '这个操作不能撤销。',
      batchArchivedWarn: '恢复这些会话后，这些记忆也回不来了。',
      batchDeleteConfirm: '删除 {count} 条',
      batchMoveTitleProject: '把 {count} 条记忆改为项目记忆？',
      batchMoveTitleOwn: '把 {count} 条记忆移回原项目？',
      batchMoveTitleGlobal: '把 {count} 条记忆改为全局记忆？',
      batchMoveBody: '内容不变，这些记忆不再属于任何会话；其他应用写入的会跳过。',
      batchMovePick: '项目',
      batchMovePickNone: '选择项目…',
      batchMoveConfirm: '移动 {count} 条',
      batchDoneDelete: '已删除 {done} 条，跳过 {skipped} 条。',
      batchDoneMove: '已移动 {done} 条，跳过 {skipped} 条。',
      batchFailedPart: '另有 {failed} 条出错。',
      batchTopReason: '主要原因：{reason}。',
      batchError: '批量操作失败',
      batchSkip_foreign_source: '其他应用写入',
      batchSkip_other_user: '属于其他用户',
      batchSkip_unproven_owner: '无法确认所属用户',
      batchSkip_not_found: '找不到这条记忆',
      batchSkip_invalid_id: 'id 无效',
      batchSkip_no_project: '没有原项目',
      batchSkip_session_exists: '会话还在',
      batchSkip_not_session: '不是会话记忆',
      batchSkip_not_project: '不是项目记忆',
      batchSkip_same_project: '已经在这个项目里',
      batchMoveOtherProject: '移到其他项目…',
      batchMoveTitleOtherProject: '把 {count} 条记忆移到另一个项目？',
      batchMoveBodyProject: '内容不变，这些记忆会变成所选项目的项目记忆；其他应用写入的会跳过。',
      mergeProjectOpen: '合并到其他项目…',
      mergeProjectTitle: '把「{name}」合并到另一个项目？',
      mergeProjectPick: '合并到',
      mergeProjectBody: '适用于文件夹改名或移动过的项目，或者同一个项目被记成了两个。它的项目记忆，以及已结束或已归档会话的记忆，会移到你选的项目；仍在进行的会话和其他应用写入的记忆留在原处。',
      mergeProjectAfter: '之后两者算同一个项目：在任一文件夹里召回都会读到两边的记忆，旧条目会从列表消失（留在原处的记忆会归到目标项目下列出）。合并不能一键撤销，但仍可以把记忆逐条移回去。',
      mergeProjectConfirm: '合并',
      mergeProjectDone: '已合并到「{name}」：移动 {done} 条，{skipped} 条留在原处。',
      mergeProjectError: '合并项目失败',
      pageLine: '第 {page} / {pages} 页 · 共 {count} 条',
      pageLineOpen: '第 {page} 页',
      pagePrev: '上一页',
      pageNext: '下一页',
      memoryMore: '展开',
      memoryLess: '收起',
      memoryFromOtherApp: '来自其他应用',
      deleteTitle: '删除这条记忆？',
      deleteBody: '删除后不能恢复。巡检摘要会在下次巡检时重建。',
      deleteCancel: '取消',
      summaryMeta: '全局摘要 · {items} 条 · {tokens} tok',
      summaryProjects: '{count} 个项目摘要',
      commonTitle: '常用开关',
      storageTitle: '存储后端',
      recallCaptureTitle: '召回和保存',
      settingsCount: '{count} 项',
      advancedMetaOss: '超时、去重',
      advancedMeta: '超时',
      hygieneTitle: '巡检',
      hygieneSettingsTitle: '巡检设置',
      recycleTitle: '巡检最近删掉的记忆',
      recycleHint: '巡检合并或删除的记忆会在这里保留 30 天。点「恢复」可以找回；恢复后的记忆不会再被巡检删掉。',
      recycleEmpty: '最近 30 天巡检没有删掉记忆。',
      recycleCount: '{count} 条可恢复',
      recycleRestore: '恢复',
      recycleRestoring: '正在恢复…',
      recycleRestored: '已恢复。',
      recycleQueued: '已提交恢复，服务端保存后就会出现。',
      recycleFailed: '恢复失败',
      recycleLoad: '查看',
      recycleReasonMerged: '已合并',
      recycleReasonDuplicate: '重复',
      recycleReasonModel: '已过时',
      localTitle: '本地配置和迁移',
      localHint: "嵌入模型和抽取 LLM 在向导里设置，key 存进 DSH 凭据库。",
      localEmbedder: 'embedding',
      localLlm: '抽取 LLM',
      localMigration: "从 Qdrant 导入",
      migrationDone: '已完成',
      migrationPending: "待导入",
      migrationNone: '不需要',
      localStoreFile: '记忆数据库文件',
      copyPath: '复制路径',
      pathCopied: '已复制',
      diagTitle: '诊断',
      duplicateEntriesLead: 'cordis.patch.yml 里有 {count} 段 dsh-mem0：{list}。',
      duplicateEntriesItem: '第 {n} 段（第 {line} 行）',
      duplicateEntriesItemNoLine: '第 {n} 段',
      duplicateEntriesConfig: '现在生效的是{entry}的设置；手动改这个文件时，只有改这一段才有用。',
      duplicateEntriesNoConfig: '这几段都没有写设置；要手动添加，请写在最后一段，也就是{entry}。',
      duplicateEntriesSwitch: '插件的开关由{entry}决定。',
      duplicateEntriesListSeparator: '、',
      duplicateEntriesSentenceSeparator: '',
      diagHint: '连接详情、本地存储和最近的记忆失败。已知原因直接给出提示；其他问题可以交给 DSH 诊断。',
      diagMetaIssue: '连接详情、存储状态、最近失败',
      diagMetaOk: '一切正常',
      diagMetaRecoveredOne: '一切正常 · {count} 条已恢复的失败记录',
      diagMetaRecoveredMany: '一切正常 · {count} 条已恢复的失败记录',
      diagMetaIgnoredOne: '已忽略 {count} 个未恢复的问题',
      diagMetaIgnoredMany: '已忽略 {count} 个未恢复的问题',
      discard: '放弃',
    }

    const CSS = `
      .mem0-page{display:flex;flex-direction:column;gap:14px;max-width:820px;padding:2px 0 18px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5}
      .mem0-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
      .mem0-head-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
      .mem0-title{font-size:16px;font-weight:600;margin:0 0 4px;letter-spacing:-.01em}
      .mem0-sub{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px}
      .mem0-card{border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:14px 16px}
      .mem0-status{display:flex;flex-direction:column;gap:10px}
      .mem0-status-main{display:flex;align-items:center;gap:8px;min-width:0}
      .mem0-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-idle-primary);flex:none}
      .mem0-dot.ok{background:var(--dsw-alias-state-success-primary);box-shadow:0 0 0 3px var(--dsw-alias-state-success-tertiary)}
      .mem0-dot.error{background:var(--dsw-alias-state-error-primary);box-shadow:0 0 0 3px var(--dsw-alias-state-warn-tertiary)}
      .mem0-status-label{font-weight:600}
      .mem0-status-detail{color:var(--dsw-alias-label-tertiary);font-size:12px}
      .mem0-status-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px 14px}
      .mem0-stat{display:flex;flex-direction:column;gap:1px;min-width:0}
      .mem0-stat-label{font-size:10px;line-height:1.4;color:var(--dsw-alias-label-tertiary);letter-spacing:.02em}
      .mem0-status-grid-stack{grid-template-columns:minmax(0,1fr);gap:8px}
      .mem0-stat-value{font-size:12px;line-height:1.5;font-weight:500;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .mem0-stat-value.mem0-stat-wrap{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere;word-break:break-word}
      .mem0-chip{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);border-radius:999px;padding:2px 8px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.5;white-space:nowrap}
      .mem0-chip b{font-weight:600;color:var(--dsw-alias-label-primary)}
      .mem0-chip-ok{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-state-success-tertiary)}
      .mem0-chip-warn{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}
      .mem0-error{color:var(--dsw-alias-state-error-primary);font-size:12px;margin:8px 0 0;white-space:pre-wrap}
      .mem0-section{display:flex;flex-direction:column;gap:10px}
      .mem0-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
      .mem0-section-title{font-size:13px;font-weight:600;margin:0}
      .mem0-section-hint{color:var(--dsw-alias-label-tertiary);font-size:12px;margin:0}
      .mem0-segments{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
      .mem0-segment{border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:transparent;color:var(--dsw-alias-label-secondary);padding:7px 8px;font:inherit;font-size:12px;cursor:pointer;text-align:center;transition:background .12s,border-color .12s,color .12s}
      .mem0-segment:hover{background:var(--dsw-alias-interactive-bg-hover)}
      .mem0-segment[data-active="true"]{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);font-weight:600}
      .mem0-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px 14px}
      .mem0-grid-single{grid-column:1/-1}
      .mem0-field{display:flex;flex-direction:column;gap:4px;min-width:0}
      .mem0-label{font-size:12px;color:var(--dsw-alias-label-secondary);font-weight:500}
      .mem0-input,.mem0-select{width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);padding:7px 9px;font:inherit;font-size:12px;outline:none}
      .mem0-input:focus,.mem0-select:focus{border-color:var(--dsw-focus-ring-color);box-shadow:0 0 0 2px var(--dsw-focus-ring-color)}
      .mem0-input::placeholder{color:var(--dsw-alias-label-dimmed)}
      .mem0-hint{font-size:11px;color:var(--dsw-alias-label-tertiary);margin:0}
      .mem0-toggles{display:flex;flex-direction:column;gap:10px}
      .mem0-toggle-row{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
      .mem0-toggle-copy{display:flex;flex-direction:column;gap:1px;min-width:0}
      .mem0-toggle-label{font-size:12px;font-weight:500;color:var(--dsw-alias-label-primary)}
      .mem0-toggle{position:relative;flex:0 0 auto;width:34px;height:20px;border-radius:999px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3);padding:0;cursor:pointer;transition:background .12s,border-color .12s}
      .mem0-toggle span{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-secondary);transition:left .12s,background .12s}
      .mem0-toggle[data-on="true"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
      .mem0-toggle[data-on="true"] span{left:16px;background:var(--dsw-alias-label-primary-foreground)}
      .mem0-details{border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px}
      .mem0-details summary{cursor:pointer;color:var(--dsw-alias-label-secondary);font-size:12px;user-select:none}
      .mem0-details[open] summary{margin-bottom:10px}
      .mem0-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding-top:2px}
      .mem0-primary,.mem0-secondary{border-radius:8px;padding:7px 14px;font:inherit;font-size:12px;font-weight:500;cursor:pointer;border:1px solid transparent}
      .mem0-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
      .mem0-primary:hover{background:var(--dsw-alias-button-primary-hover)}
      .mem0-secondary{background:transparent;color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2)}
      .mem0-secondary:hover{background:var(--dsw-alias-interactive-bg-hover)}
      .mem0-primary:disabled,.mem0-secondary:disabled{opacity:.5;cursor:default}
      .mem0-actions-note{color:var(--dsw-alias-label-tertiary);font-size:11px;margin-left:auto}
      .mem0-saved{color:var(--dsw-alias-state-success-primary);font-size:12px}
      .mem0-empty{padding:8px 0;color:var(--dsw-alias-label-tertiary);font-size:12px}
      .mem0-activity-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
      .mem0-activity{border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-2);padding:10px 12px;display:flex;flex-direction:column;gap:4px;min-width:0}
      .mem0-activity-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
      .mem0-activity-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}
      .mem0-activity-main{font-size:12px;color:var(--dsw-alias-label-secondary);margin:0;line-height:1.5}
      .mem0-act-last{margin-top:8px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1)}
      .mem0-activity-meta{font-size:11px;color:var(--dsw-alias-label-tertiary);margin:0;line-height:1.5;word-break:break-word}
      .mem0-report-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 16px;font-size:12px;color:var(--dsw-alias-label-secondary);margin:8px 0}
      .mem0-report-details-list{display:flex;flex-direction:column;gap:8px}
      .mem0-recycle-list{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
      .mem0-recycle-item{display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:8px}
      .mem0-recycle-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mem0-report-block strong{display:block;font-size:12px;margin-bottom:2px}
      .mem0-report-list{margin:0;padding-left:18px;font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.5;word-break:break-word}
      @media(max-width:640px){.mem0-report-grid{grid-template-columns:1fr}}
      .mem0-state-ok{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-state-success-tertiary)}
      .mem0-state-warn{color:var(--dsw-alias-state-warn-label);border-color:var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-state-warn-tertiary)}
      .mem0-state-error{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-bg-layer-2)}
      .mem0-memory-list{display:flex;flex-direction:column;gap:8px}
      .mem0-memory{border-top:1px solid var(--dsw-alias-border-l1);padding-top:8px}
      .mem0-memory:first-child{border-top:0;padding-top:0}
      .mem0-memory-text{font-size:12px;color:var(--dsw-alias-label-primary);line-height:1.5;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      .mem0-memory-meta{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:4px}
      .mem0-memory-delete{margin-left:auto;padding:2px 10px;font-size:11px}
      .mem0-memory-delete:hover:not(:disabled){color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
      .mem0-section-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .mem0-search-row{display:flex;align-items:center;gap:8px;margin:10px 0}
      .mem0-explorer{display:grid;grid-template-columns:minmax(180px,260px) minmax(0,1fr);gap:16px;align-items:start}
      .mem0-explorer-flat{display:block}
      .mem0-tree{display:flex;flex-direction:column;gap:2px;border-right:1px solid var(--dsw-alias-border-l1);padding-right:12px}
      .mem0-tree-row{display:flex;justify-content:space-between;gap:8px;width:100%;text-align:left;background:none;border:0;border-radius:6px;padding:4px 8px;font-size:12px;color:var(--dsw-alias-label-primary);cursor:pointer}
      .mem0-tree-row:hover{background:var(--dsw-alias-fill-l1,rgba(127,127,127,.08))}
      .mem0-tree-row[aria-current="true"]{background:var(--dsw-alias-fill-l2,rgba(127,127,127,.16));font-weight:600}
      .mem0-tree-head{font-size:11px;color:var(--dsw-alias-label-tertiary);padding:8px 8px 2px}
      .mem0-tree-count{flex:none;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
      .mem0-tree-row .mem0-tag{flex:none;align-self:flex-start;font-size:10px;padding:0 5px}
      @media (max-width:640px){.mem0-explorer{grid-template-columns:1fr}.mem0-tree{border-right:0;border-bottom:1px solid var(--dsw-alias-border-l1);padding:0 0 8px}}
      .mem0-search-row .mem0-input{flex:1;min-width:0}
      .mem0-recall-preview{margin-top:9px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
      .mem0-profile{margin:10px 0 0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1.6;white-space:pre-wrap;word-break:break-word;max-height:260px;overflow:auto}
      .mem0-profile-preview{margin:10px 0 0;padding:14px 16px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:1.7;max-height:320px;overflow:auto;word-break:break-word}
      .mem0-profile-preview>*:first-child{margin-top:0}
      .mem0-profile-heading{margin:14px 0 6px;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
      .mem0-profile-item{position:relative;margin:4px 0;padding-left:14px}
      .mem0-profile-item:before{content:'•';position:absolute;left:0;color:var(--dsw-alias-label-tertiary)}
      .mem0-profile-paragraph{margin:6px 0}
      .mem0-profile-edit{display:block;width:100%;box-sizing:border-box;margin:10px 0 0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.6;resize:vertical;min-height:150px}
      .mem0-profile-edit:focus{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
      .mem0-profile-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:10px}
      .mem0-recall-item + .mem0-recall-item{margin-top:7px;padding-top:7px;border-top:1px solid var(--dsw-alias-border-l1)}
      .mem0-recall-text{font-size:12px;line-height:1.45;color:var(--dsw-alias-label-secondary)}
      .mem0-recall-meta{display:flex;flex-wrap:wrap;gap:6px;margin-top:3px;color:var(--dsw-alias-label-tertiary);font-size:11px}
      .mem0-dock{display:inline-flex;align-items:center;gap:5px;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:11px;line-height:1.5;padding:0 2px;cursor:pointer;white-space:nowrap;max-width:100%}
      .mem0-dock:hover{color:var(--dsw-alias-label-secondary)}
      .mem0-orb{display:inline-block;width:18px;height:18px;flex:none;color:var(--dsw-alias-label-primary);--dissolve-success:#38bdf8;--dissolve-danger:var(--dsw-alias-state-error-primary)}
      body[data-ds-dark-theme] .mem0-orb{--dissolve-success:#7dd3fc}
      .mem0-orb.is-error{color:var(--dsw-alias-state-error-primary)}
      .mem0-dock-text{overflow:hidden;text-overflow:ellipsis}
      .mem0-scope{display:inline-flex;align-items:center;margin-left:4px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:10.5px;line-height:1.4;padding:0 6px;cursor:pointer;white-space:nowrap;max-width:160px;overflow:hidden;text-overflow:ellipsis;flex-shrink:1;min-width:0}
      .mem0-scope:hover{color:var(--dsw-alias-label-secondary)}
      .mem0-scope:disabled{opacity:.6;cursor:default}
      .mem0-scope::after{content:'▾';margin-left:3px;font-size:11px;line-height:1}
      .mem0-scope[aria-expanded=true]{border-color:var(--dsw-alias-border-l3);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
      .mem0-scope-menu{position:fixed;z-index:1000;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:11px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 8px 30px rgba(0,0,0,.2);padding:6px;font-size:12px;line-height:1.45;color:var(--dsw-alias-label-secondary)}
      .mem0-scope-menu-head{padding:6px 10px 4px;font-weight:600;color:var(--dsw-alias-label-primary)}
      .mem0-scope-item{display:flex;gap:9px;width:100%;box-sizing:border-box;text-align:left;border:0;background:transparent;border-radius:7px;padding:7px 10px;font:inherit;color:inherit;cursor:pointer}
      .mem0-scope-item:hover:not([aria-disabled=true]),.mem0-scope-item:focus-visible{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));outline:none}
      .mem0-scope-item[aria-disabled=true]{opacity:.45;cursor:default}
      .mem0-scope-item-check{width:12px;flex:none;font-weight:700;color:var(--dsw-alias-brand-primary)}
      .mem0-scope-item b{display:block;font-weight:600;color:var(--dsw-alias-label-primary);word-break:break-word}
      .mem0-scope-menu-foot{border-top:1px solid var(--dsw-alias-border-l1);margin-top:4px;padding:8px 10px 5px;font-size:11px;color:var(--dsw-alias-label-tertiary)}
      .mem0-scope-ask{padding:14px;display:flex;flex-direction:column;gap:10px;max-height:min(460px,calc(100vh - 80px))}
      .mem0-scope-ask h4{margin:0;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);line-height:1.5}
      .mem0-scope-ask ul{margin:0;padding:8px 10px;list-style:none;background:var(--dsw-alias-bg-layer-2);border-radius:8px;display:flex;flex-direction:column;gap:5px;min-height:0;overflow:auto}
      .mem0-scope-ask li{display:flex;gap:7px;min-width:0}
      .mem0-scope-ask li label{display:flex;align-items:center;gap:7px;min-width:0;flex:1;cursor:pointer}
      .mem0-scope-ask-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mem0-scope-ask-maybe{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary)}
      .mem0-scope-ask p{margin:0;font-size:11px;color:var(--dsw-alias-label-tertiary)}
      /* Layout only: the status wrap and the partition chip side by side; no events. */
      .mem0-dock-group{display:inline-flex;max-width:100%}
      .mem0-dock-wrap{position:relative;display:inline-flex;max-width:100%}
      .mem0-dock-pop{position:fixed;z-index:1000;width:max-content;max-width:min(360px,80vw);white-space:normal;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-layer-2));box-shadow:0 6px 24px rgba(0,0,0,.18);padding:9px 11px;display:flex;flex-direction:column;gap:3px;font-size:12px;line-height:1.45;color:var(--dsw-alias-label-secondary)}
      .mem0-dock-pop-title{font-weight:600;color:var(--dsw-alias-state-error-primary)}
      .mem0-scope-pop{pointer-events:none}
      .mem0-scope-pop-title{font-weight:600;color:var(--dsw-alias-label-primary)}
      .mem0-scope-pop-hint{margin-top:4px;color:var(--dsw-alias-label-tertiary)}
      .mem0-scope-pop-failed{color:var(--dsw-alias-state-error-primary)}
      .mem0-dock-pop-line{word-break:break-word}
      .mem0-dock-text{animation:mem0-dock-in .18s ease-out}
      @keyframes mem0-dock-in{from{opacity:0}to{opacity:1}}
      @media (prefers-reduced-motion: reduce){.mem0-dock-text{animation:none}}
      .mem0-dock[data-dock-tone="error"]{color:var(--dsw-alias-state-error-primary)}
      .mem0-dock[data-dock-tone="setup"]{color:var(--dsw-alias-link,#2563eb)}
      .mem0-dock-panel{gap:4px}
      .mem0-dock-pop-now{color:var(--dsw-alias-label-primary);word-break:break-word}
      .mem0-dock-pop-now.is-error{color:var(--dsw-alias-state-error-primary)}
      .mem0-dock-pop-head{margin-top:6px;font-size:11px;color:var(--dsw-alias-label-tertiary)}
      .mem0-dock-pop-muted{color:var(--dsw-alias-label-tertiary)}
      .mem0-dock-recent{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
      .mem0-dock-item{display:flex;gap:8px;width:100%;text-align:left;border:0;background:transparent;padding:2px 4px;margin:0 -4px;border-radius:5px;font:inherit;color:var(--dsw-alias-label-secondary);cursor:pointer}
      .mem0-dock-item:hover,.mem0-dock-item[aria-expanded="true"]{background:var(--dsw-alias-bg-layer-2)}
      .mem0-dock-item[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}
      .mem0-dock-item-time{flex:none;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
      .mem0-dock-item-lines{margin:2px 0 4px 44px;display:flex;flex-direction:column;gap:2px;font-size:11.5px;color:var(--dsw-alias-label-tertiary)}
      .mem0-dock-pop-foot{margin-top:6px;color:var(--dsw-alias-label-tertiary)}
      .mem0-dock-pop-foot .mem0-dock-pop-link{margin-top:0;display:inline}
      .mem0-sr-only{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
      .mem0-dock-pop-link{align-self:flex-start;margin-top:4px;border:0;background:transparent;padding:0;font:inherit;color:var(--dsw-alias-label-primary);text-decoration:underline;cursor:pointer}
      .mem0-failure-advice{display:flex;flex-direction:column;gap:4px;margin-top:4px;font-size:12px;color:var(--dsw-alias-label-secondary)}
      .mem0-failure-advice p{margin:0}
      .mem0-failure-advice-row{display:flex;align-items:center;gap:12px;min-width:0}
      .mem0-failure-hint{flex:1 1 auto;min-width:0}
      .mem0-failure-actions{display:flex;gap:6px;flex:none;margin-left:auto}
      @media (max-width:640px){.mem0-failure-advice-row{flex-direction:column;align-items:stretch}.mem0-failure-actions{margin-left:0;flex-wrap:wrap}}
      .mem0-failures{display:flex;flex-direction:column;gap:6px;margin-top:10px;max-height:320px;overflow:auto}
      .mem0-failure{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:7px 10px;display:flex;flex-direction:column;gap:2px;min-width:0}
      .mem0-failure-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-primary)}
      .mem0-failure-msg{font-size:12px;color:var(--dsw-alias-label-secondary);word-break:break-word;margin:0}
      .mem0-failure-recovered .mem0-failure-head{color:var(--dsw-alias-label-secondary)}
      .mem0-failure-recovered-tag{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-secondary)}
      .mem0-wz{display:flex;flex-direction:column;gap:10px}
      .mem0-wz-steps{display:flex;flex-wrap:wrap;gap:6px}
      .mem0-wz-step{border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:transparent;padding:4px 10px;font:inherit;font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer}
      .mem0-wz-step[data-active=true]{border-color:var(--dsw-alias-label-primary);color:var(--dsw-alias-label-primary);font-weight:600}
      .mem0-wz-modes{grid-template-columns:repeat(2,minmax(0,1fr));grid-column:1/-1}
      .mem0-wz-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;grid-column:1/-1}
      .mem0-wz-nav{justify-content:flex-end}
      .mem0-wz-list{display:flex;flex-direction:column;gap:6px;grid-column:1/-1;font-size:12px}
      .mem0-wz-item{display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:space-between}
      .mem0-wz-ok{color:var(--dsw-alias-label-secondary);font-size:12px;margin:0;grid-column:1/-1;white-space:pre-wrap}
      .mem0-wz-code{display:block;margin-top:4px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;user-select:all}
      .mem0-wz-note,.mem0-wz-prompt,.mem0-wz-notice{grid-column:1/-1;display:flex;flex-direction:column;gap:6px;margin-top:6px}
      .mem0-wz-assist{grid-column:1/-1;display:flex;flex-direction:column;gap:8px;padding:12px 14px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-interactive-bg-hover)}
      .mem0-wz-assist p{margin:0}
      .mem0-wz-switch{grid-column:1/-1;display:flex;flex-direction:column;gap:6px;align-items:flex-start}
      .mem0-linkish{background:none;border:0;padding:0;font:inherit;font-size:12px;color:var(--dsw-alias-accent,var(--dsw-alias-label-secondary));text-decoration:underline;cursor:pointer}
      .mem0-linkish:disabled{opacity:.5;cursor:default}
      .mem0-wz-ask{grid-column:1/-1;display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary)}
      .mem0-wz-ask .mem0-link{font-size:12px}
      .mem0-wz-draft{grid-column:1/-1;display:flex;gap:8px;align-items:center;margin:0;padding:9px 12px;border-radius:10px;font-size:12px;color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
      .mem0-wz-draft[data-phase="ok"]{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
      .mem0-wz-draft[data-phase="failed"]{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent)}
      .mem0-dot.busy{background:var(--dsw-alias-state-warn-primary,#d97706)}
      .mem0-assist-chips{display:flex;flex-wrap:wrap;gap:6px;margin:-4px 0 4px}
      .mem0-assist-chips .mem0-chip{max-width:100%;overflow:hidden;text-overflow:ellipsis}
      .mem0-wz-assist-text{font-size:12px;color:var(--dsw-alias-label-secondary)}
      .mem0-wz-span{grid-column:1/-1;margin:0}
      .mem0-wz-found{grid-column:1/-1;display:flex;gap:8px;align-items:center;margin:0;padding:9px 12px;border-radius:10px;font-size:12px;color:var(--dsw-alias-label-primary);border:1px solid color-mix(in srgb,var(--dsw-alias-state-success-primary) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
      .mem0-applied-banner{display:flex;gap:10px;align-items:center;margin:0;padding:9px 12px;border-radius:10px;font-size:12px;color:var(--dsw-alias-label-primary);border:1px solid color-mix(in srgb,var(--dsw-alias-state-success-primary) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
      .mem0-applied-banner-text{flex:1;min-width:0;word-break:break-word}
      .mem0-srv-paths{grid-column:1/-1;display:flex;flex-direction:column;gap:10px;margin-top:4px}
      .mem0-srv-ask{margin:0;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
      .mem0-srv-path-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
      .mem0-srv-path{display:flex;flex-direction:column;gap:6px;text-align:left;padding:14px 16px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);font:inherit;cursor:pointer;color:var(--dsw-alias-label-primary);transition:background .12s,border-color .12s}
      .mem0-srv-path:hover{background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l3)}
      .mem0-srv-path b{font-size:13px}
      .mem0-srv-path span{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.5}
      .mem0-srv-pathbar{grid-column:1/-1;display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;padding:7px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
      .mem0-srv-pathpick{color:var(--dsw-alias-label-primary);font-weight:600}
      .mem0-srv-link{border:0;background:none;padding:0;margin-left:auto;font:inherit;font-size:12px;color:var(--dsw-alias-brand-primary);cursor:pointer;text-decoration:underline}
      .mem0-srv-urlrow{grid-column:1/-1;display:grid;grid-template-columns:1fr auto;gap:14px;align-items:start}
      .mem0-srv-detect{display:flex;flex-direction:column;gap:4px;padding-top:19px;max-width:260px}
      .mem0-srv-detect .mem0-secondary{align-self:flex-start}
      .mem0-srv-adv{grid-column:1/-1;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;padding:0}
      .mem0-srv-adv>summary{list-style:none;display:flex;justify-content:space-between;align-items:center;padding:9px 12px;font-size:12px;font-weight:600;cursor:pointer;user-select:none}
      .mem0-srv-adv>summary::-webkit-details-marker{display:none}
      .mem0-srv-adv-body{padding:0 12px 12px}
      .mem0-srv-probe{display:flex;gap:8px;align-items:flex-start;font-size:12px;line-height:1.5;padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);width:100%;box-sizing:border-box}
      .mem0-srv-probe .mem0-dot{margin-top:5px;flex:none}
      .mem0-srv-probe-ok{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 8%,transparent);color:var(--dsw-alias-label-primary)}
      .mem0-srv-probe-warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 50%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 8%,transparent);color:var(--dsw-alias-label-primary)}
      .mem0-srv-probe-error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 6%,transparent);color:var(--dsw-alias-state-error-primary)}
      .mem0-srv-osstip{grid-column:1/-1;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;border-radius:9px;font-size:12px;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,transparent)}
      .mem0-srv-steps{grid-column:1/-1;display:flex;flex-direction:column;gap:8px}
      .mem0-srv-steps-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
      .mem0-srv-step{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:6px}
      .mem0-srv-step-fail{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 55%,transparent)}
      .mem0-srv-step-head{display:flex;align-items:center;gap:8px}
      .mem0-srv-step-num{width:20px;height:20px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:600;border:1px solid var(--dsw-alias-border-l3);flex:none}
      .mem0-srv-step-pass .mem0-srv-step-num{background:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary);color:#fff}
      .mem0-srv-step-fail .mem0-srv-step-num{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
      .mem0-srv-step-title{font-size:13px;font-weight:600;flex:1}
      .mem0-srv-step-state{font-size:11px;color:var(--dsw-alias-label-tertiary)}
      .mem0-srv-step-pass .mem0-srv-step-state{color:var(--dsw-alias-state-success-primary)}
      .mem0-srv-step-fail .mem0-srv-step-state{color:var(--dsw-alias-state-error-primary)}
      .mem0-srv-step-body{display:flex;flex-direction:column;gap:6px;padding-left:28px}
      .mem0-srv-step-desc{margin:0;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary)}
      .mem0-srv-cmd{display:flex;gap:8px;align-items:flex-start;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:7px;padding:7px 8px 7px 10px}
      .mem0-srv-cmd pre{margin:0;flex:1;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:1.6;white-space:pre-wrap;word-break:break-all;color:var(--dsw-alias-label-primary)}
      .mem0-srv-step-result{display:flex;gap:8px;align-items:flex-start;font-size:12px;line-height:1.55}
      .mem0-srv-step-result .mem0-dot{margin-top:5px;flex:none}
      .mem0-srv-step-result-pass{color:var(--dsw-alias-state-success-primary)}
      .mem0-srv-step-result-fail{color:var(--dsw-alias-state-error-primary);padding:8px 10px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 6%,transparent);flex-direction:column}
      @media (max-width:640px){.mem0-srv-path-grid,.mem0-srv-urlrow{grid-template-columns:1fr}.mem0-srv-detect{padding-top:0;max-width:none}}
      .mem0-wz .mem0-error,.mem0-wz .mem0-hint{grid-column:1/-1}
      .mem0-wz-result{grid-column:1/-1;display:flex;flex-direction:column;gap:4px;padding:10px 12px;border-radius:8px;border:1px solid;font-size:13px}
      .mem0-wz-result[data-ok=true]{border-color:#1f9d55;background:rgba(31,157,85,.10);color:#13703c}
      .mem0-wz-result[data-ok=false]{border-color:#d93025;background:rgba(217,48,37,.10);color:#a8221a}
      .mem0-wz-result p{margin:0;white-space:pre-wrap}
      .mem0-wz-result-title{font-weight:600;font-size:14px}
      .mem0-wz-result-meta{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
      .mem0-wz-result-keep{font-size:11px;opacity:.75}
      .mem0-wz-result .mem0-wz-row{margin-top:4px}
      .mem0-wz-result-note{font-size:12px;opacity:.85}
      .mem0-wz-details{font-size:12px;color:var(--dsw-alias-label-secondary)}
      .mem0-wz-details>summary{cursor:pointer;user-select:none}
      .mem0-wz-details dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 10px;margin:6px 0 0}
      .mem0-wz-details dt{color:var(--dsw-alias-label-tertiary)}
      .mem0-wz-details dd{margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all;color:var(--dsw-alias-label-primary)}
      .mem0-wz-change{grid-column:1/-1;margin:0;padding:8px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);font-size:12px;color:var(--dsw-alias-label-primary)}
      .mem0-wz-change code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;padding:1px 4px;border-radius:4px;background:var(--dsw-alias-bg-layer-1, transparent);border:1px solid var(--dsw-alias-border-l2)}
      .mem0-kind-edit{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap}
      .mem0-kind-last{margin-top:8px}
      .mem0-kind-section{margin-top:12px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l2);display:flex;flex-direction:column;gap:8px}
      .mem0-kind-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
      .mem0-kind-subtitle{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}
      .mem0-kind-core-chips{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
      .mem0-kind-core-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;font-size:12px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}
      .mem0-kind-core-chip b{font-weight:600;color:var(--dsw-alias-label-primary)}
      .mem0-kind-custom-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;font-size:12px;font-family:inherit;line-height:inherit;background:var(--dsw-alias-bg-layer-2);border:1px dashed var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-secondary);cursor:pointer}
      .mem0-kind-custom-chip b{font-weight:600;color:var(--dsw-alias-label-primary)}
      .mem0-kind-custom-chip:hover,.mem0-kind-custom-chip.is-selected{border-style:solid;border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary)}
      .mem0-kind-custom-chip:disabled{opacity:.6;cursor:default}
      .mem0-kind-add-chip{display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border-radius:999px;font-size:12px;font-family:inherit;line-height:inherit;background:transparent;border:1px dashed var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);cursor:pointer}
      .mem0-kind-add-chip:hover,.mem0-kind-add-chip.is-open{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary)}
      .mem0-kind-add-chip:disabled{opacity:.6;cursor:default}
      .mem0-kind-cat-detail{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2)}
      .mem0-kind-cat-main{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}
      .mem0-kind-cat-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      .mem0-kind-cat-name{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
      .mem0-kind-cat-desc{font-size:12px;color:var(--dsw-alias-label-secondary);word-break:break-word}
      .mem0-kind-cat-actions{display:flex;align-items:center;gap:6px;flex:none;flex-wrap:wrap}
      .mem0-kind-form{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2)}
      .mem0-kind-form-grid{display:grid;grid-template-columns:minmax(140px,220px) minmax(0,1fr);gap:8px}
      @media (max-width:640px){.mem0-kind-form-grid{grid-template-columns:1fr}}
      .mem0-kind-warn-bar{padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-state-warn-primary,#d97706);background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-label-primary);font-size:12px;line-height:1.45}
      .mem0-kind-suggest-list{display:flex;flex-direction:column;gap:8px}
      .mem0-kind-suggest-card{padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);display:flex;flex-direction:column;gap:6px}
      .mem0-kind-suggest-samples{margin:0;padding-left:16px;display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--dsw-alias-label-secondary)}
      .mem0-kind-suggest-samples li{word-break:break-word}
      .mem0-kind-backfill-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .mem0-wz-progress{height:6px;border-radius:999px;background:var(--dsw-alias-border-l2);overflow:hidden}
      .mem0-wz-progress>i{display:block;height:100%;background:#1f9d55}
      .mem0-input.mem0-input-attn{border-color:#e0a100;box-shadow:0 0 0 2px rgba(224,161,0,.35)}
      .mem0-qdrant-fold{margin-top:10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:8px 12px;font-size:12px}
      .mem0-qdrant-fold>summary{cursor:pointer;user-select:none;color:var(--dsw-alias-label-secondary)}
      .mem0-qdrant-fold>.mem0-qdrant-body{display:flex;flex-direction:column;gap:8px;margin-top:8px}
      .mem0-wz-result .mem0-wz-details,.mem0-wz-result .mem0-wz-details dt{color:inherit}
      .mem0-wz-badge{display:inline-flex;align-items:center;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:600;border:1px solid}
      .mem0-wz-badge[data-ok=true]{border-color:#1f9d55;color:#13703c;background:rgba(31,157,85,.10)}
      .mem0-wz-badge[data-ok=false]{border-color:#d93025;color:#a8221a;background:rgba(217,48,37,.10)}
      .mem0-wz-badge[data-ok=none]{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}
      @media (prefers-color-scheme:dark){.mem0-wz-result[data-ok=true],.mem0-wz-badge[data-ok=true]{color:#6fdc9a}.mem0-wz-result[data-ok=false],.mem0-wz-badge[data-ok=false]{color:#ff8a80}}
      .mem0-wz-untested{grid-column:1/-1;margin:0;padding:8px 12px;border-radius:8px;border:1px solid #d97706;background:rgba(217,119,6,.10);font-size:13px}
      .mem0-page{--mem0-page-bg:var(--dsw-alias-bg-layer-0,var(--dsw-alias-bg-base,var(--dsw-alias-bg-layer-1)))}
      .mem0-head-main{min-width:0}
      .mem0-statusline{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;color:var(--dsw-alias-label-tertiary);font-size:12px}
      .mem0-statusline .mem0-status-label{color:var(--dsw-alias-label-primary)}
      .mem0-sep{color:var(--dsw-alias-label-dimmed)}
      .mem0-code{font:11px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:5px;padding:0 5px;color:var(--dsw-alias-label-secondary);max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mem0-dot.warn{background:var(--dsw-alias-state-warn-primary,#d97706);box-shadow:0 0 0 3px var(--dsw-alias-state-warn-tertiary)}
      .mem0-head-actions{flex:none}
      .mem0-master{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer}
      .mem0-sm{padding:4px 10px;font-size:11px}
      .mem0-banners{display:flex;flex-direction:column;gap:8px}
      .mem0-banner{display:flex;align-items:center;gap:10px;border:1px solid var(--dsw-alias-state-warn-primary,#d97706);background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-label-primary);border-radius:10px;padding:8px 12px;font-size:12px}
      .mem0-banner-text{flex:1;min-width:0;word-break:break-word}
      .mem0-guide{border:1px solid color-mix(in srgb,var(--dsw-alias-link,#2563eb) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-link,#2563eb) 7%,transparent);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:8px}
      .mem0-guide-title{margin:0;font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary)}
      .mem0-guide-lead,.mem0-guide-note{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary)}
      .mem0-guide-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:2px}
      .mem0-guide-tag{font-size:11px;line-height:1;padding:3px 6px;border-radius:5px;border:1px solid color-mix(in srgb,var(--dsw-alias-link,#2563eb) 45%,transparent);color:var(--dsw-alias-link,#2563eb)}
      .mem0-guide-other{background:none;border:0;padding:0;font:inherit;font-size:12px;color:var(--dsw-alias-link,#2563eb);cursor:pointer}
      .mem0-guide-other:hover{text-decoration:underline}
      .mem0-diag-empty{border:1px dashed var(--dsw-alias-border-l2);border-radius:10px;padding:14px;text-align:center;font-size:12px;color:var(--dsw-alias-label-tertiary)}
      .mem0-dock-setup{display:flex;flex-direction:column;gap:6px;margin:4px 0 2px}
      .mem0-dock-setup-title{font-weight:600;color:var(--dsw-alias-label-primary)}
      .mem0-dock-setup-row{display:flex;gap:6px;flex-wrap:wrap}
      .mem0-tabs{display:flex;gap:2px;border-bottom:1px solid var(--dsw-alias-border-l2);position:sticky;top:0;z-index:5;background:var(--mem0-page-bg)}
      .mem0-tab{border:0;background:transparent;padding:9px 14px 8px;cursor:pointer;color:var(--dsw-alias-label-tertiary);font:inherit;font-weight:500;border-bottom:2px solid transparent;margin-bottom:-1px;display:inline-flex;align-items:center;gap:5px}
      .mem0-tab:hover{color:var(--dsw-alias-label-primary)}
      .mem0-tab[aria-selected="true"]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:600}
      .mem0-tab-count{font-size:11px;font-weight:400;color:var(--dsw-alias-label-tertiary)}
      .mem0-tab-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-warn-primary,#d97706)}
      .mem0-tab-body{display:flex;flex-direction:column;gap:14px}
      .mem0-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
      .mem0-family{display:flex;flex-direction:column;gap:8px;margin-top:10px}
      .mem0-family-row{display:grid;grid-template-columns:84px minmax(0,1fr);gap:8px;font-size:12px;line-height:1.5}
      .mem0-family-name{color:var(--dsw-alias-label-primary);font-weight:500}
      .mem0-family-status{color:var(--dsw-alias-label-tertiary);min-width:0}
      .mem0-family-state{color:var(--dsw-alias-label-secondary);font-weight:500}
      .mem0-family-row[data-state="linked"] .mem0-family-state{color:var(--dsw-alias-label-primary);font-weight:600}
      .mem0-card-head .mem0-section-title{flex:1}
      .mem0-fold{padding:0}
      .mem0-fold>summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px;user-select:none}
      .mem0-fold>summary::-webkit-details-marker{display:none}
      .mem0-fold-title:before{content:'▸';display:inline-block;width:14px;color:var(--dsw-alias-label-tertiary);transition:transform .12s}
      .mem0-fold[open]>.mem0-fold-title:before,.mem0-fold[open]>summary .mem0-fold-title:before{transform:rotate(90deg)}
      .mem0-fold>.mem0-section{padding:0 16px 14px}
      .mem0-warn-text{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#d97706))}
      .mem0-activity{gap:6px}
      .mem0-act-list{display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}
      .mem0-act-item{display:flex;gap:8px;align-items:flex-start;padding:7px 10px;border:0;border-top:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1.45;text-align:left;width:100%}
      .mem0-act-item:first-child{border-top:0}
      button.mem0-act-item{cursor:pointer}
      button.mem0-act-item:hover{background:var(--dsw-alias-interactive-bg-hover)}
      .mem0-act-note{color:var(--dsw-alias-label-tertiary)}
      .mem0-act-text{flex:1;min-width:0;display:flex;flex-direction:column}
      .mem0-act-old{color:var(--dsw-alias-label-tertiary);text-decoration:line-through;font-size:11px}
      .mem0-clamp2,.mem0-clamp3{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
      .mem0-clamp2{-webkit-line-clamp:2}
      .mem0-clamp3{-webkit-line-clamp:3}
      .mem0-mem-body.open .mem0-clamp3{-webkit-line-clamp:unset;display:block}
      .mem0-tag{font-size:10px;border-radius:4px;padding:0 5px;line-height:17px;flex:none;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);white-space:nowrap;max-width:240px;overflow:hidden;text-overflow:ellipsis}
      .mem0-tag-add{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-state-success-tertiary)}
      .mem0-tag-update{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-interactive-bg-active)}
      .mem0-tag-delete{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
      .mem0-tag-score{font-variant-numeric:tabular-nums}
      .mem0-timing summary{cursor:pointer;font-size:11px;color:var(--dsw-alias-label-tertiary)}
      .mem0-timing p{margin:4px 0 0}
      .mem0-error-raw{overflow-wrap:anywhere}
      .mem0-lib-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
      .mem0-lib-search{flex:1 1 220px;width:auto}
      .mem0-lib-select{width:auto;max-width:280px}
      .mem0-filter-chips{display:flex;gap:4px}
      .mem0-filter-chip{border:1px solid var(--dsw-alias-border-l2);background:transparent;border-radius:999px;padding:4px 11px;font:inherit;font-size:12px;cursor:pointer;color:var(--dsw-alias-label-secondary)}
      .mem0-filter-chip[aria-pressed="true"]{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);font-weight:600}
      .mem0-explorer-main{min-width:0;display:flex;flex-direction:column;gap:10px}
      .mem0-tree-label{flex:1;min-width:0;overflow-wrap:anywhere;line-height:1.45}
      .mem0-mem-row{cursor:pointer;padding:10px 8px}
      .mem0-mem-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
      .mem0-mem-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
      .mem0-mem-selected,.mem0-mem-selected:hover{background:var(--dsw-alias-interactive-bg-active)}
      .mem0-mem-superseded{background:var(--dsw-alias-bg-layer-2)}
      .mem0-mem-superseded .mem0-clamp3{color:var(--dsw-alias-label-secondary)}
      .mem0-mem-superseded .mem0-mem-meta{color:var(--dsw-alias-label-tertiary)}
      .mem0-mem-superseded .mem0-mem-actions{opacity:1}
      .mem0-tag-superseded{color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2)}
      .mem0-tag-warn{color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-state-error-primary));border-color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-state-error-primary))}
      .mem0-banner-line{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-size:12px}
      .mem0-banner-links{display:flex;flex-direction:column;gap:4px}
      .mem0-selbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;font-size:12px}
      .mem0-selall,.mem0-group-head{display:flex;align-items:center;gap:8px;cursor:pointer}
      .mem0-group-head{font-size:12px;padding:8px 2px 4px;border-top:1px solid var(--dsw-alias-border-l1);flex-wrap:wrap}
      .mem0-check{margin:0;flex:none;width:15px;height:15px;accent-color:var(--dsw-alias-brand-primary)}
      .mem0-actionbar{position:sticky;bottom:8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:10px;box-shadow:0 2px 10px rgba(0,0,0,.18);font-size:12px}
      .mem0-field-row{display:flex;align-items:center;gap:8px;font-size:12px}.mem0-field-row>span{flex:none;white-space:nowrap}
      .mem0-link{border:0;background:none;padding:0;color:var(--dsw-alias-brand-primary);font:inherit;cursor:pointer;text-align:left}
      .mem0-drawer{position:fixed;top:0;right:0;bottom:0;width:min(420px,92vw);z-index:900;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-left:1px solid var(--dsw-alias-border-l2);box-shadow:-8px 0 30px rgba(0,0,0,.22);padding:16px;display:flex;flex-direction:column;gap:12px;overflow:auto;font-size:12px}
      .mem0-drawer-head{display:flex;justify-content:space-between;align-items:center;gap:8px}
      .mem0-drawer-head h3{margin:0;font-size:14px}
      .mem0-drawer-body{display:flex;flex-direction:column;gap:10px}
      .mem0-drawer-text{white-space:pre-wrap;word-break:break-word;line-height:1.6;font-size:13px}
      .mem0-drawer-field{display:flex;justify-content:space-between;gap:12px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:6px}
      .mem0-drawer-related{display:flex;flex-direction:column;gap:4px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:6px}
      .mem0-related-row{border:1px solid var(--dsw-alias-border-l2);background:transparent;border-radius:6px;padding:4px 8px;text-align:left;font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mem0-related-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
      .mem0-drawer-actions{display:flex;flex-wrap:wrap;gap:6px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px}
      .mem0-mem-list{display:flex;flex-direction:column}
      .mem0-loading{opacity:.6}
      .mem0-mem{display:flex;gap:12px;padding:10px 2px;border-top:1px solid var(--dsw-alias-border-l1);align-items:flex-start;border-radius:6px}
      .mem0-mem:first-child{border-top:0}
      .mem0-flash{animation:mem0-flash 1.8s ease}
      @keyframes mem0-flash{0%,40%{background:var(--dsw-alias-interactive-bg-active)}100%{background:transparent}}
      .mem0-mem-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary)}
      .mem0-mem-meta{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;font-size:11px;color:var(--dsw-alias-label-tertiary)}
      .mem0-more{border:0;background:none;padding:0;color:var(--dsw-alias-brand-primary);font:inherit;font-size:11px;cursor:pointer;align-self:flex-start}
      .mem0-mem-actions{display:flex;gap:4px;flex:none;opacity:.6;transition:opacity .1s}
      .mem0-mem:hover .mem0-mem-actions,.mem0-mem-actions:focus-within{opacity:1}
      .mem0-icon-btn{border:1px solid var(--dsw-alias-border-l2);background:transparent;border-radius:6px;padding:3px 8px;font:inherit;font-size:11px;cursor:pointer;color:var(--dsw-alias-label-secondary);white-space:nowrap}
      .mem0-icon-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
      .mem0-icon-btn.mem0-danger:hover:not(:disabled){color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
      .mem0-icon-btn:disabled{opacity:.4;cursor:default}
      .mem0-pager{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;color:var(--dsw-alias-label-tertiary);border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px}
      .mem0-pager-btns{display:flex;gap:6px}
      .mem0-savebar{position:sticky;bottom:12px;z-index:6;align-self:center;display:flex;align-items:center;gap:10px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);box-shadow:0 8px 30px rgba(0,0,0,.16);border-radius:12px;padding:8px 10px 8px 14px;font-size:12px;max-width:100%}
      .mem0-savebar .mem0-error{margin:0}
      .mem0-modal-bg{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;z-index:1000}
      .mem0-modal{width:min(460px,92vw);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.25);padding:18px;display:flex;flex-direction:column;gap:12px;color:var(--dsw-alias-label-primary);font-size:13px}
      .mem0-modal h3{margin:0;font-size:14px}
      .mem0-quote{border-left:3px solid var(--dsw-alias-border-l3);padding:6px 10px;background:var(--dsw-alias-bg-layer-2);border-radius:4px;font-size:12px;word-break:break-word;max-height:240px;overflow:auto;display:flex;flex-direction:column;gap:4px}
      .mem0-modal-actions{display:flex;justify-content:flex-end;gap:8px}
      .mem0-dlg-check{display:flex;align-items:center;gap:8px;font-size:12px;cursor:pointer}
      .mem0-dlg-risk{margin:-6px 0 0 24px;font-size:11px;color:var(--dsw-alias-label-secondary)}
      .mem0-dlg-risk-on{color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-state-error-primary))}
      .mem0-diag-entry{display:flex;flex-direction:column;gap:6px;margin-bottom:12px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
      .mem0-diag-entry-row{display:flex;align-items:center;justify-content:space-between;gap:12px}
      .mem0-diag-entry-row .mem0-hint{margin:0}
      .mem0-danger-btn{border-radius:8px;padding:7px 14px;font:inherit;font-size:12px;font-weight:500;cursor:pointer;border:1px solid var(--dsw-alias-state-error-primary);background:var(--dsw-alias-state-error-primary);color:#fff}
      @media (max-width:640px){.mem0-head{flex-direction:column}.mem0-activity-grid{grid-template-columns:1fr}.mem0-mem{flex-direction:column}.mem0-mem-actions{opacity:1}}
      @media (max-width:640px){.mem0-segments{grid-template-columns:1fr 1fr}.mem0-grid{grid-template-columns:1fr}.mem0-status-grid{grid-template-columns:1fr 1fr}}
    `

    const NUMERIC_FIELDS = new Set([
      'captureMaxChars',
      'recallTopK',
      'timeoutMs',
      'recallTimeoutMs',
      'addTimeoutMs',
      'embedderColdStartTimeoutMs',
      'profileBudgetTokens',
      'memoryBudgetTokens',
      'storeSafetyLimit',
      'importanceWeight',
      'projectRecallBoost',
      'hygieneIntervalDays',
      'captureTurnDedupThreshold',
    ])
    // Numeric fields that take decimals (the rest must be whole numbers).
    const DECIMAL_FIELDS = new Set(['importanceWeight', 'projectRecallBoost', 'captureTurnDedupThreshold'])
    /** The draft with numeric fields as numbers; null when one is empty or not a number (decimals only where allowed). */
    function numericDraft(draft) {
      const next = { ...draft }
      for (const key of NUMERIC_FIELDS) {
        const raw = next[key]
        const number = raw === '' || raw === null || raw === undefined ? NaN : Number(raw)
        if (DECIMAL_FIELDS.has(key) ? !Number.isFinite(number) : !Number.isInteger(number)) return null
        next[key] = number
      }
      return next
    }
    const FIELD_ORDER = [
      'backend',
      'apiKey',
      'apiKeyEnv',
      'baseUrl',
      'authType',
      'storePath',
      'userId',
      'agentId',
      'autoRecall',
      'autoCapture',
      'announceToAgent',
      'includeSubagents',
      'captureMaxChars',
      'recallTopK',
      'timeoutMs',
      'recallTimeoutMs',
      'addTimeoutMs',
      'embedderColdStartTimeoutMs',
      'captureTurnDedupThreshold',
      'embedderKeepAlive',
      'captureFilter',
      'profileEnabled',
      'profileBudgetTokens',
      'memoryBudgetTokens',
      'storeSafetyLimit',
      'hygieneEnabled',
      'modelHygiene',
      'importanceWeight',
      'projectPartitions',
      'projectRecallBoost',
      'hygieneIntervalDays',
      'kindModelMode',
      'kindModelSelection',
      'kindBaseUrl',
      'kindModel',
      'kindApiKeyRef',
      'kindPatrolFill',
      'translateMemories',
      'progressiveTools',
      'captureStrataFolds',
      'captureSlateMilestones',
      'slateSupersedeGlobal',
      'dockDetails',
      'enabled',
    ]

    function normalise(value) {
      return {
        backend: value?.backend ?? 'auto',
        apiKeyEnv: value?.apiKeyEnv ?? 'MEM0_API_KEY',
        baseUrl: value?.baseUrl ?? '',
        authType: value?.authType ?? 'apiKey',
        storePath: value?.storePath ?? '',
        userId: value?.userId ?? 'dsh-user',
        agentId: value?.agentId ?? 'dsh',
        autoRecall: value?.autoRecall !== false,
        autoCapture: value?.autoCapture !== false,
        announceToAgent: value?.announceToAgent !== false,
        includeSubagents: value?.includeSubagents === true,
        captureMaxChars: Number(value?.captureMaxChars ?? 450),
        recallTopK: Number(value?.recallTopK ?? 5),
        timeoutMs: Number(value?.timeoutMs ?? 30000),
        recallTimeoutMs: Number(value?.recallTimeoutMs ?? 5000),
        addTimeoutMs: Number(value?.addTimeoutMs ?? 120000),
        embedderColdStartTimeoutMs: Number(value?.embedderColdStartTimeoutMs ?? 90000),
        captureTurnDedupThreshold: Number(value?.captureTurnDedupThreshold ?? 0.93),
        embedderKeepAlive: typeof value?.embedderKeepAlive === 'string' ? value.embedderKeepAlive : '30m',
        captureFilter: value?.captureFilter === 'off' ? 'off' : 'heuristic',
        profileEnabled: value?.profileEnabled !== false,
        profileBudgetTokens: Number(value?.profileBudgetTokens ?? 1375),
        memoryBudgetTokens: Number(value?.memoryBudgetTokens ?? 2200),
        storeSafetyLimit: Number(value?.storeSafetyLimit ?? 20000),
        hygieneEnabled: value?.hygieneEnabled !== false,
        modelHygiene: value?.modelHygiene !== false,
        importanceWeight: Number(value?.importanceWeight ?? 0.2),
        projectPartitions: value?.projectPartitions !== false,
        projectRecallBoost: Number(value?.projectRecallBoost ?? 1.1),
        hygieneIntervalDays: Number(value?.hygieneIntervalDays ?? 7),
        kindModelMode: value?.kindModelMode === 'model' || value?.kindModelMode === 'custom' ? value.kindModelMode : 'auto',
        kindModelSelection: typeof value?.kindModelSelection === 'string' ? value.kindModelSelection : '',
        kindBaseUrl: typeof value?.kindBaseUrl === 'string' ? value.kindBaseUrl : '',
        kindModel: typeof value?.kindModel === 'string' ? value.kindModel : '',
        kindApiKeyRef: typeof value?.kindApiKeyRef === 'string' ? value.kindApiKeyRef : '',
        kindPatrolFill: value?.kindPatrolFill !== false,
        translateMemories: value?.translateMemories === true,
        progressiveTools: value?.progressiveTools === true,
        captureStrataFolds: value?.captureStrataFolds === true,
        captureSlateMilestones: value?.captureSlateMilestones !== false,
        slateSupersedeGlobal: value?.slateSupersedeGlobal === true,
        dockDetails: value?.dockDetails === true,
        enabled: value?.enabled !== false,
      }
    }

    function same(left, right) {
      return JSON.stringify(left) === JSON.stringify(right)
    }

    function route(path) {
      return new URL(path, document.baseURI).toString()
    }

    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

    function newIdempotencyKey() {
      if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
      return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
    }

    async function fetchJson(path, options, attempt = 0) {
      // `retry: false` (deletes): never resend; a 404 there is an answer.
      const { retry = true, ...fetchOptions } = options ?? {}
      let response
      try {
        response = await fetch(route(path), {
          credentials: 'same-origin',
          headers: { accept: 'application/json', ...(fetchOptions.headers ?? {}) },
          ...fetchOptions,
        })
      } catch (error) {
        if (retry && attempt < 5) {
          await delay(250)
          return fetchJson(path, options, attempt + 1)
        }
        throw error
      }
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok) {
        if (retry && attempt < 5 && [404, 502, 503].includes(response.status)) {
          await delay(300)
          return fetchJson(path, options, attempt + 1)
        }
        const error = new Error(payload?.error ?? `HTTP ${response.status}`)
        error.status = response.status
        if (payload?.reason) error.reason = payload.reason
        if (payload && typeof payload === 'object') error.payload = payload
        throw error
      }
      return payload
    }

    /**
     * Language for server-side text (activity, profile, memory translations):
     * the host's active locale from `ctx.locale`. Chinese, and any language
     * pack whose fallback chain is Chinese, maps to 'zh'; everything else to
     * 'en', the only two languages the routes produce.
     */
    function pageLanguage(ctx) {
      const snapshot = ctx?.locale?.getLocale?.()
      const active = String(snapshot?.active ?? '')
      if (/^zh\b/i.test(active)) return 'zh'
      const definition = snapshot?.locales?.find?.((locale) => locale?.id === active)
      return /^zh\b/i.test(String(definition?.fallback ?? '')) ? 'zh' : 'en'
    }

    function Field(props) {
      const { label, hint, className, children } = props
      return h(
        'label',
        { className: ['mem0-field', className].filter(Boolean).join(' ') },
        h('span', { className: 'mem0-label' }, label),
        children,
        hint ? h('span', { className: 'mem0-hint' }, hint) : null,
      )
    }

    function TextField(props) {
      const { label, hint, value, onChange, placeholder, type = 'text', autoComplete, className, id, attention, disabled, inputMode } = props
      return h(
        Field,
        { label, hint, className },
        h('input', {
          id,
          className: attention ? 'mem0-input mem0-input-attn' : 'mem0-input',
          type,
          value: value ?? '',
          placeholder,
          autoComplete,
          ...(disabled ? { disabled: true } : {}),
          ...(inputMode ? { inputMode } : {}),
          onChange: (event) => onChange(event.target.value, event),
        }),
      )
    }

    function SelectField(props) {
      const { label, hint, value, onChange, options } = props
      return h(
        Field,
        { label, hint },
        h(
          'select',
          { className: 'mem0-select', value, onChange: (event) => onChange(event.target.value) },
          options.map((option) => (Array.isArray(option.options)
            ? h('optgroup', { key: `group:${option.label}`, label: option.label }, option.options.map((inner) => h('option', { key: inner.value, value: inner.value }, inner.label)))
            : h('option', { key: option.value, value: option.value }, option.label))),
        ),
      )
    }

    function ToggleRow(props) {
      const { label, hint, checked, onChange, disabled } = props
      return h(
        'div',
        { className: 'mem0-toggle-row' },
        h(
          'div',
          { className: 'mem0-toggle-copy' },
          h('span', { className: 'mem0-toggle-label' }, label),
          hint ? h('span', { className: 'mem0-hint' }, hint) : null,
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'mem0-toggle',
            'data-on': checked ? 'true' : 'false',
            'aria-pressed': checked,
            disabled,
            onClick: () => onChange(!checked),
          },
          h('span', { 'aria-hidden': true }),
        ),
      )
    }

    /**
     * Memories a saved capture actually wrote (add + update + delete), or
     * null when the backend did not report counts (Platform/server answers
     * without events): those keep the plain "Saved" badge.
     */
    function captureWritten(record) {
      if (!record || record.status !== 'saved') return null
      if (record.facts === 0) return 0
      const keys = ['add', 'update', 'delete']
      if (!keys.some((key) => Number.isInteger(record[key]))) return null
      return keys.reduce((sum, key) => sum + (Number.isInteger(record[key]) ? record[key] : 0), 0)
    }

    /** Badge state for an activity record: a saved capture that wrote nothing is "nothing_new". */
    function chipState(record) {
      if (!record) return undefined
      if (record.status === 'saved' && !record.retry && captureWritten(record) === 0) return 'nothing_new'
      return record.status
    }

    /** [dictionary key, class] for a badge state. Pure, for tests. */
    function activityChipSpec(state) {
      const map = {
        queued: ['activityQueued', 'mem0-state-warn'],
        saving: ['activitySaving', 'mem0-state-warn'],
        saved: ['activitySaved', 'mem0-state-ok'],
        nothing_new: ['activityNothingNew', ''],
        extracting: ['activityExtracting', 'mem0-state-warn'],
        skipped: ['activitySkipped', ''],
        starting: ['activityStarting', 'mem0-state-warn'],
        searching: ['activitySearching', 'mem0-state-warn'],
        ok: ['activityOk', 'mem0-state-ok'],
        error: ['activityError', 'mem0-state-error'],
      }
      return map[state] ?? ['activityNever', '']
    }

    function activityChip(t, record) {
      const [key, className] = activityChipSpec(chipState(record))
      return h('span', { className: ['mem0-chip', className].filter(Boolean).join(' ') }, t(key))
    }

    /** The host context `apply` received; dates read the page's language from it. */
    let pageCtx = null

    /**
     * Locale for dates on the page: the plugin's interface language
     * (`pageLanguage`), not the system's or the runtime's default, so a
     * Chinese page shows Chinese dates on an English system and the other way
     * round. Every date the page shows goes through `activityTime`.
     */
    function dateLocale(ctx = pageCtx) {
      return pageLanguage(ctx) === 'zh' ? 'zh-CN' : 'en'
    }

    function activityTime(value, ctx = pageCtx) {
      if (!value) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value)
      return date.toLocaleString(dateLocale(ctx))
    }

    /** `{name}` → its value; `{count|memory|memories}` → the word for that number. */
    function template(text, values) {
      return String(text).replace(/\{(\w+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g, (_, key, one, many) =>
        many === undefined ? String(values?.[key] ?? '') : Number(values?.[key]) === 1 ? one : many,
      )
    }

    /** "1,000", or "1,000+" when a server may hold more than it listed. Pure. */
    function countText(count, incomplete) {
      return `${count.toLocaleString()}${incomplete ? '+' : ''}`
    }

    /** 950 ms → "950 ms", 75 s → "1 min 15 s", 3 h → "3 h 0 min". */
    function formatDuration(ms) {
      const value = Math.max(0, Math.round(Number(ms) || 0))
      if (value < 1000) return `${value} ms`
      const seconds = Math.round(value / 1000)
      if (seconds < 60) return `${seconds} s`
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return `${minutes} min ${seconds % 60} s`
      return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
    }

    /** "code 1" / "signal SIGKILL" for a sidecar exit or stored failure. */
    function exitHow(t, exit) {
      if (exit?.signal) return template(t('sidecarExitSignal'), { signal: exit.signal })
      return template(t('sidecarExitCode'), { code: exit?.exitCode ?? exit?.code ?? '?' })
    }

    /**
     * Lines explaining a capture/recall activity record beyond its chip: why
     * it was skipped (circuit: time left and the failure that tripped it),
     * what /add extracted, and the retry outcome. Pure, for tests.
     */
    function activityDetails(t, record, now = Date.now()) {
      const lines = []
      if (!record) return lines
      if (record.status === 'skipped' && record.reason) {
        let line = t(`skipReason_${String(record.reason).replace(/-/g, '_')}`)
        if (record.reason === 'circuit-open') {
          const left = Date.parse(record.circuitUntil) - now
          if (Number.isFinite(left) && left > 0) line += ` · ${template(t('circuitRemaining'), { time: formatDuration(left) })}`
        }
        lines.push(line)
        const trip = record.trippedBy
        if (record.reason === 'circuit-open' && trip) {
          lines.push(template(t('circuitTrippedBy'), {
            kind: trip.kind ? t(`failureKind_${trip.kind}`) : '?',
            component: t(`failureComponent_${trip.component || 'unknown'}`),
            message: trip.message || '—',
            at: activityTime(trip.at),
          }))
        }
      }
      if (record.status === 'saved') {
        if (Number.isInteger(record.facts)) {
          if (record.facts === 0) lines.push(t('captureNoFacts'))
          else {
            let line = template(t('captureFacts'), {
              facts: record.facts,
              add: record.add ?? 0,
              update: record.update ?? 0,
              none: record.none ?? 0,
            })
            if (record.delete > 0) line += template(t('captureFactsDeleted'), { delete: record.delete })
            if (record.similar > 0) line += template(t('captureFactsSimilar'), { similar: record.similar })
            lines.push(line)
          }
        } else if (Number.isInteger(record.add)) {
          lines.push(template(t('captureEvents'), { add: record.add, update: record.update ?? 0, delete: record.delete ?? 0 }))
        }
      }
      if (record.status === 'saved' && record.metaDropped > 0) lines.push(template(t('captureMetaDropped'), { count: record.metaDropped }))
      const timingLine = recallTimingLine(t, record.timings)
      if (timingLine) {
        lines.push(timingLine)
        const { embedMs, totalMs } = record.timings
        if (totalMs >= 1500 && embedMs >= totalMs * 0.6) lines.push(t('recallSlowEmbed'))
      }
      if (record.status === 'error' && record.extractReason) {
        lines.push(failureCauseLabel(t, { cause: 'extraction', reason: record.extractReason, extract: record.extractStats }))
      }
      if (record.retry === 'pending') {
        lines.push(record.retryReason === 'embed-cold-start'
          ? t('retryPendingColdStart')
          : record.retryReason !== 'extraction'
            ? t('retryPending')
            : Number.isInteger(record.retryMaxTokens)
              ? template(t('retryPendingBudget'), { tokens: record.retryMaxTokens })
              : template(t('retryPendingExtraction'), { reason: t(`extractReason_${record.extractReason || 'not_json'}`) }))
      }
      if (record.retry === 'saved') lines.push(t('retrySaved'))
      if (record.retry === 'partial') lines.push(t('retryPartial'))
      if (record.retry === 'failed') lines.push(t('retryFailed'))
      return lines
    }

    const TIMING_STEPS = ['openMs', 'credentialMs', 'embedMs', 'searchMs', 'rerankMs', 'injectMs', 'otherMs']

    /** A recall's step times as one line (lib/memory-lifecycle.js recallTimings). */
    function recallTimingLine(t, timings) {
      if (!timings || !Number.isFinite(timings.totalMs)) return ''
      const steps = TIMING_STEPS.filter((key) => Number.isFinite(timings[key])).map((key) => `${t(`timingStep_${key}`)} ${timings[key]} ms`)
      steps.push(template(t('recallTimingsTotal'), { total: timings.totalMs }))
      return template(t('recallTimings'), { steps: steps.join(' · ') })
    }

    const DELETE_REASONS = ['foreign-source', 'other-user', 'not-found', 'unproven-owner']

    function deleteErrorText(t, error) {
      const reason = DELETE_REASONS.includes(error?.reason)
        ? t(`memoryDeleteReason_${error.reason.replace(/-/g, '_')}`)
        : String(error?.message ?? error)
      return `${t('memoryDeleteError')}: ${reason}`
    }

    /**
     * Delete one memory from the library: ask the server for its full text
     * (which also checks owner and source), show both in a confirmation,
     * delete only on yes, then reload the list. `request` is fetchJson,
     * `confirm(text, memory)` the page's dialog (true/false, or a promise of
     * it); injected so tests drive it. Pure otherwise.
     */
    async function deleteMemoryFlow({ t, id, request, confirm, reload }) {
      const path = `${MEMORIES_PATH}?id=${encodeURIComponent(id)}`
      let info
      try {
        info = await request(path, { retry: false })
      } catch (error) {
        return { outcome: 'error', message: deleteErrorText(t, error) }
      }
      const memory = info?.memory ?? {}
      // `confirm` may answer later (the page's dialog) or at once (tests).
      if (!(await confirm(template(t('memoryDeleteConfirm'), { id: memory.id ?? id, memory: memory.memory || '—' }), { ...memory, id: memory.id ?? id }))) {
        return { outcome: 'cancelled', message: '' }
      }
      try {
        await request(path, { method: 'DELETE', retry: false })
      } catch (error) {
        return { outcome: 'error', message: deleteErrorText(t, error) }
      }
      await reload?.()
      return { outcome: 'deleted', message: t('memoryDeleted') }
    }

    /** Lines for the local store block: file, open or not, last failure. */
    function storeLines(t, store) {
      if (!store) return []
      const lines = []
      lines.push(template(t('storeFile'), { path: store.path || '~/.dsh/mem0/memory.sqlite' }))
      lines.push(store.running ? t('storeOpen') : t('storeClosed'))
      const failure = store.lastStartFailure
      if (failure && !store.running) {
        lines.push(template(t('storeLastFailure'), { at: activityTime(failure.at), code: failure.code || '?', reason: failure.reason || '—' }))
        if (failure.configError) lines.push(t('storeConfigErrorNoRetry'))
      }
      lines.push(t('storeConfigHint'))
      return lines
    }

    function formatHygieneReport(t, report) {
      const value = report ?? {}
      const base = t('hygieneReport')
        .replace('{scanned}', String(value.scanned ?? 0))
        .replace('{duplicates}', String(value.duplicates ?? 0))
        .replace('{merged}', String(value.merged ?? 0))
        .replace('{deleted}', String(value.deleted ?? 0))
        .replace('{failed}', String(value.failed ?? 0))
      const parts = [base]
      if (value.foreign > 0) parts.push(template(t('hygieneForeign'), value))
      const model = value.model
      if (model?.status === 'ok') parts.push(template(t('hygieneModelOk'), { calls: model.calls ?? 0, tokens: model.usage?.totalTokens ?? 0 }))
      if (model?.status === 'degraded' || model?.status === 'skipped') {
        const key = `hygieneModelReason_${model.reason}`
        const reason = t(key) !== key ? t(key) : template(t('hygieneModelReasonOther'), { code: String(model.reason ?? '?') })
        parts.push(template(t('hygieneModelDegraded'), { reason }))
        if (model.partial) parts.push(t('hygieneModelPartial'))
        if (model.calls > 0) parts.push(template(t('hygieneModelOk'), { calls: model.calls, tokens: model.usage?.totalTokens ?? 0 }))
      }
      if (model?.status === 'off') parts.push(t('hygieneModelOff'))
      if (model?.badAnswers > 0 && model.status === 'ok') parts.push(template(t('hygieneModelBad'), { count: model.badAnswers }))
      if (model?.skippedGroups > 0) parts.push(template(t('hygieneModelSkipped'), { count: model.skippedGroups }))
      if (model?.suspicious > 0) parts.push(template(t('hygieneModelSuspicious'), { count: model.suspicious }))
      if (model?.unmetered > 0) parts.push(t('hygieneModelUnmetered'))
      if (model?.deferred > 0) parts.push(template(t('hygieneModelDeferred'), { count: model.deferred }))
      if (value.mergesPending > 0) parts.push(template(t('hygieneMergesPending'), { count: value.mergesPending }))
      if (value.pending > 0) parts.push(template(t(value.catchUp ? 'hygienePending' : 'hygienePendingSlow'), { count: value.pending }))
      if (value.overLimit) parts.push(template(t('hygieneOverLimit'), { limit: value.safetyLimit ?? 20000 }))
      if (value.scanLimited) parts.push(template(t('hygieneScanLimited'), { limit: value.scanLimit ?? 1000 }))
      if (value.dryRun) parts.unshift(`[${t('hygienePreviewTag')}]`)
      return parts.join(' ')
    }

    function hygieneReason(t, reason) {
      if (reason === 'manual') return t('hygieneReasonManual')
      if (reason === 'startup') return t('hygieneReasonStartup')
      return t('hygieneReasonSchedule')
    }

    // Stored reports keep only ids and reasons, never memory text.
    function reportItem(t, item) {
      if (item?.preview) return item.preview
      const reason =
        item?.reason === 'duplicate'
          ? t('hygieneItemDuplicate')
          : item?.reason === 'model'
            ? t('hygieneItemModel')
            : item?.reason === 'merged'
              ? t('hygieneItemMerged')
              : item?.reason === 'importance'
                ? template(t('hygieneItemImportance'), { level: item.level ?? '?' })
                : ''
      return reason ? `${item?.id ?? '—'} · ${reason}` : String(item?.id ?? '—')
    }

    // Ids of the memories a report's merge and importance rows name.
    function reportMemoryIds(report) {
      const ids = new Set()
      for (const item of [...(Array.isArray(report?.mergedDetails) ? report.mergedDetails : []), ...(Array.isArray(report?.mergePlan) ? report.mergePlan : [])]) {
        if (item?.id) ids.add(String(item.id))
        for (const id of Array.isArray(item?.ids) ? item.ids : []) ids.add(String(id))
      }
      for (const item of Array.isArray(report?.reviewDetails) ? report.reviewDetails : []) if (item?.id) ids.add(String(item.id))
      return [...ids].slice(0, 60)
    }

    // The current text of a memory a report names (looked up by id), or
    // "deleted" when it is gone; the id while the lookup has not answered.
    function reportBody(t, texts, id) {
      if (!texts || !Object.hasOwn(texts, String(id))) return String(id ?? '—')
      const entry = texts[String(id)]
      const text = String(entry?.memory ?? '').trim()
      if (!entry || !text) return t('reportDeleted')
      return text.length > 120 ? `${text.slice(0, 119)}…` : text
    }

    function mergeLine(t, texts, item) {
      const head = item?.preview ? item.preview : item?.id ? reportBody(t, texts, item.id) : item?.pending ? t('reportPending') : ''
      const sources = (Array.isArray(item?.ids) ? item.ids : []).map((id) => reportBody(t, texts, id)).join(' · ')
      return head ? `${head} ← ${sources}` : sources
    }

    function importanceLine(t, texts, item) {
      return `${reportBody(t, texts, item?.id)} · ${template(t('hygieneItemImportance'), { level: item?.level ?? '?' })}`
    }

    /** The first 8 characters of an id; DSH's session ids all start with "session-", which says nothing. */
    function shortId(id) {
      return String(id ?? '').replace(/^session-(?=.)/, '').slice(0, 8)
    }

    // Rows of the memory page's tree: all, global, projects (with their
    // sessions), sessions without a project. Headers are not selectable.
    // A session node: its title, else the time of its latest memory and its
    // short id (the short id alone without a time).
    function sessionLabel(t, session) {
      if (session?.title) return session.title
      const date = session?.newest ? new Date(session.newest) : null
      if (date && !Number.isNaN(date.getTime())) {
        const pad = (value) => String(value).padStart(2, '0')
        return template(t('sessionAt'), { id: shortId(session?.id), time: `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}` })
      }
      return template(t('scopeSession'), { id: shortId(session?.id) })
    }

    /** A session of the library by its id, named as the navigation names it; `title` as a memory row knows it. Pure. */
    function sessionName(t, tree, id, title) {
      const lists = [tree?.sessions, ...(Array.isArray(tree?.projects) ? tree.projects : []).map((project) => project.sessions)]
      const node = lists.flatMap((list) => (Array.isArray(list) ? list : [])).find((item) => item.id === id)
      return sessionLabel(t, { id, title: title || node?.title, newest: node?.newest })
    }

    // The localized reason a change of a memory failed, else the server's own words.
    function changeReason(t, error) {
      return error?.reason === 'old-server-secret' ? t('memoryOldServerSecret') : String(error?.message ?? '')
    }

    // The localized reason a move to global was refused.
    function makeGlobalReason(t, error) {
      const keys = { 'not-project': 'memoryMakeGlobalNotProject', 'not-own': 'memoryMakeGlobalNotOwn', 'not-found': 'memoryMakeGlobalNotFound', 'other-user': 'memoryMakeGlobalOtherUser' }
      const key = keys[error?.reason]
      return key ? t(key) : changeReason(t, error)
    }

    function treeEntries(t, tree) {
      if (!tree?.partitioned) return []
      const rows = [
        { key: '', label: t('treeAll'), count: tree.total ?? 0, depth: 0 },
        { key: 'global', label: t('scopeGlobal'), count: tree.global ?? 0, depth: 0 },
      ]
      const projects = Array.isArray(tree.projects) ? tree.projects : []
      if (projects.length > 0) rows.push({ key: null, label: t('treeProjects'), header: true, depth: 0 })
      for (const project of projects) {
        rows.push({ key: project.key, label: projectName(t, project), count: project.count ?? 0, depth: 1 })
        for (const session of Array.isArray(project.sessions) ? project.sessions : []) {
          rows.push({ key: session.key, label: sessionLabel(t, session), count: session.count ?? 0, depth: 2 })
        }
      }
      const loose = Array.isArray(tree.sessions) ? tree.sessions : []
      if (loose.length > 0) rows.push({ key: null, label: t('treeSessions'), header: true, depth: 0 })
      for (const session of loose) rows.push({ key: session.key, label: sessionLabel(t, session), count: session.count ?? 0, depth: 1 })
      return rows
    }

    /**
     * A project partition's name on the memory page (DSH's default workspace
     * by its role, not its folder). Two projects with the same name carry a
     * short tag from their id (lib/gui-routes.js readTree): "app · 3f2a".
     */
    function projectName(t, project) {
      if (project?.dshDefault) return t('dshDefaultWorkspace')
      const name = project?.name || shortId(project?.id)
      return project?.tag && project?.name ? `${name} · ${project.tag}` : name
    }

    /** The library tree's project holding `id`: its own id or one of its merged/alias ids. Pure. */
    function findProject(tree, id) {
      if (!id) return undefined
      return (Array.isArray(tree?.projects) ? tree.projects : []).find((item) => item.id === id || (Array.isArray(item.aliases) && item.aliases.includes(id)))
    }

    // The partition chip of one memory on the memory page.
    function scopeLabel(t, memory, tree) {
      if (memory?.scope === 'project') {
        const project = findProject(tree, memory.projectId)
        return template(t('scopeProject'), { name: project ? projectName(t, project) : shortId(memory.projectId) })
      }
      if (memory?.scope === 'session') return template(t('scopeSession'), { id: memory.sessionTitle || shortId(memory.sessionId) })
      return t('scopeGlobal')
    }

    function backendChoiceText(t, data) {
      const values = { env: data?.apiKeyEnv || 'MEM0_API_KEY', endpoint: data?.endpoint ?? '—' }
      switch (data?.backendSource) {
        case 'auto-api-key-env':
          return template(t('backendChoiceAutoEnv'), values)
        case 'auto-api-key-credentials':
          return template(t('backendChoiceAutoCredentials'), values)
        case 'auto-api-key':
          return template(t('backendChoiceAutoKey'), values)
        case 'auto-base-url':
          return template(t('backendChoiceAutoUrl'), values)
        case 'auto-oss-config':
          return t('backendChoiceAutoOss')
        case 'auto-oss-config-env':
          return template(t('backendChoiceAutoOssEnv'), values)
        case 'auto-default':
          return template(t('backendChoiceAutoDefault'), values)
        default:
          return ''
      }
    }

    function reportDetail(t, label, items, formatter) {
      const list = Array.isArray(items) ? items.filter(Boolean) : []
      return h(
        'div',
        { className: 'mem0-report-block' },
        h('strong', null, label),
        list.length > 0
          ? h(
              'ul',
              { className: 'mem0-report-list' },
              list.map((item, index) => h('li', { key: `${label}-${index}` }, formatter(item))),
            )
          : h('p', { className: 'mem0-hint' }, t('hygieneNoDetails')),
      )
    }

    function statusLabel(t, backend) {
      if (backend === 'platform') return t('backendPlatform')
      if (backend === 'server') return t('backendServer')
      if (backend === 'oss') return t('backendOss')
      return t('backendAuto')
    }

    // <dissolve-thinking-orb>
    // Generated by scripts/vendor-dissolve.mjs from vendor/dissolve/src: ThinkingOrb from
    // dissolve (https://github.com/rs-4/dissolve) commit 06eddec11725e5874eafce69e97d10cca0f7f882, MIT License,
    // Copyright (c) 2026 Rayan Selmi (vendor/dissolve/LICENSE). Do not edit by hand.
    function dissolveThinkingOrb() {
      'use strict'
      // kit.ts (subset: CALM, clamp, el, injectStyle, loop, onThemeChange, propsOf, reducedMotion, rgbOf, scope, token, value, vibrate and what they use)

      /** prefers-reduced-motion, read live. False outside the browser. */
      const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

      /** A haptic where the browser has one (Android Chrome). Silent elsewhere and before the first tap. */
      function vibrate(pattern) {
        if (typeof navigator === 'undefined' || !navigator.userActivation?.hasBeenActive) return;
        navigator.vibrate?.(pattern);
      }

      /**
       * Adds a stylesheet once per document, keyed by id. Components ship their base CSS this way, with
       * :where() selectors so any class of yours wins over it.
       */
      function injectStyle(id, css) {
        if (typeof document === 'undefined' || document.getElementById(id)) return;
        const s = document.createElement('style');
        s.id = id;
        s.textContent = css;
        document.head.appendChild(s);
      }

      /** A dissolve theme token (--dissolve-<name>, see theme.css) as resolved on node, or the fallback. */
      function token(node, name, fallback) {
        return getComputedStyle(node).getPropertyValue(`--dissolve-${name}`).trim() || fallback;
      }

      /**
       * Calls fn when the theme may have changed: the system color scheme, or a class, data-theme or
       * style change on <html> (how theme switchers flip it). Stops with the scope.
       */
      function onThemeChange(sc, fn) {
        const mo = new MutationObserver(fn);
        mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
        const mq = matchMedia('(prefers-color-scheme: dark)');
        mq.addEventListener('change', fn);
        sc.onDispose(() => { mo.disconnect(); mq.removeEventListener('change', fn); });
      }

      let probe = null;

      /** Any CSS color (hex, rgb(), hsl(), oklch()...) as [r, g, b, a], 0..255 and 0..1. */
      function rgbOf(color) {
        probe ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
        probe.clearRect(0, 0, 1, 1);
        probe.fillStyle = '#000';
        probe.fillStyle = color;
        probe.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
        return [r, g, b, a / 255];
      }

      /**
       * The props of a component instance over its defaults. update() takes a partial set, where an
       * undefined value puts the default back, and returns the names whose value changed.
       */
      function propsOf(defaults, initial) {
        let raw = { ...initial };
        const resolve = () => {
          const out = { ...defaults };
          for (const [k, v] of Object.entries(raw)) if (v !== undefined) out[k] = v;
          return out ;
        };
        const box = {
          current: resolve(),
          update(next) {
            raw = { ...raw, ...next };
            const prev = box.current ;
            box.current = resolve();
            const cur = box.current ;
            return new Set([...Object.keys(prev), ...Object.keys(cur)].filter((k) => prev[k] !== cur[k])) ;
          },
        };
        return box;
      }

      function bezier(x1, y1, x2, y2) {
        const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
        const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
        const X = (t) => ((ax * t + bx) * t + cx) * t;
        const dX = (t) => (3 * ax * t + 2 * bx) * t + cx;
        const Y = (t) => ((ay * t + by) * t + cy) * t;
        return (x) => {
          if (x <= 0) return 0;
          if (x >= 1) return 1;
          let t = x;
          for (let i = 0; i < 8; i++) {
            const e = X(t) - x, d = dX(t);
            if (Math.abs(e) < 1e-6 || Math.abs(d) < 1e-6) break;
            t -= e / d;
          }
          if (t < 0 || t > 1 || Math.abs(X(t) - x) > 1e-4) {
            let lo = 0, hi = 1;
            t = x;
            for (let i = 0; i < 40; i++) { if (X(t) < x) lo = t; else hi = t; t = (lo + hi) / 2; }
          }
          return Y(t);
        };
      }

      /** iOS sheet curve, the dissolve default. */
      const CALM = bezier(0.32, 0.72, 0, 1);

      const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);

      function scope() {
        const timers = new Set(), handles = new Set(), fns = [];
        const sc = {
          alive: true,
          wait: (ms) => new Promise((res) => {
            const t = setTimeout(() => { timers.delete(t); if (sc.alive) res(); }, ms);
            timers.add(t);
          }),
          track(h) { handles.add(h); h.done.then(() => handles.delete(h)); return h; },
          onDispose(fn) { fns.push(fn); },
          dispose() {
            if (!sc.alive) return;
            sc.alive = false;
            timers.forEach(clearTimeout);
            handles.forEach((h) => h.cancel());
            fns.forEach((f) => f());
          },
        };
        return sc;
      }

      /** An animated number. A newer animation supersedes the running one. onChange runs every frame. */
      function value(sc, v0, onChange) {
        let id = 0;
        const a = {
          v: v0, vel: 0,
          set(x) { id++; a.v = x; a.vel = 0; onChange(); },
          to(to, ms, ease = CALM, delay = 0) {
            const my = ++id, from = a.v;
            return new Promise((res) => {
              const t0 = performance.now() + delay;
              let lastT = t0;
              const f = (now) => {
                if (my !== id) return res(false);
                if (!sc.alive) return;
                if (now < t0) return void requestAnimationFrame(f);
                const k = ms > 0 ? Math.min(1, (now - t0) / ms) : 1;
                const prev = a.v;
                a.v = from + (to - from) * ease(k);
                const dt = (now - lastT) / 1000;
                a.vel = dt > 0 ? (a.v - prev) / dt : 0;
                lastT = now;
                onChange();
                if (k < 1) requestAnimationFrame(f);
                else { a.vel = 0; res(true); }
              };
              requestAnimationFrame(f);
            });
          },
          spring(to, { stiffness = 260, damping = 31, mass = 1, eps = 0.02 } = {}) {
            const my = ++id;
            return new Promise((res) => {
              let last = performance.now();
              const f = (now) => {
                if (my !== id) return res(false);
                if (!sc.alive) return;
                let dt = Math.min(0.064, (now - last) / 1000);
                last = now;
                while (dt > 0) {
                  const h = Math.min(1 / 480, dt);
                  a.vel += ((-stiffness * (a.v - to) - damping * a.vel) / mass) * h;
                  a.v += a.vel * h;
                  dt -= h;
                }
                if (Math.abs(a.v - to) < eps && Math.abs(a.vel) < eps * 10) { a.v = to; a.vel = 0; onChange(); return res(true); }
                onChange();
                requestAnimationFrame(f);
              };
              requestAnimationFrame(f);
            });
          },
        };
        return a;
      }

      function el(tag, cls = '', html = '') {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (html) e.innerHTML = html;
        return e;
      }

      /** Tracks whether node is on screen. on: the current state; shown() resolves once it is. */
      function onScreen(sc, node, onChange) {
        let waiting = [];
        const st = {
          on: true,
          shown: () => (st.on ? Promise.resolve() : new Promise((res) => waiting.push(res))),
        };
        const io = new IntersectionObserver(([e]) => {
          st.on = e.isIntersecting;
          if (st.on) { waiting.forEach((res) => res()); waiting = []; }
          onChange?.(st.on);
        });
        io.observe(node);
        sc.onDispose(() => io.disconnect());
        return st;
      }

      /** rAF loop that sleeps while the node is off screen or while active() is false. kick() wakes it. */
      function loop(sc, node, fn, active = () => true) {
        let raf = 0;
        const tick = (now) => {
          raf = 0;
          if (!sc.alive) return;
          fn(now);
          if (seen.on && active()) raf = requestAnimationFrame(tick);
        };
        const kick = () => { if (!raf && sc.alive) raf = requestAnimationFrame(tick); };
        const seen = onScreen(sc, node, (on) => on && kick());
        kick();
        sc.onDispose(() => cancelAnimationFrame(raf));
        return { kick };
      }

      // engine.ts (DPR only)

      const DPR = typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1);

      // thinking-orb.core.ts

      /**
       * ThinkingOrb for the web, framework free, from dissolve (dissolve-ui). This file is yours.
       * The React component (thinking-orb.tsx) wraps it; it also runs on its own:
       *
       *   const orb = createThinkingOrb(el, { state: 'thinking', size: 96 });
       *   orb.update({ state: 'done' });
       *
       * A sphere of dots whose motion shows what an AI agent is doing. Every state change moves each dot
       * from where it is to its new place on the calm curve (600 ms, staggered), never an instant swap.
       * Idle breathes, thinking splits into three tilted rings, searching flattens into a disc swept by
       * a radar arc, listening pulses with the level, done draws a check, error falls and reforms.
       * Dots follow --dissolve-foreground, done --dissolve-success, error --dissolve-danger.
       */

      const DEFAULTS = { state: 'idle' , size: 64, dots: 180, interactive: false, haptics: true };

      const TAU = Math.PI * 2;
      const GA = Math.PI * (3 - Math.sqrt(5));
      const MORPH = 600;
      const STAGGER = 1.5;
      /** Error: how long the dots fall before they reform into the sphere. */
      const FALL = 900;
      const FLEE = 40;
      const RING_SPD = [0.0021, -0.0016, 0.0012], RING_TZ = [0, 1.05, -1.05];
      /** Checkmark, unit space, y down. */
      const CHECK = [[-0.52, 0.02], [-0.16, 0.38], [0.56, -0.36]];

      const CSS = `
      :where([data-dissolve="thinking-orb"]) { position: relative; display: block; flex: none; -webkit-tap-highlight-color: transparent; }
      :where(.dissolve-orb-canvas) { display: block; }
      `;

      const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      const unit = (c) => { const [r, g, b] = rgbOf(c); return [r / 255, g / 255, b / 255]; };

      function createThinkingOrb(host, initial = {}) {
        injectStyle('dissolve-thinking-orb', CSS);
        const props = propsOf(DEFAULTS, initial);
        const p = () => props.current;
        const sc = scope();

        host.dataset.dissolve = 'thinking-orb';
        host.setAttribute('role', 'img');
        const cv = el('canvas', 'dissolve-orb-canvas');
        host.append(cv);
        const ctx = cv.getContext('2d');

        let S = 0, N = 0, R = 0, DOT = 0;
        let r1 = new Float32Array(0), r2 = new Float32Array(0), fib = new Float32Array(0), check = new Float32Array(0);
        let cur = new Float32Array(0), from = new Float32Array(0), vel = new Float32Array(0), off = new Float32Array(0), offV = new Float32Array(0);
        const tg = new Float32Array(4);
        let colors = null;

        /** What is drawn: the state prop, except after an error, which reforms into the idle sphere. */
        let shape = 'idle';
        let t0 = -1e9, fallUntil = 0, level = 0, last = performance.now();
        const epoch = performance.now();
        const ok = value(sc, 0, () => {}), bad = value(sc, 0, () => {});
        let ptr = null;

        /** Sizes the canvas. */
        function layout() {
          S = p().size;
          R = S * 0.4;
          DOT = p().dotSize != null ? p().dotSize / 2 : Math.max(1.25, S * 0.0105);
          cv.width = Math.round(S * DPR);
          cv.height = Math.round(S * DPR);
          cv.style.width = cv.style.height = S + 'px';
          host.style.width = host.style.height = S + 'px';
        }

        /** Per dot randoms, the Fibonacci sphere and the check path, sampled by arc length. */
        function seed() {
          N = Math.max(1, Math.round(p().dots));
          r1 = new Float32Array(N); r2 = new Float32Array(N); fib = new Float32Array(N * 3); check = new Float32Array(N * 3);
          for (let i = 0; i < N; i++) {
            r1[i] = Math.random(); r2[i] = Math.random();
            const y = 1 - ((i + 0.5) / N) * 2, r = Math.sqrt(1 - y * y), th = i * GA;
            fib[i * 3] = Math.cos(th) * r; fib[i * 3 + 1] = y; fib[i * 3 + 2] = Math.sin(th) * r;
          }
          const segs = [];
          let tot = 0;
          for (let k = 0; k < 2; k++) {
            const a = CHECK[k], b = CHECK[k + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
            segs.push([a, b, l]);
            tot += l;
          }
          for (let i = 0; i < N; i++) {
            let s = ((i + 0.5) / N) * tot, k = 0;
            while (k < 1 && s > segs[k][2]) { s -= segs[k][2]; k++; }
            const [a, b, l] = segs[k], u = s / l, nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l, j = (r1[i] - 0.5) * 0.11;
            check[i * 3] = a[0] + (b[0] - a[0]) * u + nx * j;
            check[i * 3 + 1] = a[1] + (b[1] - a[1]) * u + ny * j;
            check[i * 3 + 2] = (r2[i] - 0.5) * 0.5;
          }
          cur = new Float32Array(N * 4); from = new Float32Array(N * 4);
          vel = new Float32Array(N * 2); off = new Float32Array(N * 2); offV = new Float32Array(N * 2);
          for (let i = 0; i < N; i++) { cur[i * 4] = fib[i * 3]; cur[i * 4 + 1] = fib[i * 3 + 1]; cur[i * 4 + 2] = fib[i * 3 + 2]; cur[i * 4 + 3] = 1; }
          from.set(cur);
        }

        function target(st, i, tm, o) {
          let x, y, z, a = 1;
          if (st === 'thinking') {
            const r = i % 3, ang = (((i / 3) | 0) / (N / 3)) * TAU + tm * RING_SPD[r];
            const x0 = Math.cos(ang) * 0.95, z0 = Math.sin(ang) * 0.95;
            const y1 = -z0 * Math.sin(0.45), z1 = z0 * Math.cos(0.45);
            const c2 = Math.cos(RING_TZ[r]), s2 = Math.sin(RING_TZ[r]);
            x = x0 * c2 - y1 * s2; y = x0 * s2 + y1 * c2; z = z1;
          } else if (st === 'searching') {
            const rd = 0.95 * Math.sqrt((i + 0.5) / N), th = i * GA;
            x = Math.cos(th) * rd; y = Math.sin(th) * rd;
            let d = ((tm / 1000) * TAU - th) % TAU;
            if (d < 0) d += TAU;
            a = 0.3 + 0.7 * Math.exp(-d * 1.4);
            z = a * 0.6 - 0.3;
          } else if (st === 'done') {
            x = check[i * 3]; y = check[i * 3 + 1]; z = check[i * 3 + 2];
          } else {
            // Idle and listening: the rotating sphere.
            x = fib[i * 3]; y = fib[i * 3 + 1]; z = fib[i * 3 + 2];
            let s = 0.98 + 0.02 * Math.sin((tm / 2400) * TAU);
            if (st === 'listening') s = (0.84 + level * 0.2) * (1 + 0.06 * level * Math.sin(y * 5 - tm * 0.012));
            x *= s; y *= s; z *= s;
          }
          if (st !== 'done' && st !== 'searching' && st !== 'thinking') {
            const ra = tm * 0.0004, c = Math.cos(ra), sn = Math.sin(ra);
            const xr = x * c + z * sn, zr = -x * sn + z * c;
            const cb = Math.cos(0.3), sb = Math.sin(0.3);
            x = xr; z = y * sb + zr * cb; y = y * cb - zr * sb;
          }
          o[0] = x; o[1] = y; o[2] = z; o[3] = a;
        }

        function go(next) {
          if (next === shape && next !== 'error') return;
          from.set(cur);
          shape = next;
          t0 = performance.now();
          ok.to(next === 'done' ? 1 : 0, 600, CALM);
          if (next === 'error') {
            bad.to(1, 150, CALM);
            for (let i = 0; i < N; i++) { vel[i * 2] = (r1[i] - 0.5) * 0.7; vel[i * 2 + 1] = -r2[i] * 0.6; }
            fallUntil = t0 + (reducedMotion() ? 0 : FALL);
          } else bad.to(0, 500, CALM);
        }

        function inputLevel(tm) {
          const l = p().level;
          if (l == null) return clamp(0.3 + 0.35 * Math.sin(tm * 0.0047) * Math.sin(tm * 0.0013 + 1) + 0.3 * Math.abs(Math.sin(tm * 0.011)));
          return clamp(typeof l === 'number' ? l : l.value);
        }

        function draw(now) {
          const dt = Math.min(0.05, (now - last) / 1000);
          last = now;
          const red = reducedMotion(), tm = red ? 0 : now - epoch;
          const dur = red ? 150 : MORPH, stg = red ? 0 : STAGGER;
          level += (inputLevel(tm) - level) * 0.15;
          if (shape === 'error' && fallUntil && now >= fallUntil) { fallUntil = 0; go('idle'); }
          if (!colors) {
            colors = {
              fg: unit(p().color ?? token(host, 'foreground', 'rgb(28 28 30)')),
              ok: unit(token(host, 'success', 'rgb(52 199 89)')),
              bad: unit(token(host, 'danger', 'rgb(255 59 48)')),
            };
          }
          const col = lerp3(lerp3(colors.fg, colors.ok, ok.v), colors.bad, bad.v);
          ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
          ctx.clearRect(0, 0, S, S);
          ctx.fillStyle = `rgb(${col.map((v) => Math.round(v * 255)).join(',')})`;
          const falling = shape === 'error' && fallUntil;
          const flee = ptr && !red && p().interactive ? ptr : null;
          for (let i = 0; i < N; i++) {
            const k4 = i * 4;
            if (falling) {
              vel[i * 2 + 1] += 4.2 * dt;
              cur[k4] += vel[i * 2] * dt;
              cur[k4 + 1] += vel[i * 2 + 1] * dt;
              if (cur[k4 + 1] > 1.05) { cur[k4 + 1] = 1.05; vel[i * 2 + 1] *= -0.28; vel[i * 2] *= 0.7; }
            } else {
              target(shape, i, tm, tg);
              const e = CALM(clamp((now - t0 - i * stg) / dur));
              for (let c = 0; c < 4; c++) cur[k4 + c] = from[k4 + c] + (tg[c] - from[k4 + c]) * e;
            }
            let px = S / 2 + cur[k4] * R, py = S / 2 + cur[k4 + 1] * R;
            // Flee the pointer within 40 px, crisp spring back.
            let gx = 0, gy = 0;
            if (flee) {
              const dx = px - flee.x, dy = py - flee.y, d = Math.hypot(dx, dy);
              if (d < FLEE && d > 0.01) { gx = (dx / d) * (FLEE - d) * 0.8; gy = (dy / d) * (FLEE - d) * 0.8; }
            }
            for (let c = 0; c < 2; c++) {
              const j = i * 2 + c, to = c ? gy : gx;
              offV[j] += (260 * (to - off[j]) - 22 * offV[j]) * dt;
              off[j] += offV[j] * dt;
            }
            px += off[i * 2]; py += off[i * 2 + 1];
            const d = clamp((cur[k4 + 2] + 1) / 2);
            ctx.globalAlpha = (0.38 + 0.62 * d) * cur[k4 + 3];
            ctx.beginPath();
            ctx.arc(px, py, DOT * (0.8 + 0.4 * d), 0, TAU);
            ctx.fill();
          }
          ctx.globalAlpha = 1;
        }

        const local = (e) => { const b = cv.getBoundingClientRect(), s = b.width / S || 1; return { x: (e.clientX - b.left) / s, y: (e.clientY - b.top) / s }; };
        const onMove = (e) => { ptr = local(e); };
        const onLeave = () => { ptr = null; };
        const onUp = (e) => { if (e.pointerType !== 'mouse') ptr = null; };
        host.addEventListener('pointermove', onMove);
        host.addEventListener('pointerdown', onMove);
        host.addEventListener('pointerleave', onLeave);
        host.addEventListener('pointerup', onUp);
        host.addEventListener('pointercancel', onLeave);

        function decorate() {
          host.setAttribute('aria-label', `Assistant ${p().state}`);
          host.style.touchAction = p().interactive ? 'pan-y' : '';
        }

        onThemeChange(sc, () => { colors = null; });
        layout();
        seed();
        decorate();
        shape = p().state;
        if (shape === 'done') ok.set(1);
        loop(sc, cv, draw);

        return {
          update(next) {
            const changed = props.update(next);
            if (!changed.size) return;
            if (changed.has('size') || changed.has('dotSize')) layout();
            if (changed.has('dots')) { seed(); t0 = -1e9; }
            if (changed.has('color')) colors = null;
            if (changed.has('state')) {
              const st = p().state;
              if (p().haptics && st === 'done') vibrate(10);
              if (p().haptics && st === 'error') vibrate([20, 60, 20]);
              go(st);
            }
            decorate();
          },
          destroy() {
            sc.dispose();
            host.removeEventListener('pointermove', onMove);
            host.removeEventListener('pointerdown', onMove);
            host.removeEventListener('pointerleave', onLeave);
            host.removeEventListener('pointerup', onUp);
            host.removeEventListener('pointercancel', onLeave);
            cv.remove();
            delete host.dataset.dissolve;
            host.removeAttribute('role');
            host.removeAttribute('aria-label');
            for (const k of ['width', 'height', 'touch-action']) host.style.removeProperty(k);
          },
        };
      }
      return { createThinkingOrb }
    }
    // </dissolve-thinking-orb>

    /** Composer status icon: dissolve's ThinkingOrb, small. */
    const ORB_SIZE = 18
    const ORB_DOTS = 36
    const ORB_DOT_SIZE = 1.9
    /** dissolve state per dockView `orb`; anything else is idle. */
    const ORB_STATES = new Set(['idle', 'thinking', 'searching', 'done', 'error'])
    let orbKit = null

    /**
     * The orb on a <span>. Created once per mount and destroyed in the effect
     * cleanup, which React runs on unmount: a session switch (the session slot
     * entry is keyed by session) and plugin dispose (the registration goes
     * away) both unmount it. Dots take the span's CSS `color`, re-read when
     * DSH flips its theme (`data-ds-dark-theme` on <body>, which dissolve's
     * own theme watcher does not see).
     */
    function OrbStatus({ state }) {
      const hostRef = useRef(null)
      const orbRef = useRef(null)
      const orbState = ORB_STATES.has(state) ? state : 'idle'

      useLayoutEffect(() => {
        const host = hostRef.current
        if (!host || typeof document === 'undefined' || typeof window === 'undefined') return undefined
        let orb
        try {
          orbKit ??= dissolveThinkingOrb()
          orb = orbKit.createThinkingOrb(host, {
            state: orbState,
            size: ORB_SIZE,
            dots: ORB_DOTS,
            dotSize: ORB_DOT_SIZE,
            haptics: false,
            color: getComputedStyle(host).color,
          })
        } catch {
          // No canvas (or no 2D context): show nothing rather than break the dock.
          return undefined
        }
        host.removeAttribute('role')
        orbRef.current = orb
        const recolor = () => orb.update({ color: getComputedStyle(host).color })
        const observer = new MutationObserver(recolor)
        const attributeFilter = ['class', 'style', 'data-theme', 'data-ds-dark-theme']
        observer.observe(document.documentElement, { attributes: true, attributeFilter })
        if (document.body) observer.observe(document.body, { attributes: true, attributeFilter })
        const media = window.matchMedia?.('(prefers-color-scheme: dark)')
        media?.addEventListener?.('change', recolor)
        return () => {
          observer.disconnect()
          media?.removeEventListener?.('change', recolor)
          orbRef.current = null
          orb.destroy()
        }
      }, [])

      useLayoutEffect(() => {
        const host = hostRef.current
        if (!orbRef.current || !host) return
        orbRef.current.update({ state: orbState, color: getComputedStyle(host).color })
        host.removeAttribute('role')
      }, [orbState])

      return h('span', {
        ref: hostRef,
        className: `mem0-orb is-${orbState}`,
        'data-orb-state': orbState,
        'aria-hidden': 'true',
      })
    }

    /** "LLM extraction failed: answer was not JSON"; other causes as is. */
    function failureCauseLabel(t, failure) {
      const label = t(`failureCause_${failure?.cause}`)
      if (failure?.cause !== 'extraction' || !failure.reason) return label
      const stats = extractStatsLabel(t, failure.extract ?? failure.extractStats)
      return `${label}: ${t(`extractReason_${failure.reason}`)}${stats ? ` (${stats})` : ''}`
    }

    /**
     * "finish_reason=length · output 2000/2000 tokens (1697 thinking)" for an
     * extraction call; '' without numbers. Pure, for tests.
     */
    function extractStatsLabel(t, stats) {
      if (!stats || typeof stats !== 'object') return ''
      const parts = []
      if (typeof stats.finishReason === 'string') parts.push(`finish_reason=${stats.finishReason}`)
      if (Number.isInteger(stats.completionTokens) || Number.isInteger(stats.maxTokens)) {
        let output = template(t('extractStatsOutput'), { completion: stats.completionTokens ?? '?', max: stats.maxTokens ?? '?' })
        if (Number.isInteger(stats.reasoningTokens)) output += ` (${template(t('extractStatsReasoning'), { reasoning: stats.reasoningTokens })})`
        parts.push(output)
      }
      if (typeof stats.reasoningEffort === 'string') parts.push(`reasoning_effort=${stats.reasoningEffort}`)
      return parts.join(' · ')
    }

    /** "Embedder (ollama @ 127.0.0.1:11434, embedding)" for a stored failure. */
    function failureComponentLabel(t, failure) {
      const component = failure?.component || 'unknown'
      const extra = []
      if (failure?.provider) extra.push(failure.endpoint ? `${failure.provider} @ ${failure.endpoint}` : failure.provider)
      if (failure?.step) extra.push(t(`failureStep_${failure.step}`))
      return `${t(`failureComponent_${component}`)}${extra.length ? ` (${extra.join(', ')})` : ''}`
    }

    /**
     * The failure's message for the dock and the failure list. A gateway's
     * "cut at its output budget" error (`detail`, its words): the localized
     * advice replaces Mem0's English message.
     */
    function failureMessage(t, failure) {
      if (failure?.cause === 'extraction' && failure.reason === 'truncated' && failure.detail) {
        return template(t('failureHintOutputLimit'), { n: failure.extract?.maxTokens ?? '?', detail: failure.detail })
      }
      return failure?.message || ''
    }

    /** One-line description of a stored failure: kind · component · cause · message. */
    function failureSummary(t, failure) {
      if (!failure) return ''
      const parts = [t(`failureKind_${failure.kind}`), failureComponentLabel(t, failure), failureCauseLabel(t, failure)]
      if (Number.isFinite(failure.stepElapsedMs) && failure.step) {
        parts.push(template(t('failureStepRunning'), { step: t(`failureStep_${failure.step}`), ms: failure.stepElapsedMs }))
      }
      if (Number.isInteger(failure.exitCode) || failure.signal) {
        parts.push(template(t('failureExit'), { how: exitHow(t, failure), uptime: formatDuration(failure.uptimeMs) }))
      }
      if (failure.retry === 'failed') parts.push(t('failureRetryFailed'))
      const message = failureMessage(t, failure)
      if (message) parts.push(message)
      const hint = unreachableHint(t, failure)
      if (hint) parts.push(hint)
      return parts.join(' · ')
    }

    /** Localized "Qdrant unreachable at host:port" hint for a refused connection. */
    function unreachableHint(t, failure) {
      if (failure?.cause !== 'connection' || !failure.endpoint) return ''
      const provider = String(failure.provider || '').toLowerCase()
      const name = provider === 'qdrant' ? 'Qdrant' : provider === 'ollama' ? 'Ollama' : t(`failureComponent_${failure.component || 'unknown'}`)
      return template(t('failureHintUnreachable'), { component: name, endpoint: failure.endpoint })
    }

    /**
     * What the composer status shows. Pure, for tests. Two failure states:
     * - `failed` (the page could not read /activity): "Status unavailable",
     *   with the read error; it says nothing about the memory backend;
     * - a capture/recall operation failed: "Memory failed", with the latest
     *   stored failure (kind, cause, message, time).
     * `details` (lines) is set only for the two failure states.
     */
    function dockView(t, input, now = Date.now()) {
      const view = dockViewState(t, input, now)
      return { ...view, orb: view.orb ?? DOCK_ORB[view.state] ?? 'idle' }
    }

    /**
     * Orb state per dock state: recall searches, capture thinks (set on the
     * view itself), success draws dissolve's done check, failures error.
     */
    const DOCK_ORB = { idle: 'idle', setup: 'idle', success: 'done', error: 'error' }

    function dockViewState(t, { data, failed = false, fetchError = '', failedAt = '' } = {}, now = Date.now()) {
      if (failed) {
        const details = [t('dockStatusUnavailableDetail')]
        if (fetchError) details.push(String(fetchError).slice(0, 200))
        if (failedAt) details.push(activityTime(failedAt))
        return { state: 'error', kind: 'status', label: t('dockStatusUnavailable'), details }
      }
      const capture = data?.activity?.capture ?? null
      const recall = data?.activity?.recall ?? null
      if (data && data.enabled === false) return { state: 'idle', kind: 'disabled', label: t('dockDisabled'), details: null }
      // Not configured yet (lib/setup-state.js): a neutral word, never "Memory failed".
      if (data?.unconfigured) return { state: 'setup', kind: 'unconfigured', label: t('dockUnconfigured'), details: null }
      if (capture?.status === 'saving') return { state: 'active', orb: 'thinking', kind: 'busy', label: t('dockCaptureSaving'), details: null }
      if (capture?.status === 'queued') return { state: 'active', orb: 'thinking', kind: 'busy', label: t('dockCaptureQueued'), details: null }
      if (capture?.status === 'extracting') return { state: 'active', orb: 'thinking', kind: 'busy', label: t('dockCaptureExtracting'), details: null }
      if (capture?.status === 'error' || recall?.status === 'error') {
        const latest = Array.isArray(data?.failures) ? data.failures[0] : null
        const details = [t('dockLatestFailure')]
        if (latest) {
          details.push(failureSummary(t, latest))
          details.push(activityTime(latest.at))
        } else {
          const error = capture?.status === 'error' ? capture : recall
          details.push(error?.error ? String(error.error) : t('dockNoFailureDetail'))
          if (error?.at) details.push(activityTime(error.at))
        }
        return { state: 'error', kind: 'memory', label: t('dockError'), details }
      }
      if (recall?.status === 'searching') return { state: 'active', orb: 'searching', kind: 'busy', label: t('dockRecallSearching'), details: null }
      // Paused by the breaker is not "skipped because short": say which.
      const paused = [capture, recall].find(
        (record) => record?.status === 'skipped' && record.reason === 'circuit-open' && Date.parse(record.circuitUntil) > now,
      )
      if (paused) return { state: 'error', kind: 'circuit', label: t('dockCircuitOpen'), details: activityDetails(t, paused, now) }
      const recent = (at) => {
        const value = Date.parse(at)
        return Number.isFinite(value) && now - value < 10 * 60 * 1000
      }
      const items = []
      if (capture?.status === 'saved' && recent(capture.at)) {
        // Wrote nothing: neutral, not the success colour.
        if (chipState(capture) === 'nothing_new') {
          items.push({ at: Date.parse(capture.at), state: 'idle', kind: 'idle', label: t('dockCaptureNothingNew') })
        } else {
          items.push({ at: Date.parse(capture.at), label: `${t('dockCaptureSaved')}${capture.count ? ` ${capture.count}` : ''}` })
        }
      }
      if (recall?.status === 'ok' && recent(recall.at)) {
        items.push({ at: Date.parse(recall.at), label: `${t('dockRecallOk')}${recall.count !== undefined ? ` ${recall.count}` : ''}` })
      }
      const latest = items.sort((left, right) => right.at - left.at)[0]
      if (latest) return { state: latest.state ?? 'success', kind: latest.kind ?? 'ok', label: latest.label, details: null }
      if (capture?.status === 'skipped') {
        const label = capture.reason === 'low-value' ? t('dockCaptureSkippedShort') : t('dockCaptureSkipped')
        return { state: 'idle', kind: 'idle', label, details: null }
      }
      return { state: 'idle', kind: 'idle', label: t('dockIdle'), details: null }
    }

    // ---- composer status: short state, 8 s notice, hover panel ------------
    // (footer-details-spec.md, shared with dsh-strata)

    const DOCK_DWELL_MS = 8000
    const DOCK_RECENT_MAX = 5

    /** One line of at most `max` characters. */
    function oneLine(value, max) {
      const text = String(value ?? '').replace(/\s+/g, ' ').trim()
      return text.length > max ? `${text.slice(0, max - 1)}…` : text
    }

    /** "14:31" for a notice time (local clock). */
    function clockTime(ms) {
      const date = new Date(ms)
      if (Number.isNaN(date.getTime())) return ''
      const pad = (n) => String(n).padStart(2, '0')
      return `${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    /** The stored failure for an error record: the newest one of its kind, else the newest. */
    function failureFor(data, kind) {
      const list = Array.isArray(data?.failures) ? data.failures : []
      return list.find((failure) => failure?.kind === kind) ?? list[0] ?? null
    }

    /**
     * The notices in the activity data, newest first: a finished recall, a
     * finished (or skipped) capture, a failed one, a breaker pause. An
     * in-progress state is not a notice. `key` is stable while the record
     * is the same, so the feed can tell new from seen. Pure.
     */
    function dockNotices(t, data, now = Date.now()) {
      const capture = data?.activity?.capture ?? null
      const recall = data?.activity?.recall ?? null
      const notices = []
      const at = (record) => {
        const value = Date.parse(record?.at)
        return Number.isFinite(value) ? value : now
      }
      if (recall?.status === 'ok') {
        const count = recall.count
        const ms = Number.isFinite(recall.latencyMs) ? recall.latencyMs : recall.timings?.totalMs
        const lines = []
        if (recall.query) lines.push(template(t('dockPopQuery'), { query: oneLine(recall.query, 60) }))
        if (count !== undefined) lines.push(template(t('dockPopReturned'), { count }))
        for (const item of (Array.isArray(recall.preview) ? recall.preview : []).slice(0, 3)) lines.push(`· ${oneLine(item?.memory, 80)}`)
        const timing = recallTimingLine(t, recall.timings)
        if (timing) lines.push(timing)
        notices.push({
          key: `recall:${recall.at ?? ''}`,
          kind: 'recall',
          at: at(recall),
          tone: 'ok',
          short: count !== undefined ? template(t('dockShortRecalled'), { count }) : t('dockShortRecalledPlain'),
          full: `${count !== undefined ? template(t('dockFullRecalled'), { count }) : t('dockRecallOk')}${Number.isFinite(ms) ? ` · ${ms} ms` : ''}`,
          lines,
        })
      }
      if (capture?.status === 'saved') {
        const nothing = chipState(capture) === 'nothing_new'
        const written = captureWritten(capture)
        const n = written ?? capture.count
        let full
        if (nothing) full = t('dockCaptureNothingNew')
        else if (Number.isInteger(capture.add) && capture.add > 0) {
          full = template(t('dockFullSaved'), { count: capture.add })
          if (capture.update > 0) full += ` · ${template(t('dockFullSavedUpdated'), { update: capture.update })}`
        } else if (written > 0) full = template(t('dockFullUpdated'), { count: written })
        else full = Number.isInteger(n) && n > 0 ? template(t('dockFullSavedCount'), { count: n }) : t('dockCaptureSaved')
        const lines = activityDetails(t, capture, now)
        for (const item of captureView(capture).items.slice(0, 3)) {
          lines.push(`${item.event ? `${t(`captureTag_${item.event}`)} · ` : '· '}${oneLine(item.memory, 80)}`)
        }
        notices.push({
          key: `capture:${capture.at ?? ''}`,
          kind: nothing ? 'nothing' : 'capture',
          at: at(capture),
          tone: nothing ? 'idle' : 'ok',
          short: nothing ? t('dockShortNothingNew') : Number.isInteger(n) && n > 0 ? template(t('dockShortSaved'), { count: n }) : t('dockShortSavedPlain'),
          full,
          lines,
        })
      }
      const paused = [capture, recall].find(
        (record) => record?.status === 'skipped' && record.reason === 'circuit-open' && Date.parse(record.circuitUntil) > now,
      )
      if (paused) {
        const left = Date.parse(paused.circuitUntil) - now
        notices.push({
          key: `paused:${paused.circuitUntil}`,
          kind: 'paused',
          at: at(paused),
          tone: 'error',
          short: t('dockShortPaused'),
          full: template(t('dockFullPaused'), { left: template(t('circuitRemaining'), { time: formatDuration(left) }) }),
          lines: activityDetails(t, paused, now),
        })
      } else if (capture?.status === 'skipped') {
        notices.push({
          key: `skipped:${capture.at ?? ''}:${capture.reason ?? ''}`,
          kind: 'skipped',
          at: at(capture),
          tone: 'idle',
          short: t('dockShortSkipped'),
          full: capture.reason === 'low-value' ? t('dockCaptureSkippedShort') : t('dockCaptureSkipped'),
          lines: activityDetails(t, capture, now),
        })
      }
      for (const [kind, record] of [['capture', capture], ['recall', recall]]) {
        if (record?.status !== 'error') continue
        const failure = failureFor(data, kind)
        const reason = failure ? t(`failureCause_${failure.cause || 'other'}`) : oneLine(record.error, 60) || t('dockNoFailureDetail')
        const lines = []
        if (failure) {
          lines.push(`${failureCauseLabel(t, failure)} · ${failureComponentLabel(t, failure)}`)
          const message = failureMessage(t, failure)
          if (message) lines.push(message)
          const hint = unreachableHint(t, failure)
          if (hint) lines.push(hint)
        } else if (record.error) lines.push(String(record.error).slice(0, 400))
        lines.push(t('dockFailNext'))
        notices.push({ key: `error:${kind}:${record.at ?? ''}`, kind: 'error', at: at(record), tone: 'error', short: t('dockShortFailed'), full: template(t('dockFullFailed'), { reason }), lines })
      }
      return notices.sort((left, right) => right.at - left.at)
    }

    /**
     * The activity with a failed record dropped once the other kind has
     * succeeded since: a failure stays red until the next recall or save
     * succeeds, not until the same kind runs again. Pure.
     */
    function withoutStaleError(data) {
      const capture = data?.activity?.capture ?? null
      const recall = data?.activity?.recall ?? null
      const succeeded = (record) => record?.status === 'ok' || record?.status === 'saved'
      const newer = (left, right) => Date.parse(left?.at) > Date.parse(right?.at)
      let activity = data?.activity
      if (capture?.status === 'error' && succeeded(recall) && newer(recall, capture)) activity = { ...activity, capture: null }
      if (recall?.status === 'error' && succeeded(capture) && newer(capture, recall)) activity = { ...activity, recall: null }
      return activity === data?.activity ? data : { ...data, activity }
    }

    const DOCK_BUSY_SHORT = { dockCaptureSaving: 'dockShortSaving', dockCaptureQueued: 'dockShortQueued', dockCaptureExtracting: 'dockShortExtracting', dockRecallSearching: 'dockShortRecalling' }

    /**
     * The status chip, before the notice timing: `short` (at most 12
     * characters, no product name), `full` (the whole sentence, always the
     * accessible name), `sticky` (a failure or pause: never collapsed).
     * Pure, for tests.
     */
    function dockChip(t, input = {}, now = Date.now()) {
      const data = withoutStaleError(input.data)
      const view = dockView(t, { ...input, data }, now)
      const notices = dockNotices(t, data, now)
      const of = (...kinds) => notices.find((notice) => kinds.includes(notice.kind))
      let short = view.label
      let full = view.label
      let notice = null
      if (view.kind === 'memory') notice = of('error')
      else if (view.kind === 'circuit') notice = of('paused')
      else if (view.kind === 'ok' || (view.kind === 'idle' && view.label !== t('dockIdle'))) notice = of('recall', 'capture', 'nothing', 'skipped')
      else if (view.kind === 'disabled') short = t('dockShortDisabled')
      else if (view.kind === 'unconfigured') short = t('dockShortUnconfigured')
      else if (view.kind === 'idle' && view.label === t('dockIdle')) short = t('dockShortIdle')
      else if (view.kind === 'busy') {
        const key = Object.keys(DOCK_BUSY_SHORT).find((name) => t(name) === view.label)
        if (key) short = t(DOCK_BUSY_SHORT[key])
      }
      if (notice) {
        short = notice.short
        full = notice.full
      }
      return { ...view, short, full, sticky: view.state === 'error', notice, notices }
    }

    /**
     * The notices of one composer: the last five (newest first, memory
     * only), and the one on show for 8 s. Timers are injected so tests can
     * use a fake clock. The first observation only fills the list: what
     * happened before the page loaded is not shown as new.
     */
    function createDockFeed({ setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id), now = () => Date.now(), dwellMs = DOCK_DWELL_MS, limit = DOCK_RECENT_MAX } = {}) {
      const seen = new Set()
      const listeners = new Set()
      let recent = []
      let dwell = null
      let timer = null
      let left = 0
      let startedAt = 0
      let hovered = false
      let primed = false
      let announce = ''
      const emit = () => listeners.forEach((fn) => fn())
      const stop = () => {
        if (timer !== null) clearTimer(timer)
        timer = null
      }
      const start = (ms) => {
        stop()
        left = ms
        startedAt = now()
        timer = setTimer(() => {
          timer = null
          dwell = null
          emit()
        }, ms)
      }
      return {
        observe(notices) {
          const fresh = (Array.isArray(notices) ? notices : []).filter((notice) => notice?.key && !seen.has(notice.key))
          for (const notice of fresh) seen.add(notice.key)
          if (fresh.length === 0) return null
          const ordered = [...fresh].sort((left, right) => left.at - right.at)
          for (const notice of ordered) recent = [notice, ...recent.filter((item) => item.key !== notice.key)]
          // Newest first by the record's time (stable for equal times).
          recent = recent.map((item, index) => [item, index]).sort((a, b) => (b[0].at - a[0].at) || (a[1] - b[1])).map(([item]) => item).slice(0, limit)
          if (!primed) {
            primed = true
            emit()
            return null
          }
          const newest = ordered[ordered.length - 1]
          // A newer notice replaces the one on show and restarts the 8 s.
          dwell = newest
          announce = newest.full
          left = dwellMs
          if (hovered) stop()
          else start(dwellMs)
          emit()
          return newest
        },
        /** Hover or keyboard focus pauses the countdown; leaving resumes it. */
        hover(on) {
          if (on === hovered) return
          hovered = on
          if (!dwell) return
          if (on) {
            if (timer !== null) left = Math.max(0, left - (now() - startedAt))
            stop()
          } else start(left > 0 ? left : dwellMs)
        },
        prime() {
          primed = true
        },
        snapshot: () => ({ recent, dwell, hovered, announce }),
        subscribe(fn) {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
        dispose() {
          stop()
          listeners.clear()
        },
      }
    }

    /**
     * What the chip shows. `details` on: always the whole sentence. Off: a
     * failure or pause keeps its whole sentence (never collapsed); a notice
     * on show for 8 s shows its sentence; else the short state. The
     * accessible name is always the whole sentence. Pure.
     */
    function dockDisplay(chip, { dwell = null, details = false } = {}) {
      let text
      let mode
      if (details) [text, mode] = [chip.full, 'details']
      else if (chip.sticky) [text, mode] = [chip.full, 'sticky']
      else if (dwell && chip.state !== 'active') [text, mode] = [dwell.full, 'dwell']
      else [text, mode] = [chip.short, 'short']
      const aria = mode === 'dwell' ? dwell.full : chip.full
      return { text, mode, aria, tone: mode === 'dwell' ? dwell.tone : chip.state === 'error' ? 'error' : chip.state === 'success' ? 'ok' : chip.state === 'setup' ? 'setup' : 'idle' }
    }

    // Per conversation, in memory only: a remount keeps the last five.
    const dockFeeds = new Map()
    function dockFeedFor(sessionId) {
      const key = String(sessionId ?? '')
      if (!dockFeeds.has(key)) dockFeeds.set(key, createDockFeed())
      return dockFeeds.get(key)
    }

    /** `dockDetails` as the config form holds it (false while not loaded). */
    function formDockDetails(form) {
      try {
        const snapshot = form?.getSnapshot?.()
        return snapshot?.status === 'ready' && snapshot.value?.dockDetails === true
      } catch {
        return false
      }
    }

    /**
     * The composer chip: where this conversation's new memories go. Null when
     * the backend has no partitions (REST backends keep everything global).
     * `partitions` is the switch as the config form holds it (it changes at
     * once on a click), else as the server last reported it. The server
     * names the session's project whatever the switch says, so a click
     * shows the project at once.
     */
    function scopeChipView(t, scope, partitions) {
      if (!scope || scope.available === false) return null
      const on = typeof partitions === 'boolean' ? partitions : scope.partitions !== false
      const projectName = scope.project?.name ? String(scope.project.name).replace(/\s+/g, ' ').trim().slice(0, 40) : ''
      const name = on ? projectName : ''
      const global = (hint, kind) => ({ on, label: t('scopeChipGlobal'), ariaLabel: template(t('scopeChipAria'), { where: t('scopeChipAriaGlobal') }), hint, kind })
      const mode = scope.mode === 'session' || scope.mode === 'global' ? scope.mode : 'project'
      // Chosen for this session (the chip's menu), whatever the switch says.
      if (mode === 'session') {
        const label = t('scopeChipSession')
        return { on, mode, kind: 'session', label, long: label, hint: t('scopeChipSessionHint'), ariaLabel: template(t('scopeChipAria'), { where: t('scopeChipAriaSession') }), lines: [t('scopePopSession'), template(t('scopePopBasis'), { basis: t('scopeBasis_chosen') })] }
      }
      if (mode === 'global') {
        const chosen = global(t('scopeChipGlobalHint'), 'global')
        return { ...chosen, mode, long: chosen.label, lines: [t('scopePopGlobal'), template(t('scopePopBasis'), { basis: t('scopeBasis_chosen') }), template(t('scopePopPartition'), { id: 'global' })] }
      }
      let view
      if (!on) view = global(t('scopeChipOffHint'), 'global')
      // Switched on before DSH reported the session: named at its next turn;
      // its new memories go to global until then.
      else if (!name && scope.pending) view = global(t('scopeChipPendingHint'), 'pending')
      else if (!name) view = global(t('scopeChipOnNoProjectHint'), 'global')
      else view = { on, label: t('scopeChipProject'), ariaLabel: template(t('scopeChipAria'), { where: template(t('scopeChipAriaProject'), { name }) }), hint: t('scopeChipOnHint'), kind: 'project' }
      // "Project pocket-ledger" when the status bar shows details.
      const long = name ? template(t('scopeChipLong'), { name }) : view.label
      return { ...view, mode, long, lines: scopeDetailLines(t, scope, { on, name, projectName, kind: view.kind }) }
    }

    const SCOPE_BASIS_KEYS = { 'git-origin': 'scopeBasis_gitOrigin', 'git-root': 'scopeBasis_gitRoot', folder: 'scopeBasis_folder', 'default-workspace': 'scopeBasis_defaultWorkspace', home: 'scopeBasis_home', none: 'scopeBasis_none' }

    /**
     * The chip's hover lines under "Mem0 memory partition": where new
     * memories go, how the project was decided (git origin, git root, folder,
     * DSH default workspace, home folder), the paths (the server shows the
     * home folder as ~) and the partition id.
     */
    function scopeDetailLines(t, scope, { on, name, projectName, kind }) {
      const detail = scope?.detail && typeof scope.detail === 'object' ? scope.detail : {}
      const text = (value) => String(value ?? '').slice(0, 400)
      const lines = [name ? template(t('scopePopProject'), { name }) : t('scopePopGlobal')]
      let basis
      if (!on) basis = t('scopeBasis_off')
      else if (kind === 'pending') basis = t('scopeBasis_pending')
      else basis = t(SCOPE_BASIS_KEYS[detail.basis] ?? 'scopeBasis_none')
      lines.push(template(t('scopePopBasis'), { basis }))
      if (!on && projectName) lines.push(template(t('scopePopWhenOn'), { name: projectName }))
      if (detail.gitError) lines.push(template(t('scopePopGitError'), { error: text(detail.gitError) }))
      if (detail.worktree) lines.push(t('scopePopWorktree'))
      if (detail.path) lines.push(template(t('scopePopPath'), { path: text(detail.path) }))
      if (detail.worktree && detail.checkout) lines.push(template(t('scopePopCheckout'), { path: text(detail.checkout) }))
      const shown = [detail.path, detail.checkout].filter(Boolean)
      if (detail.cwd && !shown.includes(detail.cwd)) lines.push(template(t('scopePopCwd'), { path: text(detail.cwd) }))
      const partition = name && scope.project?.id ? `project:${scope.project.id}` : 'global'
      lines.push(template(t('scopePopPartition'), { id: partition }))
      return lines
    }

    /** The "partition by project" switch as the config form holds it (undefined: not loaded). */
    function formPartitions(form) {
      try {
        const snapshot = form?.getSnapshot?.()
        if (snapshot?.status !== 'ready') return undefined
        return snapshot.value?.projectPartitions !== false
      } catch {
        return undefined
      }
    }

    let scopeTipCounter = 0

    /**
     * The chip's menu: where this session's new memories go. `checked` is
     * where they go now; a disabled item says why. Pure.
     */
    function scopeMenuItems(t, scope, view) {
      const name = scope?.project?.name ? String(scope.project.name).replace(/\s+/g, ' ').trim().slice(0, 40) : ''
      const current = view.kind === 'pending' ? 'project' : view.kind
      const why = !view.on ? t('scopeMenuProjectOff') : name ? '' : scope?.pending ? t('scopeMenuProjectPending') : t('scopeMenuProjectNone')
      const item = (mode, label, desc, disabled = false) => ({ mode, label, desc, disabled, checked: current === mode })
      return [
        item('project', name ? template(t('scopeChipLong'), { name }) : t('scopeChipProject'), why || t('scopeMenuProjectDesc'), Boolean(why) && !(view.on && scope?.pending)),
        item('global', t('scopeChipGlobal'), t('scopeMenuGlobalDesc')),
        item('session', t('scopeMenuSession'), scope?.sessionOnly === false ? t('scopeMenuSessionLocal') : t('scopeMenuSessionDesc'), scope?.sessionOnly === false),
        item('other', t('scopeMenuOther'), t('scopeMenuOtherDesc'), true),
      ]
    }

    /** A box above the chip, fixed from its rect (host containers clip overflow). */
    function ScopeBox({ at, boxRef, children, ...props }) {
      const own = useRef(null)
      const ref = boxRef ?? own
      // A transformed host ancestor moves `position: fixed`; shift it back.
      useLayoutEffect(() => {
        const element = ref.current
        if (!element) return
        const rect = element.getBoundingClientRect()
        const dx = rect.left - at.left
        const dy = rect.bottom - (window.innerHeight - at.bottom)
        if (Math.abs(dx) > 1) element.style.left = `${at.left - dx}px`
        if (Math.abs(dy) > 1) element.style.bottom = `${at.bottom + dy}px`
      }, [at])
      return h('div', { ...props, ref, style: { left: `${at.left}px`, bottom: `${at.bottom}px`, [at.fit ? 'maxWidth' : 'width']: `${at.width}px` } }, children)
    }

    function scopeBoxAt(element, wanted, fit = false) {
      const rect = element.getBoundingClientRect()
      const width = Math.min(wanted, window.innerWidth - 16)
      return {
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        bottom: Math.max(8, window.innerHeight - rect.top + 6),
        width,
        fit,
      }
    }

    /** "Move them too?" after a switch to this session only (or back to the project). */
    function ScopeAsk({ t, ask, on }) {
      const back = ask.to === 'project'
      if (ask.phase === 'waiting') return h('p', { role: 'status' }, t('scopeAskWaiting'))
      if (ask.phase === 'error' || ask.phase === 'partial') {
        return h(
          React.Fragment,
          null,
          h('p', { role: 'alert' }, ask.phase === 'error' ? template(t('scopeAskFailed'), { error: ask.error }) : template(t('scopeAskPartial'), ask)),
          h('div', { className: 'mem0-modal-actions' }, h('button', { type: 'button', className: 'mem0-secondary', onClick: on.close }, t('scopeAskClose'))),
        )
      }
      const certain = ask.items.filter((item) => item.certain).length
      const count = ask.items.filter((item) => ask.picked[item.id]).length
      const name = ask.name || t('scopeAskProject')
      const title = back
        ? template(t(certain === 1 ? 'scopeAskBackOne' : 'scopeAskBack'), { count: certain })
        : certain === 0
          ? t('scopeAskMaybe')
          : template(t(certain === 1 ? 'scopeAskMoveOne' : 'scopeAskMove'), { count: certain })
      const moving = ask.phase === 'moving'
      return h(
        React.Fragment,
        null,
        h('h4', null, title),
        h(
          'ul',
          null,
          ask.items.map((item) =>
            h(
              'li',
              { key: item.id },
              back
                ? h('span', { className: 'mem0-scope-ask-text', title: item.memory }, `· ${item.memory}`)
                : h(
                    'label',
                    null,
                    h('input', { type: 'checkbox', checked: Boolean(ask.picked[item.id]), disabled: moving, onChange: () => on.toggle(item.id) }),
                    h('span', { className: 'mem0-scope-ask-text', title: item.memory }, item.memory),
                    item.certain ? null : h('span', { className: 'mem0-scope-ask-maybe' }, t('scopeAskMaybeTag')),
                  ),
            ),
          ),
        ),
        h('p', null, template(t(back ? 'scopeAskBackBody' : 'scopeAskMoveBody'), { name, count })),
        h(
          'div',
          { className: 'mem0-modal-actions' },
          h('button', { type: 'button', className: 'mem0-secondary', disabled: moving, onClick: on.close }, t(back ? 'scopeAskKeep' : 'scopeAskLeave')),
          h('button', { type: 'button', className: 'mem0-primary', autoFocus: true, disabled: moving || count === 0, onClick: on.move }, t(moving ? 'scopeAskMoving' : back ? 'scopeAskBackYes' : 'scopeAskMoveYes')),
        ),
      )
    }

    const SCOPE_MOVE_CHUNK = 200

    /**
     * The scope chip: "Project", "Global" or "This session" for where this
     * session's new memories go; hover or focus shows how that was decided;
     * a click opens the menu. DSH's `conversation.composer.dock` slot takes
     * plain React entries (no chip, tooltip or details props), so the panels
     * are the plugin's own, fixed-positioned like the dock's.
     */
    function ScopeChip({ ctx, t, scope, details = false, sessionId }) {
      const form = useMemo(() => {
        try {
          return ctx.configForms?.get?.(ENTRY_ID) ?? null
        } catch {
          return null
        }
      }, [ctx])
      const [partitions, setPartitions] = useState(() => formPartitions(form))
      const [busy, setBusy] = useState(false)
      const [failed, setFailed] = useState('')
      // The choice just made, until the server's next report says the same.
      const [chosen, setChosen] = useState(null)
      const [tip, setTip] = useState(null)
      const [menu, setMenu] = useState(null)
      const [ask, setAsk] = useState(null)
      const buttonRef = useRef(null)
      const boxRef = useRef(null)
      // The question on show; an older one's answers are dropped.
      const turn = useRef(0)
      const tipId = useMemo(() => `mem0-scope-tip-${++scopeTipCounter}`, [])
      useEffect(() => {
        if (chosen && scope?.mode === chosen) setChosen(null)
      }, [chosen, scope?.mode])
      useEffect(() => () => { turn.current += 1 }, [])
      const closeAsk = () => {
        turn.current += 1
        setAsk(null)
      }
      const moving = ask?.phase === 'moving'
      useEffect(() => {
        if (!tip && !menu && !ask) return undefined
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          setTip(null)
          if (menu) buttonRef.current?.focus?.()
          setMenu(null)
          if (!moving) closeAsk()
        }
        const outside = (event) => {
          if (!boxRef.current?.contains?.(event.target) && !buttonRef.current?.contains?.(event.target)) setMenu(null)
        }
        document.addEventListener('keydown', onKey)
        if (menu) document.addEventListener('mousedown', outside)
        return () => {
          document.removeEventListener('keydown', onKey)
          document.removeEventListener('mousedown', outside)
        }
      }, [tip, menu, ask, moving])
      useEffect(() => {
        if (menu) (boxRef.current?.querySelector?.('[aria-checked=true]') ?? boxRef.current?.querySelector?.('[role=menuitemradio]'))?.focus?.()
      }, [menu])
      useEffect(() => {
        if (!form?.subscribe) return undefined
        setPartitions(formPartitions(form))
        return form.subscribe(() => setPartitions(formPartitions(form)))
      }, [form])
      const shown = chosen && scope ? { ...scope, mode: chosen } : scope
      const view = scopeChipView(t, shown, partitions)
      if (!view) return null

      const post = (path, body) => fetchJson(path, { method: 'POST', retry: false, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const anchor = () => scopeBoxAt(buttonRef.current, 372)

      /** Ask about what this session wrote, once its saves under way are done. */
      const offer = async (to) => {
        const mine = ++turn.current
        const base = { to, at: anchor(), name: shown?.project?.name ? String(shown.project.name).slice(0, 40) : '' }
        const waiting = setTimeout(() => {
          if (turn.current === mine) setAsk({ ...base, phase: 'waiting' })
        }, 500)
        try {
          let out
          do out = await post(SESSION_SCOPE_PATH, { action: 'offer', sessionId, to })
          while (out?.ok && !out.settled && turn.current === mine)
          if (turn.current !== mine) return
          if (!out?.ok) throw new Error(out?.error ?? '')
          const items = Array.isArray(out.items) ? out.items : []
          const picked = {}
          for (const item of items) if (item.certain) picked[item.id] = true
          setAsk(items.length > 0 ? { ...base, phase: 'ask', items, picked } : null)
        } catch (error) {
          if (turn.current === mine) setAsk({ ...base, phase: 'error', error: error.message })
        } finally {
          clearTimeout(waiting)
        }
      }

      const choose = async (mode) => {
        setMenu(null)
        if (busy || mode === view.kind) return
        const from = view.kind
        closeAsk()
        setFailed('')
        setBusy(true)
        try {
          const out = await post(SESSION_SCOPE_PATH, { action: 'set', sessionId, mode })
          if (!out?.ok) throw new Error(out?.error ?? '')
          setChosen(mode)
          if (mode === 'session') void offer('session')
          else if (mode === 'project' && from === 'session') void offer('project')
        } catch (error) {
          setFailed(`${t('scopeChipSaveFailed')} ${error.message}`)
          setTip(scopeBoxAt(buttonRef.current, 360, true))
        } finally {
          setBusy(false)
        }
      }

      const move = async () => {
        const mine = turn.current
        const ids = ask.items.filter((item) => ask.picked[item.id]).map((item) => item.id)
        setAsk({ ...ask, phase: 'moving' })
        try {
          let moved = 0
          for (let start = 0; start < ids.length; start += SCOPE_MOVE_CHUNK) {
            const out = await post(MEMORIES_PATH, { action: 'move-many', ids: ids.slice(start, start + SCOPE_MOVE_CHUNK), scope: ask.to, sessionId })
            if (!out?.ok) throw new Error(out?.error ?? '')
            moved += out.moved.length
          }
          if (turn.current !== mine) return
          if (moved === ids.length) closeAsk()
          else setAsk({ ...ask, phase: 'partial', moved, rest: ids.length - moved })
        } catch (error) {
          if (turn.current === mine) setAsk({ ...ask, phase: 'error', error: error.message })
        }
      }

      const show = () => {
        if (!menu && !ask) setTip(scopeBoxAt(buttonRef.current, 360, true))
      }
      const hide = () => setTip(null)
      const openMenu = () => {
        if (!sessionId || moving) return
        setTip(null)
        setFailed('')
        closeAsk()
        setMenu(menu ? null : scopeBoxAt(buttonRef.current, 332))
      }
      const onMenuKey = (event) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
        if (event.key === 'Tab') setMenu(null)
        if (!step) return
        event.preventDefault()
        const nodes = [...(boxRef.current?.querySelectorAll?.('[role=menuitemradio]') ?? [])]
        const at = nodes.indexOf(document.activeElement)
        nodes[(at + step + nodes.length) % nodes.length]?.focus()
      }
      return h(
        React.Fragment,
        null,
        h(
          'button',
          {
            type: 'button',
            className: 'mem0-scope',
            ref: buttonRef,
            'data-scope-kind': view.kind,
            'aria-haspopup': 'menu',
            'aria-expanded': Boolean(menu),
            // The chip says one word; its accessible name is whole.
            'aria-label': view.ariaLabel,
            'aria-describedby': tip ? tipId : undefined,
            disabled: busy,
            onMouseEnter: show,
            onMouseLeave: hide,
            onFocus: show,
            onBlur: hide,
            onClick: openMenu,
          },
          details ? view.long : view.label,
        ),
        tip && !menu && !ask
          ? h(
              ScopeBox,
              { at: tip, className: 'mem0-dock-pop mem0-scope-pop', role: 'tooltip', id: tipId },
              h('div', { className: 'mem0-scope-pop-title' }, t('scopePopTitle')),
              view.lines.map((line, index) => h('div', { className: 'mem0-dock-pop-line', key: index }, line)),
              h('div', { className: 'mem0-scope-pop-hint' }, view.hint),
              failed ? h('div', { className: 'mem0-scope-pop-failed' }, failed) : null,
            )
          : null,
        menu
          ? h(
              ScopeBox,
              { at: menu, boxRef, className: 'mem0-scope-menu', role: 'menu', 'aria-label': t('scopeMenuTitle'), onKeyDown: onMenuKey },
              h('div', { className: 'mem0-scope-menu-head' }, t('scopeMenuTitle')),
              scopeMenuItems(t, shown, view).map((item) =>
                h(
                  'button',
                  {
                    key: item.mode,
                    type: 'button',
                    className: 'mem0-scope-item',
                    role: 'menuitemradio',
                    'aria-checked': item.checked,
                    'aria-disabled': item.disabled || undefined,
                    'data-scope-mode': item.mode,
                    onClick: () => {
                      if (!item.disabled) void choose(item.mode)
                    },
                  },
                  h('span', { className: 'mem0-scope-item-check', 'aria-hidden': true }, item.checked ? '✓' : ''),
                  h('span', null, h('b', null, item.label), item.desc),
                ),
              ),
              h('div', { className: 'mem0-scope-menu-foot' }, t('scopeMenuFoot')),
            )
          : null,
        ask
          ? h(
              ScopeBox,
              { at: ask.at, className: 'mem0-scope-menu mem0-scope-ask', role: 'dialog', 'aria-label': t('scopePopTitle') },
              h(ScopeAsk, {
                t,
                ask,
                on: {
                  close: closeAsk,
                  move: () => void move(),
                  toggle: (id) => setAsk((current) => (current ? { ...current, picked: { ...current.picked, [id]: !current.picked[id] } } : current)),
                },
              }),
            )
          : null,
      )
    }

    function MemoryDockStatus({ ctx, t, sessionId }) {
      const [data, setData] = useState(null)
      const [readFailure, setReadFailure] = useState(null)
      // Panel position (fixed, from the button's rect): the composer dock
      // sits inside host containers with overflow hidden/auto, which clip
      // anything positioned relative to it. `pinned`: opened by a click.
      const [open, setOpen] = useState(null)
      const [expanded, setExpanded] = useState(null)
      const [, setTick] = useState(0)
      const rootRef = useRef(null)
      const popRef = useRef(null)
      const closeTimer = useRef(null)
      const feed = useMemo(() => dockFeedFor(sessionId), [sessionId])
      const popId = useMemo(() => `mem0-dock-pop-${++scopeTipCounter}`, [])
      const form = useMemo(() => {
        try {
          return ctx.configForms?.get?.(ENTRY_ID) ?? null
        } catch {
          return null
        }
      }, [ctx])
      const [formDetails, setFormDetails] = useState(() => formDockDetails(form))
      useEffect(() => {
        if (!form?.subscribe) return undefined
        setFormDetails(formDockDetails(form))
        return form.subscribe(() => setFormDetails(formDockDetails(form)))
      }, [form])
      useEffect(() => feed.subscribe(() => setTick((n) => n + 1)), [feed])

      // A transformed host ancestor turns `position: fixed` into a box
      // relative to that ancestor; measure once and shift by the difference.
      useLayoutEffect(() => {
        const element = popRef.current
        if (!open || !element) return
        const rect = element.getBoundingClientRect()
        const dx = rect.left - open.left
        const dy = rect.bottom - (window.innerHeight - open.bottom)
        if (Math.abs(dx) > 1) element.style.left = `${open.left - dx}px`
        if (Math.abs(dy) > 1) element.style.bottom = `${open.bottom + dy}px`
      }, [open])

      useEffect(() => {
        let live = true
        const load = async () => {
          try {
            const session = sessionId ? `&session=${encodeURIComponent(String(sessionId))}` : ''
            const next = await fetchJson(`${ACTIVITY_PATH}?lang=${pageLanguage(ctx)}&translate=0${session}`)
            if (live) {
              setData(next)
              setReadFailure(null)
            }
          } catch (error) {
            if (live) {
              setReadFailure((previous) => ({
                message: error instanceof Error ? error.message : String(error),
                // Keep the time of the first failed read in a row.
                at: previous?.at ?? new Date().toISOString(),
              }))
            }
          }
        }
        void load()
        const timer = setInterval(() => void load(), 2000)
        return () => {
          live = false
          clearInterval(timer)
        }
      }, [sessionId])

      const chip = dockChip(t, {
        data,
        failed: Boolean(readFailure),
        fetchError: readFailure?.message,
        failedAt: readFailure?.at,
      })
      // The server's value (MEM0_DOCK_DETAILS) wins when it reports one.
      const details = typeof data?.dockDetails === 'boolean' ? data.dockDetails : formDetails
      useEffect(() => {
        if (data) feed.observe(chip.notices)
      }, [data, feed])
      const snap = feed.snapshot()
      const display = dockDisplay(chip, { dwell: snap.dwell, details })

      const place = (element) => {
        const rect = element.getBoundingClientRect()
        const width = Math.min(360, window.innerWidth - 16)
        return {
          left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
          bottom: Math.max(8, window.innerHeight - rect.top + 6),
          width,
        }
      }
      const cancelClose = () => {
        if (closeTimer.current) clearTimeout(closeTimer.current)
        closeTimer.current = null
      }
      const enter = (event) => {
        cancelClose()
        feed.hover(true)
        if (!open) setOpen({ ...place(event.currentTarget), pinned: false })
      }
      // A short delay lets the pointer move from the chip into the panel.
      const leave = () => {
        cancelClose()
        closeTimer.current = setTimeout(() => {
          closeTimer.current = null
          feed.hover(false)
          setOpen((current) => (current?.pinned ? current : null))
        }, 200)
      }
      const close = () => {
        cancelClose()
        feed.hover(false)
        setOpen(null)
      }
      const toggle = (event) => {
        if (open?.pinned) return close()
        feed.hover(true)
        setOpen({ ...place(event.currentTarget), pinned: true })
      }

      useEffect(() => {
        if (!open) return undefined
        const outside = (event) => {
          if (rootRef.current && !rootRef.current.contains(event.target)) close()
        }
        const onKey = (event) => {
          if (event.key === 'Escape') close()
        }
        document.addEventListener('mousedown', outside)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('mousedown', outside)
          document.removeEventListener('keydown', onKey)
        }
      }, [open])
      useEffect(() => () => cancelClose(), [])

      const openSettings = () => {
        close()
        try {
          // The page opens on its Memories tab.
          ctx.get('pluginNavigation')?.openBundle?.(PKG)
        } catch {
          // Navigation is optional; the indicator still works without it.
        }
      }

      // The partition chip sits beside the wrap, not inside it: the wrap's
      // hover, focus and outside-click handling belong to the status button
      // and its panel only, so hovering the chip opens only the chip's card.
      return h(
        'span',
        { className: 'mem0-dock-group' },
        h(
          'span',
          {
            className: 'mem0-dock-wrap',
            ref: rootRef,
            onMouseEnter: enter,
            onMouseLeave: leave,
            onFocus: enter,
            onBlur: (event) => {
              if (!rootRef.current?.contains(event.relatedTarget)) leave()
            },
          },
          h(
            'button',
            {
              type: 'button',
              className: 'mem0-dock',
              'aria-label': display.aria,
              'aria-expanded': Boolean(open),
              'aria-controls': open ? popId : undefined,
              'data-dock-kind': chip.kind,
              'data-dock-mode': display.mode,
              'data-dock-tone': display.tone,
              onClick: toggle,
            },
            h(OrbStatus, { state: chip.orb }),
            // Keyed by text: a new text fades in (none with reduced motion).
            h('span', { className: 'mem0-dock-text', key: display.text }, display.text),
          ),
          // Says each new notice once; stays put while the chip collapses.
          h('span', { className: 'mem0-sr-only', 'aria-live': 'polite', role: 'status' }, snap.announce),
          open
            ? h(DockPanel, {
                t,
                chip,
                recent: snap.recent,
                expanded,
                onExpand: (key) => setExpanded((current) => (current === key ? null : key)),
                onSettings: openSettings,
                // Not configured / broken: the page opens and does it (its card probes first).
                onIntent: (name) => {
                  pageIntents.ask(name)
                  openSettings()
                },
                id: popId,
                popRef,
                style: { left: `${open.left}px`, bottom: `${open.bottom}px`, maxWidth: `${open.width}px` },
              })
            : null,
        ),
        h(ScopeChip, { key: String(sessionId ?? ''), ctx, t, scope: data?.memoryScope ?? null, details, sessionId }),
      )
    }

    /**
     * The hover panel: title, the whole current sentence (with the failure
     * panel's lines for a failure), the last five notices (newest first,
     * each opens its details), then "Click an entry for details · Open
     * settings".
     */
    function DockPanel({ t, chip, recent, expanded, onExpand, onSettings, onIntent, id, popRef, style }) {
      const intent = (name) => () => onIntent?.(name)
      if (chip.kind === 'unconfigured') {
        // Not configured yet: what that means, and the page's two ways forward.
        return h(
          'div',
          { className: 'mem0-dock-pop mem0-dock-panel', role: 'dialog', 'aria-label': t('dockSetupTitle'), id, ref: popRef, style },
          h(
            'div',
            { className: 'mem0-dock-setup' },
            h('div', { className: 'mem0-dock-setup-title' }, t('dockSetupTitle')),
            h('div', { className: 'mem0-dock-pop-line' }, t('dockSetupText')),
            h(
              'div',
              { className: 'mem0-dock-setup-row' },
              h('button', { type: 'button', className: 'mem0-primary mem0-sm', 'data-intent': 'assist', onClick: intent('assist') }, `✦ ${t('dockSetupAssist')}`),
              h('button', { type: 'button', className: 'mem0-secondary mem0-sm', 'data-intent': 'wizard', onClick: intent('wizard') }, t('bannerWizard')),
            ),
          ),
        )
      }
      const broken = chip.state === 'error' && chip.kind !== 'status'
      return h(
        'div',
        { className: 'mem0-dock-pop mem0-dock-panel', role: 'dialog', 'aria-label': t('dockPopTitle'), id, ref: popRef, style },
        h('div', { className: 'mem0-scope-pop-title' }, t('dockPopTitle')),
        h('div', { className: ['mem0-dock-pop-now', chip.state === 'error' ? 'is-error' : ''].filter(Boolean).join(' ') }, chip.full),
        ...(chip.details ?? []).map((line, index) => h('div', { className: 'mem0-dock-pop-line', key: `d${index}` }, line)),
        h('div', { className: 'mem0-dock-pop-head' }, t('dockPopRecent')),
        recent.length === 0
          ? h('div', { className: 'mem0-dock-pop-line mem0-dock-pop-muted' }, t('dockPopEmpty'))
          : h(
              'ul',
              { className: 'mem0-dock-recent' },
              recent.map((notice) =>
                h(
                  'li',
                  { key: notice.key },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'mem0-dock-item',
                      'data-tone': notice.tone,
                      'aria-expanded': expanded === notice.key,
                      onClick: () => onExpand(notice.key),
                    },
                    h('span', { className: 'mem0-dock-item-time' }, clockTime(notice.at)),
                    h('span', null, notice.full),
                  ),
                  expanded === notice.key && notice.lines.length > 0
                    ? h('div', { className: 'mem0-dock-item-lines' }, notice.lines.map((line, index) => h('div', { className: 'mem0-dock-pop-line', key: index }, line)))
                    : null,
                ),
              ),
            ),
        h(
          'div',
          { className: 'mem0-dock-pop-foot' },
          h('span', null, `${t('dockPopFooter')} · `),
          broken ? h('button', { type: 'button', className: 'mem0-dock-pop-link', 'data-intent': 'diagnostics', onClick: intent('diagnostics') }, t('dockViewDiagnostics')) : null,
          broken ? h('span', null, ' · ') : null,
          h('button', { type: 'button', className: 'mem0-dock-pop-link', onClick: onSettings }, t('dockPopSettings')),
        ),
      )
    }

    /** The local SQLite store: file, open or not, last failure (activity card). */
    function StoreStatus({ t, store }) {
      return h(
        'div',
        { className: 'mem0-failures-block' },
        h('div', { className: 'mem0-activity-head', style: { marginTop: '12px' } }, h('span', { className: 'mem0-activity-title' }, t('storeTitle'))),
        ...storeLines(t, store).map((line, index) => h('p', { className: 'mem0-activity-meta', key: `s${index}` }, line)),
      )
    }

    /** "Recent failures" in the activity card (stored history, newest first). */
    function FailureList({ t, failures, diagnose, onDelete, onClear }) {
      const list = Array.isArray(failures) ? failures : []
      const [confirmClear, setConfirmClear] = useState(false)
      useEffect(() => {
        if (list.length === 0 && confirmClear) setConfirmClear(false)
      }, [list.length, confirmClear])
      return h(
        'div',
        { className: 'mem0-failures-block' },
        h(
          'div',
          { className: 'mem0-activity-head', style: { marginTop: '12px' } },
          h('span', { className: 'mem0-activity-title' }, t('failuresTitle')),
          list.length > 0 && onClear
            ? h(
                'div',
                { className: 'mem0-actions', style: { marginTop: 0, marginLeft: 'auto' } },
                confirmClear
                  ? [
                      h(
                        'button',
                        {
                          key: 'confirm',
                          type: 'button',
                          className: 'mem0-danger-btn mem0-sm',
                          onClick: () => {
                            setConfirmClear(false)
                            onClear()
                          },
                        },
                        t('failureClearConfirm'),
                      ),
                      h(
                        'button',
                        { key: 'cancel', type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => setConfirmClear(false) },
                        t('failureClearCancel'),
                      ),
                    ]
                  : h(
                      'button',
                      { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => setConfirmClear(true) },
                      t('failureClearAll'),
                    ),
              )
            : null,
        ),
        h('p', { className: 'mem0-hint' }, list.length > 0 ? t('failuresHint') : t('failuresEmpty')),
        list.length > 0
          ? h(
              'div',
              { className: 'mem0-failures' },
              list.map((failure, index) => {
                const meta = [activityTime(failure.at), failure.backend]
                if (Number.isFinite(failure.durationMs)) meta.push(`${failure.durationMs} ms`)
                if (failure.status) meta.push(`HTTP ${failure.status}`)
                if (Number.isFinite(failure.stepElapsedMs) && failure.step) {
                  meta.push(template(t('failureStepRunning'), { step: t(`failureStep_${failure.step}`), ms: failure.stepElapsedMs }))
                }
                if (failure.count > 1) {
                  meta.push(template(t('failureRepeated'), { count: failure.count, since: activityTime(failure.firstAt) }))
                }
                if (Number.isInteger(failure.exitCode) || failure.signal) {
                  meta.push(template(t('failureExit'), { how: exitHow(t, failure), uptime: formatDuration(failure.uptimeMs) }))
                }
                if (failure.retry === 'failed') meta.push(t('failureRetryFailed'))
                // Kept in the list after a later success or backend switch, dimmed and marked.
                const recovered = failure.recovered === true
                const superseded = !recovered && (failure.superseded === true || Boolean(failure.supersededAt))
                const dimmed = recovered || superseded
                const statusTag = recovered
                  ? h('span', { className: 'mem0-failure-recovered-tag' }, template(t('failureRecovered'), { time: activityTime(failure.recoveredAt) }))
                  : superseded
                    ? h(
                        'span',
                        { className: 'mem0-failure-recovered-tag', 'data-superseded': 'backend-switched' },
                        failure.supersededAt
                          ? template(t('failureBackendSwitchedAt'), { time: activityTime(failure.supersededAt) })
                          : t('failureBackendSwitched'),
                      )
                    : null
                return h(
                  'div',
                  { className: dimmed ? 'mem0-failure mem0-failure-recovered' : 'mem0-failure', key: `${failure.at}-${index}` },
                  h(
                    'div',
                    { className: 'mem0-failure-head' },
                    h('span', { className: dimmed ? 'mem0-chip' : 'mem0-chip mem0-state-error' }, failureCauseLabel(t, failure)),
                    h('strong', null, t(`failureKind_${failure.kind}`)),
                    h('span', { className: 'mem0-chip' }, failureComponentLabel(t, failure)),
                    h('span', { className: 'mem0-activity-meta' }, meta.filter(Boolean).join(' · ')),
                    statusTag,
                    onDelete
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'mem0-secondary mem0-sm',
                            style: statusTag ? undefined : { marginLeft: 'auto' },
                            onClick: () => onDelete(failure),
                          },
                          t('failureDelete'),
                        )
                      : null,
                  ),
                  failureMessage(t, failure) ? h('p', { className: 'mem0-failure-msg' }, failureMessage(t, failure)) : null,
                  h(FailureAdvice, { t, failure, rowKey: `${failure.at}-${index}`, diagnose }),
                )
              }),
            )
          : null,
      )
    }

    // ---- "Ask DSH to diagnose" (lib/diagnose-routes.js, lib/diagnose-sessions.js)

    /** A failure folded this many times without recovering is worth a diagnosis. */
    const DIAGNOSE_REPEAT_COUNT = 5
    const QUOTA_PATTERN = /\b429\b|quota|rate.?limit|too many requests|insufficient (?:credits|balance|quota)|billing|余额|额度|限流/i

    /**
     * What the failure list offers for one failure. Pure.
     * - `hint`: a fixed advice key for known causes (auth is split into a
     *   refused key and quota / rate limits);
     * - `action`: where the hint points ('settings' or 'wizard'), or null;
     * - `diagnose`: whether "Ask DSH to diagnose" is offered: other errors
     *   (HTTP 5xx, …), an unknown component, a local backend that did not
     *   start, an extraction answer that was not JSON, and any failure that
     *   repeated DIAGNOSE_REPEAT_COUNT times without recovering.
     */
    function diagnoseAdvice(failure) {
      const cause = failure?.cause || 'other'
      const local = failure?.backend === 'oss'
      let hint = null
      let action = null
      let diagnose = false
      let params
      if (cause === 'auth') {
        const status = Number(failure?.status)
        const quota = status === 429 || (status !== 401 && status !== 403 && QUOTA_PATTERN.test(String(failure?.message ?? '')))
        hint = quota ? 'adviceQuota' : 'adviceAuthKey'
        action = quota ? null : local ? 'wizard' : 'settings'
      } else if (cause === 'timeout') {
        // A write that recorded its limit (lib/add-budget.js) says which of
        // the two it was: the earlier steps used the budget, or this step hit
        // its own limit. Older entries and other calls: the general advice.
        const budget = timeoutBudgetAdvice(failure)
        hint = budget?.hint ?? 'adviceTimeout'
        action = budget?.action ?? 'settings'
        params = budget?.params
      } else if (cause === 'connection') {
        hint = failure?.endpoint ? 'unreachable' : 'adviceConnection'
        action = local ? 'wizard' : 'settings'
      } else if (cause === 'config') {
        hint = 'adviceConfig'
        action = local ? 'wizard' : 'settings'
      } else if (cause === 'circuit') {
        hint = 'adviceCircuit'
      } else if (cause === 'extraction') {
        if (failure?.reason === 'truncated') {
          // The message already carries the full advice when the gateway said so.
          hint = failure?.detail ? null : 'adviceTruncated'
          action = 'settings'
        } else if (failure?.reason === 'not_json') {
          hint = 'adviceNotJson'
          action = local ? 'wizard' : null
          diagnose = true
        } else {
          hint = 'adviceExtractionModel'
          action = local ? 'wizard' : null
        }
      } else if (cause === 'startup') {
        hint = 'adviceStartup'
        action = 'wizard'
        diagnose = true
      } else {
        diagnose = true
      }
      // A breaker skip names the component of the failure that tripped it.
      if (cause !== 'circuit' && (failure?.component || 'unknown') === 'unknown') diagnose = true
      if (cause !== 'circuit' && Number(failure?.count) >= DIAGNOSE_REPEAT_COUNT && failure?.recovered !== true && failure?.superseded !== true && !failure?.supersededAt) diagnose = true
      return params ? { hint, action, diagnose, params } : { hint, action, diagnose }
    }

    const TIMEOUT_SETTINGS = ['addTimeoutMs', 'timeoutMs', 'recallTimeoutMs', 'embedderColdStartTimeoutMs']
    // The steps inside a write's budget (projectMs and queueMs come before it).
    const WRITE_TIMING_STEPS = ['storeMs', 'embedMs', 'llmKeyMs', 'llmMs', 'factsEmbedMs']
    /** Earlier steps shorter than this did not use the budget up. */
    const NOTABLE_PRIOR_MS = 100

    /** Seconds with one decimal, whole seconds without ("120", "11.1"). */
    function adviceSeconds(ms) {
      const value = Math.max(0, Number(ms) || 0) / 1000
      return Number.isInteger(value) ? String(value) : value.toFixed(1)
    }

    /**
     * The timeout advice of a write that recorded its limit: `{ hint,
     * action, params }`, or null without `limitMs`/`budgetMs`. Pure: the
     * params carry keys (step, setting, slowest), FailureAdvice names them.
     * - adviceTimeoutBudget: what was left of the write timeout ran out
     *   after earlier steps used it; points at the slow step (a slow
     *   embedding at the embedder setup);
     * - adviceTimeoutLimit: the step hit its own limit (the request timeout
     *   of an embedding, or the whole write timeout).
     */
    function timeoutBudgetAdvice(failure) {
      const limit = Number(failure?.limitMs)
      const budget = Number(failure?.budgetMs)
      if (failure?.limitMs == null || failure?.budgetMs == null || !Number.isFinite(limit) || !(budget > 0)) return null
      const setting = TIMEOUT_SETTINGS.includes(failure?.limitSetting) ? failure.limitSetting : null
      const timings = failure?.timings && typeof failure.timings === 'object' ? failure.timings : {}
      const prior = WRITE_TIMING_STEPS.filter((key) => Number.isFinite(timings[key]) && timings[key] >= 0).map((key) => [key, timings[key]])
      const priorMs = prior.reduce((sum, [, ms]) => sum + ms, 0)
      const step = failure?.step || 'store'
      if (setting !== 'timeoutMs' && setting !== 'embedderColdStartTimeoutMs' && limit < budget && priorMs >= NOTABLE_PRIOR_MS) {
        const [slowest, slowestMs] = prior.reduce((best, entry) => (entry[1] > best[1] ? entry : best))
        const embedding = slowest === 'embedMs' || slowest === 'factsEmbedMs'
        return {
          hint: 'adviceTimeoutBudget',
          action: embedding && failure?.backend === 'oss' ? 'wizard' : 'settings',
          params: { budget: adviceSeconds(budget), prior: adviceSeconds(priorMs), limit: adviceSeconds(limit), step, slowest, slowestSec: adviceSeconds(slowestMs) },
        }
      }
      return {
        hint: setting === 'embedderColdStartTimeoutMs' ? 'adviceTimeoutColdStart' : 'adviceTimeoutLimit',
        action: 'settings',
        params: { step, limit: adviceSeconds(limit), elapsed: adviceSeconds(Number.isFinite(failure?.stepElapsedMs) ? failure.stepElapsedMs : limit), setting: setting ?? 'addTimeoutMs' },
      }
    }

    /** The advice text of a failure row, its params named in the page's language. */
    function adviceText(t, advice) {
      if (!advice?.hint) return ''
      const params = advice.params
      if (!params) return t(advice.hint)
      return template(t(advice.hint), {
        ...params,
        step: t(`failureStep_${params.step}`),
        settingLabel: params.setting ? t(`timeoutSetting_${params.setting}`) : '',
        slowest: params.slowest ? t(`writeStep_${params.slowest}`) : '',
      })
    }

    /**
     * The host services a diagnosis session needs, or null on DSH versions
     * without them (0.2.1): then only "Copy diagnosis" is offered. `remote`
     * (model and permission catalogs, model selection) and `layout` are
     * optional: without them the dialog hides the model choice and the
     * session keeps DSH's default permissions.
     */
    function diagnoseServices(ctx) {
      const get = (name) => {
        try {
          return ctx?.get?.(name)
        } catch {
          return undefined
        }
      }
      const sessions = get('sessions')
      const uiWorkspace = get('uiWorkspace')
      const workspaces = get('workspaces')
      const ok =
        typeof sessions?.create === 'function' &&
        typeof sessions?.retain === 'function' &&
        typeof uiWorkspace?.openSession === 'function' &&
        typeof workspaces?.create === 'function'
      // Remote faces are read as their own services: `remote.session` is not
      // reachable through `remote` without an inject declaration.
      const remote = { session: get('remote.session'), permissionPresets: get('remote.permissionPresets') }
      return ok ? { sessions, uiWorkspace, workspaces, remote, layout: get('layout') } : null
    }

    function diagnoseError(reason, cause) {
      const error = new Error(`diagnosis: ${reason}`)
      error.diagnoseReason = reason
      if (cause !== undefined) error.cause = cause
      return error
    }

    /** The session's current permission preset, from its `permissions` projection. */
    function permissionOf(session) {
      try {
        const value = session?.projections?.faceOf?.('permissions')?.getSnapshot?.()
        return typeof value?.currentValue === 'string' ? value.currentValue : null
      } catch {
        return null
      }
    }

    /** Whether a recorded diagnosis session is still listed and not archived. */
    function diagnoseSessionAlive(services, sessionId) {
      if (!services || !sessionId) return false
      try {
        const list = services.sessions.list?.getSnapshot?.()
        const listed = Boolean(list?.ids?.includes?.(sessionId) || list?.byId?.[sessionId])
        const archived = services.workspaces?.list?.getSnapshot?.()?.archivedSessionIds
        return listed && !(Array.isArray(archived) && archived.includes(sessionId))
      } catch {
        return false
      }
    }

    async function waitUntil(check, { timeoutMs = 5000, stepMs = 100, sleep = delay } = {}) {
      for (let waited = 0; ; waited += stepMs) {
        if (check()) return true
        if (waited >= timeoutMs) return false
        await sleep(stepMs)
      }
    }

    // References the plugin holds on diagnosis sessions until the
    // conversation view holds its own.
    const diagnoseReferences = new Map()

    function releaseWhenShown(services, sessionId, reference, { sleep = delay } = {}) {
      diagnoseReferences.get(sessionId)?.release?.()
      diagnoseReferences.set(sessionId, reference)
      void waitUntil(() => Number(services.sessions.retainInfo?.(sessionId)?.getSnapshot?.()?.referenceCount) > 1, { timeoutMs: 15000, stepMs: 250, sleep }).then(() => {
        if (diagnoseReferences.get(sessionId) !== reference) return
        diagnoseReferences.delete(sessionId)
        reference.release?.()
      })
    }

    /** The dialog's value for the plugin's own "Mem0 diagnosis" workspace. */
    const DIAGNOSE_WORKSPACE = 'mem0-diagnosis'

    /**
     * Workspaces the dialog offers: the diagnosis workspace first (the
     * default), then the user's own, by title. Pure.
     */
    function diagnoseWorkspaceOptions(services, prepared) {
      let items = []
      try {
        items = services?.workspaces?.list?.getSnapshot?.()?.items ?? []
      } catch {
        items = []
      }
      const own = items
        .filter((item) => item?.workspaceId && item.path !== prepared?.cwd)
        .map((item) => ({ value: item.workspaceId, label: item.title || String(item.path ?? '').split(/[\\/]/).filter(Boolean).pop() || item.workspaceId }))
      return [{ value: DIAGNOSE_WORKSPACE, label: prepared?.workspaceTitle || 'Mem0' }, ...own]
    }

    /** `provider/model` of a selection, for comparing and as an option value. */
    function modelKey(selection) {
      return selection?.provider && selection?.model ? `${selection.provider}/${selection.model}` : ''
    }

    /**
     * DSH's model catalog as dialog options, or null when the plugin cannot
     * read it (then the dialog shows no model choice and the session runs
     * DSH's default model): `{ defaultKey, options: [{ value, label, group, selection }] }`.
     */
    async function diagnoseModelOptions(services) {
      try {
        const read = services?.remote?.session?.modelCatalog
        if (typeof read !== 'function') return null
        const result = await read.call(services.remote.session)
        const catalog = result?.ok === false ? null : (result?.value ?? result)
        const groups = Array.isArray(catalog?.groups) ? catalog.groups : []
        const options = []
        for (const group of groups) {
          for (const model of Array.isArray(group?.models) ? group.models : []) {
            if (!group?.id || !model?.id) continue
            const selection = { provider: group.id, model: model.id }
            options.push({ value: modelKey(selection), label: model.name || model.id, group: group.name || group.id, selection })
          }
        }
        if (options.length === 0) return null
        const defaultKey = modelKey(catalog?.default)
        return { defaultKey: options.some((option) => option.value === defaultKey) ? defaultKey : '', options }
      } catch (error) {
        console.warn('dsh-mem0: DSH model catalog not readable; the diagnosis dialog shows no model choice', error)
        return null
      }
    }

    /**
     * The permission preset of a new diagnosis session. Every change asks by
     * default: DSH's "workspace-write" (writes outside the workspace and
     * wider commands ask). With "no confirmation for each change" ticked:
     * "auto" (Auto review: full access, DSH's reviewer model asks the user
     * only for risky calls) when this DSH offers it; else "workspace-write"
     * as well. Never "danger-full-access": its approval policy "never"
     * rejects every ask without showing it, so the plugin's confirmation of
     * mem0_delete and mem0_profile_reset could not reach the user.
     */
    async function diagnosePermission(services, skipConfirm) {
      if (!skipConfirm) return 'workspace-write'
      try {
        const read = services?.remote?.permissionPresets?.catalog
        if (typeof read !== 'function') return 'workspace-write'
        const result = await read.call(services.remote.permissionPresets)
        const options = (result?.ok === false ? null : (result?.value ?? result))?.options
        return Array.isArray(options) && options.some((option) => option?.value === 'auto') ? 'auto' : 'workspace-write'
      } catch {
        return 'workspace-write'
      }
    }

    /**
     * The diagnosis workspace (created on first use, titled once): the
     * default place for diagnosis sessions, away from the user's projects.
     */
    async function diagnosisWorkspace(workspaces, prepared) {
      const known = (workspaces.list?.getSnapshot?.()?.items ?? []).find((item) => item?.path === prepared.cwd)
      const workspace = known ?? (await workspaces.create({ path: prepared.cwd }))
      if (!workspace?.workspaceId) throw diagnoseError('create')
      if (!known && prepared.workspaceTitle && typeof workspaces.rename === 'function') {
        await Promise.resolve(workspaces.rename(workspace.workspaceId, prepared.workspaceTitle)).catch(() => {})
      }
      return workspace.workspaceId
    }

    /** Leave the settings page for the session (openSession usually does). */
    function closeSettings(services) {
      try {
        services?.layout?.selectPanel?.(null)
      } catch {
        // Nothing to close.
      }
    }

    /**
     * Open (or return to) a diagnosis session. `prepared` comes from the
     * diagnose route; `choice` is the dialog's answer:
     * `{ reuse, workspace, model, defaultModel, skipConfirm }`; `post` sends
     * one action to the route.
     *
     * `reuse` with a recorded session still listed and not archived: back
     * to it. Otherwise: create the session in the chosen workspace, record
     * it with the plugin (gate, skill and memory skip apply from here), set
     * the permission preset (diagnosePermission, confirmed from the
     * permissions projection) and the chosen model (DSH saves a session's
     * model as its default too, so the route puts the default back), name
     * it, send the prompt, then show it. Any failure archives the half-made
     * session and throws `diagnoseReason`.
     * @returns {{ kind: 'reopened' | 'created', sessionId: string }}
     */
    async function runDiagnosis({ services, prepared, choice = {}, post, sleep = delay, permissionTimeoutMs = 5000 }) {
      const { sessions, uiWorkspace } = services
      const existing = prepared?.sessionId
      if (existing && choice.reuse) {
        if (diagnoseSessionAlive(services, existing)) {
          uiWorkspace.openSession(existing)
          closeSettings(services)
          return { kind: 'reopened', sessionId: existing }
        }
      }
      if (existing && !diagnoseSessionAlive(services, existing)) await post({ action: 'unmap', sessionId: existing }).catch(() => {})
      const skipConfirm = choice.skipConfirm === true
      const text = skipConfirm ? prepared?.texts?.skip : prepared?.texts?.each
      if (!text) throw diagnoseError('prepare')
      const sessionId = await createChosenSession(services, prepared, choice)
      try {
        await post({ action: 'register', sessionId, fingerprint: prepared.fingerprint, skipConfirm })
      } catch (error) {
        await Promise.resolve(uiWorkspace.archiveSession?.(sessionId)).catch(() => {})
        throw diagnoseError('register', error)
      }
      let reference
      try {
        reference = sessions.retain(sessionId, { source: 'dsh-mem0' })
        const binding = (await reference.ready) ?? reference.binding
        const session = binding.session
        const preset = await diagnosePermission(services, skipConfirm)
        if (permissionOf(session) !== preset) {
          await session.command(`/permission ${preset}`)
          // The command's own answer is not trusted: the projection is.
          if (!(await waitUntil(() => permissionOf(session) === preset, { timeoutMs: permissionTimeoutMs, sleep }))) throw diagnoseError('permission')
        }
        await selectChosenModel(services, sessionId, choice, post)
        await nameSendAndShow(services, session, sessionId, prepared.title, text)
      } catch (error) {
        reference?.release?.()
        // The id stays recorded (the gate applies if it is ever restored);
        // only its fingerprint goes, so the next click starts afresh.
        await Promise.resolve(uiWorkspace.archiveSession?.(sessionId)).catch(() => {})
        await post({ action: 'unmap', sessionId }).catch(() => {})
        throw error?.diagnoseReason ? error : diagnoseError('create', error)
      }
      releaseWhenShown(services, sessionId, reference, { sleep })
      return { kind: 'created', sessionId }
    }

    /**
     * A new session in the dialog's workspace: the plugin's own one
     * (DIAGNOSE_WORKSPACE, created on first use in `prepared.cwd`) or one
     * of the user's. Throws `diagnoseReason` 'prepare' or 'create'.
     * @returns {Promise<string>} the session id
     */
    async function createChosenSession(services, prepared, choice = {}) {
      const ownWorkspace = !choice.workspace || choice.workspace === DIAGNOSE_WORKSPACE
      if (ownWorkspace && !prepared?.cwd) throw diagnoseError('prepare')
      let sessionId
      try {
        const workspaceId = ownWorkspace ? await diagnosisWorkspace(services.workspaces, prepared) : choice.workspace
        const created = await services.sessions.create({ workspaceId })
        sessionId = typeof created === 'string' ? created : created?.sessionId
      } catch (error) {
        throw error?.diagnoseReason ? error : diagnoseError('create', error)
      }
      if (!sessionId) throw diagnoseError('create')
      return sessionId
    }

    /**
     * The dialog's model for a new session, when it is not DSH's default.
     * DSH saves a session's model as its default too, so the route
     * remembers the default first and puts it back after. Throws
     * `diagnoseReason` 'model'.
     */
    async function selectChosenModel(services, sessionId, choice, post) {
      const wanted = modelKey(choice?.model)
      const select = services.remote?.session?.selectModel
      if (!wanted || wanted === modelKey(choice.defaultModel) || typeof select !== 'function') return
      await post({ action: 'default-model', op: 'remember' })
      let result
      try {
        result = await select.call(services.remote.session, { sessionId, provider: choice.model.provider, model: choice.model.model })
      } finally {
        await post({ action: 'default-model', op: 'restore' }).catch(() => {})
      }
      if (result?.ok === false) throw diagnoseError('model', result.error)
    }

    /** Name the session, send the prompt at once, show it, leave the settings page. Throws `diagnoseReason` 'send'. */
    async function nameSendAndShow(services, session, sessionId, title, text) {
      if (title && typeof session.rename === 'function') await Promise.resolve(session.rename(title)).catch(() => {})
      let sent
      try {
        sent = await session.prompt([{ type: 'text', text }], 'queue')
      } catch (error) {
        throw diagnoseError('send', error)
      }
      if (sent?.ok === false) throw diagnoseError('send', sent.error)
      services.uiWorkspace.openSession(sessionId)
      closeSettings(services)
    }

    /** What is sent to the route: the stored failure's identity and facts, never `detail`. */
    function diagnosePayload(failure) {
      const { detail, diagnosisSessionId, ...rest } = failure ?? {}
      return rest
    }

    /**
     * Which diagnosis button a failure row shows: 'open' when its recorded
     * session is still there ("Open diagnosis session"), else 'ask'. Pure.
     */
    function diagnoseRowAction(services, failure) {
      return failure?.diagnosisSessionId && diagnoseSessionAlive(services, failure.diagnosisSessionId) ? 'open' : 'ask'
    }

    /** Advice line and diagnosis buttons under one failure. */
    function FailureAdvice({ t, failure, rowKey, diagnose }) {
      const advice = diagnoseAdvice(failure)
      const state = diagnose?.state?.[rowKey]
      const hintText = advice.hint === 'unreachable' ? unreachableHint(t, failure) : adviceText(t, advice)
      const canOpen = Boolean(diagnose?.canOpen)
      if (!hintText && !advice.diagnose) return null
      const busy = Boolean(diagnose?.busy)
      const action = canOpen ? diagnoseRowAction(diagnose?.services, failure) : 'ask'
      // One layout for every row: the hint on the left (empty when there is
      // none), the buttons on the right in a fixed order with the diagnosis
      // buttons last, so they line up from row to row; the status below.
      const actions = [
        advice.action && diagnose?.onAction
          ? h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => diagnose.onAction(advice.action) }, t(advice.action === 'wizard' ? 'bannerWizard' : 'bannerSettings'))
          : null,
        advice.diagnose && canOpen
          ? h(
              'button',
              {
                type: 'button',
                className: 'mem0-secondary mem0-sm',
                title: action === 'open' ? undefined : t('diagnoseAskHint'),
                disabled: busy,
                onClick: () => void (action === 'open' ? diagnose.reopen(rowKey, failure.diagnosisSessionId) : diagnose.ask(rowKey, failure)),
              },
              t(action === 'open' ? 'diagnoseOpenSession' : 'diagnoseAsk'),
            )
          : null,
        advice.diagnose && diagnose
          ? h('button', { type: 'button', className: 'mem0-secondary mem0-sm', title: canOpen ? undefined : t('diagnoseCopyOnly'), onClick: () => void diagnose.copy(rowKey, failure) }, t('diagnoseCopy'))
          : null,
      ].filter(Boolean)
      return h(
        'div',
        { className: 'mem0-failure-advice' },
        h(
          'div',
          { className: 'mem0-failure-advice-row' },
          h('p', { className: 'mem0-failure-hint' }, hintText || null),
          actions.length ? h('div', { className: 'mem0-failure-actions' }, ...actions) : null,
        ),
        state?.message ? h('p', { className: state.phase === 'error' ? 'mem0-error' : 'mem0-hint', role: 'status' }, state.message) : null,
      )
    }

    /** The "AI troubleshoot" entry at the top of the Diagnostics tab. */
    function DiagnoseEntry({ t, diagnose }) {
      if (!diagnose?.canOpen) return null
      const state = diagnose.state?.general
      return h(
        'div',
        { className: 'mem0-diag-entry' },
        h(
          'div',
          { className: 'mem0-diag-entry-row' },
          h('p', { className: 'mem0-hint' }, t('diagnoseGeneralHint')),
          h('button', { type: 'button', className: 'mem0-primary mem0-sm', disabled: Boolean(diagnose.busy), onClick: () => void diagnose.general() }, t('diagnoseGeneral')),
        ),
        state?.message ? h('p', { className: state.phase === 'error' ? 'mem0-error' : 'mem0-hint', role: 'status' }, state.message) : null,
      )
    }

    /**
     * The dialog before a diagnosis session opens. `dialog` (useDiagnose):
     * `{ general, view: 'loading' | 'choose' | 'form', phase: 'idle' |
     * 'opening' | 'error', message, workspaces, models, workspace, model,
     * skipConfirm, canCopy }`. 'choose' offers the session already open for
     * this problem (or the general entry's last one) or another one.
     * "No confirmation for each change" starts unticked every time.
     */
    function DiagnoseDialog({ t, dialog, on }) {
      useEffect(() => {
        if (!dialog || typeof document === 'undefined') return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') on.close()
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [dialog])
      if (!dialog) return null
      const opening = dialog.phase === 'opening'
      const title = t(dialog.general ? 'diagnoseGeneral' : 'diagnoseAsk')
      let body
      if (dialog.view === 'loading') {
        body = [h('p', { key: 'l', className: 'mem0-hint' }, t('dlgLoading'))]
      } else if (dialog.view === 'choose') {
        body = [
          h('p', { key: 'q' }, t(dialog.general ? 'dlgExistingGeneral' : 'dlgExisting')),
          h(
            'div',
            { key: 'a', className: 'mem0-modal-actions' },
            h('button', { type: 'button', className: 'mem0-secondary', onClick: on.startAnother, disabled: opening }, t('dlgNew')),
            h('button', { type: 'button', className: 'mem0-primary', onClick: on.continueExisting, disabled: opening, autoFocus: true }, t('dlgContinue')),
          ),
        ]
      } else {
        const models = dialog.models
        body = [
          h(
            'label',
            { key: 'w', className: 'mem0-field' },
            h('span', { className: 'mem0-label' }, t('dlgWorkspace')),
            h(
              'select',
              { className: 'mem0-select', value: dialog.workspace, disabled: opening, onChange: (event) => on.set({ workspace: event.target.value }) },
              (dialog.workspaces ?? []).map((option) => h('option', { key: option.value, value: option.value }, option.label)),
            ),
          ),
          models
            ? h(
                'label',
                { key: 'm', className: 'mem0-field' },
                h('span', { className: 'mem0-label' }, t('dlgModel')),
                h(
                  'select',
                  { className: 'mem0-select', value: dialog.model, disabled: opening, onChange: (event) => on.set({ model: event.target.value }) },
                  models.options.map((option) =>
                    h('option', { key: option.value, value: option.value }, option.value === models.defaultKey ? template(t('dlgModelDefault'), { name: option.label }) : `${option.label} · ${option.group}`),
                  ),
                ),
              )
            : null,
          h(
            'label',
            { key: 's', className: 'mem0-dlg-check' },
            h('input', { type: 'checkbox', checked: Boolean(dialog.skipConfirm), disabled: opening, onChange: (event) => on.set({ skipConfirm: event.target.checked }) }),
            h('span', null, t('dlgSkip')),
          ),
          h('p', { key: 'r', className: dialog.skipConfirm ? 'mem0-dlg-risk mem0-dlg-risk-on' : 'mem0-dlg-risk' }, t('dlgSkipRisk')),
          dialog.phase === 'error' && dialog.message ? h('p', { key: 'e', className: 'mem0-error', role: 'status' }, dialog.message) : null,
          h(
            'div',
            { key: 'a', className: 'mem0-modal-actions' },
            dialog.phase === 'error' && dialog.canCopy ? h('button', { type: 'button', className: 'mem0-secondary', onClick: on.copy }, t('diagnoseCopy')) : null,
            h('button', { type: 'button', className: 'mem0-secondary', onClick: on.close, disabled: opening }, t('dlgClose')),
            h('button', { type: 'button', className: 'mem0-primary', onClick: on.start, disabled: opening, autoFocus: true }, opening ? t('dlgOpening') : t('dlgStart')),
          ),
        ]
      }
      return h(
        'div',
        { className: 'mem0-modal-bg', onClick: (event) => { if (event.target === event.currentTarget && !opening) on.close() } },
        h(
          'div',
          { className: 'mem0-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mem0-diagnose-title' },
          h('h3', { id: 'mem0-diagnose-title' }, title),
          h('p', { className: 'mem0-section-hint' }, t('dlgIntro')),
          ...body,
          dialog.view === 'choose' ? h('div', { className: 'mem0-modal-actions' }, h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: on.close }, t('dlgClose'))) : null,
        ),
      )
    }

    /** The dialog state for a prepared diagnosis. Pure. */
    function diagnoseDialogState({ services, prepared, models, general }) {
      const existing = prepared?.sessionId && diagnoseSessionAlive(services, prepared.sessionId) ? prepared.sessionId : null
      return {
        general: Boolean(general),
        prepared,
        existing,
        view: existing ? 'choose' : 'form',
        phase: 'idle',
        message: '',
        workspaces: diagnoseWorkspaceOptions(services, prepared),
        workspace: DIAGNOSE_WORKSPACE,
        models: prepared?.keepsDefaultModel ? models : null,
        model: models?.defaultKey || models?.options?.[0]?.value || '',
        // Never remembered: every dialog starts unticked.
        skipConfirm: false,
        canCopy: Boolean(prepared?.copyText || prepared?.texts?.each),
      }
    }

    /**
     * State and actions behind FailureAdvice, DiagnoseEntry and DiagnoseDialog.
     * `send` replaces the route call (tests).
     */
    function useDiagnose(ctx, t, onAction, { send } = {}) {
      const services = useMemo(() => diagnoseServices(ctx), [ctx])
      const [state, setState] = useState({})
      const [dialog, setDialog] = useState(null)
      // One session at a time: set synchronously, so a second click before
      // React re-renders the disabled button opens nothing.
      const busy = useRef(false)
      const mark = (key, next) => setState((previous) => ({ ...previous, [key]: next }))
      const patch = (next) => setDialog((previous) => (previous ? { ...previous, ...next } : previous))
      const post = (body) =>
        (send ?? ((payload) => fetchJson(DIAGNOSE_PATH, { method: 'POST', retry: false, headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })))(body).then((answer) => {
          if (answer?.ok === false) throw new Error(answer.error || 'refused')
          return answer
        })
      const prepare = (failure) => post({ action: 'prepare', ...(failure ? { failure: diagnosePayload(failure) } : {}), lang: pageLanguage(ctx) })
      const open = async (key, failure) => {
        if (!services || busy.current) return
        setDialog({ key, failure, general: !failure, view: 'loading', phase: 'idle' })
        try {
          const [prepared, models] = await Promise.all([prepare(failure), diagnoseModelOptions(services)])
          setDialog({ key, failure, ...diagnoseDialogState({ services, prepared, models, general: !failure }) })
        } catch (error) {
          console.warn('dsh-mem0: could not prepare the diagnosis dialog', error)
          setDialog(null)
          mark(key, { phase: 'error', message: template(t(failure ? 'diagnoseFailed' : 'diagnoseFailedGeneral'), { reason: t('diagnoseReason_prepare') }) })
        }
      }
      const reopen = (key, sessionId) => {
        if (!services || !diagnoseSessionAlive(services, sessionId)) return
        services.uiWorkspace.openSession(sessionId)
        closeSettings(services)
        mark(key, { phase: 'done', message: t('diagnoseReopened') })
      }
      const run = async (reuse) => {
        if (!dialog || !services || busy.current) return
        busy.current = true
        patch({ phase: 'opening', message: '' })
        const models = dialog.models
        const picked = models?.options?.find((option) => option.value === dialog.model)?.selection ?? null
        const fallback = models?.options?.find((option) => option.value === models.defaultKey)?.selection ?? null
        try {
          const outcome = await runDiagnosis({
            services,
            prepared: dialog.prepared,
            choice: { reuse, workspace: dialog.workspace, model: picked, defaultModel: fallback, skipConfirm: dialog.skipConfirm === true },
            post,
          })
          setDialog(null)
          mark(dialog.key, { phase: 'done', message: t(outcome.kind === 'reopened' ? 'diagnoseReopened' : 'diagnoseOpened') })
        } catch (error) {
          console.warn('dsh-mem0: could not open the diagnosis session', error)
          const reason = t(`diagnoseReason_${error?.diagnoseReason || 'create'}`)
          patch({ view: 'form', phase: 'error', message: template(t(dialog.general ? 'diagnoseFailedGeneral' : 'diagnoseFailed'), { reason }) })
        } finally {
          busy.current = false
        }
      }
      const copyText = async (key, text) => {
        try {
          await navigator.clipboard.writeText(text)
          mark(key, { phase: 'done', message: t('diagnoseCopied') })
        } catch (error) {
          mark(key, { phase: 'error', message: template(t('diagnoseCopyFailed'), { reason: error?.message || '?' }) })
        }
      }
      const copy = async (key, failure) => {
        try {
          const prepared = await prepare(failure)
          await copyText(key, prepared.copyText)
        } catch (error) {
          mark(key, { phase: 'error', message: template(t('diagnoseCopyFailed'), { reason: error?.message || '?' }) })
        }
      }
      const on = {
        set: patch,
        close: () => {
          if (!busy.current) setDialog(null)
        },
        start: () => void run(false),
        continueExisting: () => void run(true),
        startAnother: () => patch({ view: 'form' }),
        copy: () => {
          if (!dialog) return
          const text = dialog.prepared?.copyText || dialog.prepared?.texts?.each
          setDialog(null)
          void copyText(dialog.key, text)
        },
      }
      return {
        canOpen: Boolean(services),
        services,
        busy: busy.current || dialog?.phase === 'opening',
        state,
        dialog,
        on,
        ask: (key, failure) => open(key, failure),
        general: () => open('general', null),
        reopen,
        copy,
        onAction,
      }
    }

    // ---- "Let DSH do it" sessions (lib/assist-prompts.js) -----------------
    //
    // Shared by the setup wizard's "Let DSH install it" and later pages: a
    // dialog (workspace and model, as for a diagnosis), a new session that
    // gets the kind's prompt at once (runAssistSession), the copy fallback,
    // and the recheck when the user comes back (createRecheckStore). A kind
    // brings its prompt (the route) and its words (ASSIST_TEXT); the page
    // that uses it decides what "found" means for its recheck.

    /** The kind behind the local model page's "Let DSH install it". */
    const ASSIST_LOCAL_EMBEDDER = 'local-embedder'
    /** The kind behind the self-hosted server page's "Let DSH set it up". */
    const ASSIST_SELF_HOSTED_SERVER = 'self-hosted-server'
    const ASSIST_SWITCH_EMBEDDER = 'switch-embedder'
    /** The kind behind the cloud API page's "Let DSH set it up" and a failed test's "Let DSH find out why". */
    const ASSIST_CLOUD_EMBEDDER = 'cloud-embedder'

    /** Dictionary keys of each kind: button, dialog intro, start, copy, failure, copied. */
    const ASSIST_TEXT = {
      [ASSIST_LOCAL_EMBEDDER]: {
        title: 'asstInstallButton',
        intro: 'asstInstallIntro',
        start: 'asstInstallStart',
        copy: 'asstInstallCopy',
        failed: 'asstInstallFailed',
        copied: 'asstInstallCopied',
      },
      [ASSIST_SWITCH_EMBEDDER]: {
        title: 'asstSwitchButton',
        intro: 'asstSwitchIntro',
        start: 'asstSwitchStart',
        copy: 'asstSwitchCopy',
        failed: 'asstSwitchFailed',
        copied: 'asstSwitchCopied',
      },
      [ASSIST_CLOUD_EMBEDDER]: {
        title: 'asstCloudButton',
        // Opened from a failed test (`context.entry: 'failure'`).
        titleFailure: 'asstCloudFixButton',
        intro: 'asstCloudIntro',
        start: 'asstCloudStart',
        copy: 'asstCloudCopy',
        failed: 'asstCloudFailed',
        copied: 'asstCloudCopied',
      },
      [ASSIST_SELF_HOSTED_SERVER]: {
        title: 'asstServerButton',
        intro: 'asstServerIntro',
        start: 'asstServerStart',
        copy: 'asstServerCopy',
        failed: 'asstServerFailed',
        copied: 'asstServerCopied',
      },
    }

    /** How long a recheck stays armed, and the least time between two automatic probes. */
    const ASSIST_RECHECK_TTL_MS = 30 * 60 * 1000
    const ASSIST_RECHECK_GAP_MS = 5000

    /**
     * Recheck markers by kind, `{ since, before }`: armed when an assisted
     * session is sent (or its prompt copied), cleared when the page finds
     * what the session set up, forgotten after `ttlMs`. `begin` admits one
     * automatic probe at a time, at least `gapMs` after the last one; there
     * is no timer. The page's module keeps the store, so markers outlive
     * the settings page's components.
     */
    function createRecheckStore({ ttlMs = ASSIST_RECHECK_TTL_MS, gapMs = ASSIST_RECHECK_GAP_MS, now = () => Date.now() } = {}) {
      const markers = new Map()
      const pending = (kind) => {
        const marker = markers.get(kind)
        if (!marker) return null
        if (now() - marker.since > ttlMs) {
          markers.delete(kind)
          return null
        }
        return marker
      }
      return {
        arm(kind, before = []) {
          markers.set(kind, { since: now(), before: Array.isArray(before) ? [...before] : [], lastRun: -Infinity, running: false })
        },
        pending(kind) {
          const marker = pending(kind)
          return marker ? { since: marker.since, before: [...marker.before] } : null
        },
        /** Whether an automatic probe may start now; if so it is counted as running. */
        begin(kind) {
          const marker = pending(kind)
          if (!marker || marker.running || now() - marker.lastRun < gapMs) return false
          marker.running = true
          marker.lastRun = now()
          return true
        },
        /** The probe is over: `found` clears the marker. */
        end(kind, found) {
          const marker = markers.get(kind)
          if (!marker) return
          if (found) markers.delete(kind)
          else marker.running = false
        },
        clear(kind) {
          markers.delete(kind)
        },
      }
    }

    const assistRechecks = createRecheckStore()

    /**
     * Open an assisted session: a new session in the chosen workspace (the
     * plugin's own by default), the chosen model (as for a diagnosis: DSH's
     * default is put back), its title, and the kind's prompt sent at once;
     * then the session shows and the settings page closes. The permission
     * preset stays as DSH has it, so DSH asks before each command as usual.
     * Nothing is registered with the plugin. Any failure archives the
     * half-made session and throws `diagnoseReason`.
     * `prepared`: the route's `prepare-assist` answer; `choice`:
     * `{ workspace, model, defaultModel }`.
     * @returns {Promise<{ sessionId: string }>}
     */
    async function runAssistSession({ services, prepared, choice = {}, post, sleep = delay }) {
      if (!prepared?.text) throw diagnoseError('prepare')
      const sessionId = await createChosenSession(services, prepared, choice)
      let reference
      try {
        reference = services.sessions.retain(sessionId, { source: 'dsh-mem0' })
        const binding = (await reference.ready) ?? reference.binding
        await selectChosenModel(services, sessionId, choice, post)
        await nameSendAndShow(services, binding.session, sessionId, prepared.title, prepared.text)
      } catch (error) {
        reference?.release?.()
        await Promise.resolve(services.uiWorkspace.archiveSession?.(sessionId)).catch(() => {})
        throw error?.diagnoseReason ? error : diagnoseError('create', error)
      }
      releaseWhenShown(services, sessionId, reference, { sleep })
      return { sessionId }
    }

    /** The dialog state for a prepared assisted session. Pure. */
    function assistDialogState({ services, prepared, models, kind, before, context = null }) {
      return {
        kind,
        context,
        before: Array.isArray(before) ? before : [],
        prepared,
        view: 'form',
        phase: 'idle',
        message: '',
        workspaces: diagnoseWorkspaceOptions(services, prepared),
        workspace: DIAGNOSE_WORKSPACE,
        models: prepared?.keepsDefaultModel ? models : null,
        model: models?.defaultKey || models?.options?.[0]?.value || '',
      }
    }

    /** The dialog title of a kind: a failed test's entry has its own. Pure. */
    function assistTitleKey(words, context) {
      return context?.entry === 'failure' && words.titleFailure ? words.titleFailure : words.title
    }

    /**
     * What a cloud-embedder session takes along, as chips for the dialog
     * (3a): address, model and the HTTP status. `[]` without context, else
     * `[chips]`. Pure.
     */
    function assistContextChips(context) {
      if (!context) return []
      const chips = [context.baseUrl, context.model, context.status ? `HTTP ${context.status}` : ''].map((value) => String(value ?? '').trim()).filter(Boolean)
      return chips.length ? [chips] : []
    }

    /**
     * The context a cloud-embedder session starts with: `entry` ('failure'
     * from a failed test: question 1 is skipped; 'setup' otherwise), the
     * address and model in the wizard, and the last test's raw error and
     * status. Never the key. Pure.
     */
    function cloudAssistContext(entry, embedder, result) {
      const failed = entry === 'failure' && result && result.ok !== true
      const failure = failed ? result.failure : null
      const error = failed ? [failure?.status ? `HTTP ${failure.status}` : '', failure?.detail || result.error || ''].filter(Boolean).join(' · ') : ''
      // P6: the address without user, password, query or fragment (the route cleans the rest once more).
      const typed = String(embedder?.baseUrl ?? '').trim()
      const baseUrl = /^https?:\/\//i.test(typed) ? typed.replace(/[?#].*$/, '').replace(/^(https?:\/\/)[^/@]*@/i, '$1').replace(/\/+$/, '') : ''
      return {
        entry: failed ? 'failure' : 'setup',
        baseUrl,
        model: String(embedder?.model ?? '').trim(),
        ...(error ? { error } : {}),
        ...(failure?.status ? { status: failure.status } : {}),
      }
    }

    /**
     * The dialog before an assisted session opens, in DiagnoseDialog's
     * markup: workspace, model (when DSH's catalog is readable), Close and
     * the kind's start button; after a failure the reason and the copy
     * button. `dialog`: assistDialogState plus `view: 'loading'`.
     */
    function AssistDialog({ t, dialog, on }) {
      useEffect(() => {
        if (!dialog || typeof document === 'undefined') return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') on.close()
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [dialog])
      if (!dialog) return null
      const words = ASSIST_TEXT[dialog.kind] ?? ASSIST_TEXT[ASSIST_LOCAL_EMBEDDER]
      const opening = dialog.phase === 'opening'
      let body
      if (dialog.view === 'loading') {
        body = [h('p', { key: 'l', className: 'mem0-hint' }, t('dlgLoading'))]
      } else {
        const models = dialog.models
        body = [
          h(
            'label',
            { key: 'w', className: 'mem0-field' },
            h('span', { className: 'mem0-label' }, t('dlgWorkspace')),
            h(
              'select',
              { className: 'mem0-select', value: dialog.workspace, disabled: opening, onChange: (event) => on.set({ workspace: event.target.value }) },
              (dialog.workspaces ?? []).map((option) => h('option', { key: option.value, value: option.value }, option.label)),
            ),
          ),
          models
            ? h(
                'label',
                { key: 'm', className: 'mem0-field' },
                h('span', { className: 'mem0-label' }, t('dlgModel')),
                h(
                  'select',
                  { className: 'mem0-select', value: dialog.model, disabled: opening, onChange: (event) => on.set({ model: event.target.value }) },
                  models.options.map((option) =>
                    h('option', { key: option.value, value: option.value }, option.value === models.defaultKey ? template(t('dlgModelDefault'), { name: option.label }) : `${option.label} · ${option.group}`),
                  ),
                ),
              )
            : null,
          dialog.phase === 'error' && dialog.message ? h('p', { key: 'e', className: 'mem0-error', role: 'status' }, dialog.message) : null,
          h(
            'div',
            { key: 'a', className: 'mem0-modal-actions' },
            dialog.phase === 'error' && dialog.prepared?.text ? h('button', { type: 'button', className: 'mem0-secondary', onClick: on.copy }, t(words.copy)) : null,
            h('button', { type: 'button', className: 'mem0-secondary', onClick: on.close, disabled: opening }, t('dlgClose')),
            h('button', { type: 'button', className: 'mem0-primary', onClick: on.start, disabled: opening, autoFocus: true }, opening ? t('dlgOpening') : t(words.start)),
          ),
        ]
      }
      return h(
        'div',
        { className: 'mem0-modal-bg', onClick: (event) => { if (event.target === event.currentTarget && !opening) on.close() } },
        h(
          'div',
          { className: 'mem0-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mem0-assist-title' },
          h('h3', { id: 'mem0-assist-title' }, t(assistTitleKey(words, dialog.context))),
          h('p', { className: 'mem0-section-hint' }, t(words.intro)),
          ...assistContextChips(dialog.context).map((chips) => h('div', { key: 'chips', className: 'mem0-assist-chips' }, chips.map((text, i) => h('span', { key: i, className: 'mem0-chip' }, text)))),
          ...body,
        ),
      )
    }

    /**
     * State and actions behind an assisted session's button and dialog.
     * `open(before)`: `before` is what the page found so far (the recheck
     * tells new from old by it). Without DSH's session services the button
     * copies the prompt instead (`canOpen` false). Sending or copying arms
     * the kind's recheck. `send` replaces the route call, `clipboard` the
     * browser's (tests).
     */
    function useAssist(ctx, t, kind, { send, clipboard, rechecks = assistRechecks } = {}) {
      const services = useMemo(() => diagnoseServices(ctx), [ctx])
      const [dialog, setDialog] = useState(null)
      const [notice, setNotice] = useState(null)
      const busy = useRef(false)
      const words = ASSIST_TEXT[kind] ?? ASSIST_TEXT[ASSIST_LOCAL_EMBEDDER]
      const patch = (next) => setDialog((previous) => (previous ? { ...previous, ...next } : previous))
      const post = (body) =>
        (send ?? ((payload) => fetchJson(DIAGNOSE_PATH, { method: 'POST', retry: false, headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })))(body).then((answer) => {
          if (answer?.ok === false) throw new Error(answer.error || 'refused')
          return answer
        })
      const prepare = (issueToken = true, context = null) =>
        post({ action: 'prepare-assist', kind, lang: pageLanguage(ctx), ...(issueToken === false ? { issueToken: false } : {}), ...(context ? { context } : {}) })
      const copyText = async (text, before) => {
        try {
          if (!text) throw new Error(t('diagnoseReason_prepare'))
          await (clipboard ?? globalThis.navigator?.clipboard)?.writeText(text)
          rechecks.arm(kind, before)
          setNotice({ phase: 'done', message: t(words.copied) })
        } catch (error) {
          setNotice({ phase: 'error', message: template(t('asstCopyFailed'), { reason: error?.message || '?' }) })
        }
      }
      const open = async (before = [], context = null) => {
        if (busy.current) return
        setNotice(null)
        if (!services) {
          try {
            const prepared = await prepare(true, context)
            await copyText(prepared.text, before)
          } catch (error) {
            setNotice({ phase: 'error', message: template(t('asstCopyFailed'), { reason: error?.message || '?' }) })
          }
          return
        }
        setDialog({ kind, context, view: 'loading', phase: 'idle' })
        try {
          // Defer minting the one-time setup token until the user actually clicks "Start installing".
          const [prepared, models] = await Promise.all([prepare(false, context), diagnoseModelOptions(services)])
          setDialog(assistDialogState({ services, prepared, models, kind, before, context }))
        } catch (error) {
          console.warn('dsh-mem0: could not prepare the assisted session', error)
          setDialog(null)
          setNotice({ phase: 'error', message: template(t(words.failed), { reason: t('diagnoseReason_prepare') }) })
        }
      }
      const start = async () => {
        if (!dialog || dialog.view !== 'form' || !services || busy.current) return
        busy.current = true
        patch({ phase: 'opening', message: '' })
        const models = dialog.models
        const picked = models?.options?.find((option) => option.value === dialog.model)?.selection ?? null
        const fallback = models?.options?.find((option) => option.value === models.defaultKey)?.selection ?? null
        let fresh = null
        try {
          // Mint a fresh one-time setup token right as the install session starts.
          fresh = await prepare(true, dialog.context ?? null)
          patch({ prepared: fresh })
          await runAssistSession({ services, prepared: fresh, choice: { workspace: dialog.workspace, model: picked, defaultModel: fallback }, post })
          rechecks.arm(kind, dialog.before)
          setDialog(null)
        } catch (error) {
          console.warn('dsh-mem0: could not open the assisted session', error)
          const reason = !fresh ? 'prepare' : (error?.diagnoseReason || 'create')
          patch({ phase: 'error', message: template(t(words.failed), { reason: t(`diagnoseReason_${reason}`) }) })
        } finally {
          busy.current = false
        }
      }
      const on = {
        set: patch,
        close: () => {
          if (!busy.current) setDialog(null)
        },
        start: () => void start(),
        copy: () => {
          if (!dialog) return
          const { prepared, before } = dialog
          setDialog(null)
          void copyText(prepared?.text, before)
        },
      }
      return { canOpen: Boolean(services), busy: busy.current || dialog?.phase === 'opening', dialog, notice, on, open, label: t(services ? words.title : words.copy) }
    }

    // ---- local setup wizard (lib/setup-routes.js) ------------------------

    const WIZARD_STEPS = ['embedder', 'llm', 'store', 'selftest', 'migrate']

    function emptyWizardDraft(state) {
      const current = state?.current
      const cloud = state?.recommendations?.cloud?.[0]
      const embedder = current?.embedder?.model
        ? {
            mode: /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(current.embedder.baseUrl || '') ? 'local' : 'cloud',
            provider: current.embedder.provider || 'openai',
            baseUrl: current.embedder.baseUrl || '',
            model: current.embedder.model || '',
            dims: current.embedder.dims || '',
            // The output dimension sent now (dsh_mem0 / profile, or a Mem0-format oss.json's own): shown, and cleared to go native.
            outDims: current.embedder.provider === 'ollama' ? '' : state?.profileDims ? String(state.profileDims) : current.embedder.dims ? String(current.embedder.dims) : '',
            apiKeyRef: current.embedder.apiKeyRef || state?.refs?.embedder || '',
            // A local server with a stored key (API key verification on).
            keyTyped: Boolean(current.embedder.apiKeyRef),
          }
        : { mode: 'cloud', provider: 'openai', baseUrl: cloud?.baseUrl ?? '', model: cloud?.model ?? '', dims: cloud?.dims ?? '', outDims: state?.profileDims ? String(state.profileDims) : '', apiKeyRef: state?.refs?.embedder ?? '' }
      // DSH's current model unless a model of its own was saved before.
      const llm = {
        provider: current?.llm?.provider === 'dsh' || !current?.llm?.model ? 'dsh' : 'openai',
        baseUrl: current?.llm?.baseUrl || '',
        model: current?.llm?.model || '',
        apiKeyRef: current?.llm?.apiKeyRef || state?.refs?.llm || '',
        maxTokens: current?.llm?.maxTokens || 8000,
        reasoningEffort: current?.llm?.reasoningEffort || '',
      }
      return {
        embedder,
        llm,
        storePath: current?.storePath && current.storePath !== '~/.dsh/mem0/memory.sqlite' ? current.storePath : '',
        useLiteralKey: { embedder: false, llm: false },
      }
    }

    /** The draft as the routes take it (no UI-only fields). */
    function wizardPayload(draft) {
      const embedder = { ...draft.embedder }
      delete embedder.mode
      // The output dimension box: empty sends none (the model's own size, dsh_mem0.embedderDims cleared); a value is
      // sent as `dimensions` and saved. A value that is not a whole number in range goes as typed: the route refuses it.
      // Ollama takes no `dimensions` (its box is hidden): never carry a leftover value across.
      const outDims = embedder.provider === 'ollama' ? '' : String(draft.embedder.outDims ?? '').trim()
      delete embedder.outDims
      if (outDims) {
        embedder.dims = outDimsValue(outDims) ?? outDims
        embedder.sendDims = true
      } else {
        delete embedder.sendDims
      }
      // A local server needs no key: drop a leftover credential name.
      // A local OpenAI-compatible server may want one (API key verification
      // on): kept when typed now or stored for it before.
      if (draft.embedder.mode === 'local' && !draft.embedder.keyTyped) embedder.apiKeyRef = ''
      delete embedder.keyTyped
      // DSH's current model: only the choice (and the output budget) goes.
      const llm = draft.llm.provider === 'dsh'
        ? { provider: 'dsh', maxTokens: Number(draft.llm.maxTokens) || undefined }
        : { ...draft.llm, provider: 'openai', maxTokens: Number(draft.llm.maxTokens) || undefined }
      return { embedder, llm, storePath: draft.storePath, storeConfirmed: draft.storeConfirmed === true, useLiteralKey: draft.useLiteralKey }
    }

    /** The output dimension box's value as a number (1–65536), or null (empty or not a whole number in range). Pure. */
    function outDimsValue(value) {
      const text = String(value ?? '').trim()
      if (!/^\d+$/.test(text)) return null
      const n = Number(text)
      return Number.isInteger(n) && n >= 1 && n <= 65536 ? n : null
    }

    /** `provider|origin` of a server (scheme, host and port, a default port left out), as lib/setup-routes.js serverOf compares them. */
    function wizardServer(component, block) {
      const provider = component === 'llm' ? 'openai' : String(block?.provider || 'openai')
      const base = String(block?.baseUrl ?? '').trim()
      if (!base) return `${provider}|default`
      try {
        const url = new URL(base)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return `${provider}|invalid`
        return `${provider}|${url.origin.toLowerCase()}`
      } catch {
        return `${provider}|invalid`
      }
    }

    /** Whether the stored key applies to the draft (same name, provider and host as saved). */
    function storedKeyApplies(state, component, block) {
      const saved = state?.current?.[component]
      const info = state?.credentials?.[component]
      if (!saved || !info?.configured || !block?.apiKeyRef) return false
      return info.ref === block.apiKeyRef && (saved.apiKeyRef || '') === block.apiKeyRef && wizardServer(component, saved) === wizardServer(component, block)
    }

    /**
     * Why a model server call failed, in the page language, with what to do
     * next: from the route's structured `failure` (lib/setup-wizard.js
     * failureOf), never from its English text. Pure, for tests.
     */
    function failureText(t, failure) {
      if (!failure?.reason) return ''
      if (failure.reason === 'dsh') {
        const code = String(failure.code || '')
        const key = code && t(`wzFailDsh_${code}`) !== `wzFailDsh_${code}` ? `wzFailDsh_${code}` : 'wzFailDsh_other'
        return template(t(key), { model: failure.model || t('wzLlmDshModelAny'), code: code || '?' })
      }
      const service = failure.service || ''
      const values = {
        service,
        endpoint: failure.endpoint || '',
        status: failure.status ?? '',
        detail: failure.detail ? template(t('wzFailDetail'), { detail: failure.detail }) : '',
        example: failure.suggestedBaseUrl || `${failure.origin || 'http://127.0.0.1:8000'}/v1`,
        seconds: Number.isFinite(failure.timeoutMs) ? Math.max(0.1, Math.round(failure.timeoutMs / 100) / 10) : '?',
        starters: t(failure.platform === 'darwin' ? 'wzStartersMac' : 'wzStarters'),
        file: failure.keyFile || '~/.omlx/settings.json',
      }
      const named = (key) => (service ? key : `${key}Any`)
      let key
      switch (failure.reason) {
        case 'auth': {
          // Where each service keeps its key: oMLX settings.json, LM Studio
          // Developer → Server Settings; Ollama has none (a proxy asks).
          const id = failure.serviceId ?? ''
          key = id === 'omlx' ? (failure.keySent ? 'wzFail_authKeyOmlx' : 'wzFail_authOmlx')
            : id === 'lmstudio' ? (failure.keySent ? 'wzFail_authKeyLmStudio' : 'wzFail_authLmStudio')
              : id.startsWith('ollama') ? 'wzFail_authOllama'
                : failure.keySent ? 'wzFail_authKeyAny' : 'wzFail_authAny'
          break
        }
        case 'not_found':
          key = failure.suggestedBaseUrl ? 'wzFail_notFoundSuggest' : failure.provider === 'ollama' ? 'wzFail_notFoundOllama' : named('wzFail_notFound')
          break
        case 'refused':
          key = failure.local ? named('wzFail_refused') : 'wzFail_refusedRemote'
          break
        case 'timeout':
          key = failure.local ? named('wzFail_timeout') : 'wzFail_timeoutRemote'
          break
        case 'http':
          key = named('wzFail_http')
          break
        case 'bad_response':
          key = 'wzFail_badResponse'
          break
        case 'bad_url':
          key = 'wzFail_badUrl'
          break
        default:
          key = 'wzFail_network'
      }
      return template(t(key), values)
    }

    /** One probe line's state: what the page shows after the label and port. */
    function probeLineText(t, service) {
      if (service.ok) return template(t('wzServiceUp'), { label: service.label, port: service.port, count: service.models?.length ?? 0 })
      const reason = service.failure?.reason
      const text = reason === 'refused'
        ? template(t('wzProbeRefused'), { label: service.label })
        : reason === 'timeout'
          ? template(t('wzProbeTimeout'), { label: service.label })
          : service.failure ? failureText(t, service.failure) : String(service.error ?? '')
      return template(t('wzServiceDown'), { label: service.label, port: service.port, error: text })
    }

    /** What a click on "Read the key from oMLX" or "Show the settings file" gave. Pure, for tests. */
    function omlxActionText(t, result) {
      if (!result) return ''
      const values = { file: result.file ?? '', code: result.code ?? '' }
      if (result.action === 'reveal') {
        if (!result.ok) return template(t('wzOmlxReveal_missing_file'), values)
        return template(t(result.revealed ? 'wzOmlxRevealed' : 'wzOmlxFileAt'), values)
      }
      if (result.ok) return template(t('wzOmlxReadOk'), values)
      const key = `wzOmlxRead_${result.reason}`
      return template(t(key) !== key ? t(key) : t('wzOmlxRead_read_error'), values)
    }

    /** Whether an element is in the document and laid out (not in a hidden panel or tab). */
    function elementShown(element) {
      try {
        return Boolean(element?.isConnected && element.getClientRects().length > 0 && (typeof document === 'undefined' || document.visibilityState !== 'hidden'))
      } catch {
        return false
      }
    }

    /** Order of local services of one standing: Ollama, oMLX, LM Studio, then any other. */
    const SERVICE_RANK = { ollama: 0, omlx: 1, lmstudio: 2 }

    function serviceRank(service) {
      const kind = String(service?.kind ?? service?.id ?? '').replace(/-.*$/, '')
      return SERVICE_RANK[kind] ?? 3
    }

    /** Whether the wizard can fill a probed service in: it lists models, or it runs but needs a key. */
    function usableService(service) {
      return Boolean((service?.ok && service.models?.length) || service?.needsKey)
    }

    /**
     * The service the wizard fills in after a probe, or null. Only when the
     * address is empty or one of the probed ones (a typed address is kept).
     * Among those listing models or needing a key: with `before` (the ids
     * running when "Let DSH install it" was clicked), a new one first; then
     * one listing embedding models, one listing any, one that needs a key;
     * then Ollama, oMLX, LM Studio; then probe order. Pure, for tests.
     */
    function probeAutofill(services, embedder, { before } = {}) {
      const list = Array.isArray(services) ? services : []
      const current = String(embedder?.baseUrl ?? '').trim()
      if (current && !list.some((service) => service.baseUrl === current)) return null
      const earlier = Array.isArray(before) ? new Set(before) : null
      const standing = (service) => (service.ok && service.embeddingModels?.length ? 0 : service.ok && service.models?.length ? 1 : 2)
      const ranked = list
        .map((service, index) => ({ service, index }))
        .filter(({ service }) => usableService(service))
        .sort((a, b) =>
          (earlier ? Number(earlier.has(a.service.id)) - Number(earlier.has(b.service.id)) : 0)
          || standing(a.service) - standing(b.service)
          || serviceRank(a.service) - serviceRank(b.service)
          || a.index - b.index)
      return ranked[0]?.service ?? null
    }

    /** The embedding model to fill in: a bge-m3 one when listed (bge-m3:latest, bge-m3-mlx-6bit…), else the first. Pure. */
    function preferredEmbeddingModel(service) {
      const list = Array.isArray(service?.embeddingModels) ? service.embeddingModels : []
      return list.find((name) => /bge-m3/i.test(String(name))) ?? list[0] ?? ''
    }

    /**
     * The model lists of one answer (a probe result or "List models"): the
     * embedding models, and the rest ("maybe not an embedding model") only
     * when the server named some. Pure.
     */
    function embedderModelLists(result) {
      const embedding = Array.isArray(result?.embeddingModels) ? result.embeddingModels : []
      const all = Array.isArray(result?.models) ? result.models : []
      if (embedding.length === 0) return { embedder: all, embedderOther: [] }
      return { embedder: embedding, embedderOther: all.filter((name) => !embedding.includes(name)) }
    }

    /** Options of the embedding model select: embedding models first, the others after, in a group of their own. Pure. */
    function embedderModelOptions(t, models) {
      const other = models.embedderOther ?? []
      const options = [{ value: '', label: '—' }]
      if (other.length === 0) return [...options, ...models.embedder.map((name) => ({ value: name, label: name }))]
      return [
        ...options,
        { label: t('wzModelsEmbeddingGroup'), options: models.embedder.map((name) => ({ value: name, label: name })) },
        { label: t('wzModelsOtherGroup'), options: other.map((name) => ({ value: name, label: name })) },
      ]
    }

    /** Whether "Let DSH install it" shows: probed, and nothing running at all (listing, needing a key, or answering). Pure. */
    function showInstallHelp(services) {
      return Array.isArray(services) && !services.some((service) => service?.ok || service?.needsKey || service?.running)
    }

    /** Whether "Let DSH switch the embedding model" shows: a service is there (listing, needing a key, or answering). Pure. */
    function showSwitchHelp(services) {
      return Array.isArray(services) && services.some((service) => service?.ok || service?.needsKey || service?.running)
    }

    /** Ids of the services running now: what a recheck compares with. Pure. */
    function runningServiceIds(services) {
      return (Array.isArray(services) ? services : []).filter((service) => service?.ok || service?.running).map((service) => service.id)
    }

    /**
     * Whether `mem0_apply_setup` already saved a setup of `kind` after the
     * user started an assisted session (`since`, ms). Pure.
     */
    function isAppliedSince(applied, since, kind = 'embedder') {
      const at = Date.parse(applied?.at ?? '')
      return Boolean(applied && applied.kind === kind && Number.isFinite(at) && Number.isFinite(since) && at >= since - 1000)
    }

    /** Text of the dismissible "configured by AI setup session" notice. Pure. */
    function appliedSetupText(t, applied) {
      if (!applied) return ''
      if (applied.kind === 'server') {
        const endpoint = applied.endpoint || applied.baseUrl
        if (!endpoint) return ''
        return template(t('asstAppliedServerBanner'), { endpoint, time: activityTime(applied.at) })
      }
      if (!applied.model) return ''
      const service = applied.service || (applied.provider === 'ollama' ? 'Ollama' : t('asstAppliedOpenAi'))
      return template(t('asstAppliedBanner'), { service, model: applied.model, time: activityTime(applied.at) })
    }

    /** Dismissible notice shown on the settings page / wizard after `mem0_apply_setup` succeeds. */
    function AppliedSetupBanner({ t, applied, onDismiss }) {
      const text = appliedSetupText(t, applied)
      if (!text) return null
      return h(
        'div',
        { className: 'mem0-applied-banner', role: 'status' },
        h('span', { className: 'mem0-dot ok', 'aria-hidden': true }),
        h('span', { className: 'mem0-applied-banner-text' }, text),
        onDismiss
          ? h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => onDismiss(applied.at) }, t('asstAppliedDismiss'))
          : null,
      )
    }

    /**
     * Whether the wizard draft carries unsaved edits beyond simply switching
     * to the empty local-model view to start an install session. Pure.
     */
    function hasUnsavedWizardDraft(draft, baseline, keys = null) {
      if (keys && (String(keys.embedder ?? '').trim() || String(keys.llm ?? '').trim())) return true
      if (!draft || !baseline) return false
      if (String(draft.storePath ?? '') !== String(baseline.storePath ?? '')) return true
      for (const field of ['provider', 'baseUrl', 'model', 'apiKeyRef', 'maxTokens', 'reasoningEffort']) {
        if (String(draft.llm?.[field] ?? '') !== String(baseline.llm?.[field] ?? '')) return true
      }
      const emptyLocalSwitch = draft.embedder?.mode === 'local'
        && !String(draft.embedder?.baseUrl ?? '').trim()
        && !String(draft.embedder?.model ?? '').trim()
        && !String(draft.embedder?.dims ?? '').trim()
      if (emptyLocalSwitch) return false
      for (const field of ['mode', 'provider', 'baseUrl', 'model', 'dims', 'outDims', 'apiKeyRef']) {
        if (String(draft.embedder?.[field] ?? '') !== String(baseline.embedder?.[field] ?? '')) return true
      }
      return false
    }

    /**
     * Refresh the wizard draft from newly saved settings after `mem0_apply_setup`
     * succeeds; flags `draftRefreshed` when the user had unsaved edits. Pure.
     */
    function syncWizardDraftOnApplied({ currentDraft, baselineDraft, nextState, keys } = {}) {
      const refreshed = emptyWizardDraft(nextState)
      return {
        draft: refreshed,
        baseline: refreshed,
        draftRefreshed: hasUnsavedWizardDraft(currentDraft, baselineDraft, keys),
      }
    }

    /** A route's failure in the page language; the server's English text after it. */
    /** A save job's end as a save answer: its result, or why it failed (or stopped being followed). Pure. */
    function saveJobOutcome(job) {
      if (job?.state === 'done') return job.result
      return { ok: false, step: job?.error?.step ?? 'reembed', code: job?.error?.code ?? null, error: job?.error?.message ?? '' }
    }

    function wizardError(t, result) {
      if (result?.failure?.reason) return failureText(t, result.failure)
      const code = result?.code
      const key = code ? `wzErr_${code}` : ''
      const local = key && t(key) !== key ? t(key) : ''
      const detail = String(result?.error ?? result?.message ?? '')
      if (local) return detail ? `${local} (${detail})` : local
      return template(t('wzFailed'), { error: detail })
    }

    function wizardStepName(t, name) {
      const key = `wzStepName_${name}`
      return name && t(key) !== key ? t(key) : String(name ?? '?')
    }

    function wizardKeys(keys) {
      const out = {}
      if (keys.embedder.trim()) out.embedder = keys.embedder.trim()
      if (keys.llm.trim()) out.llm = keys.llm.trim()
      return out
    }

    function storeCheckText(t, result) {
      if (!result) return ''
      if (!result.writable) return template(t('wzStoreNotWritable'), { path: result.path, error: result.error ?? '' })
      if (result.kind === 'sync') return template(t('wzStoreSync'), { path: result.path, provider: result.provider ?? '' })
      if (result.kind === 'network') return template(t('wzStoreNetwork'), { path: result.path })
      if (result.kind === 'unverified') return template(t('wzStoreUnverified'), { path: result.path, reason: result.reason ?? '' })
      if (result.kind === 'external') return template(t('wzStoreExternal'), { path: result.path })
      return template(t('wzStoreOk'), { path: result.path })
    }

    /**
     * What the LLM step shows for a test result, next to the test button:
     * `{ ok, badge, facts, details[], reason, advice[] }`. Pure, for tests.
     */
    function llmTestView(t, result) {
      if (!result) return null
      const stats = result.stats ?? {}
      const details = []
      if (stats.finishReason) details.push(template(t('wzLlmFinish'), { reason: stats.finishReason }))
      if (Number.isInteger(stats.completionTokens) || Number.isInteger(stats.maxTokens)) {
        let line = template(t('wzLlmOutput'), { used: stats.completionTokens ?? '?', max: stats.maxTokens ?? '?' })
        if (stats.reasoningTokens > 0) line += template(t('wzLlmReasoning'), { tokens: stats.reasoningTokens })
        details.push(line)
      }
      if (Number.isInteger(stats.promptTokens)) details.push(template(t('wzLlmPrompt'), { tokens: stats.promptTokens }))
      if (Number.isFinite(result.ms)) details.push(template(t('wzLlmTime'), { ms: result.ms }))
      if (result.via === 'dsh' && result.model) details.unshift(template(t('wzLlmDshUsed'), { model: result.model }))
      if (result.ok) {
        return { ok: true, badge: t('wzLlmPassed'), facts: template(t('wzLlmFacts'), { facts: result.facts ?? 0 }), details, reason: '', advice: llmAdvice(t, result.advice) }
      }
      let reason
      let advice = llmAdvice(t, result.advice)
      if (result.reason) {
        reason = t(`wzReason_${result.reason}`) !== `wzReason_${result.reason}` ? t(`wzReason_${result.reason}`) : result.reason
        if (advice.length === 0) advice = [t(result.reason === 'empty' ? 'wzAdviceEmpty' : result.reason === 'refusal' ? 'wzAdviceRefusal' : 'wzAdviceGeneric')]
      } else {
        reason = result.authFailed && !result.failure ? t('wzAuthFailed') : wizardError(t, result)
        // A failure's text says what to do next already.
        if (advice.length === 0 && !result.failure?.reason) {
          advice = [t(
            result.authFailed ? 'wzAdviceAuth'
              : result.code === 'ETIMEDOUT' ? 'wzAdviceTimeout'
                : result.code === 'NETWORK_ERROR' ? 'wzAdviceNetwork'
                  : result.status === 404 ? 'wzAdviceNotFound'
                    : 'wzAdviceGeneric',
          )]
        }
      }
      return { ok: false, badge: t('wzLlmFailed'), facts: '', details, reason: template(t('wzLlmReason'), { reason }), advice }
    }

    /** The LLM test result: a green or red card right under the test button. */
    function LlmTestResult({ t, result }) {
      const view = llmTestView(t, result)
      if (!view) return null
      return h('div', { className: 'mem0-wz-result', 'data-ok': view.ok ? 'true' : 'false', role: 'status', 'aria-live': 'polite' },
        h('p', { className: 'mem0-wz-result-title' }, `${view.ok ? '✓' : '✗'} ${view.badge}${view.facts ? ` · ${view.facts}` : ''}`),
        view.details.length ? h('p', { className: 'mem0-wz-result-meta' }, view.details.join(' · ')) : null,
        view.reason ? h('p', { className: 'mem0-wz-result-line' }, view.reason) : null,
        ...view.advice.map((line, i) => h('p', { key: `advice-${i}`, className: 'mem0-wz-result-line' }, template(t('wzLlmSuggest'), { advice: line }))),
        h('p', { className: 'mem0-wz-result-keep' }, t('wzLlmKeep')),
      )
    }

    function llmAdvice(t, advice) {
      const map = { 'raise-max-tokens': 'wzAdviceRaise', 'lower-effort': 'wzAdviceEffort', 'json-mode': 'wzAdviceJson', 'other-model': 'wzAdviceOtherModel' }
      return (advice ?? []).map((code) => (map[code] ? t(map[code]) : '')).filter(Boolean)
    }

    function migrationText(t, report) {
      return template(t('wzMigrated'), {
        imported: report.imported ?? 0,
        vectors: report.vectors === 'copied' ? t('wzVectorsCopied') : t('wzVectorsRecomputed'),
        skipped: report.skippedExisting ?? 0,
        empty: report.skippedEmpty ?? 0,
      })
    }

    function ReservedPortHint({ t, hint }) {
      if (!hint?.command) return null
      return h(
        'div',
        { className: 'mem0-hint mem0-wz-note' },
        h('span', null, t('wzReserved')),
        h('code', { className: 'mem0-wz-code' }, hint.command),
      )
    }

    function ResultLine({ ok, text }) {
      if (!text) return null
      return h('p', { className: ok ? 'mem0-wz-ok' : 'mem0-error' }, text)
    }

    /** "Change to …/v1" after a 404 from an address without a path. */
    function SuggestedUrl({ t, failure, onUse }) {
      const url = failure?.suggestedBaseUrl
      if (!url) return null
      return h('div', { className: 'mem0-wz-row' }, h('button', { type: 'button', className: 'mem0-secondary', onClick: () => onUse(url) }, template(t('wzUseSuggested'), { url })))
    }

    // ---- cloud embedding endpoints (lib/embed-endpoints.js) ---------------
    // The setup route sends that module's table as `state.endpoints`, and a
    // failed embedder test carries its `advice` in both languages: the page
    // shows those texts and never keeps its own copy of them.

    /** One line of the endpoint table in the page language, filled in. Pure. */
    function endpointLine(knowledge, lang, key, values) {
      const table = knowledge?.text?.[lang] ?? knowledge?.text?.en ?? {}
      return template(table[key] ?? knowledge?.text?.en?.[key] ?? key, values ?? {})
    }

    /** Input events that bring a whole text in at once (a paste, a drop): the box's address is cut back after them. */
    const PASTE_INPUT_TYPES = new Set(['insertFromPaste', 'insertFromPasteAsQuotation', 'insertFromDrop', 'insertFromYank', 'insertReplacementText'])

    /**
     * A typed or pasted address without the trailing path Mem0 appends
     * (`/embeddings`, the table's `embedPath`): `{ url, stripped }`. Only that
     * path is cut; a trailing slash being typed stays. `inputType`: the input
     * event's (LOW-2): typing (`insertText`, a deletion, …) is left as typed,
     * so "…/embeddings-v2" can be written and edited; a paste or drop is cut.
     * No event known (a value set otherwise): cut. Pure.
     */
    function stripEmbedPath(value, knowledge, inputType) {
      const suffix = String(knowledge?.embedPath || '/embeddings').toLowerCase()
      const raw = String(value ?? '')
      if (typeof inputType === 'string' && inputType && !PASTE_INPUT_TYPES.has(inputType)) return { url: raw, stripped: false }
      const trimmed = raw.trim().replace(/\/+$/, '')
      if (!trimmed.toLowerCase().endsWith(suffix)) return { url: raw, stripped: false }
      let url = trimmed
      while (url.toLowerCase().endsWith(suffix)) url = url.slice(0, -suffix.length).replace(/\/+$/, '')
      return { url, stripped: true }
    }

    /** Whether steps 2 and 3 (LLM, memory file) carry unsaved edits. Pure. */
    function llmOrStoreChanged(draft, baseline, keys = null) {
      if (keys && String(keys.llm ?? '').trim()) return true
      if (!draft || !baseline) return false
      if (String(draft.storePath ?? '') !== String(baseline.storePath ?? '')) return true
      return ['provider', 'baseUrl', 'model', 'apiKeyRef', 'maxTokens', 'reasoningEffort'].some((field) => String(draft.llm?.[field] ?? '') !== String(baseline.llm?.[field] ?? ''))
    }

    /**
     * What "Save and migrate" does after an embedder test passed with a new
     * model while the store holds memories of another one (`storeMismatch`):
     * `{ mode: 'jump', count }` when a saved setup exists and only the
     * embedding model changed (steps 2 and 3 untouched): the button goes to
     * step 4; `{ mode: 'remind', count }` on a first setup or with steps 2/3
     * edited too: only a reminder, no jump. Null: nothing to migrate. Pure.
     */
    function saveMigrateMode({ state, draft, baseline, keys, result } = {}) {
      const count = Number(result?.storeMismatch?.memories) || 0
      if (!result?.ok || count <= 0) return null
      // Tested against another memory file (step 3 changed since): its count says nothing; saving checks again.
      if (typeof result.testedStorePath === 'string' && result.testedStorePath !== String(draft?.storePath ?? '')) return null
      const saved = Boolean(state?.current?.embedder?.model)
      return { mode: saved && !llmOrStoreChanged(draft, baseline, keys) ? 'jump' : 'remind', count }
    }

    /** Whether the wizard holds an embedding model other than the saved one (4d). Pure. */
    /**
     * The fields a "Suggested service" choice sets. "Other" empties address,
     * model and dimensions, so the choice sticks (it is derived from them)
     * and the boxes are ready to type into. Pure.
     */
    function presetPatch(id, cloud) {
      if (id === 'custom') return { provider: 'openai', baseUrl: '', model: '', dims: '' }
      const item = cloud.find((entry) => entry.id === id)
      return item ? { provider: 'openai', baseUrl: item.baseUrl, model: item.model, dims: item.dims } : null
    }

    /** A 401/403 test marks the key field right away (prototype 2b). Pure. */
    /** Whether a key written in the settings file is used again: the same address as the plugin compares it (trimmed, no trailing /). Pure. */
    function sameLiteralAddress(saved, typed) {
      const base = (value) => String(value ?? '').trim().replace(/\/+$/, '')
      return Boolean(base(saved)) && base(saved) === base(typed)
    }

    function keyAttentionFor(result) {
      return result?.ok !== true && result?.advice?.en?.kind === 'auth'
    }

    function hasUnsavedEmbedder(state, draft, baseline) {
      if (!state?.current?.embedder?.model || !draft?.embedder || !baseline?.embedder) return false
      // "Other" empties the boxes: nothing typed yet is no new model.
      if (!String(draft.embedder.model ?? '').trim()) return false
      return ['provider', 'baseUrl', 'model', 'outDims'].some((field) => String(draft.embedder[field] ?? '').trim() !== String(baseline.embedder[field] ?? '').trim())
    }

    /**
     * The wizard's steps: four, plus "Import from old Qdrant" only while an
     * old Qdrant setup is found and nothing was imported yet (or the user
     * asked for it from Maintenance: `showImport`). Pure.
     */
    function wizardSteps(state, { showImport = false } = {}) {
      return qdrantImportPending(state) || showImport ? WIZARD_STEPS : WIZARD_STEPS.filter((name) => name !== 'migrate')
    }

    /**
     * Whether an old Qdrant setup waits to be imported: oss.json names a
     * Qdrant server (or folder), or settings only earlier versions had are
     * set, and the store was never filled from Qdrant. A local backend
     * alone is no sign of Qdrant. Pure.
     */
    function qdrantImportPending(state) {
      const legacy = state?.legacy
      return Boolean((legacy?.detected || (legacy?.possible && legacy?.reason === 'old-settings')) && !state?.migration)
    }

    /** Step button labels: step 4 renamed while a model change waits; 2 and 3 marked kept on a jump. Pure. */
    function wizardStepLabels(t, steps, migrate) {
      const keys = { embedder: 'wzStepEmbedder', llm: 'wzStepLlm', store: 'wzStepStore', selftest: migrate ? 'wzStepSelfTestMigrate' : 'wzStepSelfTest', migrate: 'wzStepMigrate' }
      return steps.map((name, i) => {
        const base = t(keys[name])
        const label = migrate?.mode === 'jump' && (name === 'llm' || name === 'store') ? template(t('wzStepCarried'), { name: base }) : base
        return { name, label: `${i + 1}. ${label}` }
      })
    }

    /**
     * What the embedder step shows for a test result. Pure, for tests:
     * `{ ok, line, sub?, dimsDiffer?, migrate?, primary?, secondary?, kind?,
     * details: [[label, value]] }`. A failure's line and buttons come from
     * the route's `advice` (lib/embed-endpoints.js) in the page language;
     * a connection that never answered keeps the page's own, more specific
     * text (failureText). `credential`: the credential name, for Details.
     */
    function embedResultView({ t, lang = 'en', knowledge, result, migrate = null, credential = '' } = {}) {
      if (!result) return null
      const L = (key, values) => endpointLine(knowledge, lang, key, values)
      const details = []
      if (result.request?.url) details.push([L('detailRequest'), `${result.request.method || 'POST'} ${result.request.url} · ${result.request.model ?? ''}`])
      if (result.baseUrlFixed) details.push([L('detailFirstRequest'), `POST ${String(result.baseUrlFixed.from).replace(/\/+$/, '')}/embeddings → HTTP ${result.baseUrlFixed.firstStatus}`])
      // E4: the address with /v1 was the second request (the retry); the first is the request line above.
      if (result.triedV1?.url) details.push([L('detailTriedV1'), `POST ${result.triedV1.url}/embeddings → ${result.triedV1.status ? `HTTP ${result.triedV1.status}` : result.triedV1.reason ?? '?'}`])
      if (credential) details.push([L('detailCredential'), credential])
      if (result.ok) {
        return {
          ok: true,
          line: template(t('wzEmbedOk'), { dims: result.dims }),
          sub: result.baseUrlFixed ? L('urlFixed', { url: result.baseUrlFixed.to }) : '',
          dimsDiffer: result.dimsDiffer ? template(t('wzDimsDiffer'), result.dimsDiffer) : '',
          migrate,
          details,
        }
      }
      const advice = result.advice?.[lang] ?? result.advice?.en ?? null
      const failure = result.failure
      // Never reached the service (refused, bad address, wrong answer shape):
      // the page's own text says which service and how to start it.
      const ownText = failure?.reason && ['refused', 'bad_url', 'bad_response', 'network'].includes(failure.reason) && advice?.kind === 'other'
      const line = ownText ? failureText(t, failure) : advice?.text || (result.authFailed && !failure ? t('wzAuthFailed') : wizardError(t, result))
      const raw = [failure?.status ? `HTTP ${failure.status}` : '', failure?.detail || result.error || ''].filter(Boolean).join(' · ')
      if (raw) details.push([L('detailRaw'), raw])
      if (advice?.official) details.push([L('detailOfficial'), `${advice.official.baseUrl} · ${advice.official.model}`])
      return {
        ok: false,
        kind: advice?.kind ?? 'other',
        line,
        sub: result.baseUrlFixed ? L('urlFixed', { url: result.baseUrlFixed.to }) : '',
        primary: advice?.primary ?? null,
        secondary: advice?.secondary ?? null,
        details,
      }
    }

    /**
     * The embedder test result card (embedResultView): the one line, the
     * address fix, "Save and migrate" or its reminder, a failure's buttons,
     * and Details (collapsed).
     */
    function EmbedTestResult({ t, view, busy, details, onAction, onSaveMigrate, assist = null }) {
      if (!view) return null
      const migrate = view.ok ? view.migrate : null
      return h('div', { className: 'mem0-wz-result', 'data-ok': view.ok ? 'true' : 'false', role: 'status', 'aria-live': 'polite' },
        h('p', { className: 'mem0-wz-result-title' }, `${view.ok ? '✓' : '✗'} ${view.line}`),
        view.sub ? h('p', { className: 'mem0-wz-result-line' }, view.sub) : null,
        view.dimsDiffer ? h('p', { className: 'mem0-wz-result-line' }, view.dimsDiffer) : null,
        migrate?.mode === 'jump'
          ? h('div', { className: 'mem0-wz-row' },
              h('button', { type: 'button', className: 'mem0-primary', disabled: Boolean(busy), onClick: onSaveMigrate }, template(t('wzSaveMigrate'), { count: migrate.count })),
              h('span', { className: 'mem0-wz-result-note' }, t('wzJumpHint')),
            )
          : null,
        migrate?.mode === 'remind' ? h('p', { className: 'mem0-wz-result-line' }, template(t('wzRemindMigrate'), { count: migrate.count })) : null,
        !view.ok && (view.primary || view.secondary || assist)
          ? h('div', { className: 'mem0-wz-row' },
              view.primary ? h('button', { type: 'button', className: 'mem0-primary', disabled: Boolean(busy), onClick: () => onAction(view.primary) }, view.primary.label) : null,
              view.secondary ? h('button', { type: 'button', className: 'mem0-secondary', disabled: Boolean(busy), onClick: () => onAction(view.secondary) }, view.secondary.label) : null,
              // Every failure on the cloud page: "Let DSH find out why" (2a-2e).
              assist ? h('button', { type: 'button', className: 'mem0-secondary', 'data-assist': 'cloud', disabled: Boolean(busy || assist.busy), onClick: assist.onOpen }, `✦ ${assist.label}`) : null,
            )
          : null,
        h(WizardDetails, { label: details, rows: view.details }),
      )
    }

    /** A collapsed "Details" list of label/value rows. */
    function WizardDetails({ label, rows }) {
      if (!rows?.length) return null
      return h('details', { className: 'mem0-wz-details' },
        h('summary', null, label),
        h('dl', null, ...rows.flatMap(([name, value], i) => [h('dt', { key: `t${i}` }, name), h('dd', { key: `d${i}` }, value)])),
      )
    }

    /** The old → new embedding model line of step 4 while a model change waits. */
    function ModelChangeLine({ t, from, to }) {
      if (!from?.model || !to?.model) return null
      const label = (item) => `${item.model}${item.dims ? ` (${item.dims})` : ''}`
      return h('p', { className: 'mem0-wz-change' }, t('wzModelChange'), h('code', null, label(from)), ' → ', h('code', null, label(to)))
    }

    /**
     * The draft a cloud-embedder session kept (lib/setup-apply.js
     * stageDraftEmbedder), when the wizard has not loaded it yet: the
     * route's `pendingEmbedderDraft` (kept apart from the embedder awaiting
     * its re-embedding confirmation, P4), else null. Pure.
     */
    function dshDraftToLoad(state, seenAt) {
      const pending = state?.pendingEmbedderDraft
      if (!pending?.wizard || !pending.at || pending.at === seenAt || !pending.baseUrl || !pending.model) return null
      return pending
    }

    /**
     * The embedder fields of the wizard with DSH's draft filled in, no key. The credential name is the draft's
     * (P7): none for Ollama, else the draft's or the wizard's own (`ownRef`, for a key typed now), never the one
     * the wizard held for the previous address. Pure.
     */
    function dshDraftEmbedder(current, pending, ownRef = '', profileDims = null) {
      const local = pending.provider === 'ollama'
      return {
        ...current,
        mode: local ? 'local' : 'cloud',
        provider: pending.provider === 'ollama' ? 'ollama' : 'openai',
        baseUrl: pending.baseUrl,
        model: pending.model,
        dims: '',
        outDims: !local && profileDims ? String(profileDims) : '',
        apiKeyRef: local ? '' : pending.apiKeyRef || ownRef || '',
      }
    }

    /** The line above the cloud page while DSH's draft shows (3d / 3e). `{ phase, key }` or null. Pure. */
    function dshDraftLine(dshDraft) {
      if (!dshDraft?.phase) return null
      const key = dshDraft.phase === 'testing' ? 'wzDshDraftTesting' : dshDraft.phase === 'ok' ? 'wzDshDraftOk' : 'wzDshDraftFailed'
      return { phase: dshDraft.phase, key }
    }

    function SetupWizard({ t, ctx, backend, onClose, onEnable, onAppliedChange, onPendingModel, jump, onJumpDone, draftAt = null }) {
      const [state, setState] = useState(null)
      const [loadError, setLoadError] = useState('')
      const [step, setStep] = useState('embedder')
      const [draft, setDraft] = useState(null)
      const [keys, setKeys] = useState({ embedder: '', llm: '' })
      const [busy, setBusy] = useState('')
      const [results, setResults] = useState({})
      const [services, setServices] = useState(null)
      const [models, setModels] = useState({ embedder: [], embedderOther: [], llm: [] })
      const [qdrant, setQdrant] = useState({ url: '', collection: '', copyVectors: false })
      const [skipped, setSkipped] = useState(false)
      // Declared with the other hooks, above the early returns below.
      const [reembedAsk, setReembedAsk] = useState(null)
      // The "LLM not tested" notice was shown once for this step visit.
      const [untestedWarned, setUntestedWarned] = useState(false)
      // DSH's current model (names only), refreshed while the LLM step shows it.
      const [dshModel, setDshModel] = useState(null)
      const lastDshName = useRef(null)
      const draftRef = useRef(null)
      const keysRef = useRef(keys)
      const baselineDraftRef = useRef(null)
      const seenAppliedAtRef = useRef(null)
      draftRef.current = draft
      keysRef.current = keys
      const followsDshNow = step === 'llm' && draft?.llm?.provider === 'dsh'
      useEffect(() => {
        if (!followsDshNow) return undefined
        let stopped = false
        const refresh = async () => {
          try {
            const data = await fetchJson(SETUP_PATH, { method: 'POST', retry: false, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'dshModel' }) })
            if (stopped || !data?.dshModel) return
            // Another model now: earlier test results were for the old one.
            const name = data.dshModel.name ?? ''
            if (lastDshName.current !== null && lastDshName.current !== name) {
              // Tests still out were for the old model too (LOW-3, L8).
              llmTestSeq.current += 1
              selfTestSeq.current += 1
              setResults((current) => ({ ...current, llm: null, selftest: null }))
            }
            lastDshName.current = name
            setDshModel(data.dshModel)
          } catch {
            // the last known model stays shown
          }
        }
        void refresh()
        const timer = setInterval(() => void refresh(), 3000)
        return () => {
          stopped = true
          clearInterval(timer)
        }
      }, [followsDshNow])

      // A background read already out is shared (coming back runs two checks at once: one request for both).
      const backgroundRead = useRef(null)
      const load = useCallback(async ({ background = false } = {}) => {
        if (background) {
          if (!backgroundRead.current) {
            backgroundRead.current = loadNow({ background: true }).finally(() => {
              backgroundRead.current = null
            })
          }
          return backgroundRead.current
        }
        return loadNow({ background: false })
      }, [])
      const loadNow = async ({ background = false } = {}) => {
        try {
          const data = await fetchJson(SETUP_PATH)
          setState(data)
          const appliedAt = data?.appliedSetup?.at ?? null
          if (!draftRef.current) {
            const initial = emptyWizardDraft(data)
            baselineDraftRef.current = initial
            seenAppliedAtRef.current = appliedAt
            setDraft(initial)
          } else if (appliedAt && appliedAt !== seenAppliedAtRef.current) {
            // AI install session saved a newer config: auto-refresh the draft so
            // stale/empty fields cannot overwrite it, and inform the user if
            // they had unsaved edits.
            const synced = syncWizardDraftOnApplied({
              currentDraft: draftRef.current,
              baselineDraft: baselineDraftRef.current,
              nextState: data,
              keys: keysRef.current,
            })
            baselineDraftRef.current = synced.baseline
            seenAppliedAtRef.current = appliedAt
            setDraft(synced.draft)
            setKeys({ embedder: '', llm: '' })
            // Every result was about the draft before the new settings: none stays, and tests still out are dropped.
            embedderTestSeq.current += 1
            selfTestSeq.current += 1
            llmTestSeq.current += 1
            setResults((current) => ({
              ...current,
              embedder: null,
              llm: null,
              selftest: null,
              save: null,
              keyAttention: false,
              dshDraft: null,
              assistFound: null,
              draftRefreshed: synced.draftRefreshed,
            }))
          }
          setQdrant((current) => current.url || current.collection
            ? current
            : { url: data?.legacy?.endpoint ?? '', collection: data?.legacy?.collection ?? 'dsh_mem0', copyVectors: false })
          return data
        } catch (error) {
          // A check when the page comes back that fails leaves the wizard as it is (no error page over the user's edits).
          if (!background || !draftRef.current) setLoadError(error.message)
          return null
        }
      }

      useEffect(() => {
        let resumed = false
        void load().then((data) => {
          // A job still running (page reloaded): show it and keep polling.
          for (const job of data?.jobs ?? []) {
            if (resumed) break
            const key = job.kind === 'migrate' ? 'migrate' : job.kind === 'save' ? 'save' : null
            if (!key) continue
            resumed = true
            // The draft as loaded: the job's answer is about it, not about one edited while it ran (R3-6).
            const loadedDraft = JSON.stringify(baselineDraftRef.current)
            const editedSince = () => JSON.stringify(draftRef.current) !== loadedDraft || Boolean(keysRef.current.embedder) || Boolean(keysRef.current.llm)
            setStep(key === 'migrate' ? 'migrate' : 'selftest')
            setResults((current) => ({ ...current, [key]: { id: job.id, cancellable: job.cancellable === true, running: true, progress: job.progress } }))
            void pollJobRef.current?.(job.id, key).then((done) => {
              // A save job's answer is read like the one of a save made here (its result, or why it failed);
              // the job's own record would read as a failed save.
              if (key === 'save' && done) setResults((current) => ({ ...current, save: editedSince() ? null : saveJobOutcome(done) }))
              if (done?.state === 'done') void load()
              if (key === 'save' && saveJobOutcome(done)?.ok) void refreshPageStatus()
            })
          }
        })
      }, [load])

      // The settings were saved: the page reads its status again (Diagnostics names the embedding model).
      // The plugin reloads itself just after a save; before that the status still has the old settings.
      const refreshPageStatus = async () => {
        await delay(800)
        onAppliedChange?.()
      }

      const post = async (action, extra = {}) => {
        setBusy(action)
        try {
          return await fetchJson(SETUP_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action, draft: draft ? wizardPayload(draft) : undefined, keys: wizardKeys(keys), ...extra }),
          })
        } catch (error) {
          return { ok: false, error: error.message }
        } finally {
          setBusy('')
        }
      }

      const record = (key, value) => setResults((current) => ({ ...current, [key]: value }))
      // Results that describe the embedder as it was: a test, the self-test, the
      // saved-and-migrated outcome, DSH's draft banner and the key marker.
      // Any edit of the embedder (address, model, key) drops them together.
      // A test still running for the embedder as it was is dropped too: its answer must not mark the new one.
      const clearEmbedderResults = ({ keepDraftBanner = false } = {}) => {
        embedderTestSeq.current += 1
        selfTestSeq.current += 1
        setResults((current) => ({ ...current, embedder: null, selftest: null, save: null, keyAttention: false, ...(keepDraftBanner ? {} : { dshDraft: null }) }))
      }
      const setEmbedder = (patch) => {
        setDraft((current) => {
          const next = { ...current.embedder, ...patch }
          // A size chosen for one model is not carried to another (bge-m3's 1024 sent to gemini-embedding-2 would
          // shorten its vectors) and Ollama takes none (its box is hidden): clear stale dims on Ollama, or start
          // a new model at its own size (the profile's size stays when set).
          if (next.mode === 'local' && next.provider === 'ollama') {
            next.outDims = ''
          } else if (!('outDims' in patch) && 'model' in patch && String(patch.model ?? '') !== String(current.embedder.model ?? '')) {
            next.outDims = state?.profileDims ? String(state.profileDims) : ''
          }
          return { ...current, embedder: next }
        })
        // An edit makes it the user's draft, no longer DSH's.
        clearEmbedderResults()
      }
      // The self-test and the save line describe the whole draft: any edit that changes what would be tested drops
      // them, and a self-test still out for the draft as it was is dropped too (its answer must not mark the new one).
      const clearSelfTest = () => {
        selfTestSeq.current += 1
        setResults((current) => ({ ...current, selftest: null, save: null }))
      }
      const clearLlmTest = () => {
        llmTestSeq.current += 1
        record('llm', null)
      }
      const setLlm = (patch) => {
        setDraft((current) => ({ ...current, llm: { ...current.llm, ...patch } }))
        clearLlmTest()
        clearSelfTest()
      }
      const testLlm = async () => {
        const seq = ++llmTestSeq.current
        const result = await post('testLlm')
        if (seq === llmTestSeq.current) record('llm', result)
      }

      // "Let DSH install it" and the recheck when the user comes back.
      const assist = useAssist(ctx, t, ASSIST_LOCAL_EMBEDDER)
      // "Let DSH switch the embedding model": a service is already there. No recheck of its own is read here (the switch sets nothing the probe could find).
      const switchAssist = useAssist(ctx, t, ASSIST_SWITCH_EMBEDDER)
      // "Let DSH set it up" (cloud page) and "Let DSH find out why" (a failed test).
      const cloudAssist = useAssist(ctx, t, ASSIST_CLOUD_EMBEDDER)
      const recheckRef = useRef(null)
      const wizardReady = Boolean(state && draft)
      // Back from a cloud-embedder session with a draft (3d → 3e): load it
      // into the embedder step and test it at once; "Save and migrate" then
      // follows the test result (6a / 6b). The pending draft is used up
      // here, so it loads once.
      const dshDraftSeenRef = useRef(null)
      const testEmbedderRef = useRef(null)
      // Request numbers of the embedder test and the self-test: only the newest answer is shown.
      const embedderTestSeq = useRef(0)
      const selfTestSeq = useRef(0)
      // The extraction-model test: an answer for the model as it was is dropped (L8).
      const llmTestSeq = useRef(0)
      const loadDshDraft = (data) => {
        const pending = dshDraftToLoad(data, dshDraftSeenRef.current)
        if (!pending || !draftRef.current) return false
        dshDraftSeenRef.current = pending.at
        const next = { ...draftRef.current, embedder: dshDraftEmbedder(draftRef.current.embedder, pending, data?.refs?.embedder ?? state?.refs?.embedder ?? '', data?.profileDims ?? state?.profileDims ?? null) }
        setDraft(next)
        setStep('embedder')
        const keysNow = { ...keysRef.current, embedder: '' }
        setKeys(keysNow)
        // The previous test, self-test and save were about another embedder.
        clearEmbedderResults()
        record('urlStripped', false)
        record('dshDraft', { at: pending.at, phase: 'testing' })
        void fetchJson(SETUP_PATH, { method: 'POST', retry: false, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'clearPendingEmbedder', draft: true, ...(pending.id ? { id: pending.id } : {}) }) }).catch(() => {})
        // P5: the test goes with the keys as they are now (the typed embedder key emptied above), not the
        // ones of the last render: a key typed for another address is never sent to the draft's.
        void Promise.resolve(testEmbedderRef.current?.(next, { fromDraft: true, keys: keysNow })).then((result) => {
          setResults((current) => (current.dshDraft?.at === pending.at ? { ...current, dshDraft: { at: pending.at, phase: result?.ok ? 'ok' : 'failed' } } : current))
        })
        return true
      }
      useEffect(() => {
        if (wizardReady) loadDshDraft(state)
      }, [wizardReady, state?.pendingEmbedderDraft?.at])
      const draftCheckRef = useRef(null)
      draftCheckRef.current = async () => {
        if (!wizardReady) return
        const fresh = await load({ background: true })
        if (fresh) loadDshDraft(fresh)
      }
      // The page saw a new draft while the wizard was open already.
      useEffect(() => {
        if (draftAt && wizardReady && draftAt !== dshDraftSeenRef.current) void draftCheckRef.current?.()
      }, [draftAt, wizardReady])
      // Back from the install session (the page mounted again): if
      // mem0_apply_setup already saved, clear the recheck marker so no
      // duplicate State D banner pops up; otherwise open the local page and
      // run one probe (below).
      useEffect(() => {
        if (!wizardReady) return
        const pending = assistRechecks.pending(ASSIST_LOCAL_EMBEDDER)
        if (!pending) return
        if (isAppliedSince(state?.appliedSetup, pending.since)) {
          assistRechecks.clear(ASSIST_LOCAL_EMBEDDER)
          return
        }
        setStep('embedder')
        setDraft((current) => (current && current.embedder.mode !== 'local' ? { ...current, embedder: { ...current.embedder, mode: 'local', baseUrl: '', model: '', dims: '' } } : current))
      }, [wizardReady, state?.appliedSetup?.at])
      const onLocalPage = step === 'embedder' && draft?.embedder?.mode === 'local'
      useEffect(() => {
        if (onLocalPage) void recheckRef.current?.()
      }, [onLocalPage])
      // The page shown again without mounting: the tab or window comes back,
      // or DSH's main panel changes. Each asks at most once per 5 s, and
      // only once the change has rendered and the wizard is on screen
      // (leaving the page fires the same events).
      const rootRef = useRef(null)
      const lastShownCheck = useRef({ at: 0, busy: false })
      useEffect(() => {
        let timer
        const again = () => {
          clearTimeout(timer)
          timer = setTimeout(() => {
            if (!elementShown(rootRef.current)) return
            // At most once per 5 s, and never while the last check is still out.
            const gate = lastShownCheck.current
            const now = Date.now()
            if (gate.busy || now - gate.at < 5000) return
            gate.at = now
            gate.busy = true
            void Promise.allSettled([recheckRef.current?.(), draftCheckRef.current?.()]).then(() => {
              gate.busy = false
            })
          }, 50)
        }
        const onVisible = () => {
          if (typeof document === 'undefined' || document.visibilityState !== 'hidden') again()
        }
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
        if (typeof window !== 'undefined') window.addEventListener?.('focus', again)
        let stopPanel
        try {
          stopPanel = ctx?.get?.('layout')?.panelInfo?.subscribe?.(again)
        } catch {
          stopPanel = undefined
        }
        // DSH keeps a plugin's page mounted, hidden, behind the plugin list:
        // coming back from there shows it again without any event above.
        let seen
        if (typeof IntersectionObserver === 'function' && rootRef.current) {
          seen = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) again()
          })
          seen.observe(rootRef.current)
        }
        return () => {
          clearTimeout(timer)
          seen?.disconnect()
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
          if (typeof window !== 'undefined') window.removeEventListener?.('focus', again)
          if (typeof stopPanel === 'function') stopPanel()
        }
      }, [ctx, wizardReady])

      const pollJobRef = useRef(null)
      const pollJob = async (id, key) => {
        for (let attempt = 0; attempt < 3600; attempt += 1) {
          await delay(attempt < 5 ? 300 : 1000)
          let data
          try {
            data = await fetchJson(`${SETUP_PATH}?job=${encodeURIComponent(id)}`)
          } catch {
            continue
          }
          const job = data?.job
          if (!job) continue
          record(key, { id: job.id, cancellable: job.cancellable === true, running: job.state === 'running', progress: job.progress, result: job.result, error: job.error })
          if (job.state !== 'running') return job
        }
        return null
      }
      pollJobRef.current = pollJob
      // A running migration or re-embedding can be stopped; nothing is changed then.
      const cancelButton = (entry, key) =>
        entry?.running && entry.id && entry.cancellable
          ? h('button', { key, type: 'button', className: 'mem0-secondary', onClick: () => void post('cancelJob', { job: entry.id }) }, t('wzCancel'))
          : null

      const runSelfTest = async () => {
        const seq = ++selfTestSeq.current
        const result = await post('selfTest')
        if (seq === selfTestSeq.current) record('selftest', result)
        return result
      }
      const runSelfTestRef = useRef(null)
      runSelfTestRef.current = runSelfTest
      // 4d: tell the page whether an unsaved new embedding model waits here,
      // so its "Migrate / recompute vectors" button sends the user to step 4
      // instead of recomputing with the old model.
      const pendingCount = state && draft && hasUnsavedEmbedder(state, draft, baselineDraftRef.current) ? Number(state.store?.memoryCount ?? 0) : null
      useEffect(() => {
        onPendingModel?.(pendingCount === null ? null : { count: pendingCount })
      }, [pendingCount])
      useEffect(() => () => onPendingModel?.(null), [])
      // A request from the Maintenance tab: step 4 (save and migrate) or the
      // Qdrant import (again).
      const jumpId = jump?.n ?? 0
      useEffect(() => {
        if (!jumpId || !wizardReady) return
        onJumpDone?.()
        if (jump.step === 'migrate') {
          record('showImport', true)
          setQdrant((current) => ({ ...current, again: jump.again === true }))
          setStep('migrate')
          return
        }
        setStep('selftest')
        void runSelfTestRef.current?.()
      }, [jumpId, wizardReady])

      if (loadError) {
        return h('div', { className: 'mem0-card mem0-section mem0-wz' }, h('p', { className: 'mem0-error' }, template(t('wzFailed'), { error: loadError })), h('button', { type: 'button', className: 'mem0-secondary', onClick: onClose }, t('wzClose')))
      }
      if (!state || !draft) return h('div', { className: 'mem0-card mem0-section mem0-wz' }, h('p', { className: 'mem0-hint' }, t('checking')))

      const isMac = state.platform === 'darwin'
      const isWindows = state.platform === 'win32'
      const steps = wizardSteps(state, { showImport: step === 'migrate' || results.showImport === true })
      const index = steps.indexOf(step)
      const lang = pageLanguage(ctx)
      const knowledge = state.endpoints ?? null
      const L = (key, values) => endpointLine(knowledge, lang, key, values)
      // Save and migrate after a model change (6a/6b; step 4 is 4a-4c then).
      const migrate = saveMigrateMode({ state, draft, baseline: baselineDraftRef.current, keys, result: results.embedder })

      const keyField = (component, value, setValue, { optional = false } = {}) => {
        const info = state.credentials?.[component]
        const ref = draft[component].apiKeyRef
        const stored = storedKeyApplies(state, component, draft[component])
        const moved = !stored && info?.configured && info.ref === ref && !value.trim()
        // The key written in the settings file is kept for the same server when "keep" is on: say so, not "enter a key".
        const literalKept = !stored && !value.trim() && draft.useLiteralKey?.[component] === true && Boolean(state.current?.[component]?.literalKey) && sameLiteralAddress(state.current[component]?.baseUrl, draft[component]?.baseUrl)
        const attention = component === 'embedder' && results.keyAttention === true
        return [
          h(TextField, {
            key: `${component}-key`,
            id: `mem0-wz-${component}-key`,
            attention,
            label: t('wzKey'),
            hint: attention ? L('keyAttention') : !value.trim() && results[`omlx:${component}`]?.ok && results[`omlx:${component}`]?.action === 'read'
              ? omlxActionText(t, results[`omlx:${component}`])
              : stored ? template(t('wzKeyStored'), { ref }) : literalKept ? t('wzKeyLiteralKept') : moved ? t('wzKeyNewServer') : optional ? t('wzLocalKeyHint') : t('wzKeyHint'),
            type: 'password',
            autoComplete: 'off',
            value,
            onChange: (next) => {
              setValue(next)
              if (component === 'embedder') setDraft((current) => ({ ...current, embedder: { ...current.embedder, keyTyped: Boolean(next.trim()) || Boolean(state.current?.embedder?.apiKeyRef) } }))
              if (component === 'embedder') clearEmbedderResults()
              // A test or self-test still out was for the key as it was (LOW-3, L8).
              if (component === 'llm') clearLlmTest()
              record(component, null)
              clearSelfTest()
            },
          }),
          h(TextField, {
            key: `${component}-ref`,
            label: t('wzKeyRef'),
            value: ref,
            placeholder: state.refs?.[component],
            onChange: (next) => (component === 'embedder' ? setEmbedder({ apiKeyRef: next.trim() }) : setLlm({ apiKeyRef: next.trim() })),
          }),
          state.current?.[component]?.literalKey
            ? h(ToggleRow, {
                key: `${component}-literal`,
                label: t('wzLiteral'),
                checked: draft.useLiteralKey?.[component] === true,
                onChange: (checked) => {
                  setDraft((current) => ({ ...current, useLiteralKey: { ...current.useLiteralKey, [component]: checked } }))
                  // Another key for the endpoint: tests and the key marker about the old one go.
                  if (component === 'embedder') clearEmbedderResults()
                  else clearLlmTest()
                  clearSelfTest()
                },
              })
            : null,
        ]
      }

      // `override`: a draft to test now (a button changed the address first).
      // `keys`: the keys to send instead of the last render's (P5: a draft loaded just now, its key emptied).
      // A 404 retried with /v1 that answered fills that address in (1c).
      const testEmbedderNow = async (override, { fromDraft = false, keys: keysOverride } = {}) => {
        const seq = ++embedderTestSeq.current
        const testedStorePath = String((override ?? draftRef.current)?.storePath ?? '')
        // A test the user starts (retest, fix_v1) is no longer the test of DSH's draft: its banner goes.
        if (!fromDraft) record('dshDraft', null)
        const answer = await post('testEmbedder', { ...(override ? { draft: wizardPayload(override) } : {}), ...(keysOverride ? { keys: wizardKeys(keysOverride) } : {}), ...(fromDraft ? { fromDraft: true } : {}) })
        // A slower, older test answering last does not overwrite the newer one.
        if (seq !== embedderTestSeq.current) return answer
        const result = answer && typeof answer === 'object' ? { ...answer, testedStorePath } : answer
        const fixedTo = result?.baseUrlFixed?.to
        setDraft((current) => {
          let next = current
          if (fixedTo) next = { ...next, embedder: { ...next.embedder, baseUrl: fixedTo } }
          if (result?.ok && result.dims) next = { ...next, embedder: { ...next.embedder, dims: result.dims } }
          return next
        })
        record('selftest', null)
        record('keyAttention', keyAttentionFor(result))
        record('urlStripped', false)
        record('embedder', result)
        return result
      }
      testEmbedderRef.current = testEmbedderNow
      // The buttons of a failed test (lib/embed-endpoints.js actions).
      const runEmbedAction = (item) => {
        if (!item) return
        if (item.action === 'fix_v1' && item.url) {
          const next = { ...draft, embedder: { ...draft.embedder, baseUrl: item.url } }
          setDraft(next)
          clearSelfTest()
          void testEmbedderNow(next)
          return
        }
        if (item.action === 'focus_key') {
          record('keyAttention', true)
          setTimeout(() => {
            try {
              document.getElementById('mem0-wz-embedder-key')?.focus()
            } catch {
              // no document (tests)
            }
          }, 0)
          return
        }
        // The official address and model only: the key there is another one,
        // so nothing is tested until the user enters it.
        if (item.action === 'use_official' && item.url) {
          setEmbedder({ baseUrl: item.url, model: item.model || draft.embedder.model, dims: '' })
          // P5: a key typed for the gateway is not the official service's key; it is entered again.
          setKeys((current) => ({ ...current, embedder: '' }))
          return
        }
        void testEmbedderNow()
      }
      // 6a: only the embedding model changed: straight to step 4, self-test first.
      const jumpToMigrate = () => {
        setUntestedWarned(false)
        setStep('selftest')
        void runSelfTest()
      }

      const chooseService = (service) => {
        setEmbedder({ provider: service.provider, baseUrl: service.baseUrl, model: preferredEmbeddingModel(service), dims: '' })
        setModels((current) => ({ ...current, ...embedderModelLists(service) }))
      }

      // oMLX answered 401/403: read its key server side (the page never gets
      // it), then list models and test again; or show where the file is.
      const readOmlxKey = async (component) => {
        const result = { action: 'read', ...(await post('readOmlxKey', { component })) }
        record(`omlx:${component}`, result)
        if (!result.ok) return
        if (component === 'embedder') setDraft((current) => ({ ...current, embedder: { ...current.embedder, keyTyped: true } }))
        const listed = await post('listModels', { component })
        if (component === 'embedder') setModels((current) => ({ ...current, ...embedderModelLists(listed) }))
        else setModels((current) => ({ ...current, llm: (listed?.models ?? []).filter((name) => !/embed/i.test(name)) }))
        if (!listed?.ok) {
          record(component, listed)
          return
        }
        record(component, null)
        if (!draft[component].model) return
        if (component === 'embedder') await testEmbedderNow()
        else await testLlm()
      }
      const revealOmlx = async (component) => record(`omlx:${component}`, { action: 'reveal', ...(await post('revealOmlxSettings')) })
      const omlxActions = (component, failure) => {
        if (failure?.reason !== 'auth' || failure.serviceId !== 'omlx') return null
        const done = results[`omlx:${component}`]
        return h('div', { key: `omlx-${component}`, className: 'mem0-wz-list' },
          h('div', { className: 'mem0-wz-row' },
            h('button', { type: 'button', className: 'mem0-secondary', disabled: Boolean(busy), onClick: () => void readOmlxKey(component) }, t('wzOmlxRead')),
            h('button', { type: 'button', className: 'mem0-secondary', disabled: Boolean(busy), onClick: () => void revealOmlx(component) }, t(isMac ? 'wzOmlxReveal' : 'wzOmlxRevealOther')),
          ),
          done ? h(ResultLine, { ok: Boolean(done.ok), text: omlxActionText(t, done) }) : null,
        )
      }

      // A probe's answer: list it and fill in the service to use (a typed
      // address is kept). `before`: what ran when the install session started.
      const probeAndFill = async (e, { before } = {}) => {
        const result = await post('probe')
        const found = result?.services ?? []
        setServices(found)
        const pick = probeAutofill(found, e, { before })
        if (pick) chooseService(pick)
        return { found, pick }
      }
      // The automatic probe after "Let DSH install it": only on the local
      // model page, only while armed, never twice at once or within 5 s.
      // Check setup state first: if mem0_apply_setup already saved and passed
      // self-test, refresh the draft and skip the probe / State D banner so
      // the two notices never duplicate.
      recheckRef.current = async () => {
        if (!draft || step !== 'embedder' || draft.embedder.mode !== 'local') return
        const marker = assistRechecks.pending(ASSIST_LOCAL_EMBEDDER)
        if (!marker || !assistRechecks.begin(ASSIST_LOCAL_EMBEDDER)) return
        let appliedAlready = false
        let outcome = { found: [], pick: null }
        try {
          // In the background, like the other check when the page comes back: a failed read keeps the wizard.
          const fresh = await load({ background: true })
          if (isAppliedSince(fresh?.appliedSetup, marker.since)) {
            appliedAlready = true
            record('assistFound', null)
            onAppliedChange?.()
            return
          }
          outcome = await probeAndFill(draft.embedder, { before: marker.before })
        } finally {
          if (appliedAlready) {
            assistRechecks.end(ASSIST_LOCAL_EMBEDDER, true)
          } else {
            const usable = outcome.found.filter(usableService)
            assistRechecks.end(ASSIST_LOCAL_EMBEDDER, usable.length > 0)
            if (usable.length > 0) record('assistFound', { label: (outcome.pick ?? usable[0]).label })
          }
        }
      }

      const embedderStep = () => {
        const e = draft.embedder
        const result = results.embedder
        const cloud = state.recommendations?.cloud ?? []
        const preset = cloud.find((item) => item.baseUrl === e.baseUrl && item.model === e.model)?.id ?? 'custom'
        const body = [
          h(
            'div',
            { key: 'mode', className: 'mem0-segments mem0-wz-modes' },
            [['cloud', t('wzCloud')], ['local', t('wzLocal')]].map(([id, label]) =>
              h('button', {
                key: id,
                type: 'button',
                className: 'mem0-segment',
                'data-active': e.mode === id ? 'true' : 'false',
                onClick: () => setEmbedder(id === 'cloud'
                  ? { mode: 'cloud', provider: 'openai', baseUrl: cloud[0]?.baseUrl ?? '', model: cloud[0]?.model ?? '', dims: cloud[0]?.dims ?? '', apiKeyRef: e.apiKeyRef || state.refs?.embedder }
                  : { mode: 'local', baseUrl: '', model: '', dims: '' }),
              }, label),
            ),
          ),
          h('p', { key: 'mode-hint', className: 'mem0-hint' }, e.mode === 'cloud' ? t('wzCloudHint') : isMac ? t('wzLocalHintMac') : t('wzLocalHint')),
        ]
        // 1a: always on the cloud page.
        if (e.mode === 'cloud') {
          body.push(h('div', { key: 'cloud-assist', className: 'mem0-wz-ask' },
            h('span', null, t('asstCloudAsk')),
            h('button', { type: 'button', className: 'mem0-link', 'data-assist': 'cloud-setup', disabled: Boolean(cloudAssist.busy), onClick: () => void cloudAssist.open([], cloudAssistContext('setup', e, null)) }, `✦ ${cloudAssist.canOpen ? t('asstCloudButton') : t('asstCloudCopy')}`),
          ))
          if (cloudAssist.notice) body.push(h('p', { key: 'cloud-assist-notice', className: cloudAssist.notice.phase === 'error' ? 'mem0-error mem0-wz-span' : 'mem0-hint mem0-wz-span', role: 'status' }, cloudAssist.notice.message))
        }
        // 3d / 3e: DSH's draft, loaded and tested.
        const draftLine = dshDraftLine(results.dshDraft)
        if (draftLine) {
          body.push(h('p', { key: 'dsh-draft', className: 'mem0-wz-draft', 'data-phase': draftLine.phase, role: 'status' },
            h('span', { className: `mem0-dot${draftLine.phase === 'ok' ? ' ok' : draftLine.phase === 'failed' ? ' error' : ' busy'}` }),
            h('span', null, t(draftLine.key)),
          ))
        }
        if (e.mode === 'cloud') {
          body.push(
            h(SelectField, {
              key: 'preset',
              label: t('wzPreset'),
              value: preset,
              options: [...cloud.map((item) => ({ value: item.id, label: `${item.label} (${item.dims})` })), { value: 'custom', label: t('wzPresetCustom') }],
              onChange: (id) => {
                const patch = presetPatch(id, cloud)
                if (patch) setEmbedder(patch)
              },
            }),
          )
        } else {
          body.push(
            h('div', { key: 'detect', className: 'mem0-wz-row' },
              h('button', {
                type: 'button',
                className: 'mem0-secondary',
                disabled: busy === 'probe',
                onClick: async () => {
                  record('assistFound', null)
                  // Fill in a running service (one that needs a key too).
                  await probeAndFill(e)
                },
              }, busy === 'probe' ? t('wzDetecting') : t('wzDetect')),
            ),
          )
          if (services) {
            body.push(h('div', { key: 'services', className: 'mem0-wz-list' }, services.map((service) =>
              h('div', { key: service.id, className: 'mem0-wz-item' },
                h('span', null, probeLineText(t, service)),
                service.ok || service.running
                  ? h('button', {
                      type: 'button',
                      className: 'mem0-secondary',
                      onClick: () => chooseService(service),
                    }, t('wzUse'))
                  : null,
                service.hint ? h(ReservedPortHint, { t, hint: service.hint }) : null,
                service.needsKey && e.baseUrl === service.baseUrl ? omlxActions('embedder', service.failure) : null,
              ),
            )))
            const refused = services.filter((service) => !service.ok && !service.hint && service.error === 'not running')
            if (isWindows && refused.length > 0) {
              body.push(h('div', { key: 'refused', className: 'mem0-hint mem0-wz-note' },
                h('span', null, template(t('wzRefusedSummary'), { list: refused.map((service) => `${service.label} (${service.port})`).join(', ') })),
                h('code', { className: 'mem0-wz-code' }, 'netsh int ipv4 show excludedportrange protocol=tcp'),
              ))
            }
            if (showInstallHelp(services)) {
              body.push(h(InstallHelp, { key: 'install', t, assist, onOpen: () => void assist.open(runningServiceIds(services)) }))
            } else if (showSwitchHelp(services)) {
              body.push(h(SwitchHelp, { key: 'switch', t, assist: switchAssist, onOpen: () => void switchAssist.open(runningServiceIds(services)) }))
            }
          }
          if (!showInstallHelp(services) && assist.notice) body.push(h('p', { key: 'assist-notice', className: assist.notice.phase === 'error' ? 'mem0-error mem0-wz-span' : 'mem0-hint mem0-wz-span', role: 'status' }, assist.notice.message))
          if (results.assistFound && !state.appliedSetup) {
            body.push(h('p', { key: 'found', className: 'mem0-wz-found', role: 'status' }, h('span', { className: 'mem0-dot ok' }), h('span', null, template(t('asstInstallFound'), { label: results.assistFound.label }))))
          }
          body.push(h('p', { key: 'recommended', className: 'mem0-hint' }, `${t('wzRecommended')}: ${(state.recommendations?.local ?? []).map((item, i) => template(t(i === 0 ? 'wzModelDimsBest' : 'wzModelDims'), { model: item.model, dims: item.dims })).join(' · ')}`))
          body.push(h(SelectField, {
            key: 'provider',
            label: t('wzProvider'),
            value: e.provider,
            options: [{ value: 'ollama', label: 'Ollama' }, { value: 'openai', label: t('wzOpenAiCompatible') }],
            onChange: (value) => setEmbedder({ provider: value }),
          }))
        }
        body.push(
          h(TextField, {
            key: 'url',
            label: t('wzBaseUrl'),
            value: e.baseUrl,
            placeholder: e.mode === 'local' ? 'http://127.0.0.1:11434' : 'https://api.openai.com/v1',
            // Cloud: one line (1a); a pasted …/embeddings is cut back (1b).
            hint: e.mode === 'cloud' ? L(results.urlStripped ? 'urlStripped' : 'urlHint') : undefined,
            // How the text came in, from the input event (LOW-2): a paste is cut back, typing is not.
            onChange: (value, event) => {
              const { url, stripped } = stripEmbedPath(value, knowledge, event?.nativeEvent?.inputType ?? event?.inputType)
              setEmbedder({ baseUrl: url })
              record('urlStripped', stripped)
            },
          }),
          models.embedder.length > 0
            ? h(SelectField, {
                key: 'model-pick',
                label: t('wzModel'),
                value: models.embedder.includes(e.model) || (models.embedderOther ?? []).includes(e.model) ? e.model : '',
                options: embedderModelOptions(t, models),
                onChange: (value) => value && setEmbedder({ model: value, dims: '' }),
              })
            : null,
          h(TextField, { key: 'model', label: models.embedder.length > 0 ? t('wzModelTyped') : t('wzModel'), value: e.model, onChange: (value) => setEmbedder({ model: value, dims: '' }) }),
        )
        // OpenAI-compatible servers take `dimensions`; Ollama has none. Empty: the model's own size.
        const showOutDims = e.mode === 'cloud' || e.provider !== 'ollama'
        const outDimsInvalid = showOutDims && !state.profileDims && String(e.outDims ?? '').trim() !== '' && outDimsValue(e.outDims) === null
        if (showOutDims) {
          const pinned = state.profileDims
          const typed = String(e.outDims ?? '').trim()
          body.push(h(TextField, {
            key: 'out-dims',
            label: t('wzOutDims'),
            value: pinned ? String(pinned) : e.outDims ?? '',
            placeholder: results.embedder?.ok && results.embedder.dims && !typed ? String(results.embedder.dims) : '',
            inputMode: 'numeric',
            disabled: Boolean(pinned),
            attention: outDimsInvalid,
            hint: pinned ? template(t('wzOutDimsProfile'), { dims: pinned }) : outDimsInvalid ? t('wzOutDimsInvalid') : t('wzOutDimsHint'),
            onChange: (value) => setEmbedder({ outDims: value, dims: '' }),
          }))
        }
        if (e.mode === 'cloud') body.push(...keyField('embedder', keys.embedder, (value) => setKeys((current) => ({ ...current, embedder: value }))))
        // A local server may have API key verification on (oMLX, LM Studio,
        // a proxy in front of Ollama): an optional key, stored like a cloud one.
        else body.push(...keyField('embedder', keys.embedder, (value) => setKeys((current) => ({ ...current, embedder: value })), { optional: true }))
        body.push(
          h('div', { key: 'actions', className: 'mem0-wz-row' },
            h('button', {
              type: 'button',
              className: 'mem0-secondary',
              disabled: busy === 'listModels' || !e.baseUrl,
              onClick: async () => {
                const result = await post('listModels', { component: 'embedder' })
                setModels((current) => ({ ...current, ...embedderModelLists(result) }))
                if (!result?.ok) record('embedder', result)
              },
            }, t('wzListModels')),
            h('button', { type: 'button', className: 'mem0-primary', disabled: busy === 'testEmbedder' || !e.baseUrl || !e.model || outDimsInvalid, onClick: () => void testEmbedderNow() }, busy === 'testEmbedder' ? t('wzTesting') : t('wzTest')),
          ),
        )
        if (result) {
          const view = embedResultView({ t, lang, knowledge, result, migrate, credential: e.mode === 'cloud' || e.keyTyped ? e.apiKeyRef : '' })
          const fixAssist = e.mode === 'cloud' && !result.ok
            ? { busy: cloudAssist.busy, label: cloudAssist.canOpen ? t('asstCloudFixButton') : t('asstCloudCopy'), onOpen: () => void cloudAssist.open([], cloudAssistContext('failure', e, result)) }
            : null
          body.push(h(EmbedTestResult, { key: 'result', t, view, busy, details: L('details'), onAction: runEmbedAction, onSaveMigrate: jumpToMigrate, assist: fixAssist }))
          if (!result.ok) {
            body.push(omlxActions('embedder', result.failure))
            if (result.hint) body.push(h(ReservedPortHint, { key: 'hint', t, hint: result.hint }))
          }
        }
        return body
      }

      const llmStep = () => {
        const l = draft.llm
        const result = results.llm
        const followsDsh = l.provider === 'dsh'
        const modes = h(
          'div',
          { key: 'mode', className: 'mem0-segments mem0-wz-modes' },
          [['dsh', t('wzLlmViaDsh')], ['openai', t('wzLlmViaManual')]].map(([id, label]) =>
            h('button', { key: id, type: 'button', className: 'mem0-segment', 'data-active': (followsDsh ? 'dsh' : 'openai') === id ? 'true' : 'false', onClick: () => setLlm({ provider: id }) }, label),
          ),
        )
        const badge = busy === 'testLlm'
          ? null
          : h('span', { className: 'mem0-wz-badge', 'data-ok': result ? (result.ok ? 'true' : 'false') : 'none' }, result ? `${result.ok ? '✓' : '✗'} ${t(result.ok ? 'wzLlmPassed' : 'wzLlmFailed')}` : t('wzLlmUntestedBadge'))
        if (followsDsh) {
          const current = dshModel ?? state.dshModel
          const body = [
            modes,
            h('p', { key: 'hint', className: 'mem0-hint' }, t('wzLlmDshHint')),
            h(ResultLine, {
              key: 'model',
              ok: Boolean(current?.available),
              text: current?.available ? template(t('wzLlmDshNow'), { model: current.name }) : current?.reason === 'no_service' ? t('wzLlmDshNoService') : t('wzLlmDshNone'),
            }),
            h('p', { key: 'billing', className: 'mem0-hint' }, t('wzLlmDshBilling')),
            h('div', { key: 'actions', className: 'mem0-wz-row' },
              h('button', { type: 'button', className: 'mem0-primary', disabled: busy === 'testLlm', onClick: () => void testLlm() }, busy === 'testLlm' ? t('wzTesting') : t('wzTest')),
              badge,
            ),
          ]
          if (result) body.push(h(LlmTestResult, { key: 'result', t, result }))
          return body
        }
        const body = [
          modes,
          h('p', { key: 'hint', className: 'mem0-hint' }, t('wzLlmHint')),
          h('p', { key: 'hygiene-billing', className: 'mem0-hint' }, t('wzHygieneBilling')),
          h(TextField, { key: 'url', label: t('wzBaseUrl'), value: l.baseUrl, placeholder: 'https://api.deepseek.com', onChange: (value) => setLlm({ baseUrl: value }) }),
          models.llm.length > 0
            ? h(SelectField, {
                key: 'model-pick',
                label: t('wzModel'),
                value: models.llm.includes(l.model) ? l.model : '',
                options: [{ value: '', label: '—' }, ...models.llm.map((name) => ({ value: name, label: name }))],
                onChange: (value) => value && setLlm({ model: value }),
              })
            : null,
          h(TextField, { key: 'model', label: models.llm.length > 0 ? t('wzModelTyped') : t('wzModel'), value: l.model, onChange: (value) => setLlm({ model: value }) }),
          ...keyField('llm', keys.llm, (value) => {
            setKeys((current) => ({ ...current, llm: value }))
            clearLlmTest()
            clearSelfTest()
          }),
          h(TextField, { key: 'max', label: t('wzMaxTokens'), value: String(l.maxTokens ?? ''), onChange: (value) => setLlm({ maxTokens: value.replace(/[^0-9]/g, '') }) }),
          h(TextField, { key: 'effort', label: t('wzEffort'), hint: t('wzEffortHint'), value: l.reasoningEffort, onChange: (value) => setLlm({ reasoningEffort: value.trim().toLowerCase() }) }),
          h('div', { key: 'actions', className: 'mem0-wz-row' },
            h('button', {
              type: 'button',
              className: 'mem0-secondary',
              disabled: busy === 'listModels' || !l.baseUrl,
              onClick: async () => {
                const listed = await post('listModels', { component: 'llm' })
                setModels((current) => ({ ...current, llm: (listed?.models ?? []).filter((name) => !/embed/i.test(name)) }))
                if (!listed?.ok) record('llm', listed)
              },
            }, t('wzListModels')),
            h('button', { type: 'button', className: 'mem0-primary', disabled: busy === 'testLlm' || !l.baseUrl || !l.model, onClick: () => void testLlm() }, busy === 'testLlm' ? t('wzTesting') : t('wzTest')),
            // Right beside the button: passed, failed or not tested yet.
            badge,
          ),
        ]
        if (result) {
          body.push(h(LlmTestResult, { key: 'result', t, result }))
          body.push(h(SuggestedUrl, { key: 'suggest', t, failure: result.failure, onUse: (url) => setLlm({ baseUrl: url }) }))
          body.push(omlxActions('llm', result.failure))
          if (result.hint) body.push(h(ReservedPortHint, { key: 'hint', t, hint: result.hint }))
        }
        return body
      }

      const storeStep = () => {
        const result = results.store
        const editing = Boolean(draft.storePath) || results.storeEditing === true
        return [
          h('p', { key: 'where', className: 'mem0-hint' }, template(t('wzStoreWhere'), { path: draft.storePath || state.store?.path || '~/.dsh/mem0/memory.sqlite' })),
          editing
            ? h(TextField, {
                key: 'path',
                label: t('wzStorePath'),
                hint: t('wzStoreHint'),
                value: draft.storePath,
                placeholder: '~/.dsh/mem0/memory.sqlite',
                className: 'mem0-grid-single',
                onChange: (value) => {
                  setDraft((current) => ({ ...current, storePath: value, storeConfirmed: false }))
                  record('store', null)
                  clearSelfTest()
                },
              })
            : h('div', { key: 'change', className: 'mem0-wz-row' }, h('button', { type: 'button', className: 'mem0-secondary', onClick: () => record('storeEditing', true) }, t('wzStoreChange'))),
          h('div', { key: 'actions', className: 'mem0-wz-row' },
            h('button', { type: 'button', className: 'mem0-primary', disabled: busy === 'checkStore', onClick: async () => record('store', await post('checkStore')) }, busy === 'checkStore' ? t('wzTesting') : t('wzCheck')),
          ),
          result ? h(ResultLine, { key: 'result', ok: Boolean(result.ok), text: result.error && !result.path ? template(t('wzFailed'), { error: result.error }) : storeCheckText(t, result) }) : null,
          result?.kind === 'unverified'
            ? h(ToggleRow, {
                key: 'confirm',
                label: t('wzStoreConfirm'),
                checked: draft.storeConfirmed === true,
                onChange: (checked) => {
                  setDraft((current) => ({ ...current, storeConfirmed: checked }))
                  clearSelfTest()
                },
              })
            : null,
          state.store?.memoryCount > 0 && !draft.storePath ? h('p', { key: 'count', className: 'mem0-hint' }, template(t('wzStoreHas'), { count: state.store.memoryCount })) : null,
        ]
      }

      const stepLabel = (name, item) => name === 'model' ? template(t('wzCheckModel'), { model: item?.model || t('wzLlmDshModelAny') }) : t({ write: 'wzCheckWrite', search: 'wzCheckSearch', delete: 'wzCheckDelete', leftover: 'wzCheckLeftover', store: 'wzStepStore', credentials: 'wzCheckCredentials' }[name] ?? 'wzCheckWrite')

      // The save needs vectors recomputed: the same dialog the AI path uses
      // (old → new model and dimensions). Cancel keeps everything as it was.
      const closeReembedAsk = () => {
        setReembedAsk(null)
        record('save', null)
      }
      const saveNow = async (extra = {}) => {
        // What was sent: an edit made while the save runs keeps its own state (no "saved" line for it, its key stays).
        const sentDraft = JSON.stringify(draftRef.current)
        const sentKeys = keysRef.current
        const editedSince = () => JSON.stringify(draftRef.current) !== sentDraft || keysRef.current.embedder !== sentKeys.embedder || keysRef.current.llm !== sentKeys.llm
        let outcome = await post('save', extra)
        if (outcome?.code === 'REEMBED_CONFIRM_REQUIRED') {
          record('save', null)
          // The question is about the draft that was sent: edited meanwhile, it is not asked over the new one.
          if (editedSince()) return
          // The rest of what was sent (the keys to replace) goes again with the answer (R3-2).
          const { confirmReembed: _asked, confirmFor: _for, ...kept } = extra
          setReembedAsk({ open: true, phase: 'confirm', preflight: outcome, sentDraft, sentKeys, extra: kept })
          return
        }
        if (outcome?.ok && outcome.job?.id && outcome.job.already) {
          // Another save (started before this one) is still running: its progress shows, but its result is not
          // this draft's. Nothing here was saved, so the keys typed stay; the settings are read again after it.
          record('save', { running: true })
          const other = await pollJob(outcome.job.id, 'save')
          record('save', editedSince() ? null : { ok: false, step: 'save', code: 'SAVE_OTHER_DONE', error: other?.state === 'done' ? '' : other?.error?.message ?? '' })
          await load({ background: true })
          // The other save did change the settings.
          if (saveJobOutcome(other)?.ok) await refreshPageStatus()
          return
        }
        if (outcome?.ok && outcome.job?.id) {
          // Vectors to recompute first: a job.
          record('save', { running: true })
          const job = await pollJob(outcome.job.id, 'save')
          outcome = saveJobOutcome(job)
        }
        const edited = editedSince()
        // Edited meanwhile: no result for the new draft, and no job state (it would read as a failed save) either.
        // A key to replace: the ones already confirmed are kept with the question (R3-2).
        record('save', edited ? null : outcome?.code === 'REF_EXISTS' ? { ...outcome, overwriteRefs: extra.overwriteRefs ?? [] } : outcome)
        if (outcome?.ok) {
          // Only the keys that were saved are cleared; one typed meanwhile stays.
          setKeys((current) => ({ embedder: current.embedder === sentKeys.embedder ? '' : current.embedder, llm: current.llm === sentKeys.llm ? '' : current.llm }))
          if (backend !== 'oss') await onEnable?.()
          await refreshPageStatus()
          const fresh = await load()
          if (fresh) {
            baselineDraftRef.current = emptyWizardDraft(fresh)
            seenAppliedAtRef.current = fresh.appliedSetup?.at ?? null
          }
          record('draftRefreshed', false)
          // After a model change step 4 stays (4c shows the result there).
          if (!migrate && qdrantImportPending(fresh ?? state)) setStep('migrate')
        }
      }

      // A failed save: why, with the way out where there is one.
      const savedErrorLines = (saved, extra = {}) => {
        if (saved.code === 'REF_EXISTS') {
          // Both answers go together (R3-2): the re-embedding confirmed before, and every key already to replace.
          const again = { ...extra, ...(saved.confirmFor ? { confirmReembed: true, confirmFor: saved.confirmFor } : {}), overwriteRefs: [...new Set([...(saved.overwriteRefs ?? []), saved.ref])] }
          return [
            h(ResultLine, { key: 'ref-exists', ok: false, text: template(t('wzRefExists'), { ref: saved.ref ?? '' }) }),
            h('div', { key: 'ref-replace', className: 'mem0-wz-row' }, h('button', { type: 'button', className: 'mem0-secondary', disabled: Boolean(busy), onClick: () => saveNow(again) }, template(t('wzRefReplace'), { ref: saved.ref ?? '' }))),
          ]
        }
        if (saved.step === 'credentials') return [h(ResultLine, { key: 'cred', ok: false, text: template(t(saved.reason === 'no-service' || saved.reason === 'read-only' ? 'wzCredNoService' : 'wzFailed'), { ref: saved.ref ?? '', error: saved.error ?? '' }) })]
        return [h(ResultLine, { key: 'save-err', ok: false, text: wizardError(t, saved) })]
      }
      const selfTestLines = (result) => {
        const lines = []
        if (result?.steps?.length) {
          lines.push(h('div', { key: 'steps', className: 'mem0-wz-list' }, result.steps.map((item) =>
            h('div', { key: item.step, className: item.ok ? 'mem0-wz-ok' : 'mem0-error' }, `${item.ok ? '✓' : '✗'} ${stepLabel(item.step, item)}${item.error ? `: ${item.error}` : ''}`),
          )))
        }
        if (!result) return lines
        if (result.ok) lines.push(h(ResultLine, { key: 'ok', ok: true, text: t('wzSelfTestOk') }))
        else if (result.failure?.reason) lines.push(h(ResultLine, { key: 'err', ok: false, text: `${result.component === 'llm' ? t('wzStepLlm') : t('wzStepEmbedder')}: ${failureText(t, result.failure)}` }))
        else if (!result.steps?.length || result.step === 'store') lines.push(h(ResultLine, { key: 'err', ok: false, text: result.location ? storeCheckText(t, result.location) : result.authFailed || result.probe?.authFailed ? t('wzAuthFailed') : wizardError(t, result) }))
        if (result.code === 'EMBEDDER_MISMATCH') lines.push(h('p', { key: 'mismatch', className: 'mem0-hint' }, t('wzMismatchGoBack')))
        return lines
      }

      // Step 4 after a model change (4a-4c): old → new model, the self-test,
      // then one button that saves and recomputes the vectors (the click is
      // the confirmation; a backup is made first). Never the old model.
      const migrateStep4 = () => {
        const result = results.selftest
        const saved = results.save
        // After a self-test, what it found (A3): the click confirms that (its `confirmFor`), so the button and the
        // model line say the same count and models, not the embedding test's from before.
        const tested = result?.ok && result.reembedInfo ? result.reembedInfo : null
        const count = tested ? Number(tested.memoryCount) || 0 : migrate.count
        const from = tested ? tested.from : results.embedder?.storeMismatch
        const to = tested ? { model: tested.to?.model ?? draft.embedder.model, dims: tested.to?.dims } : { model: draft.embedder.model, dims: results.embedder?.dims }
        const body = [
          h('p', { key: 'hint', className: 'mem0-hint' }, template(t('wzMigrateStepHint'), { count })),
          state.shadowed?.length ? h('p', { key: 'shadowed', className: 'mem0-error' }, template(t('wzShadowed'), { fields: state.shadowed.join(', ') })) : null,
          h(ModelChangeLine, { key: 'change', t, from, to }),
        ]
        if (saved?.ok && !saved.running) {
          body.push(h(ResultLine, { key: 'migrated', ok: true, text: template(t('wzMigrateDone'), { count: Number.isFinite(saved.reembedded) ? saved.reembedded : count }) }))
          body.push(h(WizardDetails, {
            key: 'done-details',
            label: t('wzDetails'),
            rows: [
              saved.backupPath ? [t('wzDetailBackup'), saved.backupPath] : null,
              [t('wzDetailModel'), `${to.model}${to.dims ? ` · ${to.dims}` : ''}`],
              saved.written?.path ? [t('wzDetailSaved'), `${saved.written.path}${saved.written.backup ? template(t('wzBackup'), { backup: saved.written.backup }) : ''}`] : null,
            ].filter(Boolean),
          }))
          if (saved.written?.backupHasKeys) body.push(h('p', { key: 'backup-keys', className: 'mem0-hint' }, template(t('wzBackupHasKeys'), { backup: saved.written.backup ?? '' })))
          return body
        }
        if (saved?.running) {
          const done = Number(saved.progress?.done ?? 0)
          const total = Number(saved.progress?.total ?? count) || count
          body.push(h('div', { key: 'progress', className: 'mem0-wz-result', 'data-ok': 'true', role: 'status', 'aria-live': 'polite' },
            h('p', { className: 'mem0-wz-result-line' }, template(t('wzMigrateProgress'), { done, total })),
            h('div', { className: 'mem0-wz-progress' }, h('i', { style: { width: `${Math.min(100, Math.round((done / Math.max(1, total)) * 100))}%` } })),
          ))
          const retryLine = reembedRetryText(t, saved.progress)
          if (retryLine) body.push(h('p', { key: 'saving-retry', className: 'mem0-hint' }, retryLine))
          body.push(h('div', { key: 'cancel', className: 'mem0-wz-row' }, cancelButton(saved, 'cancel-save')))
          return body
        }
        body.push(...selfTestLines(result))
        body.push(h('div', { key: 'actions', className: 'mem0-wz-row' },
          h('button', { type: 'button', className: 'mem0-secondary', disabled: Boolean(busy), onClick: () => void runSelfTest() }, busy === 'selfTest' ? t('wzTesting') : t('wzRunSelfTest')),
          // The click is the confirmation, of what the self-test named (R3-2): no second question.
          h('button', { type: 'button', className: 'mem0-primary', disabled: Boolean(busy) || !result?.ok, onClick: () => saveNow({ confirmReembed: true, ...(result?.confirmFor ? { confirmFor: result.confirmFor } : {}) }) }, busy === 'save' ? t('wzSaving') : template(t('wzSaveMigrate'), { count })),
        ))
        if (saved && !saved.ok) body.push(...savedErrorLines(saved, { confirmReembed: true, ...(result?.confirmFor ? { confirmFor: result.confirmFor } : {}) }))
        body.push(h(WizardDetails, {
          key: 'details',
          label: t('wzDetails'),
          rows: [[t('wzDetailSelfTest'), template(t('wzSelfTestHint'), { user: state.selftestUserId })], [t('wzDetailMigrate'), t('wzDetailMigrateText')]],
        }))
        return body
      }

      const selfTestStep = () => {
        if (migrate) return migrateStep4()
        const result = results.selftest
        const saved = results.save
        const body = [
          h('p', { key: 'hint', className: 'mem0-hint' }, template(t('wzSelfTestHint'), { user: state.selftestUserId })),
          state.shadowed?.length ? h('p', { key: 'shadowed', className: 'mem0-error' }, template(t('wzShadowed'), { fields: state.shadowed.join(', ') })) : null,
          h('div', { key: 'actions', className: 'mem0-wz-row' },
            h('button', { type: 'button', className: 'mem0-secondary', disabled: Boolean(busy), onClick: () => void runSelfTest() }, busy === 'selfTest' ? t('wzTesting') : t('wzRunSelfTest')),
            h('button', {
              type: 'button',
              className: 'mem0-primary',
              disabled: Boolean(busy) || !result?.ok,
              onClick: () => saveNow(),
            }, busy === 'save' ? t('wzSaving') : t('wzSaveEnable')),
          ),
        ]
        if (result?.steps?.length) {
          body.push(h('div', { key: 'steps', className: 'mem0-wz-list' }, result.steps.map((item) =>
            h('div', { key: item.step, className: item.ok ? 'mem0-wz-ok' : 'mem0-error' }, `${item.ok ? '✓' : '✗'} ${stepLabel(item.step, item)}${item.error ? `: ${item.error}` : ''}`),
          )))
        }
        if (result) {
          if (result.ok) body.push(h(ResultLine, { key: 'ok', ok: true, text: t('wzSelfTestOk') }))
          else if (result.failure?.reason) {
            // A model server failed: why, and what to do (the step to go back to).
            body.push(h(ResultLine, { key: 'err', ok: false, text: `${result.component === 'llm' ? t('wzStepLlm') : t('wzStepEmbedder')}: ${failureText(t, result.failure)}` }))
          } else if (!result.steps?.length || result.step === 'store') body.push(h(ResultLine, { key: 'err', ok: false, text: result.location ? storeCheckText(t, result.location) : result.authFailed || result.probe?.authFailed ? t('wzAuthFailed') : wizardError(t, result) }))
          if (result.ok && result.reembed > 0) body.push(h('p', { key: 'reembed', className: 'mem0-hint' }, template(t('wzReembedOnSave'), { memories: result.reembed })))
          if (result.code === 'EMBEDDER_MISMATCH') body.push(h('p', { key: 'mismatch', className: 'mem0-hint' }, t('wzMismatchGoBack')))
        }
        if (saved?.running) {
          body.push(h('p', { key: 'saving', className: 'mem0-hint' }, template(t('wzProgress'), { done: saved.progress?.done ?? 0, total: saved.progress?.total ?? '?' })))
          const retryLine = reembedRetryText(t, saved.progress)
          if (retryLine) body.push(h('p', { key: 'saving-retry', className: 'mem0-hint' }, retryLine))
          body.push(cancelButton(saved, 'cancel-save'))
        }
        if (saved && !saved.running) {
          if (saved.ok) {
            body.push(h(ResultLine, {
              key: 'saved',
              ok: true,
              text: template(t('wzSaved'), {
                path: saved.written?.path ?? '',
                backup: saved.written?.backup ? template(t('wzBackup'), { backup: saved.written.backup }) : '',
                refs: saved.storedCredentials?.length ? saved.storedCredentials.join(', ') : t('wzNone'),
              }),
            }))
            if (saved.reembedded > 0) body.push(h(ResultLine, { key: 'reembedded', ok: true, text: template(t('wzReembedDone'), { count: saved.reembedded }) }))
            if (saved.reembedded > 0 && saved.backupPath) body.push(h('p', { key: 'reembed-backup', className: 'mem0-hint' }, template(t('wzReembedBackup'), { path: saved.backupPath })))
            if (saved.written?.backupHasKeys) body.push(h('p', { key: 'backup-keys', className: 'mem0-hint' }, template(t('wzBackupHasKeys'), { backup: saved.written.backup ?? '' })))
          } else {
            body.push(...savedErrorLines(saved))
          }
        }
        return body
      }

      const migrateStep = () => {
        const pre = results.preflight
        const run = results.migrate
        const enabled = state.backend === 'oss'
        const body = [
          h('p', { key: 'intro', className: 'mem0-hint' }, template(t('wzMigrateIntro'), { user: state.userId ?? '', collection: qdrant.collection || 'dsh_mem0' })),
          state.legacy?.possible && !state.legacy?.detected && !state.migration ? h('p', { key: 'possible', className: 'mem0-hint' }, template(t('wzLegacyPossible'), { endpoint: state.legacy.endpoint ?? '' })) : null,
        ]
        if (state.migration) {
          body.push(h(ResultLine, { key: 'done', ok: true, text: template(t('wzAlreadyMigrated'), { at: activityTime(state.migration.at), imported: state.migration.imported, endpoint: state.migration.endpoint ?? '' }) }))
          body.push(h('p', { key: 'left', className: 'mem0-hint' }, t('upgradeQdrantMigrated')))
        }
        if (!enabled) {
          body.push(h('p', { key: 'enable', className: 'mem0-error' }, t('wzNeedEnable')))
          return body
        }
        body.push(
          h(TextField, { key: 'url', label: t('wzQdrantUrl'), hint: t('wzQdrantHint'), value: qdrant.url, placeholder: isWindows ? '127.0.0.1:15333' : '127.0.0.1:6333', onChange: (value) => { setQdrant((current) => ({ ...current, url: value })); record('preflight', null) } }),
          // Only the collections of this setup; never typed freely.
          (state.legacy?.collections ?? []).length > 1
            ? h(SelectField, { key: 'collection', label: t('wzCollection'), value: qdrant.collection, options: state.legacy.collections.map((name) => ({ value: name, label: name })), onChange: (value) => { setQdrant((current) => ({ ...current, collection: value })); record('preflight', null) } })
            : h('p', { key: 'collection', className: 'mem0-hint' }, `${t('wzCollection')}: ${qdrant.collection || 'dsh_mem0'}`),
          state.migration
            ? h(ToggleRow, { key: 'again', label: t('wzMigrateAgain'), checked: qdrant.again === true, onChange: (checked) => setQdrant((current) => ({ ...current, again: checked })) })
            : null,
          h('div', { key: 'actions', className: 'mem0-wz-row' },
            h('button', { type: 'button', className: 'mem0-secondary', disabled: Boolean(busy) || Boolean(run?.running), onClick: async () => record('preflight', await post('migratePreflight', { url: qdrant.url, collection: qdrant.collection })) }, busy === 'migratePreflight' ? t('wzTesting') : t('wzPreflight')),
            h('button', {
              type: 'button',
              className: 'mem0-primary',
              disabled: !pre?.ok || Boolean(run?.running) || Boolean(busy) || (Boolean(state.migration) && qdrant.again !== true),
              onClick: async () => {
                const started = await post('migrate', { url: qdrant.url, collection: qdrant.collection, copyVectors: qdrant.copyVectors, again: qdrant.again === true })
                if (!started?.ok || !started.job?.id) return record('migrate', { error: { message: started?.error ?? '', step: started?.step ?? 'preflight', code: started?.code ?? null } })
                record('migrate', { running: true })
                const job = await pollJob(started.job.id, 'migrate')
                if (job?.state === 'done') await load()
              },
            }, run?.running ? template(t('wzMigrating'), { phase: run.progress?.phase === 'embed' ? t('wzPhaseEmbed') : t('wzPhaseRead'), done: run.progress?.done ?? 0, total: run.progress?.total ?? '?' }) : t('wzMigrate')),
            h('button', { type: 'button', className: 'mem0-secondary', disabled: Boolean(run?.running), onClick: () => { if (window.confirm(t('wzSkipHint'))) setSkipped(true) } }, t('wzSkip')),
          ),
          h('p', { key: 'skip-hint', className: 'mem0-hint' }, t('wzSkipHint')),
        )
        if (pre) {
          if (pre.ok) {
            body.push(h(ResultLine, { key: 'pre', ok: true, text: template(t('wzPreflightOk'), { points: pre.preflight.points, user: pre.preflight.userId, dims: pre.preflight.dims ?? '?' }) }))
            body.push(pre.copyPossible
              ? h(ToggleRow, { key: 'copy', label: template(t('wzCopyVectors'), { model: pre.embedder.model, dims: pre.embedder.dims }), checked: qdrant.copyVectors, onChange: (checked) => setQdrant((current) => ({ ...current, copyVectors: checked })) })
              : h('p', { key: 'recompute', className: 'mem0-hint' }, template(t('wzRecompute'), { model: pre.embedder.model })))
          } else {
            body.push(h(ResultLine, { key: 'pre-err', ok: false, text: wizardError(t, pre) }))
            if (pre.code === 'QDRANT_UNREACHABLE') body.push(h('p', { key: 'down', className: 'mem0-hint' }, t(isWindows ? 'wzQdrantDownWin' : 'wzQdrantDown')))
            if (pre.hint) body.push(h(ReservedPortHint, { key: 'hint', t, hint: pre.hint }))
          }
        }
        if (run?.result) body.push(h(ResultLine, { key: 'done-now', ok: true, text: migrationText(t, run.result) }))
        if (run?.result?.skippedForeign > 0) body.push(h('p', { key: 'foreign', className: 'mem0-hint' }, template(t('wzForeign'), { count: run.result.skippedForeign })))
        if (run?.error) body.push(h(ResultLine, { key: 'run-err', ok: false, text: template(t('wzMigrateFailed'), { step: wizardStepName(t, run.error.step), error: wizardError(t, run.error) }) }))
        if (run?.running && run.progress) body.push(h('p', { key: 'progress', className: 'mem0-hint' }, template(t('wzMigrating'), { phase: run.progress.phase === 'embed' ? t('wzPhaseEmbed') : t('wzPhaseRead'), done: run.progress.done ?? 0, total: run.progress.total ?? '?' })))
        if (run?.running) body.push(cancelButton(run, 'cancel-migrate'))
        if (skipped) body.push(h(ResultLine, { key: 'skipped', ok: true, text: t('wzSkipped') }))
        return body
      }

      // Leaving the LLM step forward before its test passed asks once more.
      const llmUntested = step === 'llm' && results.llm?.ok !== true
      const goTo = (target) => {
        const forward = steps.indexOf(target) > steps.indexOf(step)
        if (forward && llmUntested && !untestedWarned) {
          setUntestedWarned(true)
          return
        }
        setUntestedWarned(false)
        setStep(target)
      }
      const dismissApplied = async (at) => {
        await post('dismissApplied', { at })
        setState((current) => (current ? { ...current, appliedSetup: null } : current))
        record('draftRefreshed', false)
        onAppliedChange?.()
      }

      const content = { embedder: embedderStep, llm: llmStep, store: storeStep, selftest: selfTestStep, migrate: migrateStep }[step]()
      return h(
        'div',
        { className: 'mem0-card mem0-section mem0-wz', ref: rootRef },
        h('div', { className: 'mem0-section-head' },
          h('h3', { className: 'mem0-section-title' }, t('wzTitle')),
          h('button', { type: 'button', className: 'mem0-secondary', onClick: onClose }, t('wzClose')),
        ),
        state.appliedSetup ? h(AppliedSetupBanner, { t, applied: state.appliedSetup, onDismiss: (at) => void dismissApplied(at) }) : null,
        results.draftRefreshed ? h('p', { className: 'mem0-hint', role: 'status' }, t('asstDraftRefreshed')) : null,
        h('p', { className: 'mem0-hint' }, t('wzIntro')),
        h('div', { className: 'mem0-wz-steps' }, wizardStepLabels(t, steps, migrate).map(({ name, label }) =>
          h('button', { key: name, type: 'button', className: 'mem0-wz-step', 'data-active': name === step ? 'true' : 'false', onClick: () => goTo(name) }, label),
        )),
        h('div', { className: 'mem0-grid' }, content),
        llmUntested && untestedWarned ? h('p', { className: 'mem0-wz-untested', role: 'alert' }, t('wzLlmUntested')) : null,
        h('div', { className: 'mem0-wz-row mem0-wz-nav' },
          index > 0 ? h('button', { type: 'button', className: 'mem0-secondary', onClick: () => goTo(steps[index - 1]) }, t('wzBack')) : null,
          index < steps.length - 1
            ? h('button', { type: 'button', className: 'mem0-secondary', onClick: () => goTo(steps[index + 1]) }, llmUntested && untestedWarned ? t('wzNextAnyway') : t('wzNext'))
            : h('button', { type: 'button', className: 'mem0-secondary', onClick: onClose }, t('wzDone')),
        ),
        h(AssistDialog, { t, dialog: assist.dialog, on: assist.on }),
        h(AssistDialog, { t, dialog: switchAssist.dialog, on: switchAssist.on }),
        h(AssistDialog, { t, dialog: cloudAssist.dialog, on: cloudAssist.on }),
        h(ReembedDialog, {
          t,
          dialog: reembedAsk,
          onConfirm: () => {
            const ask = reembedAsk
            setReembedAsk(null)
            // The answer holds for the draft it was asked about: changed since (the steps stay clickable behind
            // the dialog), nothing is confirmed and the save starts over from the button.
            const same = ask && JSON.stringify(draftRef.current) === ask.sentDraft && keysRef.current.embedder === ask.sentKeys?.embedder && keysRef.current.llm === ask.sentKeys?.llm
            if (!same) {
              record('save', null)
              return
            }
            // The save backs the store up first, then recomputes (one job); `confirmFor` names what was confirmed.
            void saveNow({ ...(ask.extra ?? {}), confirmReembed: true, confirmFor: ask.preflight?.confirmFor })
          },
          onCancelJob: () => {},
          onRetry: closeReembedAsk,
          onClose: closeReembedAsk,
        }),
      )
    }

    /**
     * State B of the local model page: probed, nothing running. What DSH
     * will do, and "Let DSH install it" (or, when this DSH cannot open a
     * session for a plugin, "Copy install prompt"). `assist`: useAssist.
     */
    function InstallHelp({ t, assist, onOpen }) {
      return h(
        'div',
        { className: 'mem0-wz-assist' },
        h('p', { className: 'mem0-wz-assist-text' }, t(assist.canOpen ? 'asstInstallNote' : 'asstInstallNoteCopy')),
        h('div', { className: 'mem0-wz-row' }, h('button', { type: 'button', className: 'mem0-primary', disabled: Boolean(assist.busy), onClick: onOpen }, assist.label)),
        assist.notice ? h('p', { className: assist.notice.phase === 'error' ? 'mem0-error' : 'mem0-hint', role: 'status' }, assist.notice.message) : null,
      )
    }

    /** The secondary entry under the service list: a service is already there, so "install" is not offered; this switches the model or the address. */
    function SwitchHelp({ t, assist, onOpen }) {
      return h(
        'div',
        { className: 'mem0-wz-switch' },
        h('button', { type: 'button', className: 'mem0-linkish', disabled: Boolean(assist.busy), onClick: onOpen }, assist.label),
        assist.notice ? h('p', { className: assist.notice.phase === 'error' ? 'mem0-error' : 'mem0-hint', role: 'status' }, assist.notice.message) : null,
      )
    }

    /** What the local backend lacks, from the wizard state (for the switch prompt). */
    function missingLocalSetup(state) {
      const problems = state?.current?.problems ?? []
      const missing = []
      if (problems.some((problem) => problem.component === 'embedder')) missing.push('embedder')
      if (problems.some((problem) => problem.component === 'llm')) missing.push('llm')
      return missing
    }

    // ---- settings page pieces (state stays in ConfigPage) -----------------

    const numberValue = (value) => (value === '' ? '' : Number(value))

    /**
     * How the page edits each draft field except `backend`, `apiKey` and
     * `baseUrl` (their hints depend on the backend): control kind, label
     * and hint keys. `oss`: only shown for the local backend.
     */
    const FIELD_SPECS = {
      enabled: { kind: 'toggle', label: 'enabled', hint: 'enabledHint' },
      autoRecall: { kind: 'toggle', label: 'autoRecall', hint: 'autoRecallHint' },
      autoCapture: { kind: 'toggle', label: 'autoCapture', hint: 'autoCaptureHint' },
      projectPartitions: { kind: 'toggle', label: 'projectPartitions', hint: 'projectPartitionsHint' },
      translateMemories: { kind: 'toggle', label: 'translateMemories', hint: 'translateMemoriesHint' },
      dockDetails: { kind: 'toggle', label: 'dockDetails', hint: 'dockDetailsHint' },
      announceToAgent: { kind: 'toggle', label: 'announceToAgent', hint: 'announceToAgentHint' },
      includeSubagents: { kind: 'toggle', label: 'includeSubagents', hint: 'includeSubagentsHint' },
      progressiveTools: { kind: 'toggle', label: 'progressiveTools', hint: 'progressiveToolsHint' },
      captureStrataFolds: { kind: 'toggle', label: 'captureStrataFolds', hint: 'captureStrataFoldsHint' },
      captureSlateMilestones: { kind: 'toggle', label: 'captureSlateMilestones', hint: 'captureSlateMilestonesHint' },
      // `platformHint`: Platform cannot run it, so the switch is disabled there and says why.
      slateSupersedeGlobal: { kind: 'toggle', label: 'slateSupersedeGlobal', hint: 'slateSupersedeGlobalHint', platformHint: 'slateSupersedeGlobalPlatformHint' },
      captureFilter: {
        kind: 'select',
        label: 'captureFilter',
        hint: 'captureFilterHint',
        options: [['heuristic', 'captureFilterHeuristic'], ['off', 'captureFilterOff']],
      },
      profileEnabled: { kind: 'toggle', label: 'profileEnabled', hint: 'profileEnabledHint' },
      hygieneEnabled: { kind: 'toggle', label: 'hygieneEnabled', hint: 'hygieneEnabledHint' },
      modelHygiene: { kind: 'toggle', label: 'modelHygiene', hint: 'modelHygieneHint' },
      // `auto`: also shown with the Auto backend, like the type cards (Auto runs the local store when it has no Platform key).
      kindPatrolFill: { kind: 'toggle', label: 'kindPatrolFill', hint: 'kindPatrolFillHint', oss: true, auto: true },
      kindModelMode: { kind: 'select', label: 'kindModelMode', options: [['auto', 'kmModeAuto'], ['model', 'kmModeModel'], ['custom', 'kmModeCustom']], oss: true },
      kindModelSelection: { kind: 'text', label: 'kindModelSelection', oss: true },
      kindBaseUrl: { kind: 'text', label: 'kindBaseUrl', hint: 'kindBaseUrlHint', trim: true, oss: true },
      kindModel: { kind: 'text', label: 'kindModel', trim: true, oss: true },
      kindApiKeyRef: { kind: 'text', label: 'kindApiKeyRef', hint: 'kindApiKeyRefHint', trim: true, oss: true },
      profileBudgetTokens: { kind: 'number', label: 'profileBudgetTokens', hint: 'profileBudgetTokensHint' },
      memoryBudgetTokens: { kind: 'number', label: 'memoryBudgetTokens', hint: 'memoryBudgetTokensHint' },
      storeSafetyLimit: { kind: 'number', label: 'storeSafetyLimit', hint: 'storeSafetyLimitHint' },
      importanceWeight: { kind: 'number', label: 'importanceWeight', hint: 'importanceWeightHint' },
      projectRecallBoost: { kind: 'number', label: 'projectRecallBoost', hint: 'projectRecallBoostHint' },
      hygieneIntervalDays: { kind: 'number', label: 'hygieneIntervalDays', hint: 'hygieneIntervalDaysHint' },
      captureMaxChars: { kind: 'number', label: 'captureMaxChars', hint: 'captureMaxCharsHint' },
      recallTopK: { kind: 'number', label: 'recallTopK', hint: 'recallTopKHint' },
      timeoutMs: { kind: 'number', label: 'timeoutMs', hint: 'timeoutMsHint' },
      recallTimeoutMs: { kind: 'number', label: 'recallTimeoutMs', hint: 'recallTimeoutMsHint' },
      addTimeoutMs: { kind: 'number', label: 'addTimeoutMs', hint: 'addTimeoutMsHint' },
      embedderColdStartTimeoutMs: { kind: 'number', label: 'embedderColdStartTimeoutMs', hint: 'embedderColdStartTimeoutMsHint', oss: true },
      captureTurnDedupThreshold: { kind: 'number', label: 'captureTurnDedupThreshold', hint: 'captureTurnDedupThresholdHint', oss: true },
      embedderKeepAlive: { kind: 'text', label: 'embedderKeepAlive', hint: 'embedderKeepAliveHint', trim: true, oss: true },
      userId: { kind: 'text', label: 'userId', hint: 'userIdHint' },
      agentId: { kind: 'text', label: 'agentId' },
      apiKeyEnv: { kind: 'text', label: 'apiKeyEnv', hint: 'apiKeyEnvHint' },
      authType: {
        kind: 'select',
        label: 'authType',
        options: [['apiKey', 'authApiKey'], ['bearer', 'authBearer'], ['token', 'authToken'], ['none', 'authNone']],
      },
      storePath: { kind: 'text', label: 'storePath', hint: 'storePathHint', placeholder: '~/.dsh/mem0/memory.sqlite', className: 'mem0-grid-single' },
    }

    /**
     * Placeholder of the database path field: the path in use when the saved
     * value is blank (the status reports it), else the built-in default. Only
     * shown, never saved.
     */
    function storePathPlaceholder(saved, data) {
      if (!String(saved?.storePath ?? '').trim() && data?.store?.path) return data.store.path
      return FIELD_SPECS.storePath.placeholder
    }

    /** One draft field as its control (FIELD_SPECS); `placeholder` overrides the spec's. */
    function SettingControl({ t, name, draft, setField, placeholder }) {
      const spec = FIELD_SPECS[name]
      if (!spec) return null
      const label = t(spec.label)
      const onChange = (value) => setField(name, value)
      const unsupported = Boolean(spec.platformHint) && draft.backend === 'platform'
      const hint = unsupported ? t(spec.platformHint) : spec.hint ? t(spec.hint) : undefined
      if (spec.kind === 'toggle') return h(ToggleRow, { label, hint, checked: draft[name], onChange, disabled: unsupported || undefined })
      if (spec.kind === 'select') {
        return h(SelectField, {
          label,
          hint,
          value: draft[name],
          onChange,
          options: spec.options.map(([value, key]) => ({ value, label: t(key) })),
        })
      }
      return h(TextField, {
        label,
        hint,
        type: spec.kind === 'number' ? 'number' : 'text',
        value: draft[name],
        placeholder: placeholder ?? spec.placeholder,
        className: spec.className,
        onChange: (value) => setField(name, spec.kind === 'number' ? numberValue(value) : spec.trim ? value.trim() : value),
      })
    }

    /** Controls for the named fields, leaving out local-only ones on other backends. */
    function settingControls({ t, names, draft, setField }) {
      return names
        .filter((name) => localFieldShown(name, draft.backend))
        .map((name) => h(SettingControl, { key: name, t, name, draft, setField }))
    }

    /** Cells of the full status grid (backend, endpoint, store, models, key). Pure. */
    function statusItemsFor(t, data) {
      const items = []
      if (!data) return items
      items.push(
        { key: 'backend', label: t('statusBackend'), value: statusLabel(t, data.backend) },
        { key: 'collection', label: t('statusCollection'), value: data.collection ?? '—' },
        { key: 'endpoint', label: t('statusEndpoint'), value: data.endpoint ?? '—' },
      )
      const choice = backendChoiceText(t, data)
      if (choice) items.push({ key: 'backendChoice', label: t('statusBackendChoice'), value: choice })
      if (data.mem0Reference) items.push({ key: 'mem0', label: t('statusMem0'), value: template(t('statusMem0Native'), { version: data.mem0Reference }) })
      if (data.store) {
        items.push({
          key: 'store',
          label: t('statusStore'),
          value: data.store.ok ? `OK (${data.store.kind ?? 'sqlite'})` : data.store.error ?? '—',
        })
      } else if (data.qdrant) {
        items.push({ key: 'qdrant', label: t('statusVectorStore'), value: data.qdrant.ok ? 'OK' : data.qdrant.error ?? '—' })
      }
      if (data.embedder) {
        items.push({
          key: 'embedder',
          label: t('statusEmbedder'),
          value: data.embedder.ok
            ? `${data.embedder.model ? `${data.embedder.model} · ` : ''}${data.embedder.dimensions ?? '?'} dims`
            : data.embedder.error ?? '—',
        })
      }
      if (data.llm) {
        // Following DSH: the label says so; the value is the model id now
        // (provider in the tooltip), so it fits the cell.
        const dshName = data.llm.followsDsh ? String(data.llm.model ?? '') : ''
        items.push({
          key: 'llm',
          label: data.llm.followsDsh ? t('statusLlmDshLabel') : t('statusLlm'),
          value: data.llm.followsDsh
            ? (dshName ? dshName.slice(dshName.indexOf('/') + 1) : t('statusLlmDshNone'))
            : data.llm.configured ? data.llm.model ?? 'OK' : data.llm.error ?? t('statusLlmMissing'),
          ...(dshName ? { title: template(t('statusLlmDsh'), { model: dshName }) } : {}),
        })
      }
      items.push({ key: 'key', label: t('statusKey'), value: data.apiKeyConfigured ? t('keySet') : t('keyUnset') })
      return items
    }

    function StatusGrid({ items, stacked }) {
      return h(
        'div',
        { className: stacked ? 'mem0-status-grid mem0-status-grid-stack' : 'mem0-status-grid' },
        items.map((item) =>
          h(
            'div',
            { className: 'mem0-stat', key: item.key },
            h('span', { className: 'mem0-stat-label' }, item.label),
            h('span', { className: stacked ? 'mem0-stat-value mem0-stat-wrap' : 'mem0-stat-value', title: String(item.title ?? item.value) }, item.value),
          ),
        ),
      )
    }

    /** "12 items · 380 tok · Edited manually · Updated …" for the summary card. Pure. */
    function profileMetaFor(t, maintenance) {
      const meta = []
      const profile = maintenance?.profile
      if (!profile) return meta
      meta.push(`${profile.items ?? 0} ${t('profileSummaryItems')}`)
      if (profile.tokens !== undefined) meta.push(`${profile.tokens} tok`)
      if (profile.manual) meta.push(t('profileManual'))
      if (profile.sourcesChanged) meta.push(t('profileSourcesChanged'))
      if (profile.stale) meta.push(t('profileStale'))
      if (profile.scanLimit) meta.push(template(t('profileScanLimited'), { limit: profile.scanLimit }))
      if (profile.updatedAt) meta.push(`${t('profileSummaryUpdated')} ${activityTime(profile.updatedAt)}`)
      return meta
    }

    /** Project summaries (partition L0): name, size, whether being rebuilt. Pure. */
    function projectSummaryLineFor(t, maintenance) {
      const list = Array.isArray(maintenance?.projectProfiles) ? maintenance.projectProfiles : []
      if (list.length === 0) return ''
      return template(t('projectSummaries'), {
        list: list
          .map((item) => `${item.name || shortId(item.projectId)} (${item.items ?? 0} · ${item.tokens ?? 0} ${t('tokUnit')}${item.stale ? ` · ${t('projectSummaryStale')}` : ''})`)
          .join(', '),
      })
    }

    /** "Last run … · Next run … · N pending · Profile …" for the hygiene card. Pure. */
    function maintenanceMetaFor(t, maintenance) {
      const meta = []
      meta.push(`${t('hygieneLastRun')} ${maintenance?.lastRunAt ? activityTime(maintenance.lastRunAt) : t('hygieneNever')}`)
      if (maintenance?.nextRunAt) meta.push(`${t('hygieneNextRun')} ${activityTime(maintenance.nextRunAt)}`)
      else if (maintenance?.due) meta.push(`${t('hygieneNextRun')} ${t('hygieneDue')}`)
      if (maintenance?.pending > 0) {
        meta.push(template(t(maintenance.catchUp ? 'hygienePending' : 'hygienePendingSlow'), { count: maintenance.pending }))
      }
      if (maintenance?.profile) meta.push(`${t('hygieneProfile')} ${maintenance.profile.items ?? 0} · ${maintenance.profile.tokens ?? 0} tok`)
      return meta
    }

    function ProfilePreview({ value }) {
      const lines = String(value ?? '').split('\n')
      return h(
        'div',
        { className: 'mem0-profile-preview' },
        lines.map((line, index) => {
          const text = line.trim()
          if (!text) return null
          if (/^#{1,6}\s+/.test(text)) return h('h4', { key: index, className: 'mem0-profile-heading' }, text.replace(/^#{1,6}\s+/, ''))
          if (/^[-*]\s+/.test(text)) return h('div', { key: index, className: 'mem0-profile-item' }, text.replace(/^[-*]\s+/, ''))
          return h('p', { key: index, className: 'mem0-profile-paragraph' }, text)
        }),
      )
    }

    /** The memory summary body: preview or editor, and its buttons. */
    function ProfileEditor({ t, enabled, profileText, profile }) {
      const { draft, editing, state, message, setDraft, edit, save, cancel, reset } = profile
      const shown = draft ?? profileText
      return h(
        React.Fragment,
        null,
        editing
          ? h('textarea', {
              className: 'mem0-profile-edit',
              value: draft ?? '',
              placeholder: enabled ? t('profileSummaryEmpty') : t('profileSummaryDisabled'),
              disabled: !enabled || state === 'saving',
              rows: 8,
              onChange: (event) => setDraft(event.target.value),
            })
          : String(shown ?? '').trim()
            ? h(ProfilePreview, { value: shown })
            : h('p', { className: 'mem0-hint' }, enabled ? t('profileSummaryEmpty') : t('profileSummaryDisabled')),
        editing ? h('p', { className: 'mem0-hint' }, t('profileEditHint')) : null,
        h(
          'div',
          { className: 'mem0-profile-actions' },
          editing
            ? h(
                'button',
                { type: 'button', className: 'mem0-primary', disabled: !enabled || state === 'saving' || !String(draft ?? '').trim(), onClick: save },
                state === 'saving' ? t('profileSaving') : t('profileSave'),
              )
            : h('button', { type: 'button', className: 'mem0-primary', disabled: !enabled || state === 'saving', onClick: edit }, t('profileEdit')),
          editing
            ? h('button', { type: 'button', className: 'mem0-secondary', disabled: state === 'saving', onClick: cancel }, t('profileCancel'))
            : h('button', { type: 'button', className: 'mem0-secondary', disabled: !enabled || state === 'saving', onClick: reset }, t('profileReset')),
          message ? h('span', { className: state === 'error' ? 'mem0-error' : 'mem0-hint' }, message) : null,
        ),
        h('p', { className: 'mem0-hint' }, t('profileResetHint')),
      )
    }

    /** The last hygiene report: one summary line and the expandable details. */
    function HygieneReport({ t, report, texts, onShowSessions }) {
      if (!report) return null
      return h(
        React.Fragment,
        null,
        h(
          'p',
          { className: 'mem0-activity-meta' },
          `${t('hygieneLastReport')} · ${hygieneReason(t, report.reason)}${report.finishedAt ? ` · ${activityTime(report.finishedAt)}` : ''} · ${formatHygieneReport(t, report)}`,
        ),
        report.kindFill && report.kindFill.state !== 'skipped'
          ? h(
              'p',
              { className: report.kindFill.state === 'failed' ? 'mem0-hint mem0-warn-text' : 'mem0-hint' },
              `${template(t('reportKindFill'), { changed: report.kindFill.changed ?? 0 })}${report.kindFill.uncertain > 0 ? ` · ${template(t('reportKindFillUncertain'), { uncertain: report.kindFill.uncertain })}` : ''}${report.kindFill.error ? ` · ${report.kindFill.error}` : ''}`,
            )
          : null,
        report.kindSuggestions?.count > 0
          ? h('p', { className: 'mem0-hint', 'data-testid': 'report-kind-suggestions' }, template(t('reportKindSuggestions'), { count: report.kindSuggestions.count }))
          : null,
        // Memories whose session can't be found or is archived: a reminder only, nothing was changed; the links open them in the library.
        report.missingSessions?.memories > 0
          ? h(
              'p',
              { className: 'mem0-hint mem0-warn-text' },
              template(t('reportMissingSessions'), { memories: report.missingSessions.memories, sessions: report.missingSessions.sessions ?? 0 }),
              onShowSessions ? h('button', { type: 'button', className: 'mem0-link', onClick: () => onShowSessions('missing') }, ` ${t('reportShowMissing')}`) : null,
            )
          : null,
        report.archivedSessions?.memories > 0
          ? h(
              'p',
              { className: 'mem0-hint' },
              onShowSessions
                ? h('button', { type: 'button', className: 'mem0-link', onClick: () => onShowSessions('archived') }, template(t('reportArchivedSessions'), { memories: report.archivedSessions.memories, sessions: report.archivedSessions.sessions ?? 0 }))
                : template(t('reportArchivedSessions'), { memories: report.archivedSessions.memories, sessions: report.archivedSessions.sessions ?? 0 }),
            )
          : null,
        h(
          'details',
          { className: 'mem0-details mem0-report-details' },
          h('summary', null, t('hygieneDetails')),
          h(
            'div',
            { className: 'mem0-report-grid' },
            h('span', null, `${t('hygieneReportWindow')}: ${activityTime(report.startedAt)} → ${activityTime(report.finishedAt)}`),
            h('span', null, `${t('hygieneReportDuration')}: ${report.durationMs ?? '—'} ms`),
            h('span', null, `${t(report.scanLimited ? 'hygieneReportListed' : 'hygieneReportStore')}: ${report.storeBefore ?? report.scanned ?? 0} → ${report.storeCount ?? 0}`),
            h('span', null, `${t(report.scanLimited ? 'hygieneReportListedTokens' : 'hygieneReportStoreTokens')}: ${report.storeTokensBefore ?? 0} → ${report.storeTokens ?? 0}`),
            h('span', null, `${t('hygieneReportProfile')}: ${report.profileItems ?? 0} · ${report.profileTokens ?? 0} tok`),
          ),
          ['duplicateDetails', 'mergedDetails', 'deletedDetails', 'failedDetails', 'prunedDetails'].some((key) => Array.isArray(report[key]))
            ? h(
                'div',
                { className: 'mem0-report-details-list' },
                report.dryRun
                  ? reportDetail(t, `${t('hygienePlannedDetails')} (${report.planned ?? 0})`, report.plannedDetails, (item) => reportItem(t, item))
                  : null,
                reportDetail(t, t('hygieneDuplicateDetails'), report.duplicateDetails, (item) => reportItem(t, item)),
                Array.isArray(report.prunedDetails) ? reportDetail(t, t('hygienePrunedDetails'), report.prunedDetails, (item) => reportItem(t, item)) : null,
                reportDetail(t, t('hygieneMergeDetails'), report.dryRun ? report.mergePlan : report.mergedDetails, (item) => mergeLine(t, texts, item)),
                reportDetail(t, t('hygieneImportanceDetails'), report.reviewDetails, (item) => importanceLine(t, texts, item)),
                reportDetail(t, t('hygieneDeletedDetails'), report.deletedDetails, (item) => reportItem(t, item)),
                reportDetail(t, t('hygieneFailedDetails'), report.failedDetails, (item) => `${item.id}: ${item.error}`),
              )
            : h('p', { className: 'mem0-hint' }, t('hygieneLegacyDetails')),
        ),
      )
    }

    // ---- self-hosted server wizard (lib/server-probe.js) -------------------

    /** Best-effort browser platform hint: 'win32' | 'darwin' | 'linux'. */
    function detectBrowserPlatform(nav = typeof navigator !== 'undefined' ? navigator : null) {
      const text = `${nav?.userAgentData?.platform ?? ''} ${nav?.platform ?? ''} ${nav?.userAgent ?? ''}`.toLowerCase()
      if (text.includes('win')) return 'win32'
      if (text.includes('mac') || text.includes('darwin')) return 'darwin'
      return 'linux'
    }

    /**
     * Default server sub-view when the user selects Self-hosted server:
     * already configured (`baseUrl` set or running backend is `server`) or
     * staged by `mem0_apply_setup` (`pendingServerSetup`) → 'connect';
     * otherwise 'choose' (S1 two-path picker). Pure.
     */
    function defaultServerPath(draft, statusData, pendingServerSetup) {
      if (pendingServerSetup?.baseUrl) return 'connect'
      if (String(draft?.baseUrl ?? '').trim()) return 'connect'
      if (statusData?.backend === 'server') return 'connect'
      return 'choose'
    }

    function serverAuthLabel(t, authType) {
      if (authType === 'bearer') return t('authBearer')
      if (authType === 'token') return t('authToken')
      if (authType === 'none') return t('authNone')
      return t('authApiKey')
    }

    /**
     * Plain-language view of one `POST /dsh-mem0/gui/server-probe` response
     * (S3: five outcomes). Pure, for tests.
     */
    function serverProbeResultView(t, probe) {
      if (!probe || typeof probe !== 'object') return null
      if (probe.ok) {
        const auth = serverAuthLabel(t, probe.authType)
        const auto = probe.authAutoDetected ? t('srvResAuthAuto') : ''
        let text
        if (probe.countCapped) {
          text = template(t('srvResOkCapped'), { count: (probe.memoryCount ?? 0).toLocaleString(), auth, auto })
        } else if (Number.isInteger(probe.memoryCount)) {
          text = template(t('srvResOk'), { count: probe.memoryCount.toLocaleString(), auth, auto })
        } else {
          text = template(t('srvResOkNoCount'), { auth, auto })
        }
        if (probe.saved) text += t('srvResSaved')
        return { tone: 'ok', text }
      }
      switch (probe.reason) {
        case 'needs-key':
          return { tone: 'warn', text: probe.storedKeyWithheld ? `${t('srvResNeedsKey')} ${t('srvResKeyWithheld')}` : t('srvResNeedsKey') }
        case 'bad-key':
          return {
            tone: 'error',
            text: probe.authType
              ? template(t('srvResBadKeyManual'), { auth: serverAuthLabel(t, probe.authType) })
              : t('srvResBadKey'),
          }
        case 'forbidden':
          return { tone: 'error', text: t('srvResForbidden') }
        case 'not-mem0':
          return { tone: 'error', text: probe.isDashboard ? t('srvResDashboard') : t('srvResNotMem0') }
        default:
          return {
            tone: 'error',
            text: t('srvResUnreachable'),
            ...(probe.hint?.command ? { hintCommand: probe.hint.command } : {}),
          }
      }
    }

    /** Platform-tailored commands for the 4-step self-hosted server checklist (S4). Pure. */
    function serverSetupCommands(platform = 'linux') {
      if (platform === 'win32') {
        return {
          metaKey: 'srvStepsMetaWin',
          dockerDescKey: 'srvStep1DescWin',
          step1: 'winget install -e --id Docker.DockerDesktop',
          step2: 'git clone --depth 1 https://github.com/mem0ai/mem0.git mem0-server\ncd mem0-server\\server\ncopy .env.example .env\nAdd-Content .env "`nMEM0_TELEMETRY=false"',
          step3: 'docker compose up -d --build',
        }
      }
      if (platform === 'darwin') {
        return {
          metaKey: 'srvStepsMetaMac',
          dockerDescKey: 'srvStep1DescMac',
          step1: 'brew install --cask docker-desktop',
          step2: 'git clone --depth 1 https://github.com/mem0ai/mem0.git mem0-server\ncd mem0-server/server\ncp .env.example .env\necho "MEM0_TELEMETRY=false" >> .env',
          step3: 'docker compose up -d --build',
        }
      }
      return {
        metaKey: 'srvStepsMetaLinux',
        dockerDescKey: 'srvStep1DescLinux',
        step1: 'curl -fsSL https://get.docker.com -o get-docker.sh\nsudo sh get-docker.sh',
        step2: 'git clone --depth 1 https://github.com/mem0ai/mem0.git mem0-server\ncd mem0-server/server\ncp .env.example .env\necho "MEM0_TELEMETRY=false" >> .env',
        step3: 'docker compose up -d --build',
      }
    }

    /** Plain-language message for `POST /dsh-mem0/gui/server-setup-check`. Pure. */
    function serverSetupCheckText(t, result) {
      if (!result || typeof result !== 'object') return ''
      if (result.step === 'docker') {
        if (result.ok) return template(t('srvStep1Pass'), { version: result.version || '?' })
        if (result.status === 'not-installed') {
          return t(result.platform === 'win32' ? 'srvStep1NotInstalledWin' : 'srvStep1NotInstalled')
        }
        if (result.status === 'no-compose') return template(t('srvStep1NoCompose'), { version: result.version || '?' })
        return t('srvStep1NotRunning')
      }
      if (result.step === 'server') {
        const url = result.baseUrl || 'http://127.0.0.1:8888'
        if (result.ok) return template(t('srvStep3Pass'), { url })
        if (result.status === 'starting') return t('srvStep3Starting')
        if (result.status === 'other-service') return template(t(result.isDashboard ? 'srvResDashboard' : 'srvStep3Other'), { url })
        return template(t('srvStep3NotRunning'), { url })
      }
      return String(result.error || '')
    }

    function CopyableCommand({ t, command, copiedKey, id, onCopy }) {
      return h(
        'div',
        { className: 'mem0-srv-cmd' },
        h('pre', null, command),
        h(
          'button',
          { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => onCopy(id, command) },
          copiedKey === id ? t('srvCopied') : t('srvCopy'),
        ),
      )
    }

    /** S4: "No, I want to set one up" 4-step checklist + "Let DSH set it up". */
    function ServerSetupChecklist({ t, platform, checklist, onCheckStep, onMarkEnvDone, onGoConnect, onUseOss, onCopyCmd, copiedKey, assist }) {
      const cmds = serverSetupCommands(platform)
      const dockerState = checklist?.docker ?? { state: 'todo', result: null }
      const envDone = checklist?.envDone === true
      const serverState = checklist?.server ?? { state: 'todo', result: null }

      const stateLabel = (state) =>
        state === 'pass' ? t('srvStepStatePass') : state === 'fail' ? t('srvStepStateFail') : t('srvStepStateTodo')
      const stepClass = (state) =>
        `mem0-srv-step${state === 'pass' ? ' mem0-srv-step-pass' : state === 'fail' ? ' mem0-srv-step-fail' : ''}`

      const dockerStatus = dockerState.result ? (dockerState.result.ok ? 'pass' : 'fail') : 'todo'
      const envStatus = envDone ? 'pass' : 'todo'
      const srvStatus = serverState.result ? (serverState.result.ok ? 'pass' : 'fail') : 'todo'

      return h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'mem0-srv-osstip' },
          h('span', null, t('srvOssTip')),
          h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: onUseOss }, t('srvOssBtn')),
        ),
        h(
          'div',
          { className: 'mem0-srv-steps' },
          h(
            'div',
            { className: 'mem0-srv-steps-head' },
            h('span', { className: 'mem0-section-title' }, t('srvStepsTitle')),
            h('span', { className: 'mem0-hint' }, t(cmds.metaKey)),
          ),
          // Step 1: Install Docker
          h(
            'div',
            { className: stepClass(dockerStatus), 'data-step': 'docker' },
            h(
              'div',
              { className: 'mem0-srv-step-head' },
              h('span', { className: 'mem0-srv-step-num' }, dockerStatus === 'pass' ? '✓' : '1'),
              h('span', { className: 'mem0-srv-step-title' }, t('srvStep1Title')),
              h('span', { className: 'mem0-srv-step-state' }, stateLabel(dockerStatus)),
            ),
            h(
              'div',
              { className: 'mem0-srv-step-body' },
              h('p', { className: 'mem0-srv-step-desc' }, t(cmds.dockerDescKey)),
              h(CopyableCommand, { t, command: cmds.step1, copiedKey, id: 'step1', onCopy: onCopyCmd }),
              h(
                'div',
                { className: 'mem0-wz-row' },
                h(
                  'button',
                  { type: 'button', className: 'mem0-secondary mem0-sm', disabled: dockerState.checking, onClick: () => onCheckStep('docker') },
                  dockerState.checking ? t('srvChecking') : t('srvCheck'),
                ),
              ),
              dockerState.result
                ? h(
                    'div',
                    { className: `mem0-srv-step-result ${dockerState.result.ok ? 'mem0-srv-step-result-pass' : 'mem0-srv-step-result-fail'}`, role: 'status' },
                    h('span', { className: `mem0-dot ${dockerState.result.ok ? 'ok' : 'error'}`, 'aria-hidden': true }),
                    h('span', null, serverSetupCheckText(t, dockerState.result)),
                  )
                : null,
            ),
          ),
          // Step 2: Download and fill in .env (including random secrets, MEM0_TELEMETRY=false, LLM key)
          h(
            'div',
            { className: stepClass(envStatus), 'data-step': 'env' },
            h(
              'div',
              { className: 'mem0-srv-step-head' },
              h('span', { className: 'mem0-srv-step-num' }, envStatus === 'pass' ? '✓' : '2'),
              h('span', { className: 'mem0-srv-step-title' }, t('srvStep2Title')),
              h('span', { className: 'mem0-srv-step-state' }, stateLabel(envStatus)),
            ),
            h(
              'div',
              { className: 'mem0-srv-step-body' },
              h('p', { className: 'mem0-srv-step-desc' }, t('srvStep2Desc')),
              h(CopyableCommand, { t, command: cmds.step2, copiedKey, id: 'step2', onCopy: onCopyCmd }),
              h(
                'div',
                { className: 'mem0-wz-row' },
                h(
                  'button',
                  { type: 'button', className: 'mem0-secondary mem0-sm', onClick: onMarkEnvDone },
                  t('srvStep2Btn'),
                ),
              ),
              envDone
                ? h(
                    'div',
                    { className: 'mem0-srv-step-result mem0-srv-step-result-pass', role: 'status' },
                    h('span', { className: 'mem0-dot ok', 'aria-hidden': true }),
                    h('span', null, t('srvStep2Done')),
                  )
                : null,
            ),
          ),
          // Step 3: Start and check
          h(
            'div',
            { className: stepClass(srvStatus), 'data-step': 'server' },
            h(
              'div',
              { className: 'mem0-srv-step-head' },
              h('span', { className: 'mem0-srv-step-num' }, srvStatus === 'pass' ? '✓' : '3'),
              h('span', { className: 'mem0-srv-step-title' }, t('srvStep3Title')),
              h('span', { className: 'mem0-srv-step-state' }, stateLabel(srvStatus)),
            ),
            h(
              'div',
              { className: 'mem0-srv-step-body' },
              h('p', { className: 'mem0-srv-step-desc' }, t('srvStep3Desc')),
              h(CopyableCommand, { t, command: cmds.step3, copiedKey, id: 'step3', onCopy: onCopyCmd }),
              h(
                'div',
                { className: 'mem0-wz-row' },
                h(
                  'button',
                  { type: 'button', className: 'mem0-secondary mem0-sm', disabled: serverState.checking, onClick: () => onCheckStep('server') },
                  serverState.checking ? t('srvChecking') : t('srvCheck'),
                ),
              ),
              serverState.result
                ? h(
                    'div',
                    { className: `mem0-srv-step-result ${serverState.result.ok ? 'mem0-srv-step-result-pass' : 'mem0-srv-step-result-fail'}`, role: 'status' },
                    h('span', null, serverSetupCheckText(t, serverState.result)),
                    !serverState.result.ok && serverState.result.logsCommand
                      ? h(CopyableCommand, { t, command: serverState.result.logsCommand, copiedKey, id: 'step3-logs', onCopy: onCopyCmd })
                      : null,
                  )
                : null,
            ),
          ),
          // Step 4: Create API key in dashboard and connect
          h(
            'div',
            { className: 'mem0-srv-step', 'data-step': 'connect' },
            h(
              'div',
              { className: 'mem0-srv-step-head' },
              h('span', { className: 'mem0-srv-step-num' }, '4'),
              h('span', { className: 'mem0-srv-step-title' }, t('srvStep4Title')),
              h('span', { className: 'mem0-srv-step-state' }, t('srvStepStateTodo')),
            ),
            h(
              'div',
              { className: 'mem0-srv-step-body' },
              h('p', { className: 'mem0-srv-step-desc' }, t('srvStep4Desc')),
              h(
                'div',
                { className: 'mem0-wz-row' },
                h('button', { type: 'button', className: 'mem0-primary mem0-sm', onClick: onGoConnect }, t('srvStep4Btn')),
              ),
            ),
          ),
        ),
        // Bottom AI assist box ("Let DSH set it up")
        assist
          ? h(
              'div',
              { className: 'mem0-wz-assist' },
              h('strong', { className: 'mem0-section-title' }, t('srvAiTitle')),
              h('p', { className: 'mem0-wz-assist-text' }, t(assist.canOpen ? 'srvAiText' : 'srvAiTextCopy')),
              h(
                'div',
                { className: 'mem0-wz-row' },
                h(
                  'button',
                  { type: 'button', className: 'mem0-primary', disabled: assist.busy, onClick: () => assist.open([]) },
                  assist.label,
                ),
              ),
              assist.notice
                ? h('p', { className: assist.notice.phase === 'error' ? 'mem0-error' : 'mem0-hint', role: 'status' }, assist.notice.message)
                : null,
            )
          : null,
      )
    }

    /** Self-hosted server connection UI: S1 (choose) | S2 (connect) | S4 (setup). */
    function ServerConnectionView({ t, draft, setField, apiKey, setApiKey, keyConfigured, server }) {
      const path = server?.path || 'connect'
      const setPath = server?.setPath ?? (() => {})
      const control = (name, overrideSetField) => h(SettingControl, { key: name, t, name, draft, setField: overrideSetField ?? setField })

      if (path === 'choose') {
        return h(
          'div',
          { className: 'mem0-srv-paths' },
          h('p', { className: 'mem0-srv-ask' }, t('srvAsk')),
          h(
            'div',
            { className: 'mem0-srv-path-grid' },
            h(
              'button',
              { type: 'button', className: 'mem0-srv-path', 'data-path': 'connect', onClick: () => setPath('connect') },
              h('b', null, t('srvPathHave')),
              h('span', null, t('srvPathHaveSub')),
            ),
            h(
              'button',
              { type: 'button', className: 'mem0-srv-path', 'data-path': 'setup', onClick: () => setPath('setup') },
              h('b', null, t('srvPathNew')),
              h('span', null, t('srvPathNewSub')),
            ),
          ),
        )
      }

      if (path === 'setup') {
        return h(
          React.Fragment,
          null,
          h(
            'div',
            { className: 'mem0-srv-pathbar' },
            h('span', null, t('srvAsk')),
            h('span', { className: 'mem0-srv-pathpick' }, t('srvPathNew')),
            h('button', { type: 'button', className: 'mem0-srv-link', onClick: () => setPath('choose') }, t('srvSwitchPath')),
          ),
          h(ServerSetupChecklist, {
            t,
            platform: server?.platform ?? detectBrowserPlatform(),
            checklist: server?.checklist,
            onCheckStep: server?.onCheckStep ?? (() => {}),
            onMarkEnvDone: server?.onMarkEnvDone ?? (() => {}),
            onGoConnect: server?.onGoConnect ?? (() => setPath('connect')),
            onUseOss: server?.onUseOss ?? (() => {}),
            onCopyCmd: server?.onCopyCmd ?? (() => {}),
            copiedKey: server?.copiedKey ?? '',
            assist: server?.assist,
          }),
        )
      }

      // S2: "Yes, connect to it"
      const findState = server?.find ?? { phase: 'idle', candidates: [], message: '' }
      const onAuthField = (key, value) => {
        if (key === 'authType') server?.onAuthTypeManual?.()
        setField(key, value)
      }

      return h(
        React.Fragment,
        null,
        server?.setPath
          ? h(
              'div',
              { className: 'mem0-srv-pathbar' },
              h('span', null, t('srvAsk')),
              h('span', { className: 'mem0-srv-pathpick' }, t('srvPathHave')),
              h('button', { type: 'button', className: 'mem0-srv-link', onClick: () => setPath('choose') }, t('srvSwitchPath')),
            )
          : null,
        server?.pendingNotice
          ? h(
              'div',
              { className: 'mem0-srv-probe mem0-srv-probe-warn mem0-grid-single', role: 'status' },
              h('span', { className: 'mem0-dot warn', 'aria-hidden': true }),
              h('span', null, server.pendingNotice),
            )
          : null,
        server?.recheckNotice
          ? h(
              'div',
              { className: 'mem0-wz-found', role: 'status' },
              h('span', { className: 'mem0-dot ok', 'aria-hidden': true }),
              h('span', null, server.recheckNotice),
            )
          : null,
        h(
          'div',
          { className: 'mem0-srv-urlrow' },
          h(TextField, {
            key: 'baseUrl',
            label: t('baseUrl'),
            hint: t('baseUrlServerHint'),
            value: draft.baseUrl,
            placeholder: 'http://127.0.0.1:8888',
            onChange: (value) => setField('baseUrl', value),
          }),
          h(
            'div',
            { className: 'mem0-srv-detect' },
            h(
              'button',
              { type: 'button', className: 'mem0-secondary', disabled: findState.phase === 'finding', onClick: server?.onFindLocal },
              findState.phase === 'finding' ? t('srvFindingLocal') : t('srvFindLocal'),
            ),
            h('span', { className: 'mem0-hint' }, t('srvFindHint')),
          ),
        ),
        findState.message
          ? h(
              'div',
              { className: 'mem0-grid-single' },
              h('p', { className: findState.phase === 'error' ? 'mem0-error' : 'mem0-hint', role: 'status' }, findState.message),
              Array.isArray(findState.candidates) && findState.candidates.length > 1
                ? h(
                    'div',
                    { className: 'mem0-wz-row' },
                    findState.candidates.map((cand) =>
                      h(
                        'button',
                        { key: cand.baseUrl, type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => server?.onPickCandidate?.(cand.baseUrl) },
                        cand.baseUrl,
                      ),
                    ),
                  )
                : null,
            )
          : null,
        h(TextField, {
          key: 'apiKey',
          className: 'mem0-grid-single',
          label: t('apiKey'),
          hint: keyConfigured ? t('apiKeySet') : t('srvApiKeyHint'),
          type: 'password',
          value: apiKey,
          autoComplete: 'off',
          placeholder: keyConfigured ? '••••••••' : t('apiKeyUnset'),
          onChange: setApiKey,
        }),
        h(
          'details',
          { key: 'server-adv', className: 'mem0-srv-adv' },
          h('summary', null, h('span', null, t('srvAdvanced')), h('span', { className: 'mem0-hint' }, t('srvAdvancedMeta'))),
          h(
            'div',
            { className: 'mem0-srv-adv-body mem0-grid' },
            control('authType', onAuthField),
            control('apiKeyEnv'),
          ),
        ),
      )
    }

    /** Connection fields of the chosen backend (key, env, URL, auth / local file and wizard). */
    function ConnectionFields({ t, draft, setField, apiKey, setApiKey, keyConfigured, onOpenWizard, storePlaceholder, server }) {
      if (draft.backend === 'server') {
        return h('div', { className: 'mem0-grid' }, h(ServerConnectionView, { t, draft, setField, apiKey, setApiKey, keyConfigured, server }))
      }
      const fields = []
      const control = (name) => h(SettingControl, { key: name, t, name, draft, setField })
      if (draft.backend === 'auto' || draft.backend === 'platform') {
        fields.push(
          h(TextField, {
            key: 'apiKey',
            label: t('apiKey'),
            hint: keyConfigured ? t('apiKeySet') : t('apiKeyHint'),
            type: 'password',
            value: apiKey,
            autoComplete: 'off',
            placeholder: keyConfigured ? '••••••••' : t('apiKeyUnset'),
            onChange: setApiKey,
          }),
          control('apiKeyEnv'),
          h(TextField, {
            key: 'baseUrl',
            label: t('baseUrl'),
            hint: draft.backend === 'platform' ? t('baseUrlPlatformHint') : undefined,
            value: draft.baseUrl,
            placeholder: 'https://api.mem0.ai',
            onChange: (value) => setField('baseUrl', value),
          }),
        )
      }
      if (draft.backend === 'oss') {
        fields.push(
          h(SettingControl, { key: 'storePath', t, name: 'storePath', draft, setField, placeholder: storePlaceholder }),
          h('p', { key: 'ossConfigHint', className: 'mem0-hint mem0-grid-single' }, t('ossConfigHint')),
          // A new model or size is saved and migrated in the wizard ("Save and migrate"); recomputing with the saved
          // settings lives on the Maintenance tab, and a mismatch has its one-click rebuild on the top alert.
          h('div', { key: 'wizard', className: 'mem0-wz-row mem0-grid-single' },
            h('button', { type: 'button', className: 'mem0-secondary', onClick: onOpenWizard }, t('wzOpen')),
          ),
        )
      }
      return h('div', { className: 'mem0-grid' }, fields)
    }

    // ---- page layout: header, tabs and their cards -------------------------

    const TABS = ['memories', 'settings', 'maintenance', 'diagnostics']
    const LIBRARY_PAGE_SIZE = 20
    // Selection mode lists one batch at a time (the server takes 200 ids per request).
    const BATCH_PAGE_SIZE = 200

    /**
     * Where every draft field lives on the page (test/client-layout.test.js
     * checks that each FIELD_ORDER key appears exactly once).
     * `partitioned`: hidden for the REST backends, which have no partitions.
     */
    const SETTINGS_LAYOUT = {
      header: ['enabled'],
      common: ['autoRecall', 'autoCapture', 'projectPartitions', 'translateMemories', 'dockDetails'],
      storage: ['backend', 'apiKey', 'apiKeyEnv', 'baseUrl', 'authType', 'storePath'],
      identity: ['userId', 'agentId'],
      recallCaptureToggles: ['announceToAgent', 'includeSubagents', 'progressiveTools', 'captureStrataFolds', 'captureSlateMilestones', 'slateSupersedeGlobal'],
      recallCaptureFields: ['captureFilter', 'recallTopK', 'memoryBudgetTokens', 'importanceWeight', 'projectRecallBoost', 'captureMaxChars'],
      advanced: ['timeoutMs', 'recallTimeoutMs', 'addTimeoutMs', 'embedderColdStartTimeoutMs', 'captureTurnDedupThreshold', 'embedderKeepAlive'],
      hygieneToggles: ['hygieneEnabled', 'modelHygiene', 'profileEnabled', 'kindPatrolFill'],
      // The type model card (KindModelCard) draws these itself.
      kindModel: ['kindModelMode', 'kindModelSelection', 'kindBaseUrl', 'kindModel', 'kindApiKeyRef'],
      hygieneFields: ['profileBudgetTokens', 'storeSafetyLimit', 'hygieneIntervalDays'],
    }
    const PARTITION_FIELDS = new Set(['projectPartitions', 'projectRecallBoost', 'captureSlateMilestones'])

    /** Field names of a layout group the chosen backend shows. Pure. */
    /** Whether a local-store field shows with this backend (`auto` fields also with Auto). Pure. */
    function localFieldShown(name, backend) {
      const spec = FIELD_SPECS[name]
      return !spec?.oss || backend === 'oss' || (spec.auto === true && backend === 'auto')
    }

    function visibleFields(names, backend) {
      return names.filter((name) => {
        if (!localFieldShown(name, backend)) return false
        if (PARTITION_FIELDS.has(name) && (backend === 'platform' || backend === 'server')) return false
        return true
      })
    }

    /**
     * The header's one status line: state (connected / not connected / off),
     * backend, memory count, where memories are stored. Pure.
     */
    function headerStatusView(t, { phase, data, enabled, memoryCount, countIncomplete = false }) {
      // Not configured yet: grey, no backend or address (auto's Platform fallback is not a choice).
      if (enabled && data?.unconfigured) return { state: 'unconfigured', label: t('statusUnconfigured'), parts: [t(data.unconfigured === 'no-embedder' ? 'statusNoEmbedderHint' : 'statusUnconfiguredHint')], where: null }
      const state = !enabled ? 'off' : phase === 'loading' && !data ? 'checking' : phase === 'ready' && data?.ok ? 'ok' : 'error'
      const label = { off: t('statusOff'), checking: t('checking'), ok: t('statusReady'), error: t('statusDegraded') }[state]
      const parts = []
      if (data?.backend) parts.push(statusLabel(t, data.backend))
      if (Number.isFinite(memoryCount)) parts.push(template(t('statusMemoryCount'), { count: countText(memoryCount, countIncomplete) }))
      let where = null
      if (data?.backend === 'oss') {
        const path = data.store?.path || data.collection
        if (path) where = { prefix: t('statusStoredAt'), code: path }
      } else if (data?.endpoint) {
        where = { prefix: '', code: data.endpoint }
      }
      return { state, label, parts, where }
    }

    /** Fields oss.json's dsh_mem0 block keeps a copy of (lib/config-mirror.js MIRROR_FIELDS). */
    const COPY_FIELDS = [
      'backend', 'apiKeyEnv', 'baseUrl', 'authType', 'collectionName', 'userId', 'agentId',
      'translateMemories', 'captureStrataFolds', 'storePath',
      'embedderProvider', 'embedderBaseUrl', 'embedderModel', 'embedderDims', 'embedderApiKeyRef',
      'llmProvider', 'llmBaseUrl', 'llmModel', 'llmApiKeyRef', 'llmMaxTokens', 'llmTemperature', 'llmReasoningEffort',
    ]

    /**
     * What the page tells the plugin after a save, for the copy in
     * oss.json: the values after and before, and which fields changed.
     * Never the API key. Pure.
     */
    function settingsCopyPayload(next, previous, changedKeys) {
      const pick = (source) => {
        const out = {}
        for (const key of COPY_FIELDS) if (source && key in source) out[key] = source[key]
        return out
      }
      return { action: 'saved', values: pick(next), previous: pick(previous), changed: (changedKeys ?? []).filter((key) => COPY_FIELDS.includes(key)) }
    }

    /**
     * The DSH settings operations that write a backup's dsh-mem0 settings
     * back: one `set` per field that differs from the form, on the dsh-mem0
     * form only. Never the API key. Pure.
     */
    /** A remote call's value: DSH answers `{ ok, value }` (or the value itself). */
    function remoteValue(result) {
      if (result && typeof result === 'object' && 'ok' in result) return result.ok === false ? undefined : result.value
      return result
    }

    /**
     * Put the backup's on/off switch of dsh-mem0 back (B03): the entry's
     * `disabled` sits outside `config`, so the settings form cannot write
     * it; DSH's plugin manager does (`setPluginEnabled`, what the plugin's
     * own switch calls). Nothing happens when the backup has no `disabled`
     * or the plugin is already so (DSH then writes no override; a
     * `disabled: false` equal to the default is not written back as a line).
     * @returns {Promise<'none' | 'same' | 'changed' | 'failed'>}
     */
    async function restoreEnablement(ctx, disabled) {
      if (typeof disabled !== 'boolean') return 'none'
      try {
        const manager = ctx?.get?.('remote.pluginManager')
        if (typeof manager?.listPlugins !== 'function' || typeof manager?.setPluginEnabled !== 'function') return 'failed'
        const rows = remoteValue(await manager.listPlugins.call(manager))
        const row = (Array.isArray(rows) ? rows : []).find((item) => item?.patchId === ENTRY_ID && !item.readOnlyReason)
        if (!row?.entryId) return 'failed'
        if (row.enabled === !disabled) return 'same'
        const result = await manager.setPluginEnabled.call(manager, row.entryId, !disabled)
        const value = remoteValue(result)
        return result?.ok === false || !value || ['failed', 'cancelled'].includes(value.application) ? 'failed' : 'changed'
      } catch (error) {
        console.warn('dsh-mem0: could not put the plugin switch back from the backup', error)
        return 'failed'
      }
    }

    /** The restore message's sentence about the plugin switch, or ''. Pure. */
    function enablementText(t, outcome, disabled) {
      if (outcome === 'changed') return t(disabled ? 'restoreSwitchedOff' : 'restoreSwitchedOn')
      if (outcome === 'failed') return template(t('restoreSwitchFailed'), { state: t(disabled ? 'restoreStateOff' : 'restoreStateOn') })
      return ''
    }

    function restoreOps(settings, current) {
      const ops = []
      for (const [key, value] of Object.entries(settings ?? {})) {
        if (key === 'apiKey') continue
        if (current && same(current[key], value)) continue
        ops.push({ op: 'set', path: [key], value })
      }
      return ops
    }

    /** Whether status/health/failures show an EMBEDDER_MISMATCH on the local SQLite store. Pure. */
    function isEmbedderMismatch(data) {
      if (!data || data.backend !== 'oss') return false
      if (data.embedder?.code === 'EMBEDDER_MISMATCH') return true
      if (openFailures(data).some((failure) => failure?.code === 'EMBEDDER_MISMATCH')) return true
      return /holds vectors of embedder/i.test(String(data.embedder?.error ?? ''))
    }

    /** Human-readable model + dims label for the vector migration summary. Pure. */
    function formatEmbedderLabel(t, info) {
      const model = typeof info?.model === 'string' && info.model.trim() ? info.model.trim() : ''
      const dims = Number.isInteger(info?.dims) && info.dims > 0 ? info.dims : Number.isInteger(info?.dimensions) && info.dimensions > 0 ? info.dimensions : null
      if (!model && !dims) return t('reembedSummaryUnknown')
      if (model && dims) return template(t('reembedSummaryDims'), { model, dims })
      return model || `${dims} dims`
    }

    /** Retry status line when a re-embed batch is backing off after 429/5xx/timeout, or null. Pure. */
    function reembedRetryText(t, progress) {
      if (!progress?.retrying) return null
      const seconds = Math.max(1, Math.ceil((Number(progress.retryInMs) || 1000) / 1000))
      return template(t('reembedRetrying'), {
        attempt: Number(progress.retryAttempt) || 1,
        max: Number(progress.maxRetries) || 3,
        seconds,
      })
    }

    /**
     * Problems that need the user, newest-first priority, each with where to
     * fix it ('wizard', 'diagnostics', 'reembed' or 'settings'). Nothing when all is well. Pure.
     */
    function bannerItems(t, data, { phase, message, enabled = true } = {}) {
      const items = []
      const warning = data?.configWarning
      if (warning?.missing?.length || warning?.backup) {
        const fields = warning.missing?.length ? warning.missing.join(', ') : ''
        const file = warning.backup ? String(warning.backup) : ''
        // Two sentences at most: what happened (backup file, missing fields), then what to do.
        const parts = file
          ? [template(t(fields ? 'configWarningMissingBackup' : 'configWarningBackup'), { fields, file }), t('configWarningRestore')]
          : [template(t('configWarning'), { fields }), t('configWarningFix')]
        items.push({
          code: 'configWarning',
          text: parts.join(' '),
          action: warning.backup ? 'restore' : 'settings',
          ...(warning.backup ? { secondary: 'dismiss', file: String(warning.backup) } : {}),
        })
      }
      const notices = Array.isArray(data?.upgradeNotices) ? data.upgradeNotices : []
      for (const notice of notices) {
        if (notice?.code === 'legacyQdrant') {
          items.push({ code: 'legacyQdrant', text: template(t('upgradeLegacyQdrant'), { endpoint: String(notice.endpoint ?? ''), collection: String(notice.collection ?? '') }), action: 'wizard' })
        } else if (notice?.code === 'noLocalConfig' && !data?.unconfigured) {
          // While not configured, the setup card carries this line instead (guideCardView).
          items.push({ code: 'noLocalConfig', text: t('upgradeNoLocalConfig'), action: 'wizard' })
        }
      }
      if (enabled && isEmbedderMismatch(data)) {
        const stored = data?.embedder?.storedEmbedder ?? data?.store?.embedder ?? null
        const target = data?.embedder ? { model: data.embedder.model, dims: data.embedder.dimensions } : null
        const text = stored?.model || target?.model
          ? template(t('bannerEmbedderMismatch'), { from: formatEmbedderLabel(t, stored), to: formatEmbedderLabel(t, target) })
          : t('bannerEmbedderMismatchGeneric')
        items.push({ code: 'embedderMismatch', text, action: 'reembed', secondary: 'wizard' })
      }
      if (enabled && !data?.unconfigured && (phase === 'error' || data?.ok === false) && !items.some((item) => item.action === 'wizard' || item.code === 'embedderMismatch')) {
        const reason = notConnectedReason(t, data, message)
        items.push({
          code: 'notConnected',
          // Never "…backend:" with nothing after it.
          text: reason ? template(t('bannerNotConnected'), { error: reason }) : t('bannerNotConnectedNoReason'),
          action: data?.backend === 'oss' ? 'wizard' : 'settings',
        })
      }
      const activity = data?.activity ?? {}
      if (enabled && [activity.capture, activity.recall].some((record) => record?.status === 'skipped' && record.reason === 'circuit-open')) {
        items.push({ code: 'circuit', text: t('bannerCircuit'), action: 'diagnostics' })
      }
      // Entries, not occurrences: 16 folded failures are one problem.
      const open = openFailures(data)
      if (open.length > 0 && !items.some((item) => item.code === 'circuit')) {
        items.push({
          code: 'failures',
          text: template(t(open.length === 1 ? 'bannerFailuresOne' : 'bannerFailuresMany'), { count: open.length }),
          action: 'diagnostics',
          secondary: 'acknowledge',
          // "Got it" stores the newest unrecovered failure: only newer ones bring the banner back.
          at: open.reduce((latest, failure) => (Date.parse(failure.at) > Date.parse(latest) ? failure.at : latest), open[0].at),
        })
      }
      return items
    }

    /**
     * Why the backend is not connected, for the banner: the status error,
     * else the part that failed (embedder, store, extraction model), else
     * the request's own message; '' when nothing says. Pure.
     */
    function notConnectedReason(t, data, message) {
      const text = (value) => (typeof value === 'string' ? value.trim() : '')
      if (text(data?.error)) return text(data.error)
      if (data?.embedder && data.embedder.ok === false) {
        // A settings problem (an unsupported provider, say) is not a silent service.
        if (/^CONFIG_/.test(text(data.embedder.code))) return t('bannerReasonEmbedderConfig')
        const model = text(data.embedder.model)
        return model ? template(t('bannerReasonEmbedder'), { model }) : t('bannerReasonEmbedderNoModel')
      }
      if (data?.store && data.store.ok === false) return t('bannerReasonStore')
      if (data?.llm && text(data.llm.error)) return t('bannerReasonLlm')
      return text(message)
    }

    /**
     * Failures that have not recovered (no later success of their kind) and
     * are newer than the one the user acknowledged with "Got it". Pure.
     */
    function openFailures(data) {
      const acknowledged = Date.parse(data?.failuresAcknowledgedAt ?? '')
      return (Array.isArray(data?.failures) ? data.failures : []).filter((failure) => {
        const at = Date.parse(failure?.at)
        if (!Number.isFinite(at) || failure.recovered === true || failure.superseded === true || Boolean(failure.supersededAt)) return false
        return !Number.isFinite(acknowledged) || at > acknowledged
      })
    }

    /**
     * The diagnostics card's meta line: orange only while a banner points to
     * diagnostics or the connection failed; else the number of unrecovered
     * failures quieted with "Got it", or "All good" with the number of
     * recovered failures still listed. Pure.
     */
    function diagnosticsMeta(t, { data, banners = [], phase } = {}) {
      if (data?.unconfigured && !banners.some((item) => item.action === 'diagnostics')) return { issue: false, text: t('diagMetaUnconfigured') }
      const issue = banners.some((item) => item.action === 'diagnostics') || phase === 'error' || data?.ok === false
      if (issue) return { issue: true, text: t('diagMetaIssue') }
      const failures = Array.isArray(data?.failures) ? data.failures : []
      // Not recovered but quieted with "Got it": not "All good", and not orange.
      const acknowledged = Date.parse(data?.failuresAcknowledgedAt ?? '')
      const ignored = Number.isFinite(acknowledged)
        ? failures.filter((failure) => {
            const at = Date.parse(failure?.at)
            return failure?.recovered !== true && failure?.superseded !== true && !failure?.supersededAt && Number.isFinite(at) && at <= acknowledged
          }).length
        : 0
      if (ignored > 0) return { issue: false, text: template(t(ignored === 1 ? 'diagMetaIgnoredOne' : 'diagMetaIgnoredMany'), { count: ignored }) }
      const recovered = failures.filter((failure) => failure?.recovered === true).length
      if (recovered > 0) return { issue: false, text: template(t(recovered === 1 ? 'diagMetaRecoveredOne' : 'diagMetaRecoveredMany'), { count: recovered }) }
      return { issue: false, text: t('diagMetaOk') }
    }

    /**
     * What the capture card shows (PR1/PR2 contract): `preview` rows with a
     * New/Updated/Removed tag; `pending` for a Platform save still being
     * processed; neither → only the existing one-line stats. `ossNote`: the
     * local backend never updates, say so. Pure.
     */
    function captureView(capture, backend) {
      const items = (Array.isArray(capture?.preview) ? capture.preview : []).slice(0, 5).map((item, index) => {
        const event = ['ADD', 'UPDATE', 'DELETE'].includes(String(item?.event ?? '').toUpperCase()) ? String(item.event).toUpperCase() : null
        return {
          key: item?.id ?? `capture-${index}`,
          id: item?.id ?? null,
          memory: String(item?.memory ?? ''),
          previous: event === 'UPDATE' && item?.previous ? String(item.previous) : '',
          event,
          // A removed memory is gone from the library: nothing to jump to.
          jumpable: Boolean(item?.id) && event !== 'DELETE',
        }
      })
      const pending = capture?.pending && typeof capture.pending === 'object'
        ? { eventId: capture.pending.eventId ? String(capture.pending.eventId) : '' }
        : null
      return { items, pending, ossNote: Boolean(capture) && backend === 'oss' }
    }

    /**
     * The "Last write" block under the capture card: the last round that
     * wrote something (activity.lastWrite), shown only when the latest round
     * is a different one (nothing new, skipped, queued, saving, failed), so a
     * write stays visible until the next one. Null otherwise. Pure.
     */
    function lastWriteView(capture, lastWrite, backend) {
      if (!lastWrite || typeof lastWrite !== 'object') return null
      if (capture?.at && lastWrite.at === capture.at) return null
      const items = captureView(lastWrite, backend).items
      const count = ['add', 'update', 'delete'].reduce((sum, key) => sum + (Number.isInteger(lastWrite[key]) && lastWrite[key] > 0 ? lastWrite[key] : 0), 0)
      if (items.length === 0 && count === 0) return null
      return { at: lastWrite.at ?? '', items, count }
    }

    /** The existing one-line capture stats: messages · written · event · time. Pure. */
    function captureMetaLine(t, capture) {
      const meta = []
      if (capture?.messages) meta.push(`${capture.messages} ${t('activityMessages')}`)
      if (capture?.status === 'saved') meta.push(`${capture.count ?? 0} ${t('activityWritten')}`)
      if (capture?.eventId) meta.push(`${t('activityEvent')} ${String(capture.eventId).slice(0, 12)}`)
      if (capture?.at) meta.push(activityTime(capture.at))
      return meta.join(' · ')
    }

    /** "N returned, first K shown · ms · budget · time". Pure. */
    function recallMetaLine(t, recall) {
      const meta = []
      const shown = Array.isArray(recall?.preview) ? recall.preview.length : 0
      if (recall?.count !== undefined) {
        meta.push(shown > 0 && shown < recall.count
          ? template(t('recallReturnedShown'), { count: recall.count, shown })
          : `${recall.count} ${t('activityReturned')}`)
      }
      if (recall?.latencyMs !== undefined) meta.push(`${recall.latencyMs} ms`)
      // Present only when dsh-strata's budget service took part (interop §2).
      if (Number.isFinite(recall?.budget?.allowance) && Number.isFinite(recall?.budget?.wanted)) {
        meta.push(`${t('activityBudget')} ${recall.budget.allowance} / ${recall.budget.wanted}${recall.budget.stage ? ` (strata: ${recall.budget.stage})` : ''}`)
      }
      if (recall?.at) meta.push(activityTime(recall.at))
      return meta.join(' · ')
    }

    /** The project filter's options: name, count, memories from its sessions. Pure. */
    function projectOptions(t, tree) {
      if (!tree?.partitioned) return []
      return (Array.isArray(tree.projects) ? tree.projects : []).map((project) => {
        const sessions = (Array.isArray(project.sessions) ? project.sessions : []).reduce((sum, session) => sum + (session.count ?? 0), 0)
        const count = (project.count ?? 0) + sessions
        const name = projectName(t, project)
        return {
          id: project.id,
          // Session memories belong to their project (user decision 8):
          // the filter asks for `tree:<id>`.
          label: sessions > 0 ? template(t('filterProjectSessions'), { name, count: countText(count, tree.incomplete), sessions: countText(sessions, tree.incomplete) }) : template(t('filterProjectCount'), { name, count: countText(count, tree.incomplete) }),
        }
      })
    }

    /**
     * The partition key of one library load (lib/gui-routes.js
     * libraryPartitions): '' for everything, 'global', 'tree:<id>' for a
     * project with its sessions (user decision 8), or 'projects' for every
     * project when none is picked. Pure.
     */
    function libraryPartitionKey(filter, project, sessions = false) {
      // One session picked in the navigation: its memories only.
      if (typeof sessions === 'string' && sessions) return `session:${sessions}`
      if (filter === 'global') return sessions ? 'sessions:none' : 'global'
      if (filter !== 'project') return ''
      // A project shows its own memories; its session memories are one level below.
      if (project) return sessions ? `sessions:${project}` : `project:${project}`
      return 'projects'
    }

    const LIBRARY_KINDS = ['decision', 'preference', 'problem', 'lesson', 'fact']
    const LIBRARY_SOURCES = ['dsh', 'external']
    const CUSTOM_KIND_ID = /^c_[a-z0-9]{6}$/

    function isCustomKindId(kind) {
      return typeof kind === 'string' && CUSTOM_KIND_ID.test(kind)
    }

    /** The label of a memory kind; custom ids resolve to their display name (never raw c_xxxxxx). Pure. */
    function kindLabel(t, kind, customCategories = []) {
      if (kind === 'nokind') return t('kindNoKind')
      if (LIBRARY_KINDS.includes(kind)) return t(`kind${kind[0].toUpperCase()}${kind.slice(1)}`)
      if (isCustomKindId(kind)) {
        const hit = Array.isArray(customCategories) ? customCategories.find((item) => item?.id === kind) : null
        if (hit?.name) return hit.name
      }
      return t('kindNone')
    }

    /** The value of the type select for a memory: a kind (core or active custom), 'none' (judged to fit none) or 'unclassified'. Pure. */
    function kindSelectValue(memory, customCategories = []) {
      if (LIBRARY_KINDS.includes(memory?.kind)) return memory.kind
      if (isCustomKindId(memory?.kind) && Array.isArray(customCategories) && customCategories.some((item) => item?.id === memory.kind)) {
        return memory.kind
      }
      return memory?.kindSource ? 'none' : 'unclassified'
    }

    /** The request for one library page of 20 (the backend pages, PR3). Pure. */
    function libraryUrl({ query = '', key = '', page = 1, order = 'newest', lang = '', locate = '', facets = {}, size = LIBRARY_PAGE_SIZE } = {}) {
      const pageSize = size === BATCH_PAGE_SIZE ? BATCH_PAGE_SIZE : LIBRARY_PAGE_SIZE
      // Built by hand: the page's sandbox has no URLSearchParams.
      const params = [
        ['q', String(query ?? '').trim()],
        ['limit', String(pageSize)],
        ['offset', String((Math.max(1, Math.floor(Number(page) || 1)) - 1) * pageSize)],
        ['order', order === 'oldest' ? 'oldest' : order === 'updated' ? 'updated' : 'newest'],
        ['lang', String(lang ?? '')],
        ['partition', String(key ?? '')],
        ...(locate ? [['locate', String(locate)]] : []),
        ...(facets?.pinned ? [['pinned', '1']] : []),
        ...(facets?.high ? [['min_importance', '4']] : []),
        ...(facets?.never ? [['never_recalled', '1']] : []),
        ...(LIBRARY_KINDS.includes(facets?.kind) || isCustomKindId(facets?.kind) || facets?.kind === 'none' || facets?.kind === 'nokind' ? [['kind', facets.kind]] : []),
        ...(LIBRARY_SOURCES.includes(facets?.source) ? [['source', facets.source]] : []),
        ...(facets?.missing ? [['missing_sessions', '1']] : []),
        ...(facets?.archived && !facets?.missing ? [['archived_sessions', '1']] : []),
      ]
      return `${MEMORIES_PATH}?${params.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')}`
    }

    /**
     * The pager of one library answer: its rows, page n of N (N null when
     * the Platform gives no total: "next" only), the count. Pure.
     */
    function libraryView(data, fallback = LIBRARY_PAGE_SIZE) {
      const size = Number.isFinite(data?.limit) && data.limit > 0 ? data.limit : fallback
      const items = data?.ok === false || !Array.isArray(data?.memories) ? [] : data.memories
      const offset = Math.max(0, Number(data?.offset) || 0)
      const page = Math.floor(offset / size) + 1
      const known = data?.totalKnown !== false && Number.isFinite(data?.total)
      const total = known ? Number(data.total) : null
      const pages = known ? Math.max(1, Math.ceil(total / size)) : null
      const hasNext = known ? page < pages : Boolean(data?.hasMore)
      return { items, page, pages, total, hasPrev: page > 1, hasNext }
    }

    /**
     * What a selection allows, from the rows' session state: "not found" ones
     * can go to a project the user picks or to global; ordinary sessions'
     * memories back to their own project; anything archived or mixed can only
     * be deleted. Pure.
     */
    function batchOptions(rows) {
      const list = Array.isArray(rows) ? rows : []
      if (list.length === 0) return { delete: false, pickProject: false, fromProjects: false, ownProject: false, global: false }
      const allMissing = list.every((row) => row.sessionState === 'missing')
      const anyArchived = list.some((row) => row.sessionState === 'archived')
      const allLive = list.every((row) => row.scope === 'session' && !row.sessionState && row.projectId)
      // Project memories may move to another project (or to global, from the drawer).
      const allProject = list.every((row) => row.scope === 'project' && row.projectId)
      return { delete: true, pickProject: allMissing || allProject, fromProjects: allProject, global: allMissing, ownProject: !anyArchived && !allMissing && allLive }
    }

    /** A chosen row as the dialogs and the bar keep it: just what they show. Pure. */
    function pickedRow(memory) {
      return { id: memory.id, memory: memory.memory, scope: memory.scope, sessionId: memory.sessionId, sessionTitle: memory.sessionTitle || '', sessionState: memory.sessionState || '', projectId: memory.projectId, deletable: memory.deletable }
    }

    /** The rows grouped by session (first seen first); memories of no session share one group. Pure. */
    function batchGroups(items) {
      const groups = []
      const index = new Map()
      for (const memory of Array.isArray(items) ? items : []) {
        const key = memory?.scope === 'session' && memory.sessionId ? `session:${memory.sessionId}` : 'other'
        if (!index.has(key)) {
          const group = { key, sessionId: key === 'other' ? '' : memory.sessionId, title: key === 'other' ? '' : memory.sessionTitle || '', state: memory.sessionState || '', rows: [] }
          index.set(key, group)
          groups.push(group)
        }
        index.get(key).rows.push(memory)
      }
      return groups
    }

    /** What a batch answer says: "Deleted X, skipped K." plus the most common reason. Pure. */
    function batchNotice(t, kind, out) {
      const skipped = Array.isArray(out?.skipped) ? out.skipped : []
      const failed = Array.isArray(out?.failed) ? out.failed : []
      const done = (kind === 'delete' ? out?.deleted : out?.moved)?.length ?? 0
      const parts = [template(t(kind === 'delete' ? 'batchDoneDelete' : 'batchDoneMove'), { done, skipped: skipped.length })]
      if (skipped.length > 0) {
        const counts = new Map()
        for (const item of skipped) counts.set(item.reason, (counts.get(item.reason) ?? 0) + 1)
        const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]
        const key = `batchSkip_${String(top).replace(/-/g, '_')}`
        if (t(key) !== key) parts.push(template(t('batchTopReason'), { reason: t(key) }))
      }
      if (failed.length > 0) parts.push(template(t('batchFailedPart'), { failed: failed.length }))
      return { error: done === 0 && (failed.length > 0 || skipped.length > 0), text: parts.join(' ') }
    }

    /** The partition chip of a library row: global, a project, or "project › session title". Pure. */
    function memoryScopeTag(t, memory, tree) {
      if (memory?.scope === 'session') {
        const project = findProject(tree, memory.projectId)
        const name = sessionName(t, tree, memory.sessionId, memory.sessionTitle)
        return project ? `${projectName(t, project)} › ${name}` : memory.sessionTitle ? template(t('scopeSession'), { id: name }) : name
      }
      if (memory?.scope === 'project') {
        const project = findProject(tree, memory.projectId)
        return project ? projectName(t, project) : shortId(memory.projectId)
      }
      return t('scopeGlobal')
    }

    /** Migration from Qdrant as one word: done, pending or not needed. Pure. */
    function migrationState(data) {
      const notices = Array.isArray(data?.upgradeNotices) ? data.upgradeNotices : []
      if (notices.some((notice) => notice?.code === 'legacyQdrant')) return 'pending'
      if (notices.some((notice) => notice?.code === 'qdrantMigrated') || data?.store?.migration) return 'done'
      return 'none'
    }

    function Card({ title, meta, metaWarn, actions, hint, children, id, className }) {
      return h(
        'section',
        { className: ['mem0-card mem0-section', className].filter(Boolean).join(' '), id },
        title || actions
          ? h('div', { className: 'mem0-card-head' }, h('h3', { className: 'mem0-section-title' }, title), meta ? h('span', { className: metaWarn ? 'mem0-hint mem0-warn-text' : 'mem0-hint' }, meta) : null, actions ?? null)
          : null,
        hint ? h('p', { className: 'mem0-section-hint' }, hint) : null,
        children,
      )
    }

    /** A collapsible card: the summary row shows title and a short meta line. */
    function FoldCard({ title, meta, metaWarn, open, id, children }) {
      return h(
        'details',
        { className: 'mem0-card mem0-fold', id, open: open ? true : undefined },
        h(
          'summary',
          null,
          h('span', { className: 'mem0-section-title mem0-fold-title' }, title),
          meta ? h('span', { className: metaWarn ? 'mem0-hint mem0-warn-text' : 'mem0-hint' }, meta) : null,
        ),
        h('div', { className: 'mem0-section' }, children),
      )
    }

    // ---- "Not configured yet": the setup card (onboarding direction A) ------
    //
    // One card above the tabs while Mem0 is not configured (lib/setup-state.js),
    // the Diagnostics tab included (it holds no second one). Its "Let DSH …"
    // button follows a quiet probe of the local model services, as the
    // wizard's local page does (12-06: "install" only when none runs).

    /** How long the quiet probe's answer is kept (the card and the composer share it). */
    const LOCAL_PROBE_TTL_MS = 60 * 1000

    /** Each visit to a not-configured page asks the probe; its cache (60 s, done only) and de-duplication decide. */
    function probeOnEnter(probe, unconfigured) {
      if (unconfigured) void probe.run()
    }

    /** The first page of the library under the current search and filters. Pure. */
    function libraryReloadRequest(libraryRequest) {
      return libraryRequest({ page: 1 })
    }

    /**
     * What the library does when the status changes: reload the tree and the
     * first page once memory leaves "not configured" (or a local store
     * appears), so an old request error is not left behind. `prev` and
     * `next` are the unconfigured reason or 'configured'; null is unknown.
     */
    function libraryLoadAction(prev, next) {
      if (!prev || !next || prev === next) return null
      return prev === 'configured' ? null : 'reload'
    }

    /** A request from the composer that the page carries out later; a newer request or a cancel voids it. */
    function createIntentTicket() {
      let current = 0
      return {
        issue: () => ++current,
        cancel: () => {
          current += 1
        },
        valid: (n) => n === current,
      }
    }

    /** Open the assist dialog only if the request still stands and memory is still not configured. */
    function assistIntentStillWanted(ticket, n, unconfigured) {
      return Boolean(unconfigured) && ticket.valid(n)
    }

    /** The hygiene line for a failed request; "not set up yet" is a plain note, not an error. */
    function hygieneErrorView(t, { reason, message } = {}) {
      if (reason === 'unconfigured') return { state: 'cancelled', text: t('hygieneUnconfigured') }
      if (reason === 'busy') return { state: 'error', text: t('hygieneBusy') }
      if (reason === 'model-starting') return { state: 'error', text: t('hygieneModelStarting') }
      return { state: 'error', text: message || t('hygieneFailed') }
    }

    /**
     * The quiet local probe the card and the composer share: one request at
     * a time, an answer kept for `ttlMs`, a failure not kept. `post` asks the
     * plugin (`/gui/setup` action `probe`); listeners hear each new state.
     */
    function createLocalProbe({ post, now = () => Date.now(), ttlMs = LOCAL_PROBE_TTL_MS } = {}) {
      let state = { phase: 'idle' }
      let at = 0
      let pending = null
      const listeners = new Set()
      const set = (next) => {
        state = next
        for (const listener of listeners) {
          try {
            listener(state)
          } catch {
            // a listener never breaks the probe
          }
        }
        return state
      }
      const run = ({ force = false } = {}) => {
        if (pending) return pending
        if (!force && state.phase === 'done' && now() - at < ttlMs) return Promise.resolve(state)
        set({ phase: 'probing' })
        pending = (async () => {
          try {
            const answer = await post()
            if (answer?.ok === false) return set({ phase: 'failed', message: String(answer.error ?? 'refused') })
            at = now()
            return set({ phase: 'done', services: Array.isArray(answer?.services) ? answer.services : null })
          } catch (error) {
            return set({ phase: 'failed', message: String(error?.message ?? error) })
          } finally {
            pending = null
          }
        })()
        return pending
      }
      return {
        current: () => state,
        run,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      }
    }

    const localProbe = createLocalProbe({
      post: () => fetchJson(SETUP_PATH, { method: 'POST', retry: false, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'probe' }) }),
    })

    /** What the composer asked the page to do once it opens: 'assist', 'wizard' or 'diagnostics'. */
    const PAGE_INTENTS = ['assist', 'wizard', 'diagnostics']
    function createPageIntents() {
      let pending = null
      const listeners = new Set()
      return {
        ask(intent) {
          if (!PAGE_INTENTS.includes(intent)) return
          pending = intent
          for (const listener of listeners) {
            try {
              listener(intent)
            } catch {
              // ignore
            }
          }
        },
        take() {
          const intent = pending
          pending = null
          return intent
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      }
    }
    const pageIntents = createPageIntents()

    /**
     * The setup card from the probe: while probing, the main button waits;
     * no service (or the probe failed) → "Let DSH install it"; a service runs
     * → "Let DSH set it up with Ollama" (the switch prompt: nothing to
     * install). Either is "Easiest"; "Recommended" stays the wizard's cloud
     * tab's. A failed probe still offers the install: the session checks what
     * runs before it installs anything. Pure.
     */
    function guideCardView(t, { probe, data } = {}) {
      const notes = []
      if (data?.unconfigured && (data.upgradeNotices ?? []).some((notice) => notice?.code === 'noLocalConfig')) notes.push(t('upgradeNoLocalConfig'))
      const view = { title: t(data?.unconfigured === 'no-embedder' ? 'guideTitleNoEmbedder' : 'guideTitle'), lead: t('guideLead'), secondary: 'wizard', before: [], notes }
      if (!probe || probe.phase === 'idle' || probe.phase === 'probing') {
        return { ...view, primary: { kind: null, label: t('guideProbing'), disabled: true, tag: null } }
      }
      const services = probe.phase === 'done' ? probe.services : null
      if (Array.isArray(services) && showSwitchHelp(services)) {
        const service = probeAutofill(services, null) ?? services.find((item) => item?.ok || item?.needsKey || item?.running)
        const name = String(service?.label ?? service?.id ?? '')
        return {
          ...view,
          lead: template(t('guideLeadFound'), { service: name }),
          before: runningServiceIds(services),
          primary: { kind: ASSIST_SWITCH_EMBEDDER, label: template(t('guideUseService'), { service: name }), disabled: false, tag: t('guideEasiest') },
        }
      }
      if (!Array.isArray(services)) notes.push(t('guideProbeFailed'))
      return { ...view, before: runningServiceIds(services), primary: { kind: ASSIST_LOCAL_EMBEDDER, label: t('asstInstallButton'), disabled: false, tag: t('guideEasiest') } }
    }

    /** The setup card. `assist`: the useAssist of the primary button's kind (busy, notice). */
    function GuideCard({ t, view, assist, onAssist, onWizard, onOther }) {
      const primary = view.primary
      return h(
        'div',
        { className: 'mem0-guide', role: 'region', 'aria-label': view.title },
        h('p', { className: 'mem0-guide-title' }, view.title),
        h('p', { className: 'mem0-guide-lead' }, view.lead),
        ...view.notes.map((note, index) => h('p', { key: `n${index}`, className: 'mem0-guide-note' }, note)),
        h(
          'div',
          { className: 'mem0-guide-row' },
          h('button', { type: 'button', className: 'mem0-primary', disabled: Boolean(primary.disabled || assist?.busy), onClick: onAssist }, primary.kind ? `✦ ${primary.label}` : primary.label),
          primary.tag ? h('span', { className: 'mem0-guide-tag' }, primary.tag) : null,
          h('button', { type: 'button', className: 'mem0-secondary', onClick: onWizard }, t('bannerWizard')),
          h('button', { type: 'button', className: 'mem0-guide-other', onClick: onOther }, t('guideOther')),
        ),
        assist?.notice ? h('p', { className: assist.notice.phase === 'error' ? 'mem0-error' : 'mem0-hint', role: 'status' }, assist.notice.message) : null,
      )
    }

    function PageHeader({ t, view, enabled, onToggleEnabled, onCheck, checking }) {
      return h(
        'div',
        { className: 'mem0-head' },
        h(
          'div',
          { className: 'mem0-head-main' },
          h('h2', { className: 'mem0-title' }, t('title')),
          h(
            'div',
            { className: 'mem0-statusline' },
            h('span', { className: `mem0-dot${view.state === 'ok' ? ' ok' : view.state === 'error' ? ' error' : ''}` }),
            h('b', { className: 'mem0-status-label' }, view.label),
            ...view.parts.flatMap((part, index) => [h('span', { key: `s${index}`, className: 'mem0-sep' }, '·'), h('span', { key: `p${index}` }, part)]),
            view.where ? h('span', { className: 'mem0-sep' }, '·') : null,
            view.where?.prefix ? h('span', null, view.where.prefix) : null,
            view.where ? h('code', { className: 'mem0-code', title: view.where.code }, view.where.code) : null,
          ),
        ),
        h(
          'div',
          { className: 'mem0-head-actions' },
          h(
            'label',
            { className: 'mem0-master' },
            h('span', null, t('masterSwitch')),
            h(
              'button',
              { type: 'button', className: 'mem0-toggle', role: 'switch', 'data-on': enabled ? 'true' : 'false', 'aria-checked': enabled, 'aria-label': t('masterSwitch'), onClick: () => onToggleEnabled(!enabled) },
              h('span', { 'aria-hidden': true }),
            ),
          ),
          h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: onCheck, disabled: checking }, t('checkAgain')),
        ),
      )
    }

    function Banners({ t, items, onAction }) {
      if (items.length === 0) return null
      const label = { wizard: 'bannerWizard', diagnostics: 'bannerDiagnostics', settings: 'bannerSettings', restore: 'bannerRestore', dismiss: 'bannerDismiss', acknowledge: 'bannerAcknowledge', reembed: 'reembedOneClick' }
      return h(
        'div',
        { className: 'mem0-banners' },
        items.map((item) =>
          h(
            'div',
            { key: item.code, className: 'mem0-banner', role: 'alert' },
            h('span', { 'aria-hidden': true }, '⚠'),
            h('span', { className: 'mem0-banner-text' }, item.text),
            h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => onAction(item.action, item) }, t(label[item.action])),
            item.secondary ? h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => onAction(item.secondary, item) }, t(label[item.secondary])) : null,
          ),
        ),
      )
    }

    function TabBar({ t, tab, onSelect, memoryCount, countIncomplete = false, maintenanceIssue, diagnosticsIssue }) {
      const labels = { memories: 'tabMemories', settings: 'tabSettings', maintenance: 'tabMaintenance', diagnostics: 'tabDiagnostics' }
      return h(
        'div',
        { className: 'mem0-tabs', role: 'tablist' },
        TABS.map((id) =>
          h(
            'button',
            { key: id, type: 'button', role: 'tab', className: 'mem0-tab', 'aria-selected': tab === id ? 'true' : 'false', onClick: () => onSelect(id) },
            t(labels[id]),
            id === 'memories' && Number.isFinite(memoryCount) ? h('span', { className: 'mem0-tab-count' }, countText(memoryCount, countIncomplete)) : null,
            (id === 'maintenance' && maintenanceIssue) || (id === 'diagnostics' && diagnosticsIssue) ? h('span', { className: 'mem0-tab-dot', 'aria-hidden': true }) : null,
          ),
        ),
      )
    }

    function ActivityItem({ t, tag, tagClass, text, previous, onJump }) {
      const body = h(
        'span',
        { className: 'mem0-act-text' },
        previous ? h('span', { className: 'mem0-act-old' }, previous) : null,
        h('span', { className: 'mem0-clamp2', title: text }, text || '—'),
      )
      const content = [tag ? h('span', { key: 'tag', className: `mem0-tag ${tagClass ?? ''}` }, tag) : null, h(React.Fragment, { key: 'body' }, body)]
      return onJump
        ? h('button', { type: 'button', className: 'mem0-act-item', title: t('jumpToLibrary'), onClick: onJump }, ...content)
        : h('div', { className: 'mem0-act-item' }, ...content)
    }

    /**
     * Why an automatic save or recall failed, short and in the page
     * language ("Configuration error · LLM"); from the record's `cause`
     * and `component`, never from its English message. Pure.
     */
    function activityErrorText(t, record, textKey) {
      const causeKey = `failureCause_${record?.cause}`
      const cause = record?.cause && t(causeKey) !== causeKey ? t(causeKey) : t('failureCause_other')
      const componentKey = `failureComponent_${record?.component}`
      const component = record?.component && record.component !== 'unknown' && t(componentKey) !== componentKey ? t(componentKey) : ''
      return template(t(textKey), { reason: [cause, component].filter(Boolean).join(' · ') })
    }

    /** A failed save or recall: the short text, the original error folded under "Details". */
    function ActivityErrorNote({ t, record, textKey }) {
      if (!record?.error) return null
      return h(
        'div',
        null,
        h('p', { className: 'mem0-error' }, activityErrorText(t, record, textKey)),
        h('details', { className: 'mem0-timing' }, h('summary', null, t('activityErrorDetails')), h('p', { className: 'mem0-activity-meta mem0-error-raw' }, record.error)),
      )
    }

    function RecallPanel({ t, recall, onJump }) {
      const timing = recallTimingLine(t, recall?.timings)
      const details = activityDetails(t, recall).filter((line) => line !== timing)
      const meta = recallMetaLine(t, recall)
      const preview = Array.isArray(recall?.preview) ? recall.preview : []
      return h(
        'div',
        { className: 'mem0-activity' },
        h('div', { className: 'mem0-activity-head' }, h('span', { className: 'mem0-activity-title' }, t('activityRecall')), recall ? activityChip(t, recall) : null),
        !recall ? h('p', { className: 'mem0-activity-meta' }, t('activityNever')) : null,
        h(ActivityErrorNote, { t, record: recall, textKey: 'activityErrorRecall' }),
        recall?.query ? h('p', { className: 'mem0-activity-meta' }, template(t('recallQuery'), { query: recall.query })) : null,
        meta ? h('p', { className: 'mem0-activity-meta' }, meta) : null,
        ...details.map((line, index) => h('p', { className: 'mem0-activity-meta', key: `rd${index}` }, line)),
        timing ? h('details', { className: 'mem0-timing' }, h('summary', null, t('recallTimingDetails')), h('p', { className: 'mem0-activity-meta' }, timing)) : null,
        preview.length > 0
          ? h(
              'div',
              { className: 'mem0-act-list' },
              preview.map((item, index) =>
                h(ActivityItem, {
                  key: item.id ?? index,
                  t,
                  tag: typeof item.score === 'number' ? item.score.toFixed(2) : null,
                  tagClass: 'mem0-tag-score',
                  text: item.memory,
                  onJump: item.id ? () => onJump(item.id) : null,
                }),
              ),
            )
          : null,
      )
    }

    function CapturePanel({ t, capture, lastWrite, backend, onJump }) {
      const view = captureView(capture, backend)
      const last = lastWriteView(capture, lastWrite, backend)
      const meta = captureMetaLine(t, capture)
      const tagClass = { ADD: 'mem0-tag-add', UPDATE: 'mem0-tag-update', DELETE: 'mem0-tag-delete' }
      const rows = (items) => items.map((item) =>
        h(ActivityItem, {
          key: item.key,
          t,
          tag: item.event ? t(`captureTag_${item.event}`) : null,
          tagClass: item.event ? tagClass[item.event] : '',
          text: item.memory,
          previous: item.previous,
          onJump: item.jumpable ? () => onJump(item.id) : null,
        }),
      )
      return h(
        'div',
        { className: 'mem0-activity' },
        h('div', { className: 'mem0-activity-head' }, h('span', { className: 'mem0-activity-title' }, t('activityCapture')), capture ? activityChip(t, capture) : null),
        !capture ? h('p', { className: 'mem0-activity-meta' }, t('activityNever')) : null,
        h(ActivityErrorNote, { t, record: capture, textKey: 'activityErrorCapture' }),
        ...activityDetails(t, capture).map((line, index) => h('p', { className: 'mem0-activity-meta', key: `cd${index}` }, line)),
        meta ? h('p', { className: 'mem0-activity-meta' }, meta) : null,
        view.items.length > 0 ? h('div', { className: 'mem0-act-list' }, rows(view.items)) : null,
        view.pending
          ? h('div', { className: 'mem0-act-list' }, h('div', { className: 'mem0-act-item mem0-act-note' }, view.pending.eventId ? template(t('capturePendingEvent'), { id: view.pending.eventId }) : t('capturePending')))
          : capture?.status === 'extracting' || capture?.status === 'queued'
            ? h('p', { className: 'mem0-hint' }, t('activityAsyncHint'))
            : null,
        last
          ? h(
              'div',
              { className: 'mem0-act-last' },
              h('p', { className: 'mem0-activity-meta' }, template(t('captureLastWrite'), { time: activityTime(last.at) })),
              last.items.length > 0
                ? h('div', { className: 'mem0-act-list' }, rows(last.items))
                : h('p', { className: 'mem0-activity-meta' }, template(t('captureLastWriteCount'), { count: last.count })),
            )
          : null,
        view.ossNote ? h('p', { className: 'mem0-hint' }, t('captureOssOnlyAdd')) : null,
      )
    }

    function ActivityCard({ t, data, onRefresh, refreshing, onJump }) {
      const capture = data?.activity?.capture ?? null
      const lastWrite = data?.activity?.lastWrite ?? null
      const recall = data?.activity?.recall ?? null
      return h(
        Card,
        {
          title: t('activityTitle'),
          hint: t('activityHint'),
          actions: h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: onRefresh, disabled: refreshing, title: t('activityRefresh'), 'aria-label': t('activityRefresh') }, '↻'),
        },
        !capture && !recall
          ? h('p', { className: 'mem0-empty' }, t('activityEmpty'))
          : h(
              'div',
              { className: 'mem0-activity-grid' },
              // Recall first: a turn recalls before it saves (user decision 5).
              h(RecallPanel, { t, recall, onJump }),
              h(CapturePanel, { t, capture, lastWrite, backend: data?.backend, onJump }),
            ),
      )
    }

    /** One memory in the list: click (or Enter) opens its details. */
    function MemoryRow({ t, memory, tree, customCategories = [], selected, flash, onOpen, picking, checked, actions, deleting, busyAction, deleteBusy = false }) {
      const text = memory.memory || '—'
      const rowBusyAction = busyAction || (deleting ? 'deleting' : '')
      const rowBusy = Boolean(rowBusyAction)
      const supersededTip = memory.supersededReason ? template(t('memorySupersededReason'), { reason: memory.supersededReason }) : undefined
      return h(
        'div',
        {
          className: `mem0-mem mem0-mem-row${memory.superseded ? ' mem0-mem-superseded' : ''}${flash ? ' mem0-flash' : ''}${selected || checked ? ' mem0-mem-selected' : ''}`,
          id: `mem0-m-${memory.id}`,
          role: picking ? 'checkbox' : 'button',
          tabIndex: 0,
          'aria-pressed': picking ? undefined : selected ? 'true' : 'false',
          'aria-checked': picking ? (checked ? 'true' : 'false') : undefined,
          onClick: onOpen,
          onKeyDown: (event) => {
            if (event.target !== event.currentTarget) return
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onOpen()
            }
          },
        },
        picking ? h('input', { type: 'checkbox', className: 'mem0-check', checked: Boolean(checked), readOnly: true, tabIndex: -1, 'aria-hidden': true }) : null,
        h(
          'div',
          { className: 'mem0-mem-body' },
          h('div', { className: 'mem0-clamp3' }, text),
          h(
            'div',
            { className: 'mem0-mem-meta' },
            tree?.partitioned ? h('span', { className: 'mem0-tag', title: memoryScopeTag(t, memory, tree) }, memoryScopeTag(t, memory, tree)) : null,
            memory.kind ? h('span', { className: 'mem0-tag' }, kindLabel(t, memory.kind, customCategories)) : null,
            memory.pinned ? h('span', { className: 'mem0-tag mem0-tag-update' }, t('memoryPinnedTag')) : null,
            memory.superseded ? h('span', { className: 'mem0-tag mem0-tag-superseded', title: supersededTip }, t('memorySupersededTag')) : null,
            memory.sessionState === 'missing' ? h('span', { className: 'mem0-tag mem0-tag-warn' }, t('sessionMissingTag')) : null,
            memory.sessionState === 'archived' ? h('span', { className: 'mem0-tag' }, t('sessionArchivedTag')) : null,
            memory.createdAt ? h('span', null, activityTime(memory.createdAt)) : null,
            Number.isInteger(memory.importance) ? h('span', null, template(t('memoryImportance'), { level: memory.importance })) : null,
            typeof memory.score === 'number' ? h('span', null, `${t('memoryScore')} ${memory.score.toFixed(3)}`) : null,
            // This plugin's own memories need no source; others say where they came from.
            memory.deletable ? null : h('span', { title: memory.source ? template(t('memorySource'), { source: memory.source }) : undefined }, t('memoryFromOtherApp')),
          ),
        ),
        !picking && memory.superseded && memory.id
          ? h(
              'div',
              { className: 'mem0-mem-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'mem0-icon-btn',
                  disabled: !memory.deletable || rowBusy,
                  title: memory.deletable ? undefined : t('memoryDeleteReason_foreign_source'),
                  onClick: (event) => {
                    event.stopPropagation()
                    actions?.restoreSuperseded?.(memory.id)
                  },
                },
                rowBusyAction === 'restoring' ? t('memoryRestoring') : t('memoryRestoreNormal'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'mem0-icon-btn mem0-danger',
                  disabled: !memory.deletable || rowBusy || deleteBusy,
                  title: memory.deletable ? undefined : t('memoryDeleteReason_foreign_source'),
                  onClick: (event) => {
                    event.stopPropagation()
                    actions?.remove?.(memory.id)
                  },
                },
                rowBusyAction === 'deleting' ? t('memoryDeleting') : t('memoryDelete'),
              ),
            )
          : null,
      )
    }

    /**
     * The left navigation: All, Global, Projects (with counts). Session
     * memories are no group of their own: they sit one level below their
     * project, or below Global when they belong to none, and the row
     * shows only while its parent is open (and only when there are any).
     * Pure rows in `navRows`.
     */
    // The sessions listed under an open "session memories" row: title (else the
    // time / short id), count, and a mark when archived or not found.
    function sessionRows(t, list, filter, project, picked, depth) {
      return (Array.isArray(list) ? list : []).map((session) => ({
        id: session.key,
        label: sessionLabel(t, session),
        count: session.count ?? 0,
        depth,
        active: picked === session.id,
        mark: session.state === 'missing' ? t('navMissingMark') : session.state === 'archived' ? t('navArchivedMark') : '',
        warn: session.state === 'missing',
        pick: [filter, project, session.id],
      }))
    }

    /** "Project › Session title" (or "Global › …") of the session picked in the navigation. Pure. */
    function sessionCrumb(t, tree, project, sessionId) {
      const owner = findProject(tree, project)
      return `${owner ? projectName(t, owner) : t('scopeGlobal')} › ${sessionName(t, tree, sessionId)}`
    }

    function navRows(t, tree, filter, project, sessions) {
      if (!tree?.partitioned) return []
      const rows = [
        { id: 'all', label: t('filterAll'), count: tree.total ?? 0, depth: 0, active: filter === 'all', pick: ['all', '', false] },
        { id: 'global', label: t('filterGlobal'), count: tree.global ?? 0, depth: 0, active: filter === 'global' && !sessions, pick: ['global', '', false] },
      ]
      const sum = (list) => (Array.isArray(list) ? list : []).reduce((total, item) => total + (item.count ?? 0), 0)
      const loose = sum(tree.sessions)
      if (loose > 0 && filter === 'global') {
        rows.push({ id: 'global-sessions', label: template(t('navLooseSessions'), { count: countText(loose, tree.incomplete) }), depth: 1, active: sessions === true, pick: ['global', '', true] })
        if (sessions) rows.push(...sessionRows(t, tree.sessions, 'global', '', sessions, 2))
      }
      const projects = Array.isArray(tree.projects) ? tree.projects : []
      if (projects.length > 0) {
        rows.push({ id: 'projects', label: t('navProjects'), count: projects.reduce((total, item) => total + (item.count ?? 0), 0), depth: 0, active: filter === 'project' && !project, pick: ['project', '', false] })
      }
      for (const item of projects) {
        const open = filter === 'project' && project === item.id
        rows.push({ id: `project:${item.id}`, label: projectName(t, item), count: item.count ?? 0, depth: 1, active: open && !sessions, pick: ['project', item.id, false] })
        const inSessions = sum(item.sessions)
        if (inSessions > 0 && open) {
          rows.push({ id: `sessions:${item.id}`, label: template(t('navProjectSessions'), { count: countText(inSessions, tree.incomplete) }), depth: 2, active: sessions === true, pick: ['project', item.id, true] })
          if (sessions) rows.push(...sessionRows(t, item.sessions, 'project', item.id, sessions, 3))
        }
      }
      return rows
    }

    function LibraryNav({ t, tree, filter, project, sessions, onPick }) {
      const rows = navRows(t, tree, filter, project, sessions)
      if (rows.length === 0) return null
      return h(
        'nav',
        { className: 'mem0-tree', 'aria-label': t('memoryBrowserTitle') },
        rows.map((row) =>
          h(
            'button',
            {
              key: row.id,
              type: 'button',
              className: 'mem0-tree-row',
              style: row.depth > 0 ? { paddingLeft: `${8 + row.depth * 10}px` } : undefined,
              'aria-current': row.active ? 'true' : undefined,
              title: row.label,
              onClick: () => onPick(...row.pick),
            },
            h('span', { className: 'mem0-tree-label' }, row.label),
            row.mark ? h('span', { className: row.warn ? 'mem0-tag mem0-tag-warn' : 'mem0-tag' }, row.mark) : null,
            Number.isFinite(row.count) ? h('span', { className: 'mem0-tree-count' }, countText(row.count, tree.incomplete)) : null,
          ),
        ),
      )
    }

    /** The slide-in drawer with one memory in full (read only; the row actions live here). */
    function MemoryDrawer({ t, drawer, tree, customCategories = [], busy, busyAction = '', deleteBusy = false, actions }) {
      const drawerBusyAction = busyAction || (busy ? 'deleting' : '')
      const drawerBusy = Boolean(drawerBusyAction)
      useEffect(() => {
        if (!drawer || typeof document === 'undefined') return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') actions.closeDrawer()
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [drawer?.id])
      if (!drawer) return null
      const data = drawer.data
      const memory = data?.memory
      const recall = data?.recall
      const session = data?.session
      const drawerCategories = Array.isArray(data?.kindCategories) ? data.kindCategories : customCategories
      const field = (label, value) => (value ? h('div', { className: 'mem0-drawer-field', key: label }, h('span', { className: 'mem0-hint' }, label), h('span', null, value)) : null)
      return h(
        'aside',
        { className: 'mem0-drawer', role: 'dialog', 'aria-label': t('drawerTitle') },
        h(
          'div',
          { className: 'mem0-drawer-head' },
          h('h3', null, t('drawerTitle')),
          h('button', { type: 'button', className: 'mem0-icon-btn', onClick: actions.closeDrawer, 'aria-label': t('drawerClose') }, t('drawerClose')),
        ),
        drawer.phase === 'loading' && !memory ? h('p', { className: 'mem0-hint' }, t('drawerLoading')) : null,
        drawer.phase === 'error' || (data && data.ok === false)
          ? h('p', { className: 'mem0-error' }, `${t('drawerError')}: ${drawer.message || data?.error || ''}`)
          : null,
        memory
          ? h(
              'div',
              { className: 'mem0-drawer-body' },
              h('div', { className: 'mem0-drawer-text' }, memory.memory || '—'),
              h(
                'div',
                { className: 'mem0-mem-meta' },
                memory.pinned ? h('span', { className: 'mem0-tag mem0-tag-update' }, t('memoryPinnedTag')) : null,
                memory.superseded ? h('span', { className: 'mem0-tag mem0-tag-superseded' }, t('memorySupersededTag')) : null,
                memory.deletable ? null : h('span', null, t('memoryFromOtherApp')),
              ),
              memory.kindEditable && memory.id
                ? h(
                    'div',
                    { className: 'mem0-drawer-field', key: 'kind' },
                    h('span', { className: 'mem0-hint' }, t('drawerType')),
                    h(
                      'span',
                      { className: 'mem0-kind-edit' },
                      h(
                        'select',
                        { className: 'mem0-select mem0-lib-select', value: kindSelectValue(memory, drawerCategories), 'aria-label': t('drawerType'), disabled: drawer.kindSaving === true, onChange: (event) => actions.setMemoryKind(memory.id, event.target.value) },
                        LIBRARY_KINDS.map((kind) => h('option', { key: kind, value: kind }, kindLabel(t, kind))),
                        drawerCategories.length > 0
                          ? h(
                              'optgroup',
                              { key: 'custom', label: t('kindCustomGroup') },
                              drawerCategories.map((cat) => h('option', { key: cat.id, value: cat.id }, cat.name)),
                            )
                          : null,
                        ['none', 'unclassified'].map((kind) => h('option', { key: kind, value: kind }, kind === 'none' ? t('kindNoKind') : kindLabel(t, kind))),
                      ),
                      memory.kindSource === 'manual' ? h('span', { className: 'mem0-tag' }, t('kindManualTag')) : null,
                    ),
                  )
                : field(t('drawerType'), kindLabel(t, memory.kind, drawerCategories)),
              field(t('drawerCreated'), memory.createdAt ? activityTime(memory.createdAt) : ''),
              field(t('drawerUpdated'), memory.updatedAt ? activityTime(memory.updatedAt) : ''),
              memory.superseded && memory.supersededAt ? field(t('drawerSupersededAt'), activityTime(memory.supersededAt)) : null,
              memory.superseded && memory.supersededReason ? field(t('drawerSupersededReason'), memory.supersededReason) : null,
              field(t('memoryId'), memory.id ? shortId(memory.id) : ''),
              Number.isInteger(memory.importance) ? field(t('drawerImportance'), String(memory.importance)) : null,
              recall
                ? h(
                    'div',
                    { className: 'mem0-drawer-field' },
                    h('span', { className: 'mem0-hint' }, t('drawerRecall')),
                    h(
                      'span',
                      null,
                      recall.count > 0
                        ? [template(t('drawerRecallCount'), { count: recall.count }), recall.lastAt ? template(t('drawerRecallLast'), { time: activityTime(recall.lastAt) }) : ''].filter(Boolean).join(' · ')
                        : t('drawerRecallNone'),
                      recall.since ? h('span', { className: 'mem0-hint' }, ` (${template(t('drawerRecallSince'), { date: recall.since })})`) : null,
                    ),
                  )
                : null,
              session
                ? h(
                    'div',
                    { className: 'mem0-drawer-field' },
                    h('span', { className: 'mem0-hint' }, t('drawerSession')),
                    h(
                      'span',
                      null,
                      h('span', { title: session.id }, sessionName(t, tree, session.id, session.title)),
                      session.state === 'missing' ? h('span', { className: 'mem0-tag mem0-tag-warn' }, t('drawerSessionMissing')) : null,
                      session.state === 'archived' ? h('span', { className: 'mem0-tag' }, t('drawerSessionArchived')) : null,
                    ),
                  )
                : null,
              Array.isArray(data?.related) && data.related.length > 0
                ? h(
                    'div',
                    { className: 'mem0-drawer-related' },
                    h('span', { className: 'mem0-hint' }, t('drawerRelated')),
                    data.related.map((item) =>
                      h('button', { key: item.id, type: 'button', className: 'mem0-related-row', onClick: () => actions.openDrawer(item.id) }, item.memory || '—'),
                    ),
                  )
                : null,
              h(
                'div',
                { className: 'mem0-drawer-actions' },
                memory.id && memory.superseded
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'mem0-icon-btn',
                        disabled: !memory.deletable || drawerBusy,
                        title: memory.deletable ? undefined : t('memoryDeleteReason_foreign_source'),
                        onClick: () => actions.restoreSuperseded(memory.id),
                      },
                      drawerBusyAction === 'restoring' ? t('memoryRestoring') : t('memoryRestoreNormal'),
                    )
                  : null,
                memory.id && memory.pinnable
                  ? h('button', { type: 'button', className: 'mem0-icon-btn', onClick: () => actions.pin(memory.id, !memory.pinned) }, memory.pinned ? t('memoryUnpin') : t('memoryPin'))
                  : null,
                memory.id && memory.globalizable ? h('button', { type: 'button', className: 'mem0-icon-btn', onClick: () => actions.makeGlobal(memory.id) }, t('memoryMakeGlobal')) : null,
                memory.id && memory.projectizable ? h('button', { type: 'button', className: 'mem0-icon-btn', onClick: () => actions.makeProject(memory.id) }, t('memoryMakeProject')) : null,
                // Only memories this plugin wrote; the server checks again.
                memory.id
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'mem0-icon-btn mem0-danger',
                        disabled: !memory.deletable || drawerBusy || deleteBusy,
                        title: memory.deletable ? undefined : t('memoryDeleteReason_foreign_source'),
                        onClick: () => actions.remove(memory.id),
                      },
                      drawerBusyAction === 'deleting' ? t('memoryDeleting') : t('memoryDelete'),
                    )
                  : null,
              ),
            )
          : null,
      )
    }

    /** A session's header in selection mode: tick the whole group at once. */
    function BatchGroupHead({ t, group, tree, selected, onToggle }) {
      const ticked = group.rows.filter((memory) => selected?.[memory.id]).length
      return h(
        'label',
        { className: 'mem0-group-head' },
        h('input', {
          type: 'checkbox',
          className: 'mem0-check',
          checked: ticked > 0 && ticked === group.rows.length,
          ref: (node) => {
            if (node) node.indeterminate = ticked > 0 && ticked < group.rows.length
          },
          onChange: onToggle,
        }),
        h('b', { title: group.sessionId || undefined }, group.sessionId ? sessionName(t, tree, group.sessionId, group.title) : t('groupOther')),
        group.state === 'missing' ? h('span', { className: 'mem0-tag mem0-tag-warn' }, t('sessionMissingTag')) : null,
        group.state === 'archived' ? h('span', { className: 'mem0-tag' }, t('sessionArchivedTag')) : null,
        h('span', { className: 'mem0-hint' }, `${group.rows.length}`),
      )
    }

    /** Selection mode's bottom bar: how many are chosen and what may be done with them. */
    function BatchActionBar({ t, rows, actions }) {
      const options = batchOptions(rows)
      return h(
        'div',
        { className: 'mem0-actionbar', role: 'toolbar' },
        h('b', null, template(t('selectedCount'), { count: rows.length })),
        options.pickProject ? h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => actions.askBatch('project') }, t(options.fromProjects ? 'batchMoveOtherProject' : 'batchMoveProject')) : null,
        options.ownProject ? h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => actions.askBatch('own') }, t('batchMoveOwn')) : null,
        options.global ? h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => actions.askBatch('global') }, t('batchMoveGlobal')) : null,
        h('button', { type: 'button', className: 'mem0-icon-btn mem0-danger', disabled: !options.delete, onClick: () => actions.askBatch('delete') }, t('batchDelete')),
      )
    }

    /** The confirmation before a batch delete or move: counts, a short preview, what will be skipped. */
    function BatchDialog({ t, dialog, tree, onCancel, onConfirm, onPickProject }) {
      useEffect(() => {
        if (!dialog || typeof document === 'undefined') return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') onCancel()
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [dialog])
      if (!dialog) return null
      const rows = dialog.rows
      const count = rows.length
      const foreign = rows.filter((row) => row.deletable === false).length
      const archived = rows.some((row) => row.sessionState === 'archived')
      const del = dialog.kind === 'delete'
      // Every chosen memory would be skipped: nothing to confirm.
      const nothing = del && foreign === count
      const projects = Array.isArray(tree?.projects) ? tree.projects : []
      const groups = batchGroups(rows)
      const preview = rows.slice(0, 5)
      // Project memories moving to another project: their own project is no choice.
      const fromProjects = rows.length > 0 && rows.every((row) => row.scope === 'project')
      const ownProjects = fromProjects ? [...new Set(rows.map((row) => findProject(tree, row.projectId)?.id ?? row.projectId))] : []
      const title = nothing ? t('batchDeleteTitleNone') : del ? template(t('batchDeleteTitle'), { count: count - foreign }) : template(t(dialog.kind === 'project' ? (fromProjects ? 'batchMoveTitleOtherProject' : 'batchMoveTitleProject') : dialog.kind === 'own' ? 'batchMoveTitleOwn' : 'batchMoveTitleGlobal'), { count })
      const needProject = dialog.kind === 'project' && !dialog.projectId
      return h(
        'div',
        { className: 'mem0-modal-bg', onClick: (event) => { if (event.target === event.currentTarget) onCancel() } },
        h(
          'div',
          { className: 'mem0-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mem0-batch-title' },
          h('h3', { id: 'mem0-batch-title' }, title),
          groups.length > 1 || groups[0]?.sessionId
            ? h('div', { className: 'mem0-hint' }, groups.map((group) => `${group.sessionId ? sessionName(t, tree, group.sessionId, group.title) : t('groupOther')} · ${group.rows.length}`).join('  ·  '))
            : null,
          h(
            'div',
            { className: 'mem0-quote' },
            preview.map((row) =>
              h('div', { key: row.id }, `${row.memory || '—'}`, del && row.deletable === false ? h('span', { className: 'mem0-tag mem0-tag-warn' }, t('batchSkipTag')) : null),
            ),
            count > preview.length ? h('div', { className: 'mem0-hint' }, template(t('batchDeleteMore'), { count: count - preview.length })) : null,
          ),
          dialog.kind === 'project'
            ? h(
                'label',
                { className: 'mem0-field-row' },
                h('span', null, t('batchMovePick')),
                h(
                  'select',
                  { className: 'mem0-select', value: dialog.projectId || '', onChange: (event) => onPickProject(event.target.value) },
                  h('option', { value: '' }, t('batchMovePickNone')),
                  projects
                    .filter((project) => !fromProjects || !ownProjects.includes(project.id))
                    .map((project) => h('option', { key: project.id, value: project.id }, projectName(t, project))),
                ),
              )
            : null,
          nothing ? h('p', { className: 'mem0-section-hint', role: 'status' }, t('batchDeleteNothing')) : null,
          del && !nothing && foreign > 0 ? h('p', { className: 'mem0-section-hint' }, template(t('batchDeleteForeign'), { foreign, actual: count - foreign })) : null,
          nothing ? null : del ? h('p', { className: 'mem0-section-hint' }, t('batchIrreversible')) : h('p', { className: 'mem0-section-hint' }, t(fromProjects && dialog.kind === 'project' ? 'batchMoveBodyProject' : 'batchMoveBody')),
          del && !nothing && archived ? h('p', { className: 'mem0-warn-text', role: 'alert' }, t('batchArchivedWarn')) : null,
          h(
            'div',
            { className: 'mem0-modal-actions' },
            h('button', { type: 'button', className: 'mem0-secondary', onClick: onCancel }, t('deleteCancel')),
            h(
              'button',
              { type: 'button', className: nothing ? 'mem0-secondary' : del ? 'mem0-danger-btn' : 'mem0-primary', onClick: onConfirm, disabled: needProject || nothing, autoFocus: !needProject && !nothing },
              nothing ? t('batchDelete') : template(t(del ? 'batchDeleteConfirm' : 'batchMoveConfirm'), { count: del ? count - foreign : count }),
            ),
          ),
        ),
      )
    }

    /**
     * The confirmation of "merge into another project" (lib/gui-routes.js
     * mergeProjects): the project it goes into, what moves and what stays.
     */
    function MergeProjectDialog({ t, dialog, tree, onCancel, onConfirm, onPick }) {
      useEffect(() => {
        if (!dialog || typeof document === 'undefined') return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') onCancel()
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [dialog])
      if (!dialog) return null
      const from = findProject(tree, dialog.from)
      const choices = (Array.isArray(tree?.projects) ? tree.projects : []).filter((item) => item.id !== (from?.id ?? dialog.from))
      return h(
        'div',
        { className: 'mem0-modal-bg', onClick: (event) => { if (event.target === event.currentTarget) onCancel() } },
        h(
          'div',
          { className: 'mem0-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mem0-merge-title' },
          h('h3', { id: 'mem0-merge-title' }, template(t('mergeProjectTitle'), { name: from ? projectName(t, from) : shortId(dialog.from) })),
          h(
            'label',
            { className: 'mem0-field-row' },
            h('span', null, t('mergeProjectPick')),
            h(
              'select',
              { className: 'mem0-select', value: dialog.into || '', onChange: (event) => onPick(event.target.value) },
              h('option', { value: '' }, t('batchMovePickNone')),
              choices.map((item) => h('option', { key: item.id, value: item.id }, projectName(t, item))),
            ),
          ),
          h('p', { className: 'mem0-section-hint' }, t('mergeProjectBody')),
          h('p', { className: 'mem0-section-hint' }, t('mergeProjectAfter')),
          h(
            'div',
            { className: 'mem0-modal-actions' },
            h('button', { type: 'button', className: 'mem0-secondary', onClick: onCancel }, t('deleteCancel')),
            h('button', { type: 'button', className: 'mem0-primary', onClick: onConfirm, disabled: !dialog.into || dialog.pending === true }, t('mergeProjectConfirm')),
          ),
        ),
      )
    }

    /** Memories tab body: the setup empty state only with no backend at all; a store without an embedder still lists what it holds. */
    function memoriesTabView(data) {
      return data?.unconfigured === 'no-backend' ? 'setup' : 'library'
    }

    /** The library's empty line: "once Mem0 is set up" only while not configured. */
    function libraryEmptyKey({ filtered, unconfigured, incomplete = false }) {
      if (incomplete) return 'memoryEmptyListed'
      if (filtered) return 'memoryEmpty'
      return unconfigured ? 'libraryUnconfigured' : 'libraryEmpty'
    }

    /** What to say after a jump to a memory: null when it was found, or when the library shows an error itself; "gone" only when that is sure. Pure. */
    function jumpNoticeKey(data) {
      if (!data || data.ok === false || data.located) return null
      return data.locateUnknown ? 'memoryEmptyListed' : 'jumpNotFound'
    }

    function MemoryLibrary({ t, backend, tree, library, actions, unconfigured = null }) {
      const { query, filter, project, sessions, order, state, flash, notice, deleting, busyMemories = {}, deleteBusy = false, facets, drawer, missingDismissed, selecting, selected } = library
      const data = state.data
      const view = libraryView(data)
      const notes = []
      if (data?.incomplete) notes.push(template(t('libraryServerCap'), { count: (data.listed ?? 0).toLocaleString() }))
      // The Platform searches by meaning and keeps its own order.
      if (data?.mode === 'semantic') notes.push(t('librarySemantic'))
      const local = backend === 'oss'
      const customCategories = Array.isArray(data?.kindCategories) ? data.kindCategories : (Array.isArray(library.customCategories) ? library.customCategories : [])
      const anyFacet = Boolean(facets.pinned || facets.high || facets.never || facets.kind || facets.source || facets.missing || facets.archived)
      // Select / batch actions: the local store only (the server refuses them elsewhere too).
      const batchable = local && data?.batchable !== false && tree?.batchable !== false
      const filtered = Boolean(query.trim()) || filter !== 'all' || anyFacet
      const missingCount = batchable && tree?.sessionStatusKnown && Number.isFinite(tree?.missing?.memories) ? tree.missing.memories : 0
      const archivedCount = batchable && tree?.sessionStatusKnown && Number.isFinite(tree?.archived?.memories) ? tree.archived.memories : 0
      const sessionFilter = facets.missing ? 'missing' : facets.archived ? 'archived' : ''
      const picking = batchable && Boolean(selecting)
      const chosen = Object.values(selected ?? {})
      const groups = picking ? batchGroups(view.items) : null
      const pageSelected = view.items.filter((memory) => selected?.[memory.id]).length
      const chip = (id, label) => h('button', { key: id, type: 'button', className: 'mem0-filter-chip', 'aria-pressed': facets[id] ? 'true' : 'false', onClick: () => actions.toggleFacet(id) }, label)
      const list = h(
        'div',
        { className: 'mem0-explorer-main' },
        h(
          'div',
          { className: 'mem0-lib-bar' },
          h('input', {
            className: 'mem0-input mem0-lib-search',
            type: 'search',
            value: query,
            placeholder: t('memorySearchPlaceholder'),
            'aria-label': t('memorySearchPlaceholder'),
            onChange: (event) => actions.setQuery(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                actions.searchNow()
              }
            },
          }),
          local ? h('div', { className: 'mem0-filter-chips', role: 'group' }, chip('pinned', t('facetPinned')), chip('high', t('facetHighImportance')), chip('never', t('facetNeverRecalled'))) : null,
          local
            ? h(
                'select',
                { className: 'mem0-select mem0-lib-select', value: facets.kind || '', 'aria-label': t('drawerType'), onChange: (event) => actions.setKind(event.target.value) },
                h('option', { value: '' }, t('kindAll')),
                LIBRARY_KINDS.map((kind) => h('option', { key: kind, value: kind }, kindLabel(t, kind))),
                customCategories.length > 0
                  ? h(
                      'optgroup',
                      { key: 'custom', label: t('kindCustomGroup') },
                      customCategories.map((cat) => h('option', { key: cat.id, value: cat.id }, cat.name)),
                    )
                  : null,
                ['none', 'nokind'].map((kind) => h('option', { key: kind, value: kind }, kindLabel(t, kind))),
              )
            : null,
          local
            ? h(
                'select',
                { className: 'mem0-select mem0-lib-select', value: facets.source || '', 'aria-label': t('sourceLabel'), onChange: (event) => actions.setSource(event.target.value) },
                h('option', { value: '' }, t('sourceAll')),
                h('option', { value: 'dsh' }, t('sourceDsh')),
                h('option', { value: 'external' }, t('sourceExternal')),
              )
            : null,
          batchable && (missingCount > 0 || archivedCount > 0 || sessionFilter)
            ? h(
                'select',
                { className: 'mem0-select mem0-lib-select', value: sessionFilter, 'aria-label': t('sessionFilterLabel'), onChange: (event) => actions.setSessionFilter(event.target.value) },
                h('option', { value: '' }, `${t('sessionFilterLabel')}: ${t('sessionFilterAll')}`),
                h('option', { value: 'missing' }, t('sessionFilterMissing')),
                h('option', { value: 'archived' }, t('sessionFilterArchived')),
              )
            : null,
          batchable
            ? h('button', { type: 'button', className: 'mem0-secondary mem0-sm', 'aria-pressed': picking ? 'true' : 'false', onClick: () => actions.setSelecting(!picking) }, picking ? t('selectExit') : t('selectStart'))
            : null,
          backend === 'platform'
            ? null
            : h(
                'select',
                { className: 'mem0-select mem0-lib-select', value: order, 'aria-label': t('orderNewest'), onChange: (event) => actions.setOrder(event.target.value) },
                h('option', { value: 'newest' }, t('orderNewest')),
                local ? h('option', { value: 'updated' }, t('orderUpdated')) : null,
                h('option', { value: 'oldest' }, t('orderOldest')),
              ),
        ),
        // Memories whose session can't be found or is archived: one dismissible line (two links), then the filter.
        (missingCount > 0 || archivedCount > 0) && !missingDismissed && !sessionFilter
          ? h(
              'div',
              { className: 'mem0-banner-line', role: 'status' },
              h(
                'span',
                { className: 'mem0-banner-links' },
                missingCount > 0 ? h('button', { type: 'button', className: 'mem0-link', onClick: actions.showMissing }, template(t('missingBanner'), { count: missingCount })) : null,
                archivedCount > 0 ? h('button', { type: 'button', className: 'mem0-link', onClick: actions.showArchived }, template(t('archivedBanner'), { count: archivedCount })) : null,
              ),
              h('button', { type: 'button', className: 'mem0-icon-btn', onClick: actions.dismissMissing, 'aria-label': t('missingBannerClose') }, t('missingBannerClose')),
            )
          : null,
        sessionFilter
          ? h(
              'div',
              { className: 'mem0-banner-line', role: 'status' },
              h('span', null, t(sessionFilter === 'missing' ? 'missingFilterActive' : 'archivedFilterActive')),
              h('button', { type: 'button', className: 'mem0-icon-btn', onClick: () => actions.setSessionFilter('') }, t('missingFilterClear')),
            )
          : null,
        // One session picked in the navigation: where it sits, and the way back to the list of sessions.
        typeof sessions === 'string' && sessions && tree?.partitioned
          ? h(
              'div',
              { className: 'mem0-banner-line mem0-crumb', role: 'navigation' },
              h('span', null, sessionCrumb(t, tree, project, sessions)),
              h('button', { type: 'button', className: 'mem0-link', onClick: () => actions.pickNav(filter, project, true) }, t('crumbBack')),
            )
          : null,
        // One project picked: the way to merge it into another (a renamed or moved folder).
        batchable && filter === 'project' && project && !sessions && typeof actions.askMerge === 'function' && (Array.isArray(tree?.projects) ? tree.projects.length : 0) > 1
          ? h(
              'div',
              { className: 'mem0-banner-line mem0-crumb', role: 'group' },
              h('span', null, projectName(t, findProject(tree, project) ?? { id: project })),
              h('button', { type: 'button', className: 'mem0-link', onClick: () => actions.askMerge(project) }, t('mergeProjectOpen')),
            )
          : null,
        picking && view.items.length > 0
          ? h(
              'div',
              { className: 'mem0-selbar' },
              h(
                'label',
                { className: 'mem0-selall' },
                h('input', {
                  type: 'checkbox',
                  className: 'mem0-check',
                  checked: pageSelected > 0 && pageSelected === view.items.length,
                  ref: (node) => {
                    if (node) node.indeterminate = pageSelected > 0 && pageSelected < view.items.length
                  },
                  onChange: () => actions.togglePage(view.items),
                }),
                template(t('selectAll'), { count: view.items.length }),
              ),
            )
          : null,
        notice ? h('p', { className: notice.error ? 'mem0-error' : 'mem0-saved', role: 'status' }, notice.text) : null,
        state.phase === 'error' || data?.ok === false
          ? h('p', { className: 'mem0-error' }, `${t('memoryBrowserError')}: ${state.phase === 'error' ? state.message : data.error}`)
          : null,
        state.phase === 'loading' && !data ? h('p', { className: 'mem0-hint' }, t('memoryLoading')) : null,
        data && data.ok !== false
          ? view.items.length > 0
            ? h(
                'div',
                { className: `mem0-mem-list${state.phase === 'loading' ? ' mem0-loading' : ''}` },
                (groups ?? [{ key: 'all', rows: view.items, plain: true }]).map((group) =>
                  h(
                    React.Fragment,
                    { key: group.key },
                    group.plain ? null : h(BatchGroupHead, { t, group, tree, selected, onToggle: () => actions.toggleGroup(group.rows) }),
                    group.rows.map((memory, index) =>
                      h(MemoryRow, {
                        key: memory.id ?? index,
                        t,
                        memory,
                        tree,
                        customCategories,
                        picking,
                        checked: Boolean(selected?.[memory.id]),
                        selected: !picking && drawer?.id === memory.id,
                        flash: flash === memory.id,
                        deleting: deleting === memory.id,
                        busyAction: busyMemories[memory.id] || (deleting === memory.id ? 'deleting' : ''),
                        deleteBusy,
                        actions,
                        onOpen: () => (picking ? actions.toggleRow(memory) : actions.openDrawer(memory.id)),
                      }),
                    ),
                  ),
                ),
              )
            : h('p', { className: 'mem0-empty' }, t(libraryEmptyKey({ filtered, unconfigured, incomplete: data?.incomplete === true })))
          : null,
        data && data.ok !== false && (view.items.length > 0 || view.hasPrev)
          ? h(
              'div',
              { className: 'mem0-pager' },
              h(
                'span',
                null,
                // No total from the Platform: "page n" and "next" only.
                view.pages === null
                  ? template(t('pageLineOpen'), { page: view.page })
                  : template(t('pageLine'), { page: view.page, pages: view.pages, count: countText(view.total, data?.incomplete) }),
              ),
              h(
                'span',
                { className: 'mem0-pager-btns' },
                h('button', { type: 'button', className: 'mem0-secondary mem0-sm', disabled: !view.hasPrev, onClick: () => actions.setPage(view.page - 1) }, t('pagePrev')),
                h('button', { type: 'button', className: 'mem0-secondary mem0-sm', disabled: !view.hasNext, onClick: () => actions.setPage(view.page + 1) }, t('pageNext')),
              ),
            )
          : null,
        picking ? h(BatchActionBar, { t, rows: chosen, actions }) : null,
      )
      return h(
        Card,
        { id: 'mem0-library', title: t('memoryBrowserTitle'), meta: notes.join(' '), hint: data?.incomplete || tree?.incomplete ? null : tree?.partitioned ? t('libraryHintPartitioned') : t('libraryHint') },
        tree?.partitioned
          ? h('div', { className: 'mem0-explorer' }, h(LibraryNav, { t, tree, filter, project, sessions, onPick: actions.pickNav }), list)
          : h('div', { className: 'mem0-explorer mem0-explorer-flat' }, list),
        h(MemoryDrawer, {
          t,
          drawer,
          tree,
          customCategories,
          busy: Boolean(drawer?.id && (busyMemories[drawer.id] || deleting === drawer.id)),
          busyAction: drawer?.id ? busyMemories[drawer.id] || (deleting === drawer.id ? 'deleting' : '') : '',
          deleteBusy,
          actions,
        }),
      )
    }

    function SummaryCard({ t, maintenance, enabled, profileText, profile }) {
      const meta = []
      if (maintenance?.profile) meta.push(template(t('summaryMeta'), { items: maintenance.profile.items ?? 0, tokens: maintenance.profile.tokens ?? 0 }))
      const projects = Array.isArray(maintenance?.projectProfiles) ? maintenance.projectProfiles.length : 0
      if (projects > 0) meta.push(template(t('summaryProjects'), { count: projects }))
      const warn = Boolean(maintenance?.profile?.stale || maintenance?.profile?.sourcesChanged)
      const details = profileMetaFor(t, maintenance)
      const projectLine = projectSummaryLineFor(t, maintenance)
      return h(
        FoldCard,
        { title: t('profileSummaryTitle'), meta: meta.join(' · '), metaWarn: warn, open: profile.editing },
        h('p', { className: 'mem0-section-hint' }, t('profileSummaryHint')),
        details.length > 0 ? h('p', { className: warn ? 'mem0-hint mem0-warn-text' : 'mem0-hint' }, details.join(' · ')) : null,
        projectLine ? h('p', { className: 'mem0-hint' }, projectLine) : null,
        h(ProfileEditor, { t, enabled, profileText, profile }),
      )
    }

    function DeleteDialog({ t, dialog, onCancel, onConfirm }) {
      useEffect(() => {
        if (!dialog || typeof document === 'undefined') return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') onCancel()
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [dialog])
      if (!dialog) return null
      const memory = dialog.memory ?? {}
      return h(
        'div',
        { className: 'mem0-modal-bg', onClick: (event) => { if (event.target === event.currentTarget) onCancel() } },
        h(
          'div',
          { className: 'mem0-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mem0-delete-title' },
          h('h3', { id: 'mem0-delete-title' }, t('deleteTitle')),
          h(
            'div',
            { className: 'mem0-quote' },
            h('div', null, memory.memory || '—'),
            h('div', { className: 'mem0-hint' }, [`${t('memoryId')} ${memory.id ?? ''}`, memory.createdAt ? activityTime(memory.createdAt) : ''].filter(Boolean).join(' · ')),
          ),
          h('p', { className: 'mem0-section-hint' }, t('deleteBody')),
          h(
            'div',
            { className: 'mem0-modal-actions' },
            h('button', { type: 'button', className: 'mem0-secondary', onClick: onCancel }, t('deleteCancel')),
            h('button', { type: 'button', className: 'mem0-danger-btn', onClick: onConfirm, autoFocus: true }, t('memoryDelete')),
          ),
        ),
      )
    }

    /** Standalone vector migration (re-embed) confirmation, progress and result modal. */
    function ReembedDialog({ t, dialog, onConfirm, onCancelJob, onRetry, onClose }) {
      if (!dialog?.open) return null
      const phase = dialog.phase ?? 'loading'
      const pre = dialog.preflight ?? null
      const progress = dialog.progress ?? null
      const result = dialog.result ?? null
      const retryLine = phase === 'running' ? reembedRetryText(t, progress) : null
      const canDismiss = phase !== 'running'
      const body = []
      if (phase === 'loading') {
        body.push(h('p', { key: 'loading', className: 'mem0-hint' }, t('reembedChecking')))
      } else if (phase === 'confirm' && pre) {
        body.push(
          h(StatusGrid, {
            key: 'summary',
            stacked: true,
            items: [
              { key: 'models', label: t('reembedSummaryModels'), value: `${formatEmbedderLabel(t, pre.from)} → ${formatEmbedderLabel(t, pre.to)}` },
              { key: 'count', label: t('reembedSummaryCount'), value: String(pre.memoryCount ?? 0) },
              { key: 'batches', label: t('reembedSummaryBatches'), value: template(t('reembedSummaryBatchesValue'), { batches: pre.batchCount ?? 0, batchSize: pre.batchSize ?? 32 }) },
              { key: 'store', label: t('reembedSummaryStore'), value: pre.storePath ?? '—', title: pre.storePath ?? '' },
            ],
          }),
          dialog.pending ? h('p', { key: 'pending-note', className: 'mem0-section-hint' }, t('reembedPendingNote')) : null,
          // Opened from Maintenance with nothing to migrate: say so, so a recompute is never mistaken for a migration.
          pre.mismatch === false && !dialog.pending ? h('p', { key: 'no-mismatch', className: 'mem0-hint', role: 'note' }, t('reembedNoMismatch')) : null,
          h('p', { key: 'backup-note', className: 'mem0-section-hint' }, t('reembedBackupNote')),
        )
      } else if (phase === 'running') {
        body.push(
          h('p', { key: 'progress', className: 'mem0-hint', role: 'status' }, template(t('reembedProgress'), { done: progress?.done ?? 0, total: progress?.total ?? pre?.memoryCount ?? '?' })),
          retryLine ? h('p', { key: 'retry', className: 'mem0-hint' }, retryLine) : null,
        )
      } else if (phase === 'done' && result) {
        body.push(
          h('p', { key: 'done', className: 'mem0-saved', role: 'status' }, template(t('reembedDone'), { count: result.updated ?? 0, model: result.model ?? '', dims: result.dims ?? '?' })),
          result.backupPath ? h('p', { key: 'backup', className: 'mem0-hint' }, template(t('reembedBackupSaved'), { path: result.backupPath })) : null,
        )
      } else if (phase === 'cancelled') {
        body.push(h('p', { key: 'cancelled', className: 'mem0-hint' }, t('reembedCancelled')))
      } else if (phase === 'error') {
        body.push(h('p', { key: 'err', className: 'mem0-error', role: 'alert' }, template(t('reembedFailed'), { error: dialog.error || '' })))
      }
      const actions = []
      if (phase === 'confirm') {
        actions.push(
          h('button', { key: 'cancel', type: 'button', className: 'mem0-secondary', onClick: onClose }, t('reembedCancel')),
          h('button', { key: 'confirm', type: 'button', className: 'mem0-primary', onClick: onConfirm, autoFocus: true }, t('reembedConfirm')),
        )
      } else if (phase === 'running') {
        actions.push(
          h(
            'button',
            { key: 'cancel-job', type: 'button', className: 'mem0-secondary', onClick: onCancelJob, disabled: dialog.cancellable === false || dialog.cancelling === true },
            dialog.cancelling ? t('reembedCancelling') : t('reembedCancel'),
          ),
        )
      } else if (phase === 'error') {
        actions.push(
          h('button', { key: 'close', type: 'button', className: 'mem0-secondary', onClick: onClose }, t('reembedClose')),
          h('button', { key: 'retry', type: 'button', className: 'mem0-primary', onClick: onRetry }, t('reembedRetry')),
        )
      } else {
        actions.push(h('button', { key: 'close', type: 'button', className: 'mem0-primary', onClick: onClose }, t('reembedClose')))
      }
      return h(
        'div',
        { className: 'mem0-modal-bg', onClick: (event) => { if (event.target === event.currentTarget && canDismiss) onClose() } },
        h(
          'div',
          { className: 'mem0-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mem0-reembed-title', 'data-testid': 'mem0-reembed-dialog' },
          h('h3', { id: 'mem0-reembed-title' }, t('reembedTitle')),
          ...body,
          h('div', { className: 'mem0-modal-actions' }, ...actions),
        ),
      )
    }

    /** The settings tab: common switches, storage backend, identity, recall and capture, advanced. */
    /** Family rows on this page, in family order (Slate, then Strata). */
    const FAMILY_ROWS = [['slate', 'DSH-Slate'], ['strata', 'DSH-Strata']]

    /**
     * The "Works with" card's rows (family-card spec §2.2, Mem0 page):
     * `{ key, name, state, stateText, text }`, or null when the status has
     * no `family` (not loaded yet, older plugin: no card). The Strata row
     * follows this page's draft of captureStrataFolds. Pure.
     */
    function familyView(t, family, draft) {
      if (!family || typeof family !== 'object') return null
      return FAMILY_ROWS.map(([key, name]) => {
        const value = family[key]
        const state = ['linked', 'installed', 'absent'].includes(value?.state) ? value.state : 'absent'
        const detail = typeof value?.detail === 'string' ? value.detail : ''
        let textKey
        if (key === 'slate') textKey = `familySlate_${state}`
        else if (state === 'linked') textKey = draft?.captureStrataFolds === true ? 'familyStrata_linkedFolds' : 'familyStrata_linked'
        else if (state === 'installed') textKey = detail === 'error' ? 'familyStrata_installedError' : 'familyStrata_installed'
        else textKey = 'familyStrata_absent'
        return { key, name, state, stateText: t(`familyState_${state}`), text: t(textKey) }
      })
    }

    /** Read-only "Works with" card: no switches, hidden until the status says. */
    function FamilyCard({ t, family, draft }) {
      const rows = familyView(t, family, draft)
      if (!rows) return null
      return h(
        Card,
        { id: 'mem0-family', title: t('familyTitle') },
        h(
          'div',
          { className: 'mem0-family' },
          rows.map((row) =>
            h(
              'div',
              { key: row.key, className: 'mem0-family-row', 'data-family': row.key, 'data-state': row.state },
              h('span', { className: 'mem0-family-name' }, row.name),
              h('span', { className: 'mem0-family-status' }, h('span', { className: 'mem0-family-state' }, row.stateText), ` · ${row.text}`),
            ),
          ),
        ),
      )
    }

    function SettingsTab({ t, draft, saved, setField, backend, connection, storePlaceholder, family, server }) {
      const fields = (group) => settingControls({ t, names: visibleFields(SETTINGS_LAYOUT[group], draft.backend), draft, setField })
      const recallCount = visibleFields([...SETTINGS_LAYOUT.recallCaptureToggles, ...SETTINGS_LAYOUT.recallCaptureFields], draft.backend).length
      const backendHint = draft.backend === 'platform' ? t('backendPlatformHint') : draft.backend === 'server' ? t('backendServerHint') : draft.backend === 'oss' ? t('backendOssHint') : t('backendAutoHint')
      const showTestActions = draft.backend !== 'server' || (server?.path ?? 'connect') === 'connect'
      const probeView = draft.backend === 'server' ? serverProbeResultView(t, connection?.serverProbeResult) : null
      return h(
        React.Fragment,
        null,
        h(Card, { title: t('commonTitle') }, h('div', { className: 'mem0-toggles' }, fields('common'))),
        h(
          Card,
          { id: 'mem0-storage', title: t('storageTitle'), hint: t('storageHint') },
          h(
            'div',
            { className: 'mem0-segments' },
            [['auto', 'backendAuto'], ['platform', 'backendPlatform'], ['server', 'backendServer'], ['oss', 'backendOss']].map(([id, key]) =>
              h('button', { key: id, type: 'button', className: 'mem0-segment', 'data-active': draft.backend === id ? 'true' : 'false', onClick: () => backend.choose(id) }, t(key)),
            ),
          ),
          h('p', { className: 'mem0-hint' }, backendHint),
          backend.switchPrompt
            ? h(
                'div',
                { className: 'mem0-wz-prompt' },
                h('p', { className: 'mem0-error' }, template(t('wzSwitchMissing'), { missing: backend.switchPrompt.missing.map((item) => t(item === 'llm' ? 'wzMissingLlm' : 'wzMissingEmbedder')).join(', ') })),
                h(
                  'div',
                  { className: 'mem0-wz-row' },
                  h('button', { type: 'button', className: 'mem0-primary', onClick: backend.openWizard }, t('wzSwitchOpen')),
                  h('button', { type: 'button', className: 'mem0-secondary', onClick: backend.switchAnyway }, t('wzSwitchAnyway')),
                ),
              )
            : null,
          h(ConnectionFields, { t, draft, setField, apiKey: connection.apiKey, setApiKey: connection.setApiKey, keyConfigured: connection.keyConfigured, onOpenWizard: backend.openWizard, storePlaceholder, server }),
          showTestActions
            ? h(
                'div',
                { className: 'mem0-actions' },
                h('button', { type: 'button', className: 'mem0-secondary', onClick: connection.test, disabled: connection.testDisabled }, connection.testState === 'testing' ? t('testing') : t('test')),
                draft.backend !== 'server' && connection.testState === 'ok' ? h('span', { className: 'mem0-saved' }, t('testOk')) : null,
                draft.backend !== 'server' && connection.testState === 'error' ? h('span', { className: 'mem0-error' }, t('testFailed')) : null,
                probeView
                  ? h(
                      'div',
                      { className: `mem0-srv-probe mem0-srv-probe-${probeView.tone}`, role: 'status' },
                      h('span', { className: `mem0-dot ${probeView.tone}`, 'aria-hidden': true }),
                      h(
                        'div',
                        null,
                        h('span', null, probeView.text),
                        probeView.hintCommand ? h('code', { className: 'mem0-wz-code' }, probeView.hintCommand) : null,
                      ),
                    )
                  : null,
              )
            : null,
        ),
        h(Card, { title: t('identityTitle') }, h('div', { className: 'mem0-grid' }, fields('identity'))),
        draft.backend === 'oss' || draft.backend === 'auto' ? h(KindModelCard, { t, draft, saved, setField }) : null,
        h(
          FoldCard,
          { title: t('recallCaptureTitle'), meta: template(t('settingsCount'), { count: recallCount }) },
          h('div', { className: 'mem0-toggles' }, fields('recallCaptureToggles')),
          h('div', { className: 'mem0-grid' }, fields('recallCaptureFields')),
        ),
        h(
          FoldCard,
          { title: t('advanced'), meta: draft.backend === 'oss' ? t('advancedMetaOss') : t('advancedMeta') },
          h('div', { className: 'mem0-grid' }, fields('advanced')),
        ),
        h(FamilyCard, { t, family, draft }),
        h('p', { className: 'mem0-sub' }, t('whatNext')),
      )
    }


    // ---- memory types: the type model and the backfill ----------------------

    /** The state of kind classification from the plugin (lib/kind-routes.js), refreshed while a run goes on. */
    function useKindState({ models = false } = {}) {
      const [state, setState] = useState({ phase: 'loading', data: null, message: '', answers: 0 })
      // Only the newest request's answer is kept: a slow older one (a save's delayed refresh) does not overwrite it.
      const latest = useRef(0)
      const load = useCallback(async () => {
        const request = ++latest.current
        try {
          const data = await fetchJson(models ? `${KIND_PATH}?models=1` : KIND_PATH, { retry: false })
          if (request !== latest.current) return
          // An answer that says it failed (the store could not be read) is an error too: the last data stays,
          // so a run going on keeps its progress and the page keeps asking.
          if (data && typeof data === 'object' && data.ok === false) throw new Error(typeof data.error === 'string' && data.error ? data.error : 'failed')
          setState((current) => ({ phase: 'ready', data, message: '', answers: current.answers + 1 }))
        } catch (error) {
          if (request !== latest.current) return
          // The last data stays; the error shows next to it.
          setState((current) => ({ ...current, phase: 'error', message: error instanceof Error ? error.message : String(error), answers: current.answers + 1 }))
        }
      }, [models])
      useEffect(() => {
        void load()
      }, [load])
      const running = state.data?.running?.state === 'running'
      // A run this page started (`follow(runId)`): asked about until the plugin shows it, running or ended, so a
      // first read that fails (the store busy right after the start) does not leave the page idle while it runs.
      const [awaited, setAwaited] = useState(null)
      const follow = useCallback((runId) => setAwaited(runId ? { runId: String(runId), tries: 0 } : null), [])
      const data = state.data
      useEffect(() => {
        if (!awaited || state.phase !== 'ready' || !data) return
        const seen = data.running?.runId === awaited.runId || data.last?.runId === awaited.runId || (Array.isArray(data.runs) && data.runs.some((run) => run?.runId === awaited.runId))
        // Seen (the run's own state drives the polling from here), or asked about long enough (a minute or so).
        setAwaited((current) => (!current ? current : seen || current.tries >= 40 ? null : { ...current, tries: current.tries + 1 }))
      }, [state.answers])
      // While a run goes on (or one started here is not seen yet): every second, and after a failed request too
      // (a little later), never stopping on one error.
      const watching = running || Boolean(awaited)
      useEffect(() => {
        if (!watching) return undefined
        const timer = setTimeout(() => void load(), state.phase === 'error' ? 3000 : 1000)
        return () => clearTimeout(timer)
      }, [watching, state.answers, state.phase, load])
      return { ...state, reload: load, follow }
    }

    /** "In use: model (where it came from)" for the type model, from the plugin's description. Pure. */
    function kindModelLine(t, info) {
      if (!info) return ''
      if (info.source === 'rules') return t('kmInUseRules')
      // R3-4: the chosen model cannot be used; nothing is classified, no other model takes over.
      // A1: the kind key must be saved again first; not "the model cannot be used".
      if (info.source === 'unavailable' && info.note === 'key-migration') return t('kmInUseKeyHold')
      if (info.source === 'unavailable') return t('kmInUseNone')
      if (info.source === 'slate-custom') return template(t('kmInUseSlate'), { name: info.label || '—' })
      const source = { 'slate-decision': 'kmSrcDecision', 'magpie-decision': 'kmSrcMagpie', extraction: 'kmSrcExtraction', dsh: 'kmSrcDsh', selected: 'kmSrcSelected', custom: 'kmSrcCustom' }[info.source]
      return template(t('kmInUse'), { name: info.label || '—', source: source ? t(source) : info.source })
    }

    /** One line of the "Decision models" group: the model and where it comes from. Pure. */
    function decisionOptionLabel(t, model) {
      const origin = model.source === 'slate' ? t('kmItemSlate') : model.source === 'magpie' ? t('kmItemMagpie') : t('kmItemDsh')
      const name = model.source === 'slate' || model.source === 'magpie' ? model.model : model.name && model.name !== model.model ? `${model.provider} / ${model.name}` : `${model.provider} / ${model.model}`
      return `${name} · ${origin}`
    }

    /** A type-model selection as the plugin stores it: trimmed, a typed Magpie name trimmed too. Pure. */
    function kindSelectionKey(selection) {
      const text = typeof selection === 'string' ? selection.trim() : ''
      return text.startsWith('magpie-decision::') ? `magpie-decision::${text.slice('magpie-decision::'.length).trim()}` : text
    }

    /**
     * Whether the type model in the draft differs from the saved settings in a
     * way that changes which model runs: the mode, the picked model (Specify),
     * or address / model / credential name (Custom). Compared as the plugin
     * stores them (trimmed). Pure.
     */
    function kindModelUnsaved(draft, saved) {
      if (!draft || !saved) return false
      const mode = (value) => (value === 'model' || value === 'custom' ? value : 'auto')
      const text = (value) => (typeof value === 'string' ? value.trim() : '')
      const draftMode = mode(draft.kindModelMode)
      if (draftMode !== mode(saved.kindModelMode)) return true
      if (draftMode === 'model') return kindSelectionKey(draft.kindModelSelection) !== kindSelectionKey(saved.kindModelSelection)
      if (draftMode === 'custom') return ['kindBaseUrl', 'kindModel', 'kindApiKeyRef'].some((field) => text(draft[field]) !== text(saved[field]))
      return false
    }

    /** Where in Magpie a user lets a gateway key ask a decision model (Magpie's own menu wording). */
    function magpieSwitchPath(t) {
      return t('kmMagpiePath')
    }

    /** The settings card for the type model: Auto, a chosen model, or a custom endpoint. */
    function KindModelCard({ t, draft, saved, setField }) {
      const kind = useKindState({ models: true })
      // After a save the plugin applies the new settings a moment later: read "In use" again then.
      const savedKey = saved ? JSON.stringify([saved.kindModelMode, kindSelectionKey(saved.kindModelSelection), saved.kindBaseUrl, saved.kindModel, saved.kindApiKeyRef]) : ''
      const firstSavedKey = useRef(savedKey)
      const reloadKind = kind.reload
      useEffect(() => {
        if (savedKey === firstSavedKey.current) return undefined
        firstSavedKey.current = savedKey
        const timers = [600, 2500].map((ms) => setTimeout(() => void reloadKind(), ms))
        return () => timers.forEach((timer) => clearTimeout(timer))
      }, [savedKey, reloadKind])
      const [keyValue, setKeyValue] = useState('')
      // `key`: the message's text key (translated when drawn, so it follows the page language); `detail`: the server's words.
      const [keyState, setKeyState] = useState({ phase: 'idle', key: '', detail: '' })
      // The user chose "type a Magpie name": the box stays while they type, even when the name so far matches a listed one.
      const [typingMagpie, setTypingMagpie] = useState(false)
      const info = kind.data?.info ?? null
      const models = Array.isArray(kind.data?.models) ? kind.data.models : []
      const decisionModels = Array.isArray(kind.data?.decisionModels) ? kind.data.decisionModels : []
      const mode = draft.kindModelMode
      const refName = draft.kindApiKeyRef || kind.data?.keyRef || 'DSH_MEM0_KIND_API_KEY'
      // A message about the key belongs to the name and mode it was about: another name or mode clears it.
      const dropKeyMessage = () => setKeyState((current) => (current.phase === 'saving' || current.phase === 'idle' ? current : { phase: 'idle', key: '', detail: '' }))
      // ...and to the address: another one clears it too (L9).
      useEffect(() => {
        dropKeyMessage()
      }, [refName, mode, draft.kindBaseUrl])
      // The name, address and key the card shows now, for a save that answers after the user changed them.
      const addressNow = typeof draft.kindBaseUrl === 'string' ? draft.kindBaseUrl.trim() : ''
      const refNow = useRef(refName)
      refNow.current = refName
      const addressRef = useRef(addressNow)
      addressRef.current = addressNow
      const keyNow = useRef(keyValue)
      keyNow.current = keyValue
      // `target`: the name and address in force, when the key is saved again for them (A1); otherwise the card's own.
      const saveKey = async (target = null) => {
        const submitted = keyValue
        const submittedRef = target ? target.ref : refName
        const submittedAddress = target ? target.address : addressNow
        setKeyState({ phase: 'saving', key: '', detail: '' })
        try {
          // The address the key is for: the plugin stores the key with it, and sends it only there.
          const outcome = await fetchJson(KIND_PATH, { method: 'POST', retry: false, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'saveKey', ref: submittedRef, value: submitted.trim(), baseUrl: submittedAddress }) })
          if (!outcome?.ok) throw new Error(outcome?.error || '')
          // Only the key that was sent is cleared; one typed while it was being saved stays.
          setKeyValue((current) => (current === submitted ? '' : current))
          if (!target && refNow.current !== submittedRef) {
            // The name was changed while saving: the key went under the old name, and the new name is left as typed.
            setKeyState({ phase: 'ok', key: 'kmKeySavedUnder', detail: '', vars: { name: submittedRef } })
          } else if (!target && addressRef.current !== submittedAddress) {
            // The address was changed while saving: the key is for the one it was sent with.
            setKeyState({ phase: 'ok', key: 'kmKeySavedForAddress', detail: '', vars: { address: submittedAddress } })
          } else if (keyNow.current && keyNow.current !== submitted) {
            // Another key was typed meanwhile: "saved" would be read as about that one.
            setKeyState({ phase: 'idle', key: '', detail: '' })
          } else {
            if (!target && draft.kindApiKeyRef !== submittedRef) setField('kindApiKeyRef', submittedRef)
            // Under another name than the one in force: that one keeps its own key meanwhile.
            setKeyState({ phase: 'ok', key: outcome.pending ? (outcome.otherRef ? 'kmKeySavedPendingOther' : 'kmKeySavedPending') : 'kmKeySaved', detail: '', vars: { name: submittedRef } })
          }
          // "In use" may change now that the endpoint has its key.
          void kind.reload()
        } catch (error) {
          const reason = error && typeof error === 'object' ? error.reason : ''
          if (reason === 'in-use') {
            setKeyState({ phase: 'error', key: 'kmKeyInUse', detail: '', vars: { name: submittedRef } })
          } else {
            setKeyState({ phase: 'error', key: 'kmKeyFailed', detail: error instanceof Error ? error.message : String(error) })
          }
        }
      }
      const keyLine = keyState.key ? template(t(keyState.key), keyState.vars ?? {}) : ''
      const keyText = keyLine ? (keyState.detail ? `${keyLine}: ${keyState.detail}` : keyLine) : ''
      const selection = draft.kindModelSelection
      const magpieName = typeof selection === 'string' && selection.startsWith('magpie-decision::') ? selection.slice('magpie-decision::'.length) : ''
      const listedDecision = decisionModels.some((model) => model.value === selection)
      const manualMagpie = selection === 'magpie-manual' || (Boolean(magpieName) && (!listedDecision || typingMagpie))
      const selectionListed = !selection || manualMagpie || models.some((model) => model.value === selection) || listedDecision
      const magpieState = kind.data?.magpie?.state
      const unsaved = kindModelUnsaved(draft, saved)
      // A1: the key under the kind name must be saved again (stored before keys were tied to addresses); classification
      // waits meanwhile, Auto included. The card says so and offers the key box in every mode.
      const keyMigration = info?.note === 'key-migration' && !unsaved
      // R5-1: the name and address the prompt names are the ones in force (the saved settings), and a key saved from
      // it goes to exactly those: an address or name typed in a hidden Custom draft never changes where it goes.
      const savedText = (value) => (typeof value === 'string' ? value.trim() : '')
      const migrationTarget = keyMigration
        ? { ref: savedText(info.custom?.apiKeyRef) || savedText(saved?.kindApiKeyRef) || refName, address: savedText(info.custom?.baseUrl) || savedText(saved?.kindBaseUrl) }
        : null
      const keyBox = () =>
        h('input', {
          className: 'mem0-input',
          type: 'password',
          autoComplete: 'off',
          value: keyValue,
          onChange: (event) => {
            setKeyValue(event.target.value)
            // "Saved" or "failed" was about the key sent before: another key typed clears it.
            if (event.target.value) dropKeyMessage()
          },
        })
      const keyActions = (target = null) =>
        h(
          'div',
          { className: 'mem0-actions' },
          h('button', { type: 'button', className: 'mem0-secondary mem0-sm', disabled: !keyValue.trim() || keyState.phase === 'saving' || (target && !target.address), onClick: () => void saveKey(target) }, t('kmKeySave')),
          keyText ? h('span', { className: keyState.phase === 'error' ? 'mem0-error' : 'mem0-saved', 'data-testid': 'kind-key-state' }, keyText) : null,
        )
      return h(
        Card,
        { id: 'mem0-kind-model', title: t('kmTitle'), hint: t('kmHint') },
        h(
          'div',
          { className: 'mem0-segments' },
          [['auto', 'kmModeAuto'], ['model', 'kmModeModel'], ['custom', 'kmModeCustom']].map(([id, key]) =>
            h('button', { key: id, type: 'button', className: 'mem0-segment', 'data-active': mode === id ? 'true' : 'false', onClick: () => setField('kindModelMode', id) }, t(key)),
          ),
        ),
        mode === 'auto' ? h('p', { className: 'mem0-hint' }, t('kmAutoOrder')) : null,
        mode === 'model'
          ? h(
              Field,
              { label: t('kmSelectLabel') },
              h(
                'select',
                {
                  className: 'mem0-select',
                  value: manualMagpie ? 'magpie-manual' : selection || '',
                  onChange: (event) => {
                    setTypingMagpie(event.target.value === 'magpie-manual')
                    setField('kindModelSelection', event.target.value)
                  },
                },
                h('option', { value: '' }, t('kmSelectPlaceholder')),
                !selectionListed ? h('option', { key: selection, value: selection }, selection === 'slate-decision' ? t('kmSlateOption') : selection.replace('::', ' / ')) : null,
                h(
                  'optgroup',
                  { key: 'decision', label: t('kmGroupDecision') },
                  decisionModels.map((model) => h('option', { key: model.value, value: model.value }, decisionOptionLabel(t, model))),
                  h('option', { key: 'magpie-manual', value: 'magpie-manual' }, t('kmMagpieManualOption')),
                ),
                models.length > 0
                  ? h(
                      'optgroup',
                      { key: 'chat', label: t('kmGroupChat') },
                      models.map((model) => h('option', { key: model.value, value: model.value }, model.name && model.name !== model.model ? `${model.provider} / ${model.name}` : `${model.provider} / ${model.model}`)),
                    )
                  : null,
              ),
            )
          : null,
        // Only with an answer, and not while the last request failed: a failed request is not "no Magpie found".
        mode === 'model' && kind.data && kind.phase !== 'error' && magpieState !== 'models'
          ? h(
              'p',
              { className: 'mem0-hint', role: 'note', 'data-testid': 'magpie-none' },
              t('kmMagpieNone'),
              ' ',
              template(t('kmMagpieKeyHint'), { path: magpieSwitchPath(t) }),
            )
          : null,
        mode === 'model' && manualMagpie
          ? h(
              Field,
              { label: t('kmMagpieNameLabel'), hint: t('kmMagpieNameHint') },
              h('input', {
                className: 'mem0-input',
                type: 'text',
                autoComplete: 'off',
                spellCheck: false,
                'data-testid': 'magpie-name',
                placeholder: 'google/gemini-decision-1',
                value: magpieName,
                onChange: (event) => {
                  // Typing in the box keeps it, also for a saved name being edited that passes a listed one.
                  setTypingMagpie(true)
                  setField('kindModelSelection', event.target.value.trim() ? `magpie-decision::${event.target.value.trimStart()}` : 'magpie-manual')
                },
              }),
            )
          : null,
        mode === 'custom'
          ? h(
              'div',
              { className: 'mem0-grid' },
              settingControls({ t, names: ['kindBaseUrl', 'kindModel'], draft: { ...draft, backend: 'oss' }, setField }),
              h(Field, { label: t('kmCustomKey'), hint: t('kmCustomKeyHint') }, keyBox()),
              settingControls({ t, names: ['kindApiKeyRef'], draft: { ...draft, backend: 'oss' }, setField }),
            )
          : null,
        mode === 'custom' ? keyActions(migrationTarget) : null,
        keyMigration
          ? h('p', { className: 'mem0-hint mem0-warn-text', role: 'note', 'data-testid': 'kind-key-migrate' }, template(t('kmKeyMigrate'), { name: migrationTarget.ref, address: migrationTarget.address }))
          : null,
        // Outside "custom" the key box is shown only to save the key again (A1), for the address in force.
        keyMigration && mode !== 'custom' ? h(Field, { label: t('kmCustomKey') }, keyBox()) : null,
        keyMigration && mode !== 'custom' ? keyActions(migrationTarget) : null,
        // The settings in force read no key: the one under the name was saved for another address, changed outside
        // the card, or never saved here (R3-1: a key goes only with the address it was saved for).
        mode === 'custom' && !unsaved && !keyMigration && ['other-endpoint', 'changed', 'unbound'].includes(info?.custom?.keyState)
          ? h('p', { className: 'mem0-hint', role: 'note', 'data-testid': 'kind-key-unbound' }, template(t('kmKeyNotForAddress'), { name: info.custom.apiKeyRef || refName }))
          : null,
        info
          ? h(
              'p',
              { className: 'mem0-hint', role: 'status' },
              kindModelLine(t, info),
              info.note === 'selected-missing' ? ` · ${t('kmSelectMissing')}` : '',
              info.note === 'slate-unavailable' ? ` · ${t('kmSlateGone')}` : '',
              info.note === 'magpie-unavailable' ? ` · ${t('kmMagpieGone')}` : '',
              info.note === 'magpie-name-missing' ? ` · ${t('kmMagpieNameMissing')}` : '',
              info.note === 'custom-incomplete' ? ` · ${t('kmCustomIncomplete')}` : '',
            )
          : null,
        unsaved ? h('p', { className: 'mem0-hint mem0-warn-text', 'data-testid': 'kind-save-to-apply' }, t('kmSaveToApply')) : null,
        kind.phase === 'error' ? h('p', { className: 'mem0-error', 'data-testid': 'kind-load-error' }, kind.message) : null,
      )
    }

    /** One line about a finished (or running) run, from the plugin's run record. Pure. */
    function kindRunLine(t, run) {
      if (!run) return ''
      const triggerMap = {
        patrol: 'kbTriggerPatrol',
        recheck: 'kbTriggerRecheck',
        'llm-review': 'kbTriggerLlmReview',
        'delete-category': 'kbTriggerDeleteCategory',
        suggestion: 'kbTriggerSuggestion',
      }
      const vars = {
        trigger: t(triggerMap[run.trigger] || 'kbTriggerManual'),
        time: run.startedAt ? activityTime(run.startedAt) : '—',
        changed: run.changed ?? 0,
        total: run.total ?? 0,
      }
      if (Number(run.uncertain) > 0) {
        return template(t('kbLastRunUncertain'), { ...vars, uncertain: Number(run.uncertain) })
      }
      return template(t('kbLastRun'), vars)
    }

    const CATEGORY_CONTROL_CHARS = /[\r\n\t\x00-\x1f\x7f]/

    /** Client-side check for custom category name (1–20) and description (1–80). Pure. */
    function validateCategoryForm(t, { name, description } = {}) {
      const trimmedName = String(name ?? '').trim()
      const trimmedDesc = String(description ?? '').trim()
      if (!trimmedName) return { ok: false, error: t('kbCatErrNameEmpty') }
      if (trimmedName.length > 20) return { ok: false, error: t('kbCatErrNameTooLong') }
      if (CATEGORY_CONTROL_CHARS.test(trimmedName)) return { ok: false, error: t('kbCatErrNameControl') }
      if (!trimmedDesc) return { ok: false, error: t('kbCatErrDescEmpty') }
      if (trimmedDesc.length > 80) return { ok: false, error: t('kbCatErrDescTooLong') }
      if (CATEGORY_CONTROL_CHARS.test(trimmedDesc)) return { ok: false, error: t('kbCatErrDescControl') }
      return { ok: true, name: trimmedName, description: trimmedDesc }
    }

    /** Map a category API error reason to localized text. Pure. */
    function categoryErrorText(t, error) {
      const reason = error?.reason || error?.payload?.reason || ''
      const map = {
        'category-in-use': 'kbCatInUse',
        'name-empty': 'kbCatErrNameEmpty',
        'name-too-long': 'kbCatErrNameTooLong',
        'name-control': 'kbCatErrNameControl',
        'description-empty': 'kbCatErrDescEmpty',
        'description-too-long': 'kbCatErrDescTooLong',
        'description-control': 'kbCatErrDescControl',
        'name-conflict': 'kbCatErrConflict',
        'category-gone': 'kbCatErrGone',
      }
      if (map[reason]) return t(map[reason])
      const detail = error instanceof Error ? error.message : String(error?.error || error || '')
      return detail ? `${t('kbCatFailed')}: ${detail}` : t('kbCatFailed')
    }

    /** Map a revert failure (name-conflict, category-gone, etc.) to localized text. Pure. */
    function revertErrorText(t, errorOrOutcome) {
      const reason = errorOrOutcome?.reason || errorOrOutcome?.payload?.reason || ''
      if (reason === 'name-conflict') {
        const conflictName = errorOrOutcome?.conflictName || errorOrOutcome?.payload?.conflictName || '—'
        return template(t('kbRevertNameConflict'), { name: conflictName })
      }
      if (reason === 'category-gone') {
        return t('kbRevertCategoryGone')
      }
      const detail = errorOrOutcome instanceof Error ? errorOrOutcome.message : String(errorOrOutcome?.error || errorOrOutcome?.reason || errorOrOutcome || '')
      return detail ? `${t('kbRevertFailed')}: ${detail}` : t('kbRevertFailed')
    }

    /** Resolve the display name of a `sameAs` suggestion target; never exposes raw `c_xxxxxx`. Pure. */
    function resolveSuggestionTargetName(t, suggestion, categories) {
      const target = suggestion?.sameAs
      if (!target) return ''
      if (LIBRARY_KINDS.includes(target)) return kindLabel(t, target)
      const customList = Array.isArray(categories?.custom) ? categories.custom : []
      const hit = customList.find((item) => item?.id === target)
      if (hit?.name) return hit.name
      if (typeof suggestion?.name === 'string' && suggestion.name.trim() && !isCustomKindId(suggestion.name.trim())) {
        return suggestion.name.trim()
      }
      return t('kindNone')
    }

    /** The maintenance card that files memories without a type: categories, backfill, Stage-2 LLM review, suggestions, undo. */
    function KindBackfillCard({ t, refreshKey = null, onKindsChanged, doneRef = null }) {
      const kind = useKindState()
      const [busy, setBusy] = useState('')
      const [message, setMessage] = useState(null)
      const [confirmRecheck, setConfirmRecheck] = useState(false)
      const [addingCat, setAddingCat] = useState(false)
      const [addDraft, setAddDraft] = useState({ name: '', description: '' })
      const [selectedCatId, setSelectedCatId] = useState(null)
      const [editingCat, setEditingCat] = useState(null)
      const [deletingCat, setDeletingCat] = useState(null)
      const [catMessage, setCatMessage] = useState(null)
      const [suggestMessage, setSuggestMessage] = useState(null)
      const [renamingSug, setRenamingSug] = useState(null)
      const data = kind.data
      const stats = data?.stats
      const running = data?.running?.state === 'running' ? data.running : null
      const last = Array.isArray(data?.runs) ? data.runs[0] : (data?.lastRun ?? null)
      // A run that failed before it had a record (backup, model setup): only the plugin's `last` knows it.
      const earlyFailure = data?.last?.state === 'failed' && data.last.runId !== last?.runId ? data.last : null
      const recheckableNow = stats?.recheckable ?? 0
      const categories = data?.categories ?? null
      const coreCategories = Array.isArray(categories?.core) ? categories.core : []
      const customCategories = Array.isArray(categories?.custom) ? categories.custom : []
      const selectedCat = selectedCatId ? (customCategories.find((item) => item.id === selectedCatId) ?? null) : null
      const suggestions = Array.isArray(data?.suggestions) ? data.suggestions : []
      // The confirmation is about the count shown when it opened: a run starting or nothing left to re-judge closes it.
      useEffect(() => {
        if (running || recheckableNow === 0) setConfirmRecheck(false)
      }, [Boolean(running), recheckableNow])
      // A run that ended (here or in the patrol) changed kinds: the library's pages are read again. Told by the
      // newest finished run changing, so a run that ended before the page ever saw it running counts too.
      const lastDone = last && last.state !== 'running' ? `${last.runId}:${last.state}` : ''
      // `doneRef`: kept by the page, so a run that ended while this card was not shown (another tab) is still new
      // when the card comes back; without it, the card's own memory.
      const ownDone = useRef(null)
      const seenDone = doneRef ?? ownDone
      useEffect(() => {
        if (!data) return
        if (seenDone.current === null) {
          seenDone.current = lastDone
          return
        }
        if (lastDone === seenDone.current) return
        seenDone.current = lastDone
        if (lastDone) onKindsChanged?.()
      }, [lastDone, Boolean(data)])
      // The patrol ran (the page's maintenance status moved on): read the counts and runs again.
      const firstRefresh = useRef(refreshKey)
      const reloadKind = kind.reload
      useEffect(() => {
        if (refreshKey === firstRefresh.current) return
        firstRefresh.current = refreshKey
        void reloadKind()
      }, [refreshKey, reloadKind])
      const post = async (body) =>
        fetchJson(KIND_PATH, { method: 'POST', retry: false, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const start = async () => {
        setBusy('start')
        setMessage(null)
        try {
          const outcome = await post({ action: 'start' })
          if (!outcome?.ok) throw new Error(outcome?.error || outcome?.reason || t('kbStartFailed'))
          kind.follow(outcome.runId)
          await kind.reload()
        } catch (error) {
          setMessage({ error: true, text: `${t('kbStartFailed')}: ${error instanceof Error ? error.message : String(error)}` })
        } finally {
          setBusy('')
        }
      }
      const recheck = async () => {
        setBusy('recheck')
        setMessage(null)
        setConfirmRecheck(false)
        try {
          const outcome = await post({ action: 'recheck' })
          if (!outcome?.ok) throw new Error(outcome?.reason === 'nothing' ? t('kbRecheckNothing') : outcome?.error || outcome?.reason || t('kbStartFailed'))
          kind.follow(outcome.runId)
          await kind.reload()
        } catch (error) {
          setMessage({ error: true, text: `${t('kbStartFailed')}: ${error instanceof Error ? error.message : String(error)}` })
        } finally {
          setBusy('')
        }
      }
      const reviewUncertain = async () => {
        setBusy('llm-review')
        setMessage(null)
        try {
          const outcome = await post({ action: 'reviewUncertain' })
          if (!outcome?.ok) {
            if (outcome?.reason === 'no-chat-llm') throw new Error(t('kbLlmReviewUnavailable'))
            throw new Error(outcome?.error || outcome?.reason || t('kbStartFailed'))
          }
          kind.follow(outcome.runId)
          await kind.reload()
        } catch (error) {
          setMessage({ error: true, text: `${t('kbStartFailed')}: ${error instanceof Error ? error.message : String(error)}` })
        } finally {
          setBusy('')
        }
      }
      const cancel = async () => {
        setBusy('cancel')
        try {
          const outcome = await post({ action: 'cancel' })
          if (!outcome?.ok) throw new Error(outcome?.error || outcome?.reason || t('kbCancelFailed'))
          await kind.reload()
        } catch (error) {
          setMessage({ error: true, text: `${t('kbCancelFailed')}: ${error instanceof Error ? error.message : String(error)}` })
        } finally {
          setBusy('')
        }
      }
      const revert = async (runId) => {
        setBusy('revert')
        setMessage(null)
        try {
          const outcome = await post({ action: 'revert', runId })
          if (!outcome?.ok) {
            setMessage({ error: true, text: revertErrorText(t, outcome) })
            return
          }
          const parts = [template(t('kbReverted'), { count: outcome.reverted ?? 0 })]
          if (outcome.skipped > 0) parts.push(template(t('kbRevertSkipped'), { skipped: outcome.skipped }))
          if (outcome.categoryRestored) parts.push(t('kbRevertCategoryRestored'))
          if (outcome.categoryKeptInUse) parts.push(t('kbRevertCategoryKeptInUse'))
          setMessage({ error: false, text: parts.join(' ') })
          await kind.reload()
          if (outcome.reverted > 0 || outcome.categoryRestored || outcome.categoryDeleted) onKindsChanged?.()
        } catch (error) {
          setMessage({ error: true, text: revertErrorText(t, error) })
        } finally {
          setBusy('')
        }
      }
      const createCategory = async () => {
        const check = validateCategoryForm(t, addDraft)
        if (!check.ok) {
          setCatMessage({ error: true, text: check.error })
          return
        }
        setBusy('create-cat')
        setCatMessage(null)
        try {
          const outcome = await post({ action: 'createCategory', name: check.name, description: check.description })
          if (!outcome?.ok) throw Object.assign(new Error(outcome?.error || ''), { reason: outcome?.reason })
          setAddingCat(false)
          setAddDraft({ name: '', description: '' })
          setCatMessage({ error: false, text: template(t('kbCatCreated'), { name: outcome.category?.name || check.name }) })
          await kind.reload()
          onKindsChanged?.()
        } catch (error) {
          setCatMessage({ error: true, text: categoryErrorText(t, error) })
        } finally {
          setBusy('')
        }
      }
      const updateCategory = async () => {
        if (!editingCat) return
        const check = validateCategoryForm(t, editingCat)
        if (!check.ok) {
          setCatMessage({ error: true, text: check.error })
          return
        }
        setBusy('update-cat')
        setCatMessage(null)
        try {
          const outcome = await post({ action: 'updateCategory', id: editingCat.id, name: check.name, description: check.description })
          if (!outcome?.ok) throw Object.assign(new Error(outcome?.error || ''), { reason: outcome?.reason })
          setEditingCat(null)
          setCatMessage({ error: false, text: template(t('kbCatUpdated'), { name: outcome.category?.name || check.name }) })
          await kind.reload()
          onKindsChanged?.()
        } catch (error) {
          setCatMessage({ error: true, text: categoryErrorText(t, error) })
        } finally {
          setBusy('')
        }
      }
      const deleteCategory = async (cat) => {
        setBusy('delete-cat')
        setCatMessage(null)
        try {
          const outcome = await post({ action: 'deleteCategory', id: cat.id })
          if (!outcome?.ok) throw Object.assign(new Error(outcome?.error || ''), { reason: outcome?.reason })
          setDeletingCat(null)
          setSelectedCatId(null)
          setCatMessage({ error: false, text: template(t('kbCatDeleted'), { name: cat.name, count: outcome.affected ?? 0 }) })
          await kind.reload()
          onKindsChanged?.()
        } catch (error) {
          setCatMessage({ error: true, text: categoryErrorText(t, error) })
        } finally {
          setBusy('')
        }
      }
      const checkSuggestions = async () => {
        setBusy('suggest')
        setSuggestMessage(null)
        try {
          const outcome = await post({ action: 'suggestCategories', lang: pageLanguage(pageCtx) })
          if (!outcome?.ok) {
            if (outcome?.reason === 'no-chat-llm') {
              setSuggestMessage({ error: true, text: t('kbSuggestNoLlm') })
              return
            }
            throw new Error(outcome?.error || outcome?.reason || t('kbSuggestFailed'))
          }
          if (outcome.skipped && outcome.reason === 'too-few') {
            setSuggestMessage({ error: false, text: template(t('kbSuggestTooFew'), { pool: outcome.poolSize ?? 0, min: outcome.minPool ?? 5 }) })
          } else if (!Array.isArray(outcome.suggestions) || outcome.suggestions.length === 0) {
            if ((outcome.skippedExisting ?? 0) > 0) {
              setSuggestMessage({ error: false, text: template(t('kbSuggestCoveredByExisting'), { pool: outcome.poolSize ?? 0, skipped: outcome.skippedExisting }) })
            } else {
              setSuggestMessage({ error: false, text: template(t('kbSuggestNoneFound'), { pool: outcome.poolSize ?? 0 }) })
            }
          }
          await kind.reload()
        } catch (error) {
          setSuggestMessage({ error: true, text: `${t('kbSuggestFailed')}: ${error instanceof Error ? error.message : String(error)}` })
        } finally {
          setBusy('')
        }
      }
      const acceptSuggestion = async (sug, overrides = null) => {
        if (overrides) {
          const check = validateCategoryForm(t, overrides)
          if (!check.ok) {
            setSuggestMessage({ error: true, text: check.error })
            return
          }
          overrides = { name: check.name, description: check.description }
        }
        setBusy(`accept-${sug.id}`)
        setSuggestMessage(null)
        try {
          const payload = { action: 'acceptSuggestion', id: sug.id, ...(overrides ?? {}) }
          const outcome = await post(payload)
          if (!outcome?.ok) throw Object.assign(new Error(outcome?.error || ''), { reason: outcome?.reason })
          setRenamingSug(null)
          const label = sug.sameAs ? resolveSuggestionTargetName(t, sug, categories) : (outcome.createdCategory?.name || overrides?.name || sug.name)
          setSuggestMessage({ error: false, text: template(t('kbSuggestAccepted'), { count: outcome.assigned ?? 0, name: label }) })
          await kind.reload()
          onKindsChanged?.()
        } catch (error) {
          const detail = (error?.reason || error?.payload?.reason) ? categoryErrorText(t, error) : `${t('kbSuggestAcceptFailed')}: ${error instanceof Error ? error.message : String(error)}`
          setSuggestMessage({ error: true, text: detail })
        } finally {
          setBusy('')
        }
      }
      const dismissSuggestion = async (sug, permanent) => {
        setBusy(`dismiss-${sug.id}`)
        setSuggestMessage(null)
        try {
          const outcome = await post({ action: 'dismissSuggestion', id: sug.id, permanent: Boolean(permanent) })
          if (!outcome?.ok) throw new Error(outcome?.error || outcome?.reason || t('kbSuggestDismissFailed'))
          if (renamingSug?.id === sug.id) setRenamingSug(null)
          setSuggestMessage({ error: false, text: t(permanent ? 'kbSuggestDismissedPermanent' : 'kbSuggestDismissed') })
          await kind.reload()
        } catch (error) {
          setSuggestMessage({ error: true, text: `${t('kbSuggestDismissFailed')}: ${error instanceof Error ? error.message : String(error)}` })
        } finally {
          setBusy('')
        }
      }
      const unclassified = stats?.unclassified ?? 0
      const recheckable = stats?.recheckable ?? 0
      const canRevertLast = Boolean(last && !last.revertedAt && (last.trigger === 'delete-category' ? !last.undoUnavailable : last.changed > 0))
      const outcomeText = (run) => {
        // Nothing filed: no undo to offer, and the line does not promise one (L5b).
        if (run.stale) return run.changed > 0 ? template(t('kbStale'), { changed: run.changed }) : t('kbStaleNone')
        if (run.state === 'cancelled') return template(t('kbCancelled'), { changed: run.changed })
        if (run.state === 'failed') return template(t('kbFailed'), { error: run.error || '', changed: run.changed })
        return template(t('kbDone'), { changed: run.changed, left: unclassified })
      }
      return h(
        Card,
        {
          id: 'mem0-kind-backfill',
          title: t('kbTitle'),
          meta: data?.supported && stats ? (unclassified > 0 ? template(t('kbCount'), { count: unclassified }) : t('kbAllDone')) : undefined,
          actions: data?.supported
            ? running
              ? h('button', { type: 'button', className: 'mem0-secondary mem0-sm', disabled: busy === 'cancel', onClick: () => void cancel() }, busy === 'cancel' ? t('kbCancelling') : t('kbCancel'))
              : h('button', { type: 'button', className: 'mem0-primary mem0-sm', disabled: busy !== '' || unclassified === 0, onClick: () => void start() }, t('kbStart'))
            : undefined,
        },
        h('p', { className: 'mem0-section-hint' }, t('kbHint')),
        data && data.supported === false ? h('p', { className: 'mem0-hint' }, t('kbUnsupported')) : null,
        data?.supported && categories
          ? h(
              'div',
              { className: 'mem0-kind-section', 'data-testid': 'kind-categories-section' },
              h(
                'div',
                { className: 'mem0-kind-section-head' },
                h('span', { className: 'mem0-kind-subtitle' }, t('kbCategoriesTitle')),
              ),
              h(
                'div',
                { className: 'mem0-kind-core-chips', 'data-testid': 'kind-core-categories' },
                coreCategories.map((cat) =>
                  h(
                    'span',
                    { key: cat.id, className: 'mem0-kind-core-chip', title: cat.description || undefined },
                    h('b', null, kindLabel(t, cat.id)),
                    h('span', null, String(cat.count ?? 0)),
                  ),
                ),
                customCategories.map((cat) => {
                  const isSelected = selectedCat?.id === cat.id
                  return h(
                    'button',
                    {
                      key: cat.id,
                      type: 'button',
                      className: `mem0-kind-custom-chip${isSelected ? ' is-selected' : ''}`,
                      'data-testid': `kind-custom-chip-${cat.id}`,
                      title: cat.description || undefined,
                      'aria-expanded': isSelected,
                      disabled: busy !== '',
                      onClick: () => {
                        setSelectedCatId(isSelected ? null : cat.id)
                        setEditingCat(null)
                        setDeletingCat(null)
                        setAddingCat(false)
                        setCatMessage(null)
                      },
                    },
                    h('b', null, cat.name),
                    h('span', null, String(cat.count ?? 0)),
                  )
                }),
                h(
                  'button',
                  {
                    type: 'button',
                    className: `mem0-kind-add-chip${addingCat ? ' is-open' : ''}`,
                    'data-testid': 'kind-add-cat-btn',
                    'aria-expanded': addingCat,
                    disabled: busy !== '',
                    onClick: () => {
                      setAddingCat((open) => !open)
                      setSelectedCatId(null)
                      setEditingCat(null)
                      setDeletingCat(null)
                      setCatMessage(null)
                    },
                  },
                  t('kbAddCategory'),
                ),
              ),
              categories.overWarnThreshold
                ? h(
                    'div',
                    { className: 'mem0-kind-warn-bar', role: 'status', 'data-testid': 'kind-warn-threshold' },
                    template(t('kbCatWarnThreshold'), { count: customCategories.length, threshold: categories.warnThreshold ?? 12 }),
                  )
                : null,
              addingCat
                ? h(
                    'div',
                    { className: 'mem0-kind-form', 'data-testid': 'kind-add-cat-form' },
                    h(
                      'div',
                      { className: 'mem0-kind-form-grid' },
                      h('input', {
                        className: 'mem0-input',
                        type: 'text',
                        maxLength: 20,
                        'aria-label': t('kbCatName'),
                        'data-testid': 'kind-cat-name-input',
                        placeholder: t('kbCatNamePlaceholder'),
                        value: addDraft.name,
                        onChange: (event) => setAddDraft((cur) => ({ ...cur, name: event.target.value })),
                      }),
                      h('input', {
                        className: 'mem0-input',
                        type: 'text',
                        maxLength: 80,
                        'aria-label': t('kbCatDesc'),
                        'data-testid': 'kind-cat-desc-input',
                        placeholder: t('kbCatDescPlaceholder'),
                        value: addDraft.description,
                        onChange: (event) => setAddDraft((cur) => ({ ...cur, description: event.target.value })),
                      }),
                    ),
                    h(
                      'div',
                      { className: 'mem0-actions' },
                      h('button', { type: 'button', className: 'mem0-primary mem0-sm', 'data-testid': 'kind-cat-save-btn', disabled: busy !== '', onClick: () => void createCategory() }, busy === 'create-cat' ? t('kbCatSaving') : t('kbCatSave')),
                      h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => { setAddingCat(false); setCatMessage(null) } }, t('kbCatCancel')),
                    ),
                  )
                : selectedCat
                  ? editingCat?.id === selectedCat.id
                    ? h(
                        'div',
                        { className: 'mem0-kind-form', 'data-testid': 'kind-edit-cat-form' },
                        h(
                          'div',
                          { className: 'mem0-kind-form-grid' },
                          h('input', {
                            className: 'mem0-input',
                            type: 'text',
                            maxLength: 20,
                            'aria-label': t('kbCatName'),
                            'data-testid': 'kind-edit-name-input',
                            value: editingCat.name,
                            onChange: (event) => setEditingCat((cur) => ({ ...cur, name: event.target.value })),
                          }),
                          h('input', {
                            className: 'mem0-input',
                            type: 'text',
                            maxLength: 80,
                            'aria-label': t('kbCatDesc'),
                            'data-testid': 'kind-edit-desc-input',
                            value: editingCat.description,
                            onChange: (event) => setEditingCat((cur) => ({ ...cur, description: event.target.value })),
                          }),
                        ),
                        h(
                          'div',
                          { className: 'mem0-actions' },
                          h('button', { type: 'button', className: 'mem0-primary mem0-sm', 'data-testid': 'kind-edit-save-btn', disabled: busy !== '', onClick: () => void updateCategory() }, busy === 'update-cat' ? t('kbCatSaving') : t('kbCatSave')),
                          h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => setEditingCat(null) }, t('kbCatCancel')),
                        ),
                      )
                    : deletingCat?.id === selectedCat.id
                      ? h(
                          'div',
                          { className: 'mem0-kind-form', 'data-testid': 'kind-delete-cat-confirm' },
                          h(
                            'p',
                            { className: 'mem0-hint' },
                            (selectedCat.count ?? 0) > 0
                              ? template(t('kbCatDeleteConfirm'), { name: selectedCat.name, count: selectedCat.count ?? 0, manual: selectedCat.manualCount ?? 0 })
                              : template(t('kbCatDeleteConfirmEmpty'), { name: selectedCat.name }),
                          ),
                          h(
                            'div',
                            { className: 'mem0-actions' },
                            h('button', { type: 'button', className: 'mem0-danger-btn mem0-sm', 'data-testid': 'kind-delete-confirm-btn', disabled: busy !== '' || Boolean(running), onClick: () => void deleteCategory(selectedCat) }, busy === 'delete-cat' ? t('kbCatDeleting') : t('kbCatDeleteGo')),
                            h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => setDeletingCat(null) }, t('kbCatCancel')),
                          ),
                        )
                      : h(
                          'div',
                          { className: 'mem0-kind-cat-detail', 'data-testid': 'kind-cat-detail' },
                          h(
                            'div',
                            { className: 'mem0-kind-cat-main' },
                            h(
                              'div',
                              { className: 'mem0-kind-cat-head' },
                              h('span', { className: 'mem0-kind-cat-name' }, selectedCat.name),
                              h('span', { className: 'mem0-tag' }, template(t('kbCatCount'), { count: selectedCat.count ?? 0 })),
                            ),
                            selectedCat.description ? h('span', { className: 'mem0-kind-cat-desc' }, selectedCat.description) : null,
                          ),
                          h(
                            'div',
                            { className: 'mem0-kind-cat-actions' },
                            h('button', { type: 'button', className: 'mem0-secondary mem0-sm', 'data-testid': `kind-cat-rename-${selectedCat.id}`, disabled: busy !== '', onClick: () => { setEditingCat({ id: selectedCat.id, name: selectedCat.name, description: selectedCat.description || '' }); setDeletingCat(null); setAddingCat(false); setCatMessage(null) } }, t('kbCatRename')),
                            h('button', { type: 'button', className: 'mem0-secondary mem0-sm', 'data-testid': `kind-cat-delete-${selectedCat.id}`, disabled: busy !== '' || Boolean(running), onClick: () => { setDeletingCat(selectedCat); setEditingCat(null); setAddingCat(false); setCatMessage(null) } }, t('kbCatDelete')),
                          ),
                        )
                  : null,
              catMessage ? h('p', { className: catMessage.error ? 'mem0-error' : 'mem0-hint', role: 'status', 'data-testid': 'kind-cat-message' }, catMessage.text) : null,
            )
          : null,
        data?.supported && !running
          ? confirmRecheck
            ? h(
                'div',
                { className: 'mem0-wz-result', 'data-testid': 'kind-recheck-confirm' },
                h('p', { className: 'mem0-hint' }, template(t('kbRecheckHint'), { count: recheckable })),
                h(
                  'div',
                  { className: 'mem0-actions' },
                  h('button', { type: 'button', className: 'mem0-primary mem0-sm', disabled: busy !== '' || recheckable === 0, onClick: () => void recheck() }, template(t('kbRecheckGo'), { count: recheckable })),
                  h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => setConfirmRecheck(false) }, t('kbRecheckKeep')),
                ),
              )
            : h(
                'div',
                { className: 'mem0-actions mem0-kind-backfill-bar' },
                h('button', { type: 'button', className: 'mem0-secondary mem0-sm', 'data-testid': 'kind-recheck', disabled: busy !== '' || recheckable === 0, onClick: () => setConfirmRecheck(true) }, t('kbRecheck')),
                unclassified > 0
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'mem0-secondary mem0-sm',
                        'data-testid': 'kind-llm-review',
                        disabled: busy !== '' || data.canLlmReview !== true,
                        title: data.canLlmReview === true && data.llmReviewLabel ? template(t('kbLlmReviewUsing'), { label: data.llmReviewLabel }) : t('kbLlmReviewUnavailable'),
                        onClick: () => void reviewUncertain(),
                      },
                      t('kbLlmReview'),
                    )
                  : null,
              )
          : null,
        data?.supported && !running && unclassified > 0 && data.canLlmReview === true && data.llmReviewLabel
          ? h('p', { className: 'mem0-hint', 'data-testid': 'kind-llm-review-label' }, template(t('kbLlmReviewUsing'), { label: data.llmReviewLabel }))
          : null,
        data?.supported && !running && unclassified > 0 && data.canLlmReview === false
          ? h('p', { className: 'mem0-hint', 'data-testid': 'kind-llm-review-unavailable' }, t('kbLlmReviewUnavailable'))
          : null,
        data?.info ? h('p', { className: 'mem0-hint' }, template(t('kbModel'), { name: kindModelLine(t, data.info).replace(/^[^:：]*[:：]\s*/, '') })) : null,
        // A1: runs (and the patrol's) wait until the type model key is saved again in the type card.
        data?.info?.note === 'key-migration' ? h('p', { className: 'mem0-hint mem0-warn-text', role: 'status', 'data-testid': 'kind-key-migrate' }, t('kbKeyMigrate')) : null,
        running
          ? h(
              'div',
              { className: 'mem0-wz-result', role: 'status', 'aria-live': 'polite' },
              h('div', { className: 'mem0-wz-progress' }, h('i', { style: { width: `${Math.min(100, Math.round((running.processed / Math.max(1, running.total)) * 100))}%` } })),
              h('p', { className: 'mem0-hint' }, template(t('kbProgress'), { done: running.processed, total: running.total, changed: running.changed })),
              running.notice ? h('p', { className: 'mem0-hint mem0-warn-text', 'data-testid': 'kind-notice' }, t('kmMagpieFailed')) : null,
            )
          : null,
        // A run left "running" by a crash (stale: silent for over 10 minutes) is shown with its undo too (L5b).
        !running && last && (last.state !== 'running' || last.stale)
          ? h(
              'div',
              { className: 'mem0-kind-last', 'data-testid': last.stale ? 'kind-stale-run' : undefined },
              h('p', { className: last.state === 'failed' || last.stale ? 'mem0-error' : 'mem0-hint' }, last.state === 'done' ? kindRunLine(t, last) : `${kindRunLine(t, last)} ${outcomeText(last)}`),
              // The run switched model on the way (the decision model failed): said after the run too, not only while it ran.
              last.notice ? h('p', { className: 'mem0-hint mem0-warn-text', 'data-testid': 'kind-last-notice' }, t('kmMagpieFailed')) : null,
              last.backup ? h('p', { className: 'mem0-hint' }, template(t('kbBackup'), { path: String(last.backup).split(/[\\/]/).pop() })) : null,
              canRevertLast
                ? h('div', { className: 'mem0-actions' }, h('button', { type: 'button', className: 'mem0-secondary mem0-sm', 'data-testid': 'kind-revert-btn', disabled: busy !== '', onClick: () => void revert(last.runId) }, busy === 'revert' ? t('kbReverting') : t('kbRevert')))
                : null,
            )
          : null,
        data?.deletionHistory?.length
          ? h('details', { className: 'mem0-kind-section', 'data-testid': 'kind-deletion-history' },
              h('summary', null, t('kbDeletionHistory')),
              data.deletionHistory.map((run) => h('div', { key: run.runId },
                h('span', null, `${run.label} · ${activityTime(run.startedAt)}`),
                h('button', { type: 'button', className: 'mem0-secondary mem0-sm', 'data-testid': 'kind-history-revert-btn', disabled: Boolean(running) || busy !== '', onClick: () => void revert(run.runId) }, t('kbRevert')),
              )),
            )
          : null,
        !running && earlyFailure ? h('p', { className: 'mem0-error', 'data-testid': 'kind-early-failure' }, template(t('kbFailed'), { error: earlyFailure.error || '', changed: 0 })) : null,
        message ? h('p', { className: message.error ? 'mem0-error' : 'mem0-hint', role: 'status', 'data-testid': 'kind-message' }, message.text) : null,
        data?.supported
          ? h(
              'div',
              { className: 'mem0-kind-section', 'data-testid': 'kind-suggestions-section' },
              h(
                'div',
                { className: 'mem0-kind-section-head' },
                h('span', { className: 'mem0-kind-subtitle' }, t('kbSuggestTitle')),
                h(
                  'button',
                  { type: 'button', className: 'mem0-secondary mem0-sm', 'data-testid': 'kind-suggest-btn', disabled: busy !== '' || Boolean(running), onClick: () => void checkSuggestions() },
                  busy === 'suggest' ? t('kbSuggestChecking') : t('kbSuggestCheck'),
                ),
              ),
              suggestions.length > 0
                ? h(
                    'div',
                    { className: 'mem0-kind-suggest-list', 'data-testid': 'kind-suggestions' },
                    suggestions.map((sug) => {
                      const isSameAs = Boolean(sug.sameAs)
                      const targetName = isSameAs ? resolveSuggestionTargetName(t, sug, categories) : ''
                      const samples = Array.isArray(sug.samples) ? sug.samples.slice(0, 3) : []
                      const editingThis = renamingSug?.id === sug.id
                      return h(
                        'div',
                        { key: sug.id, className: 'mem0-kind-suggest-card', 'data-testid': `kind-suggestion-${sug.id}` },
                        isSameAs
                          ? h(
                              'div',
                              { className: 'mem0-kind-cat-head' },
                              h('span', { className: 'mem0-kind-cat-name' }, template(t('kbSuggestSameAs'), { count: sug.eligibleCount ?? 0, target: targetName })),
                            )
                          : h(
                              'div',
                              { className: 'mem0-kind-cat-main' },
                              h(
                                'div',
                                { className: 'mem0-kind-cat-head' },
                                h('span', { className: 'mem0-kind-cat-name' }, sug.name),
                                h('span', { className: 'mem0-tag' }, template(t('kbSuggestCount'), { count: sug.eligibleCount ?? 0 })),
                              ),
                              sug.description ? h('span', { className: 'mem0-kind-cat-desc' }, sug.description) : null,
                            ),
                        samples.length > 0
                          ? h(
                              'ul',
                              { className: 'mem0-kind-suggest-samples' },
                              samples.map((sample, idx) => h('li', { key: `${sug.id}-s${idx}` }, sample)),
                            )
                          : null,
                        editingThis
                          ? h(
                              'div',
                              { className: 'mem0-kind-form', 'data-testid': `kind-suggest-rename-form-${sug.id}` },
                              h(
                                'div',
                                { className: 'mem0-kind-form-grid' },
                                h('input', {
                                  className: 'mem0-input',
                                  type: 'text',
                                  maxLength: 20,
                                  'aria-label': t('kbCatName'),
                                  'data-testid': 'kind-suggest-rename-name',
                                  value: renamingSug.name,
                                  onChange: (event) => setRenamingSug((cur) => ({ ...cur, name: event.target.value })),
                                }),
                                h('input', {
                                  className: 'mem0-input',
                                  type: 'text',
                                  maxLength: 80,
                                  'aria-label': t('kbCatDesc'),
                                  'data-testid': 'kind-suggest-rename-desc',
                                  value: renamingSug.description,
                                  onChange: (event) => setRenamingSug((cur) => ({ ...cur, description: event.target.value })),
                                }),
                              ),
                              h(
                                'div',
                                { className: 'mem0-actions' },
                                h('button', { type: 'button', className: 'mem0-primary mem0-sm', 'data-testid': 'kind-suggest-rename-save', disabled: busy !== '' || Boolean(running), onClick: () => void acceptSuggestion(sug, { name: renamingSug.name, description: renamingSug.description }) }, t('kbSuggestRenameSave')),
                                h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => setRenamingSug(null) }, t('kbCatCancel')),
                              ),
                            )
                          : h(
                              'div',
                              { className: 'mem0-actions' },
                              h(
                                'button',
                                { type: 'button', className: 'mem0-primary mem0-sm', 'data-testid': `kind-suggest-accept-${sug.id}`, disabled: busy !== '' || Boolean(running), onClick: () => void acceptSuggestion(sug) },
                                t(isSameAs ? 'kbSuggestAcceptSameAs' : 'kbSuggestAccept'),
                              ),
                              !isSameAs
                                ? h(
                                    'button',
                                    { type: 'button', className: 'mem0-secondary mem0-sm', 'data-testid': `kind-suggest-rename-${sug.id}`, disabled: busy !== '' || Boolean(running), onClick: () => setRenamingSug({ id: sug.id, name: sug.name || '', description: sug.description || '' }) },
                                    t('kbSuggestRename'),
                                  )
                                : null,
                              h(
                                'button',
                                { type: 'button', className: 'mem0-secondary mem0-sm', 'data-testid': `kind-suggest-dismiss-${sug.id}`, disabled: busy !== '', onClick: () => void dismissSuggestion(sug, false) },
                                t('kbSuggestDismiss'),
                              ),
                              h(
                                'button',
                                { type: 'button', className: 'mem0-secondary mem0-sm', 'data-testid': `kind-suggest-dismiss-perm-${sug.id}`, disabled: busy !== '', onClick: () => void dismissSuggestion(sug, true) },
                                t('kbSuggestDismissPermanent'),
                              ),
                            ),
                      )
                    }),
                  )
                : null,
              suggestMessage ? h('p', { className: suggestMessage.error ? 'mem0-error' : 'mem0-hint', role: 'status', 'data-testid': 'kind-suggest-message' }, suggestMessage.text) : null,
            )
          : null,
        kind.phase === 'error' ? h('p', { className: 'mem0-error', 'data-testid': 'kind-load-error' }, kind.message) : null,
      )
    }

    /** The maintenance tab: memory check, its settings, local setup and migration, diagnostics. */
    /**
     * What checks merged or deleted in the last 30 days, with a Restore
     * button each. Loads only when the user asks (the list holds memory text).
     */
    function RecycleBinCard({ t, count }) {
      const [entries, setEntries] = useState(null)
      const [busy, setBusy] = useState('')
      const [message, setMessage] = useState(null)
      const load = useCallback(async () => {
        try {
          const response = await fetchJson(HYGIENE_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'recycle-bin' }) })
          setEntries(Array.isArray(response?.entries) ? response.entries : [])
        } catch (error) {
          setMessage({ error: true, text: `${t('recycleFailed')}: ${error instanceof Error ? error.message : String(error)}` })
        }
      }, [t])
      const restore = async (binId) => {
        setBusy(binId)
        setMessage(null)
        try {
          const response = await fetchJson(HYGIENE_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'restore', binId }),
            retry: false,
          })
          if (Array.isArray(response?.entries)) setEntries(response.entries)
          if (!response?.ok) throw new Error(response?.error || t('recycleFailed'))
          setMessage({ error: false, text: response.restored?.queued ? t('recycleQueued') : t('recycleRestored') })
        } catch (error) {
          setMessage({ error: true, text: `${t('recycleFailed')}: ${error instanceof Error ? error.message : String(error)}` })
        } finally {
          setBusy('')
        }
      }
      const total = entries !== null ? entries.length : Number(count ?? 0)
      const reasonLabel = (reason) => t(reason === 'merged' ? 'recycleReasonMerged' : reason === 'duplicate' ? 'recycleReasonDuplicate' : 'recycleReasonModel')
      return h(
        FoldCard,
        { id: 'mem0-recycle', title: t('recycleTitle'), meta: total > 0 ? template(t('recycleCount'), { count: total }) : t('recycleEmpty') },
        h('p', { className: 'mem0-section-hint' }, t('recycleHint')),
        entries === null
          ? total > 0
            ? h('div', { className: 'mem0-actions' }, h('button', { type: 'button', className: 'mem0-sm', onClick: load }, t('recycleLoad')))
            : null
          : entries.length === 0
            ? h('p', { className: 'mem0-hint' }, t('recycleEmpty'))
            : h(
                'ul',
                { className: 'mem0-recycle-list' },
                entries.map((entry) =>
                  h(
                    'li',
                    { key: entry.binId, className: 'mem0-recycle-item' },
                    h('span', { className: 'mem0-recycle-text', title: entry.preview }, entry.preview),
                    h('span', { className: 'mem0-hint' }, `${reasonLabel(entry.reason)} · ${activityTime(entry.deletedAt)}`),
                    h(
                      'button',
                      { type: 'button', className: 'mem0-sm', disabled: Boolean(busy), onClick: () => restore(entry.binId) },
                      busy === entry.binId ? t('recycleRestoring') : t('recycleRestore'),
                    ),
                  ),
                ),
              ),
        message ? h('p', { className: message.error ? 'mem0-error' : 'mem0-hint' }, message.text) : null,
      )
    }

    /** How many memories the Qdrant import brought in (status `store.migration`), or null. Pure. */
    function qdrantImported(data) {
      const value = data?.store?.migration?.imported ?? (Array.isArray(data?.upgradeNotices) ? data.upgradeNotices.find((notice) => notice?.code === 'qdrantMigrated')?.imported : undefined)
      return Number.isInteger(value) ? value : null
    }

    /**
     * 5c: the Qdrant import after it was done once, folded away in the local
     * card. Opening it asks whether Qdrant still runs (it is never hidden;
     * "Qdrant not running" when it does not answer).
     */
    function QdrantImportFold({ t, imported, onImport, check }) {
      const [running, setRunning] = useState(undefined)
      const asked = useRef({ at: 0, busy: false })
      const onToggle = (event) => {
        if (!event?.currentTarget?.open || !check) return
        // Each opening asks again (Qdrant may have been started or stopped since), at most every 5 s.
        const now = Date.now()
        if (asked.current.busy || now - asked.current.at < 5000) return
        asked.current = { at: now, busy: true }
        void Promise.resolve(check()).then((value) => setRunning(value), () => setRunning(undefined)).finally(() => {
          asked.current.busy = false
        })
      }
      const title = template(t('qdrantFoldTitle'), { count: imported ?? '?' })
      return h('details', { className: 'mem0-qdrant-fold', onToggle },
        h('summary', null, running === false ? `${title} · ${t('qdrantNotRunning')}` : title),
        h('div', { className: 'mem0-qdrant-body' },
          h('p', { className: 'mem0-hint' }, t('qdrantAgainHint')),
          h('div', null, h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: onImport }, t('qdrantAgain'))),
        ),
      )
    }

    function MaintenanceTab({ t, draft, setField, data, hygiene, reportTexts, local, onShowSessions, onKindsChanged, kindDoneRef }) {
      const maintenance = data?.maintenance ?? null
      const fields = (group) => settingControls({ t, names: visibleFields(SETTINGS_LAYOUT[group], draft.backend), draft, setField })
      const migration = migrationState(data)
      const path = data?.store?.path || (data?.backend === 'oss' ? data?.collection : '') || draft.storePath || '~/.dsh/mem0/memory.sqlite'
      const showLocal = draft.backend === 'oss' || draft.backend === 'auto' || data?.backend === 'oss'
      const settingsMeta = [draft.hygieneEnabled ? t('hygieneEnabled') : null, draft.modelHygiene ? t('modelHygiene') : null].filter(Boolean).join(' · ')
      return h(
        React.Fragment,
        null,
        h(
          Card,
          {
            title: t('hygieneTitle'),
            actions: h(
              'button',
              {
                type: 'button',
                className: 'mem0-primary mem0-sm',
                onClick: hygiene.run,
                // Also while a scheduled pass runs: a manual preview would not
                // get its own plan (the plugin answers busy).
                disabled: hygiene.state === 'running' || hygiene.state === 'previewing' || !data || maintenance?.running === true,
              },
              hygiene.state === 'running' ? t('hygieneRunning') : hygiene.state === 'previewing' ? t('hygienePreviewing') : t('hygieneRun'),
            ),
          },
          h('p', { className: 'mem0-activity-meta' }, maintenanceMetaFor(t, maintenance).join(' · ')),
          h('p', { className: 'mem0-section-hint' }, t('maintenanceHint')),
          h(HygieneReport, { t, report: maintenance?.lastReport ?? null, texts: reportTexts, onShowSessions }),
          maintenance?.lastError ? h('p', { className: 'mem0-error' }, `${t('hygieneFailed')}: ${maintenance.lastError}`) : null,
          hygiene.message
            ? h(
                'p',
                { className: hygiene.state === 'error' ? 'mem0-error' : 'mem0-hint' },
                hygiene.state === 'error' ? `${t('hygieneFailed')}: ${hygiene.message}` : hygiene.state === 'cancelled' ? hygiene.message : `${t('hygieneOk')}: ${hygiene.message}`,
              )
            : null,
        ),
        showLocal ? h(KindBackfillCard, { t, refreshKey: data?.maintenance?.lastRunAt ?? null, onKindsChanged, doneRef: kindDoneRef }) : null,
        maintenance ? h(RecycleBinCard, { t, count: maintenance.recycleBin }) : null,
        h(
          FoldCard,
          { title: t('hygieneSettingsTitle'), meta: settingsMeta },
          h('div', { className: 'mem0-toggles' }, fields('hygieneToggles')),
          h('div', { className: 'mem0-grid' }, fields('hygieneFields')),
        ),
        showLocal
          ? h(
              Card,
              { id: 'mem0-local', title: t('localTitle'), hint: t('localHint') },
              h(StatusGrid, {
                items: [
                  { key: 'embedder', label: t('localEmbedder'), value: data?.embedder ? (data.embedder.ok ? data.embedder.model || 'OK' : data.embedder.error ?? '—') : '—' },
                  { key: 'llm', label: t('localLlm'), value: data?.llm ? (data.llm.followsDsh ? t('statusLlmDshLabel') : data.llm.configured ? data.llm.model ?? 'OK' : t('statusLlmMissing')) : '—' },
                  { key: 'migration', label: t('localMigration'), value: t(migration === 'pending' ? 'migrationPending' : migration === 'done' ? 'migrationDone' : 'migrationNone') },
                  { key: 'file', label: t('localStoreFile'), value: path, title: path },
                ],
              }),
              migration === 'done' ? h('p', { className: 'mem0-hint' }, t('upgradeQdrantMigrated')) : null,
              h(
                'div',
                { className: 'mem0-actions' },
                local.wizardOpen ? null : h('button', { type: 'button', className: 'mem0-primary mem0-sm', onClick: local.openWizard }, t('wzOpen')),
                local.openReembed && local.pendingModel
                  ? h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: local.goWizardMigrate }, t('reembedGoWizard'))
                  : local.openReembed
                    ? h(
                        'button',
                        { type: 'button', className: isEmbedderMismatch(data) ? 'mem0-primary mem0-sm' : 'mem0-secondary mem0-sm', onClick: local.openReembed },
                        isEmbedderMismatch(data) ? t('reembedOneClick') : t('reembedRecompute'),
                      )
                    : null,
                h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: () => local.copyPath(path) }, local.copied ? t('pathCopied') : t('copyPath')),
              ),
              local.openReembed && local.pendingModel ? h('p', { className: 'mem0-hint' }, t('reembedGoWizardHint')) : null,
              migration === 'done' && local.importAgain ? h(QdrantImportFold, { t, imported: qdrantImported(data), onImport: local.importAgain, check: local.qdrantAlive }) : null,
            )
          : null,
        local.wizard,
      )
    }

    /**
     * The profile patch holds more than one dsh-mem0 entry
     * (lib/patch-backup.js readDuplicateEntries): how many, which one is in
     * use and which one to edit. '' when there is one entry. Pure, for tests.
     */
    function duplicateEntriesText(t, found) {
      const lines = Array.isArray(found?.lines) ? found.lines : []
      if (lines.length < 2) return ''
      const name = (n) => (Number.isInteger(lines[n - 1])
        ? template(t('duplicateEntriesItem'), { n, line: lines[n - 1] })
        : template(t('duplicateEntriesItemNoLine'), { n }))
      const text = [template(t('duplicateEntriesLead'), { count: lines.length, list: lines.map((_, index) => name(index + 1)).join(t('duplicateEntriesListSeparator')) })]
      text.push(found.config
        ? template(t('duplicateEntriesConfig'), { entry: name(found.config) })
        : template(t('duplicateEntriesNoConfig'), { entry: name(lines.length) }))
      if (found.disabled && found.disabled !== (found.config ?? lines.length)) text.push(template(t('duplicateEntriesSwitch'), { entry: name(found.disabled) }))
      return text.join(t('duplicateEntriesSentenceSeparator'))
    }

    function DuplicateEntriesNote({ t, found }) {
      const text = duplicateEntriesText(t, found)
      return text ? h('p', { className: 'mem0-hint mem0-warn-text', role: 'note', 'data-testid': 'duplicate-entries' }, text) : null
    }

    /**
     * The Diagnostics tab: one card with the connection details, the local
     * store and the failure list (hints, recovered marks, "Ask DSH to
     * diagnose"), with "AI troubleshoot" on top. `diagnostics` is diagnosticsMeta's view `{ issue, text }`:
     * the card's top-right status comes only from there, so a new state
     * (e.g. failures the user acknowledged that did not recover) is one
     * change in diagnosticsMeta.
     */
    function DiagnosticsTab({ t, data, status, diagnostics, diagnose, onOpenReembed, onDeleteFailure, onClearFailures }) {
      if (data?.unconfigured) {
        // The page's one setup card sits above the tabs; nothing failed here.
        return h(
          Card,
          { id: 'mem0-diagnostics', title: t('diagTitle'), meta: diagnostics?.text ?? t('diagMetaUnconfigured'), hint: t('diagHint') },
          h('p', { className: 'mem0-hint' }, t(data.failures?.length ? 'diagUnconfiguredLeadFailures' : 'diagUnconfiguredLead')),
          h(DuplicateEntriesNote, { t, found: data.duplicateEntries }),
          // Failures from before (an earlier version or setup) are still listed.
          data.failures?.length
            ? h(FailureList, { t, failures: data.failures, diagnose, onDelete: onDeleteFailure, onClear: onClearFailures })
            : [
                h('div', { key: 'head', className: 'mem0-activity-head', style: { marginTop: '12px' } }, h('span', { className: 'mem0-activity-title' }, t('failuresTitle'))),
                h('div', { key: 'empty', className: 'mem0-diag-empty' }, t('diagUnconfiguredNoFailures')),
              ],
        )
      }
      const mismatch = isEmbedderMismatch(data)
      return h(
        Card,
        { id: 'mem0-diagnostics', title: t('diagTitle'), meta: diagnostics?.text ?? (diagnostics?.issue ? t('diagMetaIssue') : t('diagMetaOk')), metaWarn: Boolean(diagnostics?.issue), hint: t('diagHint') },
        h(DiagnoseEntry, { t, diagnose }),
        h(StatusGrid, { items: statusItemsFor(t, data) }),
        status?.phase === 'error' || data?.ok === false ? h('p', { className: 'mem0-error' }, data?.error ?? status?.message) : null,
        mismatch && onOpenReembed
          ? h('div', { className: 'mem0-actions' }, h('button', { type: 'button', className: 'mem0-primary mem0-sm', onClick: onOpenReembed }, t('reembedOneClick')))
          : null,
        h(DuplicateEntriesNote, { t, found: data?.duplicateEntries }),
        data?.store ? h(StoreStatus, { t, store: data.store }) : null,
        h(FailureList, { t, failures: data?.failures, diagnose, onDelete: onDeleteFailure, onClear: onClearFailures }),
      )
    }

    function SaveBar({ t, dirty, saveState, saveMessage, onSave, onDiscard, writable }) {
      if (!dirty && saveState !== 'saved' && saveState !== 'error') return null
      return h(
        'div',
        { className: 'mem0-savebar', role: 'status' },
        h('span', { className: `mem0-dot${dirty ? ' warn' : saveState === 'error' ? ' error' : ' ok'}` }),
        h('span', { className: saveState === 'error' ? 'mem0-error mem0-savebar-text' : 'mem0-savebar-text' }, saveState === 'error' ? saveMessage || t('saveFailed') : dirty ? t('unsaved') : saveMessage || t('saved')),
        dirty ? h('button', { type: 'button', className: 'mem0-secondary mem0-sm', onClick: onDiscard }, t('discard')) : null,
        dirty
          ? h('button', { type: 'button', className: 'mem0-primary mem0-sm', onClick: onSave, disabled: !writable || saveState === 'saving' }, saveState === 'saving' ? t('saving') : t('save'))
          : null,
      )
    }

    /**
     * Stateful async controller for memory library reloads, single-delete locking,
     * and restore actions. Separates GET ordering (`memoryRequest`) from user view
     * changes (`viewVersion`) so concurrent restores can both refresh cleanly.
     */
    function createLibraryOps({
      t,
      fetchJson,
      getLang = () => 'en',
      memoryRequest = { current: 0 },
      viewVersion = { current: 0 },
      busyMemoriesRef = { current: {} },
      singleDeleteBusyRef = { current: false },
      getLibraryState,
      getDrawerId = () => null,
      setMemoryState,
      setLibraryFacets,
      setLibraryPage,
      setLibraryFilter,
      setLibraryProject,
      setLibrarySessions,
      setLibraryOrder,
      setMemoryBusy = () => {},
      setSingleDeleteBusy = () => {},
      setDeleteState = () => {},
      setDeleteDialog = () => {},
      setLibraryNotice = () => {},
      loadTree = async () => null,
      refreshStatus = async () => null,
      openDrawer = async () => {},
      closeDrawer = () => {},
    }) {
      const bumpView = () => {
        viewVersion.current += 1
        return viewVersion.current
      }

      const libraryKey = (filter, project, tree, sessions) => {
        const cur = getLibraryState()
        const resolvedTree = tree !== undefined ? tree : cur.tree
        const resolvedFilter = filter !== undefined ? filter : cur.filter
        const resolvedProject = project !== undefined ? project : cur.project
        const resolvedSessions = sessions !== undefined ? sessions : cur.sessions
        return libraryPartitionKey(resolvedTree?.partitioned ? resolvedFilter : 'all', resolvedProject, resolvedSessions)
      }

      const libraryRequest = (overrides = {}) => {
        const cur = getLibraryState()
        return {
          query: cur.query,
          key: libraryPartitionKey(cur.tree?.partitioned ? cur.filter : 'all', cur.project, cur.sessions),
          page: cur.page,
          order: cur.order,
          facets: cur.facets,
          size: cur.selecting ? BATCH_PAGE_SIZE : LIBRARY_PAGE_SIZE,
          ...overrides,
        }
      }

      const loadMemories = async ({ query = '', key = '', page = 1, order = 'newest', locate = '', facets = {}, size = LIBRARY_PAGE_SIZE } = {}) => {
        const request = ++memoryRequest.current
        setMemoryState((current) => ({ phase: 'loading', data: current?.data ?? null, message: '' }))
        try {
          const data = (await fetchJson(libraryUrl({ query, key, page, order, lang: getLang(), locate, facets, size }))) ?? { ok: false, error: 'empty answer', memories: [] }
          if (request !== memoryRequest.current) return null
          if (Array.isArray(data?.kindCategories) && isCustomKindId(facets?.kind) && !data.kindCategories.some((cat) => cat?.id === facets.kind)) {
            const nextFacets = { ...facets, kind: '' }
            setLibraryFacets((current) => (current?.kind === facets.kind ? { ...current, kind: '' } : current))
            if (page !== 1) setLibraryPage(1)
            return loadMemories({ query, key, page: 1, order, locate, facets: nextFacets, size })
          }
          setMemoryState({ phase: 'ready', data, message: '' })
          return data
        } catch (error) {
          if (request !== memoryRequest.current) return null
          setMemoryState({ phase: 'error', data: null, message: error.message })
          return null
        }
      }

      // Always reload against the latest active view; guard only page step-back against mid-flight view changes.
      const reloadLibrary = async () => {
        const startedReloadView = viewVersion.current
        const reqState = getLibraryState()
        const reqPage = reqState.page
        const data = await loadMemories(libraryRequest())
        if (viewVersion.current !== startedReloadView) return data
        if (data?.ok !== false && Array.isArray(data?.memories) && data.memories.length === 0 && reqPage > 1) {
          if (getLibraryState().page === reqPage) {
            setLibraryPage(reqPage - 1)
            return loadMemories(libraryRequest({ page: reqPage - 1 }))
          }
        }
        return data
      }

      const reloadWith = (overrides) => {
        bumpView()
        setLibraryPage(1)
        return loadMemories(libraryRequest({ page: 1, ...overrides }))
      }

      const pickNav = (filter, project, sessions) => {
        setLibraryFilter?.(filter)
        setLibraryProject?.(project)
        setLibrarySessions?.(sessions)
        return reloadWith({ key: libraryKey(filter, project, getLibraryState().tree, sessions) })
      }

      const toggleFacet = (id) => {
        const cur = getLibraryState().facets ?? {}
        const facets = { ...cur, [id]: !cur[id] }
        setLibraryFacets?.(facets)
        return reloadWith({ facets })
      }

      const setKind = (kind) => {
        const facets = { ...(getLibraryState().facets ?? {}), kind }
        setLibraryFacets?.(facets)
        return reloadWith({ facets })
      }

      const setSource = (source) => {
        const facets = { ...(getLibraryState().facets ?? {}), source }
        setLibraryFacets?.(facets)
        return reloadWith({ facets })
      }

      const setOrder = (order) => {
        setLibraryOrder?.(order)
        return reloadWith({ order })
      }

      const setPage = (page) => {
        bumpView()
        setLibraryPage(page)
        return loadMemories(libraryRequest({ page }))
      }

      const deleteMemory = async (id) => {
        if (!id || singleDeleteBusyRef.current || busyMemoriesRef.current[id]) return null
        singleDeleteBusyRef.current = true
        setSingleDeleteBusy(true)
        setMemoryBusy(id, 'deleting')
        setDeleteState({ id, outcome: 'reading', message: '' })
        setLibraryNotice(null)
        try {
          const result = await deleteMemoryFlow({
            t,
            id,
            request: fetchJson,
            // The in-page dialog answers; Escape, the backdrop and Cancel say no.
            confirm: (_text, memory) => new Promise((resolve) => setDeleteDialog({ memory, resolve })),
            reload: async () => {
              await reloadLibrary()
              void loadTree()
              void refreshStatus({ translate: false })
            },
          })
          setDeleteState({ id: null, outcome: result.outcome, message: result.message })
          if (result.outcome === 'deleted' && getDrawerId() === id) closeDrawer()
          if (result.message) setLibraryNotice({ error: result.outcome === 'error', text: result.message })
          return result
        } finally {
          singleDeleteBusyRef.current = false
          setSingleDeleteBusy(false)
          setMemoryBusy(id, null)
        }
      }

      const restoreSuperseded = async (id) => {
        if (!id || busyMemoriesRef.current[id]) return null
        setMemoryBusy(id, 'restoring')
        try {
          const outcome = await fetchJson(MEMORIES_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'restore-superseded', id }),
          })
          if (!outcome?.ok) throw new Error(outcome?.error || t('memoryRestoreNormalError'))
          setLibraryNotice({ error: false, text: t('memoryRestoredNormal') })
          await reloadLibrary()
          if (getDrawerId() === id) void openDrawer(id)
          void refreshStatus({ translate: false })
          return outcome
        } catch (error) {
          setLibraryNotice({ error: true, text: `${t('memoryRestoreNormalError')}: ${changeReason(t, error)}` })
          return null
        } finally {
          setMemoryBusy(id, null)
        }
      }

      const reloadAfterSave = async () => {
        setLibraryPage(1)
        const tree = await loadTree()
        return loadMemories(libraryRequest({ key: libraryKey(undefined, undefined, tree), page: 1 }))
      }

      return {
        bumpView,
        libraryKey,
        libraryRequest,
        loadMemories,
        reloadLibrary,
        reloadAfterSave,
        reloadWith,
        pickNav,
        toggleFacet,
        setKind,
        setSource,
        setOrder,
        setPage,
        deleteMemory,
        restoreSuperseded,
      }
    }

    function ConfigPage({ t, ctx }) {
      const form = ctx.configForms.get(ENTRY_ID)
      const mirror = ctx.configForms.describe()
      const [snapshot, setSnapshot] = useState(() => form.getSnapshot())
      const [draft, setDraft] = useState(null)
      const [initial, setInitial] = useState(null)
      const [loaded, setLoaded] = useState(false)
      const [apiKey, setApiKey] = useState('')
      const [apiKeySet, setApiKeySet] = useState(false)
      const [status, setStatus] = useState({ phase: 'loading', data: null, message: '' })
      // Failure list and "AI troubleshoot": hint jumps, the diagnosis dialog (onBannerAction is defined below).
      const diagnose = useDiagnose(ctx, t, (action) => onBannerAction(action))
      // Self-hosted server "Let DSH set it up" dialog (shares AssistDialog / useAssist).
      const serverAssist = useAssist(ctx, t, ASSIST_SELF_HOSTED_SERVER)
      // The setup card while not configured: its two "Let DSH …" kinds, the
      // quiet probe it shares with the composer, and what the composer asked.
      const installAssist = useAssist(ctx, t, ASSIST_LOCAL_EMBEDDER)
      const existingAssist = useAssist(ctx, t, ASSIST_SWITCH_EMBEDDER)
      const [probe, setProbe] = useState(() => localProbe.current())
      useEffect(() => localProbe.subscribe(setProbe), [])
      const [intent, setIntent] = useState(() => pageIntents.take())
      useEffect(() => pageIntents.subscribe(() => setIntent(pageIntents.take())), [])
      const [saveState, setSaveState] = useState('idle')
      const [saveMessage, setSaveMessage] = useState('')
      const [testState, setTestState] = useState('idle')
      const [reembedDialog, setReembedDialog] = useState({ open: false, phase: 'loading', preflight: null, jobId: null, progress: null, cancellable: true, cancelling: false, result: null, error: '' })
      const reembedRunRef = useRef(0)
      // Self-hosted server wizard UI state (path, probe result, local scan, checklist, recheck).
      const [serverPath, setServerPath] = useState(null)
      const [serverAuthManual, setServerAuthManual] = useState(false)
      const [serverProbeResult, setServerProbeResult] = useState(null)
      const [serverFind, setServerFind] = useState({ phase: 'idle', candidates: [], message: '' })
      const [serverChecklist, setServerChecklist] = useState({
        docker: { checking: false, result: null },
        envDone: false,
        server: { checking: false, result: null },
      })
      const [serverCopiedKey, setServerCopiedKey] = useState('')
      const [serverRecheckNotice, setServerRecheckNotice] = useState('')
      const [serverPendingNotice, setServerPendingNotice] = useState('')
      const appliedPendingRef = useRef(null)
      const serverPathTouchedRef = useRef(false)
      const [hygieneState, setHygieneState] = useState('idle')
      const [hygieneMessage, setHygieneMessage] = useState('')
      // The open tab. Drafts live here, so switching tabs keeps them.
      const [tab, setTab] = useState('memories')
      // Memory library: search, filter (all / global / project), order, page.
      const [memoryQuery, setMemoryQuery] = useState('')
      const [libraryFilter, setLibraryFilter] = useState('all')
      const [libraryProject, setLibraryProject] = useState('')
      const [libraryOrder, setLibraryOrder] = useState('newest')
      // Under a project (or Global): its session memories only.
      const [librarySessions, setLibrarySessions] = useState(false)
      // Filter buttons, the type, and "session not found": { pinned, high, never, kind, source, missing }.
      const [libraryFacets, setLibraryFacets] = useState({})
      const [missingDismissed, setMissingDismissed] = useState(false)
      // Selection mode: on / off, the chosen rows by id, and the open confirmation.
      const [selecting, setSelecting] = useState(false)
      const [selected, setSelected] = useState({})
      const [batchDialog, setBatchDialog] = useState(null)
      const [mergeDialog, setMergeDialog] = useState(null)
      // The open details drawer: { id, phase, data, message }.
      const [drawer, setDrawer] = useState(null)
      // The drawer as last drawn, for callbacks that finish later (is the same memory still open?).
      const drawerNow = useRef(null)
      drawerNow.current = drawer
      const [libraryPage, setLibraryPage] = useState(1)
      const [flashMemory, setFlashMemory] = useState(null)
      const [libraryNotice, setLibraryNotice] = useState(null)
      const [memoryTree, setMemoryTree] = useState(null)
      // Current text of the memories the last hygiene report names, by id.
      const [reportTexts, setReportTexts] = useState(null)
      const [memoryState, setMemoryState] = useState({ phase: 'idle', data: null, message: '' })
      const [deleteState, setDeleteState] = useState({ id: null, outcome: 'idle', message: '' })
      const [singleDeleteBusy, setSingleDeleteBusy] = useState(false)
      const singleDeleteBusyRef = useRef(false)
      const [busyMemories, setBusyMemories] = useState({})
      const busyMemoriesRef = useRef({})
      const setMemoryBusy = (id, action) => {
        if (!id) return
        const next = { ...busyMemoriesRef.current }
        if (action) next[id] = action
        else delete next[id]
        busyMemoriesRef.current = next
        setBusyMemories(next)
      }
      const libraryNow = useRef(null)
      libraryNow.current = {
        query: memoryQuery,
        filter: libraryFilter,
        project: libraryProject,
        sessions: librarySessions,
        page: libraryPage,
        order: libraryOrder,
        facets: libraryFacets,
        selecting,
        tree: memoryTree,
      }
      // The in-page delete confirmation: { memory, resolve }.
      const [deleteDialog, setDeleteDialog] = useState(null)
      const [profileDraft, setProfileDraft] = useState(null)
      const [profileEditing, setProfileEditing] = useState(false)
      const [profileState, setProfileState] = useState('idle')
      const [profileMessage, setProfileMessage] = useState('')
      // Local setup wizard, and the prompt shown when switching to the local
      // backend while it is not set up yet.
      const [wizardOpen, setWizardOpen] = useState(false)
      // An unsaved new embedding model in the wizard (4d), and a request for
      // the wizard to go to a step (from the Maintenance tab).
      const [wizardPending, setWizardPending] = useState(null)
      const [wizardJump, setWizardJump] = useState(null)
      const [switchPrompt, setSwitchPrompt] = useState(null)
      const [pathCopied, setPathCopied] = useState(false)
      // Where to scroll after the next render (banner buttons, jumps).
      const [scrollTarget, setScrollTarget] = useState(null)

      useEffect(() => {
        const unsubscribe = form.subscribe(() => setSnapshot(form.getSnapshot()))
        return unsubscribe
      }, [form])

      useEffect(() => {
        if (snapshot.status === 'ready' && !loaded) {
          const next = normalise(snapshot.value)
          setDraft(next)
          setInitial(next)
          setLoaded(true)
        }
      }, [snapshot, loaded])

      // Follow external settings updates (composer chip or `mem0_apply_setup`)
      // when this page has no unsaved edits of its own.
      useEffect(() => {
        if (!loaded || snapshot.status !== 'ready' || !initial || !draft) return
        const next = normalise(snapshot.value)
        if (same(next, initial)) return
        if (same(draft, initial) && apiKey.trim().length === 0) {
          setInitial(next)
          setDraft(next)
          return
        }
        // With unsaved edits: take over the switches changed elsewhere that this page has not touched.
        const moved = {}
        for (const key of ['projectPartitions', 'progressiveTools']) {
          if (next[key] !== initial[key] && draft[key] === initial[key]) moved[key] = next[key]
        }
        if (Object.keys(moved).length === 0) return
        setInitial((current) => ({ ...current, ...moved }))
        setDraft((current) => ({ ...current, ...moved }))
      }, [snapshot, loaded])

      useEffect(() => {
        const readSecrets = () => {
          const ns = mirror.getSnapshot().view?.namespaces?.find((item) => item.ns === ENTRY_ID)
          const secret = (ns?.secrets ?? []).find(
            (item) => item.path.length === 1 && item.path[0] === 'apiKey',
          )
          setApiKeySet(Boolean(secret?.set))
        }
        readSecrets()
        return mirror.subscribe(readSecrets)
      }, [mirror])

      const refreshStatus = useCallback(async ({ translate = true } = {}) => {
        setStatus((current) => ({ ...current, phase: current.data ? current.phase : 'loading' }))
        try {
          const data = await fetchJson(
            `${STATUS_PATH}?lang=${pageLanguage(ctx)}&translate=${translate ? '1' : '0'}`,
          )
          const pendingAssist = assistRechecks.pending(ASSIST_LOCAL_EMBEDDER)
          if (pendingAssist && isAppliedSince(data?.appliedSetup, pendingAssist.since, 'embedder')) {
            assistRechecks.clear(ASSIST_LOCAL_EMBEDDER)
          }
          const pendingServerAssist = assistRechecks.pending(ASSIST_SELF_HOSTED_SERVER)
          if (pendingServerAssist && isAppliedSince(data?.appliedSetup, pendingServerAssist.since, 'server')) {
            assistRechecks.clear(ASSIST_SELF_HOSTED_SERVER)
          }
          setStatus({ phase: 'ready', data, message: '' })
          return data
        } catch (error) {
          // Keep usable status data when a background translation refresh fails.
          setStatus((current) =>
            current.data ? current : { phase: 'error', data: null, message: error.message },
          )
          return null
        }
      }, [])

      useEffect(() => {
        // Render the page from the fast, untranslated status first. Profile
        // translation can take several model calls; it must not hold the page.
        void refreshStatus({ translate: false }).then(() => {
          void refreshStatus({ translate: true })
        })
      }, [refreshStatus])

      useEffect(() => {
        if (status.phase === 'ready' && !profileEditing) {
          setProfileDraft(status.data?.profileText ?? '')
        }
      }, [status, profileEditing])

      const loadTree = useCallback(async () => {
        try {
          const tree = await fetchJson(`${MEMORIES_PATH}?tree=1`)
          setMemoryTree(tree)
          return tree
        } catch {
          setMemoryTree(null)
          return null
        }
      }, [])

      // Only the latest request's answer is shown (quick typing and clicks).
      // The backend pages (PR3): one request is one page of 20; `locate`
      // asks for the page holding that memory.
      const memoryRequest = useRef(0)
      const viewVersion = useRef(0)

      // The details drawer: one read-only detail request per open.
      const drawerRequest = useRef(0)
      const openDrawer = async (id) => {
        const request = ++drawerRequest.current
        setDrawer((current) => ({ id, phase: 'loading', data: current?.id === id ? current.data : null, message: '' }))
        try {
          const data = await fetchJson(`${MEMORIES_PATH}?detail=${encodeURIComponent(id)}&lang=${encodeURIComponent(pageLanguage(ctx))}`)
          if (request !== drawerRequest.current) return
          setDrawer({ id, phase: 'ready', data, message: '' })
        } catch (error) {
          if (request !== drawerRequest.current) return
          setDrawer({ id, phase: 'error', data: null, message: error.message })
        }
      }
      const closeDrawer = () => {
        drawerRequest.current += 1
        setDrawer(null)
      }

      // The newest finished classification run seen on the maintenance tab: outlives the tab being closed (M10).
      const kindDoneRef = useRef(null)
      const currentLibraryState = () =>
        libraryNow.current ?? {
          query: memoryQuery,
          filter: libraryFilter,
          project: libraryProject,
          sessions: librarySessions,
          page: libraryPage,
          order: libraryOrder,
          facets: libraryFacets,
          selecting,
          tree: memoryTree,
        }

      const libraryOps = createLibraryOps({
        t,
        fetchJson,
        getLang: () => pageLanguage(ctx),
        memoryRequest,
        viewVersion,
        busyMemoriesRef,
        singleDeleteBusyRef,
        getLibraryState: currentLibraryState,
        getDrawerId: () => drawerNow.current?.id ?? null,
        setMemoryState,
        setLibraryFacets,
        setLibraryPage,
        setLibraryFilter,
        setLibraryProject,
        setLibrarySessions,
        setLibraryOrder,
        setMemoryBusy,
        setSingleDeleteBusy,
        setDeleteState,
        setDeleteDialog,
        setLibraryNotice,
        loadTree,
        refreshStatus,
        openDrawer,
        closeDrawer,
      })
      const {
        libraryKey,
        libraryRequest,
        loadMemories,
        reloadLibrary,
        reloadWith,
        deleteMemory,
        restoreSuperseded,
      } = libraryOps

      // First load: the tree (for counts and filters) and the first page.
      useEffect(() => {
        void loadTree()
        void loadMemories({})
      }, [loadTree])

      // Search as the user types (Enter searches at once).
      const searchTimer = useRef(null)
      useEffect(() => () => clearTimeout(searchTimer.current), [])
      const setQuery = (value) => {
        libraryOps.bumpView()
        setMemoryQuery(value)
        setLibraryPage(1)
        clearTimeout(searchTimer.current)
        searchTimer.current = setTimeout(() => void loadMemories(libraryRequest({ query: value, page: 1 })), 300)
      }

      // Scroll to a jump target or a section after the render that shows it.
      useEffect(() => {
        if (!scrollTarget || typeof document === 'undefined') return undefined
        const node = document.getElementById(scrollTarget)
        if (node) node.scrollIntoView({ block: scrollTarget.startsWith('mem0-m-') ? 'center' : 'start', behavior: 'smooth' })
        setScrollTarget(null)
        return undefined
      }, [scrollTarget, tab, libraryPage, memoryState])

      useEffect(() => {
        if (!flashMemory) return undefined
        const timer = setTimeout(() => setFlashMemory(null), 1800)
        return () => clearTimeout(timer)
      }, [flashMemory])

      // A memory from the activity card: show it in the library. Not on the
      // shown page → the page holding it among all memories (by id on the
      // Platform, which cannot say which page it is on).
      const jumpToMemory = async (id) => {
        setTab('memories')
        setLibraryNotice(null)
        const shown = libraryView(memoryState.data).items.some((memory) => memory?.id === id)
        if (!shown) {
          clearTimeout(searchTimer.current)
          libraryOps.bumpView()
          setMemoryQuery('')
          setLibraryFilter('all')
          setLibraryProject('')
          setLibrarySessions(false)
          setLibraryFacets({})
          const data = await loadMemories({ order: libraryOrder, locate: id })
          if (!data?.located) {
            setLibraryPage(1)
            // Leave the library as a plain list, not an empty id lookup.
            if (data?.mode === 'id') void loadMemories({ order: libraryOrder })
            const notice = jumpNoticeKey(data)
            if (notice) setLibraryNotice({ error: true, text: t(notice) })
            setScrollTarget('mem0-library')
            return
          }
          setLibraryPage(Math.floor((Number(data.offset) || 0) / LIBRARY_PAGE_SIZE) + 1)
          if (data.mode === 'id') setMemoryQuery(id)
        }
        setFlashMemory(id)
        setScrollTarget(`mem0-m-${id}`)
      }

      const answerDelete = (yes) => {
        deleteDialog?.resolve(yes)
        setDeleteDialog(null)
        if (yes) setDeleteState((current) => ({ ...current, outcome: 'deleting' }))
      }

      // Pin or unpin (local backend): pinned memories are never deleted or merged by hygiene.
      const pinMemory = async (id, pinned) => {
        try {
          const outcome = await fetchJson(MEMORIES_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id, pinned }),
          })
          if (!outcome?.ok) throw new Error(outcome?.error || t('memoryPinError'))
          await reloadLibrary()
          void openDrawer(id)
        } catch (error) {
          setLibraryNotice({ error: true, text: `${t('memoryPinError')}: ${changeReason(t, error)}` })
        }
      }

      // Set a memory's type by hand (flagged manual; only the type changes).
      // The list is read again; the details reopen only when this memory's drawer is still the one open.
      const setMemoryKind = async (id, value) => {
        const opened = drawerRequest.current
        setDrawer((current) => (current?.id === id ? { ...current, kindSaving: true } : current))
        try {
          const outcome = await fetchJson(KIND_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'set', id, kind: value === 'unclassified' ? null : value }),
          })
          if (!outcome?.ok) throw new Error(outcome?.error || t('kindEditFailed'))
          await reloadLibrary()
          if (drawerRequest.current === opened && drawerNow.current?.id === id) void openDrawer(id)
          setLibraryNotice({ error: false, text: t('kindEditSaved') })
        } catch (error) {
          setDrawer((current) => (current?.id === id && current.kindSaving ? { ...current, kindSaving: false } : current))
          setLibraryNotice({ error: true, text: `${t('kindEditFailed')}: ${error.message}` })
        }
      }

      // Move a project memory to global (text unchanged; no other edit).
      const makeGlobal = async (id) => {
        try {
          const outcome = await fetchJson(MEMORIES_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id, scope: 'global' }),
          })
          if (!outcome?.ok) throw Object.assign(new Error(outcome?.error || t('memoryMakeGlobalError')), { reason: outcome?.reason })
          await Promise.all([reloadLibrary(), loadTree()])
          void openDrawer(id)
        } catch (error) {
          setLibraryNotice({ error: true, text: `${t('memoryMakeGlobalError')}: ${makeGlobalReason(t, error)}` })
        }
      }

      // A memory whose session can't be found goes back to the project it was written in.
      const makeProject = async (id) => {
        try {
          const outcome = await fetchJson(MEMORIES_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id, scope: 'project' }),
          })
          if (!outcome?.ok) throw Object.assign(new Error(outcome?.error || t('memoryMakeProjectError')), { reason: outcome?.reason })
          await Promise.all([reloadLibrary(), loadTree()])
          void openDrawer(id)
        } catch (error) {
          setLibraryNotice({ error: true, text: `${t('memoryMakeProjectError')}: ${changeReason(t, error)}` })
        }
      }

      const toggleRows = (rows) => {
        setLibraryNotice(null)
        setSelected((current) => {
          const next = { ...current }
          const all = rows.every((memory) => next[memory.id])
          for (const memory of rows) {
            if (all) delete next[memory.id]
            else if (Object.keys(next).length < BATCH_PAGE_SIZE) next[memory.id] = pickedRow(memory)
            else setLibraryNotice({ error: true, text: t('selectCap') })
          }
          return next
        })
      }
      const toggleRow = (memory) => toggleRows([memory])
      const setSelectMode = (on, { facets = libraryFacets, key } = {}) => {
        libraryOps.bumpView()
        setSelecting(on)
        setSelected({})
        setLibraryNotice(null)
        closeDrawer()
        setLibraryPage(1)
        void loadMemories(libraryRequest({ page: 1, size: on ? BATCH_PAGE_SIZE : LIBRARY_PAGE_SIZE, facets, ...(key !== undefined ? { key } : {}) }))
      }
      const showSessionState = (state, { select = true } = {}) => {
        const facets = { ...libraryFacets, missing: state === 'missing', archived: state === 'archived' }
        setLibraryFilter('all')
        setLibraryProject('')
        setLibrarySessions(false)
        setLibraryFacets(facets)
        if (select && !selecting) setSelectMode(true, { facets, key: '' })
        else reloadWith({ key: '', facets })
      }
      const askBatch = (kind) => {
        const rows = Object.values(selected)
        if (rows.length === 0) return
        const own = [...new Set(rows.map((row) => row.projectId).filter(Boolean))]
        // Project memories go to another project: nothing is picked for them.
        const fromProjects = rows.every((row) => row.scope === 'project')
        setBatchDialog({ kind, rows, projectId: kind === 'project' && own.length === 1 && !fromProjects ? own[0] : '' })
      }
      const runBatch = async () => {
        const dialog = batchDialog
        if (!dialog) return
        setBatchDialog(null)
        const ids = dialog.rows.map((row) => row.id)
        const body = dialog.kind === 'delete'
          ? { action: 'delete-many', ids }
          : { action: 'move-many', ids, scope: dialog.kind === 'global' ? 'global' : 'project', ...(dialog.kind === 'project' && dialog.projectId ? { projectId: dialog.projectId } : {}) }
        try {
          const out = await fetchJson(MEMORIES_PATH, { method: 'POST', retry: false, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
          if (!out?.ok) throw new Error(out?.error || t('batchError'))
          setSelected({})
          setLibraryNotice(batchNotice(t, dialog.kind, out))
          await Promise.all([reloadLibrary(), loadTree()])
          void refreshStatus({ translate: false })
        } catch (error) {
          setLibraryNotice({ error: true, text: `${t('batchError')}: ${error.message}` })
        }
      }

      // Move-project confirmation reload bumps view version so older mutations cannot overwrite it.
      const runMerge = async () => {
        const dialog = mergeDialog
        if (!dialog?.into) return
        setMergeDialog({ ...dialog, pending: true })
        try {
          const out = await fetchJson(MEMORIES_PATH, { method: 'POST', retry: false, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'merge-project', from: dialog.from, into: dialog.into }) })
          if (!out?.ok) throw new Error(out?.error || t('mergeProjectError'))
          setMergeDialog(null)
          const tree = await loadTree()
          const target = findProject(tree, out.into) ?? findProject(memoryTree, out.into)
          libraryOps.bumpView()
          setLibraryFilter('project')
          setLibraryProject(target?.id ?? out.into)
          setLibrarySessions(false)
          setLibraryPage(1)
          void loadMemories(libraryRequest({ page: 1, key: libraryKey('project', target?.id ?? out.into, tree, false) }))
          setLibraryNotice({ error: false, text: template(t('mergeProjectDone'), { name: target ? projectName(t, target) : shortId(out.into), done: out.moved?.length ?? 0, skipped: out.skipped?.length ?? 0 }) })
          void refreshStatus({ translate: false })
        } catch (error) {
          setMergeDialog(null)
          setLibraryNotice({ error: true, text: `${t('mergeProjectError')}: ${error.message}` })
        }
      }

      const libraryActions = {
        setQuery,
        askMerge: (from) => setMergeDialog({ from, into: '' }),
        searchNow: () => {
          clearTimeout(searchTimer.current)
          libraryOps.bumpView()
          setLibraryPage(1)
          void loadMemories(libraryRequest({ page: 1 }))
        },
        // A navigation row: all / global / projects / one project, or the
        // session memories one level below a project or Global.
        pickNav: (filter, project, sessions) => void libraryOps.pickNav(filter, project, sessions),
        toggleFacet: (id) => void libraryOps.toggleFacet(id),
        setKind: (kind) => void libraryOps.setKind(kind),
        setSource: (source) => void libraryOps.setSource(source),
        // "N memories' sessions can't be found" / "belong to archived sessions":
        // show exactly those, in selection mode (the way to act on them).
        showMissing: () => showSessionState('missing'),
        showArchived: () => showSessionState('archived'),
        setSessionFilter: (value) => {
          if (value === 'missing' || value === 'archived') showSessionState(value, { select: selecting })
          else {
            const facets = { ...libraryFacets, missing: false, archived: false }
            setLibraryFacets(facets)
            reloadWith({ facets })
          }
        },
        setSelecting: (on) => setSelectMode(on),
        toggleRow: (memory) => toggleRow(memory),
        toggleGroup: (rows) => toggleRows(rows),
        togglePage: (rows) => toggleRows(rows),
        askBatch: (kind) => askBatch(kind),
        dismissMissing: () => setMissingDismissed(true),
        setOrder: (order) => void libraryOps.setOrder(order),
        setPage: (page) => {
          void libraryOps.setPage(page)
          setScrollTarget('mem0-library')
        },
        openDrawer: (id) => void openDrawer(id),
        closeDrawer,
        pin: (id, pinned) => void pinMemory(id, pinned),
        setMemoryKind: (id, value) => void setMemoryKind(id, value),
        makeGlobal: (id) => void makeGlobal(id),
        makeProject: (id) => void makeProject(id),
        restoreSuperseded: (id) => void restoreSuperseded(id),
        remove: (id) => void deleteMemory(id),
      }

      const dirty = useMemo(
        () => loaded && draft !== null && (!same(draft, initial) || apiKey.trim().length > 0),
        [draft, initial, apiKey, loaded],
      )

      const setField = (key, value) => {
        setDraft((current) => (current ? { ...current, [key]: value } : current))
        setSaveState('idle')
        setSaveMessage('')
      }

      // A composer "Let DSH set it up" waits for the probe; moving on voids it.
      const assistTicket = useRef(null)
      if (!assistTicket.current) assistTicket.current = createIntentTicket()
      useEffect(() => () => assistTicket.current.cancel(), [tab])

      // Opens the one setup wizard, on the maintenance tab.
      const openWizard = () => {
        assistTicket.current.cancel()
        setSwitchPrompt(null)
        setWizardOpen(true)
        setTab('maintenance')
        setScrollTarget('mem0-wizard')
      }

      // Not configured: probe quietly on each visit, so the card shows the
      // right button (the probe's own cache keeps this to one request a minute).
      const unconfigured = status.data?.unconfigured ?? null
      const unconfiguredRef = useRef(unconfigured)
      unconfiguredRef.current = unconfigured
      useEffect(() => {
        probeOnEnter(localProbe, unconfigured)
      }, [unconfigured])
      // Setup finished (or a local store appeared): load the library again.
      const libraryGate = status.data ? (status.data.unconfigured ?? 'configured') : null
      const libraryGateRef = useRef(null)
      useEffect(() => {
        if (!libraryGate) return
        const action = libraryLoadAction(libraryGateRef.current, libraryGate)
        libraryGateRef.current = libraryGate
        if (action === 'reload') {
          void loadTree()
          // Keep the search and filters the user set while not configured; start on page 1.
          setLibraryPage(1)
          void loadMemories(libraryReloadRequest(libraryRequest))
        }
      }, [libraryGate])
      // The card's "Let DSH …": install when nothing runs, else use what runs.
      const openGuideAssist = (view) => (view?.primary?.kind === ASSIST_SWITCH_EMBEDDER ? existingAssist : installAssist).open(view?.before ?? [])
      // What the composer's panel asked, once the status is known.
      useEffect(() => {
        if (!intent || !status.data) return
        setIntent(null)
        if (intent === 'wizard') {
          openWizard()
        } else if (intent === 'diagnostics') {
          setTab('diagnostics')
          setScrollTarget('mem0-diagnostics')
        } else if (intent === 'assist' && status.data.unconfigured) {
          const data = status.data
          const ticket = assistTicket.current.issue()
          void localProbe.run().then((answer) => {
            // The user may have opened the wizard, changed tab, left, or finished setup meanwhile.
            if (!assistIntentStillWanted(assistTicket.current, ticket, unconfiguredRef.current)) return
            const view = guideCardView(t, { probe: answer, data })
            if (view.primary.kind) void openGuideAssist(view)
          })
        }
      }, [intent, status.data])

      const pollReembedJob = async (jobId, runToken) => {
        setReembedDialog((current) => ({ ...current, open: true, phase: 'running', jobId, cancellable: true, cancelling: false, error: '' }))
        for (;;) {
          if (reembedRunRef.current !== runToken) return
          let res
          try {
            res = await fetchJson(`${SETUP_PATH}?job=${encodeURIComponent(jobId)}`)
          } catch (error) {
            if (reembedRunRef.current !== runToken) return
            setReembedDialog((current) => ({ ...current, phase: 'error', error: error.message }))
            return
          }
          if (reembedRunRef.current !== runToken) return
          const job = res?.job
          if (!job) {
            setReembedDialog((current) => ({ ...current, phase: 'error', error: res?.error ?? t('wzErr_EMBEDDER_FAILED') }))
            return
          }
          if (job.state === 'running') {
            setReembedDialog((current) => ({ ...current, phase: 'running', jobId: job.id, progress: job.progress, cancellable: job.cancellable !== false }))
            await delay(400)
            continue
          }
          if (job.state === 'done') {
            // A pending embedder's job is the wizard's save: its result tells how many vectors it recomputed.
            const doneResult = (current) => (current.pending
              ? { updated: job.result?.reembedded ?? 0, model: current.preflight?.to?.model ?? '', dims: current.preflight?.to?.dims ?? '?', backupPath: job.result?.backupPath }
              : job.result)
            if (job.result?.ok === false) {
              setReembedDialog((current) => ({ ...current, phase: 'error', error: wizardError(t, job.result) || job.result.error || '', cancellable: false, cancelling: false }))
              return
            }
            setReembedDialog((current) => ({ ...current, phase: 'done', result: doneResult(current), cancellable: false, cancelling: false }))
            if (job.result?.restarting) await delay(800)
            void refreshStatus({ translate: false })
            return
          }
          if (job.state === 'cancelled') {
            setReembedDialog((current) => ({ ...current, phase: 'cancelled', cancellable: false, cancelling: false }))
            return
          }
          const errText = job.error?.code && t(`wzErr_${job.error.code}`) !== `wzErr_${job.error.code}`
            ? t(`wzErr_${job.error.code}`)
            : job.error?.message || t('wzErr_EMBEDDER_FAILED')
          setReembedDialog((current) => ({ ...current, phase: 'error', error: errText, cancellable: false, cancelling: false }))
          return
        }
      }

      // `pending`: the embedder an AI session tested and kept (nothing saved
      // yet); its confirmation recomputes the vectors and writes the settings.
      const openReembed = async ({ pending = false } = {}) => {
        const runToken = reembedRunRef.current + 1
        reembedRunRef.current = runToken
        // P4: the kept embedder this dialog is about, so Cancel or Close clears that one even when the preflight failed.
        const pendingId = pending ? status.data?.pendingEmbedderSetup?.id ?? null : null
        setReembedDialog({ open: true, pending, pendingId, phase: 'loading', preflight: null, jobId: null, progress: null, cancellable: true, cancelling: false, result: null, error: '' })
        try {
          const res = await fetchJson(SETUP_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: pending ? 'pendingEmbedderPreflight' : 'reembedPreflight' }),
          })
          if (reembedRunRef.current !== runToken) return
          if (!res?.ok) {
            setReembedDialog((current) => ({ ...current, phase: 'error', error: wizardError(t, res) || res?.error || '' }))
            return
          }
          if (res.runningJob?.id && res.runningJob.kind === 'reembed') {
            setReembedDialog((current) => ({ ...current, preflight: res }))
            void pollReembedJob(res.runningJob.id, runToken)
            return
          }
          setReembedDialog((current) => ({ ...current, phase: 'confirm', preflight: res }))
        } catch (error) {
          if (reembedRunRef.current !== runToken) return
          setReembedDialog((current) => ({ ...current, phase: 'error', error: error.message }))
        }
      }

      const startReembed = async () => {
        const runToken = reembedRunRef.current
        setReembedDialog((current) => ({ ...current, phase: 'running', progress: { phase: 'reembed', done: 0, total: current.preflight?.memoryCount ?? 0 }, cancellable: true, cancelling: false, error: '' }))
        try {
          const res = await fetchJson(SETUP_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            // P4: the confirmation names the kept embedder its preflight showed.
            body: JSON.stringify(reembedDialog.pending ? { action: 'confirmPendingEmbedder', pendingId: reembedDialog.preflight?.pendingId ?? null } : { action: 'reembed' }),
          })
          if (reembedRunRef.current !== runToken) return
          if (reembedDialog.pending && res?.ok && !res.job?.id) {
            // Nothing left to recompute (the store changed meanwhile): saved at once.
            setReembedDialog((current) => ({ ...current, phase: 'done', result: { updated: 0, model: current.preflight?.to?.model ?? '', dims: current.preflight?.to?.dims ?? '?' }, cancellable: false, cancelling: false }))
            void refreshStatus({ translate: false })
            return
          }
          if (!res?.ok || !res.job?.id) {
            setReembedDialog((current) => ({ ...current, phase: 'error', error: wizardError(t, res) || res?.error || '' }))
            return
          }
          await pollReembedJob(res.job.id, runToken)
        } catch (error) {
          if (reembedRunRef.current !== runToken) return
          setReembedDialog((current) => ({ ...current, phase: 'error', error: error.message }))
        }
      }

      const cancelReembed = async () => {
        const jobId = reembedDialog.jobId
        if (!jobId) return
        setReembedDialog((current) => ({ ...current, cancelling: true }))
        try {
          await fetchJson(SETUP_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'cancelJob', job: jobId }),
          })
        } catch {
          // poll loop will report the job's final state
        }
      }

      const closeReembed = () => {
        const shouldRefresh = reembedDialog.phase === 'done'
        // Cancel, Close or done: the kept embedder is used up (nothing was changed unless the save finished).
        if (reembedDialog.pending) {
          const id = reembedDialog.preflight?.pendingId ?? reembedDialog.pendingId
          if (id) void fetchJson(SETUP_PATH, { method: 'POST', retry: false, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'clearPendingEmbedder', ...(id ? { id } : {}) }) }).catch(() => {})
        }
        reembedRunRef.current += 1
        setReembedDialog({ open: false, phase: 'loading', preflight: null, jobId: null, progress: null, cancellable: true, cancelling: false, result: null, error: '' })
        if (shouldRefresh) void refreshStatus({ translate: false })
      }
      // Back from "Let DSH switch the embedding model" with a tested embedder
      // waiting (30 minutes): the confirmation dialog opens by itself, once
      // per kept embedder. Cancel or Close drops it; expired ones never show.
      // A cloud-embedder draft (`wizard`) opens the wizard instead, which
      // loads and tests it, then saves and migrates (never mixed vectors).
      const pendingEmbedderSeenRef = useRef(null)
      useEffect(() => {
        const pending = status.data?.pendingEmbedderSetup
        if (!loaded || !pending?.at || pending.wizard || pendingEmbedderSeenRef.current === pending.at) return
        pendingEmbedderSeenRef.current = pending.at
        void openReembed({ pending: true })
      }, [loaded, status.data?.pendingEmbedderSetup?.at])
      // The cloud-embedder draft is kept apart (P4): it opens the wizard.
      const pendingDraftSeenRef = useRef(null)
      useEffect(() => {
        const draftPending = status.data?.pendingEmbedderDraft
        if (!loaded || !draftPending?.at || pendingDraftSeenRef.current === draftPending.at) return
        pendingDraftSeenRef.current = draftPending.at
        openWizard()
      }, [loaded, status.data?.pendingEmbedderDraft?.at])

      // Back from a "Let DSH install it" session: the page mounts again
      // with the wizard closed, so open it (it detects again by itself).
      useEffect(() => {
        if (assistRechecks.pending(ASSIST_LOCAL_EMBEDDER)) openWizard()
      }, [])

      // Default server sub-view when loaded: already configured → 'connect', else 'choose' (S1).
      useEffect(() => {
        if (!loaded || !draft || serverPathTouchedRef.current) return
        const nextPath = defaultServerPath(draft, status.data, status.data?.pendingServerSetup)
        setServerPath((current) => (current === nextPath ? current : nextPath))
      }, [loaded, draft?.baseUrl, status.data?.backend, status.data?.pendingServerSetup?.at])

      // When `mem0_apply_setup` (kind: 'server') returned `needs-key`, stage
      // the non-secret address and guide the user directly into "Connect to it".
      useEffect(() => {
        const pending = status.data?.pendingServerSetup
        if (!loaded || !pending?.baseUrl) return
        if (appliedPendingRef.current === pending.at) return
        appliedPendingRef.current = pending.at
        assistRechecks.clear(ASSIST_SELF_HOSTED_SERVER)
        serverPathTouchedRef.current = true
        setServerPath('connect')
        setTab('settings')
        setScrollTarget('mem0-storage')
        setServerPendingNotice(template(t('srvPendingKeyNotice'), { url: pending.baseUrl }))
        setDraft((current) => {
          if (!current) return current
          const next = { ...current, backend: 'server', baseUrl: pending.baseUrl }
          if (pending.authType) next.authType = pending.authType
          return next
        })
      }, [loaded, status.data?.pendingServerSetup?.at])

      // Recheck after "Let DSH set it up": on mount, visibilitychange, and focus
      // (throttled to 5 s, 30 min TTL). Suppressed if `mem0_apply_setup` already saved.
      const runServerRecheck = useCallback(async () => {
        const marker = assistRechecks.pending(ASSIST_SELF_HOSTED_SERVER)
        if (!marker) return
        if (!assistRechecks.begin(ASSIST_SELF_HOSTED_SERVER)) return
        let found = false
        try {
          const fresh = await refreshStatus({ translate: false })
          if (isAppliedSince(fresh?.appliedSetup, marker.since, 'server')) {
            found = true
            serverPathTouchedRef.current = true
            setServerPath('connect')
            return
          }
          if (fresh?.pendingServerSetup?.baseUrl) {
            found = true
            return
          }
          const res = await fetchJson(SERVER_PROBE_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'candidates' }),
          })
          const hits = Array.isArray(res?.found) ? res.found : []
          if (hits.length > 0) {
            found = true
            const picked = hits[0].baseUrl
            serverPathTouchedRef.current = true
            setServerPath('connect')
            setTab('settings')
            setDraft((current) => (current ? { ...current, backend: 'server', baseUrl: current.baseUrl?.trim() ? current.baseUrl : picked } : current))
            setServerRecheckNotice(template(t('srvRecheckFound'), { url: picked }))
          }
        } catch {
          // keep recheck armed until next focus or TTL expiry
        } finally {
          assistRechecks.end(ASSIST_SELF_HOSTED_SERVER, found)
        }
      }, [refreshStatus])

      useEffect(() => {
        if (assistRechecks.pending(ASSIST_SELF_HOSTED_SERVER)) {
          setTab('settings')
          void runServerRecheck()
        }
        if (typeof document === 'undefined' || typeof window === 'undefined') return undefined
        const onVisible = () => {
          if (document.visibilityState === 'visible') void runServerRecheck()
        }
        const onFocus = () => void runServerRecheck()
        document.addEventListener('visibilitychange', onVisible)
        window.addEventListener('focus', onFocus)
        return () => {
          document.removeEventListener('visibilitychange', onVisible)
          window.removeEventListener('focus', onFocus)
        }
      }, [runServerRecheck])

      // Self-hosted server helpers: "Find on this computer", checklist checks, copy command.
      const findLocalServers = async () => {
        setServerFind({ phase: 'finding', candidates: [], message: '' })
        try {
          const res = await fetchJson(SERVER_PROBE_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'candidates' }),
          })
          const found = Array.isArray(res?.found) ? res.found : []
          if (found.length === 0) {
            setServerFind({ phase: 'done', candidates: [], message: t('srvFindNone') })
          } else if (found.length === 1) {
            setField('baseUrl', found[0].baseUrl)
            setServerProbeResult(null)
            setServerFind({ phase: 'done', candidates: found, message: template(t('srvFindOne'), { url: found[0].baseUrl }) })
          } else {
            setServerFind({ phase: 'done', candidates: found, message: t('srvFindMany') })
          }
        } catch (error) {
          setServerFind({ phase: 'error', candidates: [], message: template(t('srvFindError'), { error: error.message || '?' }) })
        }
      }

      const checkServerStep = async (step) => {
        setServerChecklist((current) => ({ ...current, [step]: { checking: true, result: current[step]?.result ?? null } }))
        try {
          const result = await fetchJson(SERVER_SETUP_CHECK_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ step, ...(step === 'server' ? { baseUrl: 'http://127.0.0.1:8888' } : {}) }),
          })
          setServerChecklist((current) => ({ ...current, [step]: { checking: false, result } }))
        } catch (error) {
          setServerChecklist((current) => ({
            ...current,
            [step]: { checking: false, result: { ok: false, step, error: error.message || '?' } },
          }))
        }
      }

      const copyServerCmd = async (id, text) => {
        try {
          await navigator.clipboard.writeText(text)
          setServerCopiedKey(id)
          setTimeout(() => setServerCopiedKey((current) => (current === id ? '' : current)), 1600)
        } catch {
          setServerCopiedKey('')
        }
      }

      // Switching to the local backend: look first. Set up → switch; missing
      // pieces → say which, and offer the wizard or switching anyway.
      const chooseBackend = async (id) => {
        setSwitchPrompt(null)
        if (id !== 'oss' || draft?.backend === 'oss') return setField('backend', id)
        let state = null
        try {
          state = await fetchJson(SETUP_PATH, { retry: false })
        } catch {
          state = null
        }
        const missing = missingLocalSetup(state)
        if (state && missing.length === 0) return setField('backend', id)
        setSwitchPrompt({ missing: state ? missing : ['embedder', 'llm'] })
      }

      // The wizard saved oss.json: switch the profile to the local backend.
      const enableLocal = async () => {
        if (!draft || !snapshot.writable) return false
        const accepted = await form.mutate([{ op: 'set', path: ['backend'], value: 'oss' }], snapshot.revision)
        if (accepted) {
          const next = { ...draft, backend: 'oss' }
          void copySettings(next, initial, ['backend'])
          setInitial((current) => ({ ...(current ?? next), backend: 'oss' }))
          setDraft(next)
        }
        return accepted
      }

      // After a save DSH accepted: the plugin copies the key settings into
      // oss.json (lib/config-mirror.js). A failure there never fails the
      // save; the plugin logs it.
      const copySettings = async (next, previous, changedKeys) => {
        try {
          await fetchJson(PROFILE_PATCH_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            // The profile's other values too: fields the page does not
            // edit (embedder and LLM, set by the wizard or by hand) are copied.
            body: JSON.stringify(settingsCopyPayload({ ...(snapshot.value ?? {}), ...next }, { ...(snapshot.value ?? {}), ...previous }, changedKeys)),
          })
        } catch {
          // logged by the plugin when it got the request
        }
      }

      // The notice's "restore from the backup": read the backup's dsh-mem0
      // entry from the plugin, write it with DSH's settings API (this form
      // only), then mark the backup handled.
      const restoreFromBackup = async (file) => {
        if (!snapshot.writable) return
        setSaveState('saving')
        setSaveMessage('')
        try {
          const found = await fetchJson(`${PROFILE_PATCH_PATH}?file=${encodeURIComponent(file)}`, { retry: false })
          if (!found?.ok) {
            setSaveState('error')
            setSaveMessage(found?.reason === 'no-entry' ? template(t('restoreNothing'), { file }) : template(t('restoreFailed'), { error: found?.error ?? '' }))
            return
          }
          const base = initial ?? draft ?? {}
          const ops = restoreOps(found.settings, base)
          if (ops.length > 0) {
            const accepted = await form.mutate(ops, snapshot.revision)
            if (!accepted) {
              setSaveState('error')
              setSaveMessage(template(t('restoreFailed'), { error: t('saveFailed') }))
              return
            }
            const next = { ...base, ...found.settings }
            void copySettings(next, base, ops.map((op) => op.path[0]))
            setInitial(next)
            setDraft(next)
          }
          await fetchJson(PROFILE_PATCH_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'handled', file }),
          })
          // Last: switching the plugin off stops what serves this page.
          const switched = await restoreEnablement(ctx, found.disabled)
          const switchText = enablementText(t, switched, found.disabled)
          setSaveState(switched === 'failed' ? 'error' : 'saved')
          setSaveMessage(
            [
              ops.length > 0
                ? `${template(t('restoreDone'), { count: ops.length, file })}${found.hadApiKey ? ` ${t('restoreApiKey')}` : ''}`
                : switched === 'changed' ? '' : template(t('restoreNothing'), { file }),
              switchText,
            ].filter(Boolean).join(' '),
          )
          await delay(450)
          await refreshStatus()
        } catch (error) {
          setSaveState('error')
          setSaveMessage(template(t('restoreFailed'), { error: error.message || '' }))
        }
      }

      const dismissBackup = async (file) => {
        try {
          await fetchJson(PROFILE_PATCH_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'handled', file }),
          })
        } catch {
          // the notice stays; nothing else depends on it
        }
        await refreshStatus()
      }

      const dismissApplied = async (at) => {
        try {
          await fetchJson(SETUP_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'dismissApplied', at }),
          })
        } catch {
          // keep notice on failure
        }
        await refreshStatus({ translate: false })
      }

      // "Got it" on the failure banner: the plugin stores the newest
      // unrecovered failure; only a newer one shows the banner again.
      const acknowledgeFailures = async (at) => {
        try {
          await fetchJson(FAILURES_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'acknowledge', at }),
          })
        } catch {
          // the banner stays; nothing else depends on it
        }
        await refreshStatus()
      }

      const deleteFailure = async (failure) => {
        if (!failure?.at) return
        try {
          await fetchJson(FAILURES_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              action: 'delete',
              at: failure.at,
              kind: failure.kind,
              backend: failure.backend,
              message: failure.message,
            }),
          })
        } catch {
          // refreshStatus will reconcile
        }
        await refreshStatus({ translate: false })
      }

      const clearFailures = async () => {
        try {
          await fetchJson(FAILURES_PATH, {
            method: 'POST',
            retry: false,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'clear' }),
          })
        } catch {
          // refreshStatus will reconcile
        }
        await refreshStatus({ translate: false })
      }

      const applySaved = (next) => {
        setInitial(next)
        setDraft(next)
        setApiKey('')
        setSaveState('saved')
        setSaveMessage('')
        setTimeout(() => setSaveState((current) => (current === 'saved' ? 'idle' : current)), 2600)
      }

      const save = async (draftOverride = null) => {
        const source = draftOverride ?? draft
        if (!source || !snapshot.writable) return false
        const next = numericDraft(source)
        if (!next) {
          setSaveState('error')
          setSaveMessage(t('invalidNumber'))
          return false
        }
        const ops = []
        for (const key of FIELD_ORDER) {
          if (!same(next[key], initial[key])) ops.push({ op: 'set', path: [key], value: next[key] })
        }
        if (apiKey.trim().length > 0) ops.push({ op: 'set', path: ['apiKey'], value: apiKey.trim() })
        if (ops.length === 0) {
          await refreshStatus()
          return true
        }
        setSaveState('saving')
        setSaveMessage('')
        try {
          const accepted = await form.mutate(ops, snapshot.revision)
          if (!accepted) {
            setSaveState('error')
            setSaveMessage(t('saveFailed'))
            return false
          }
          void copySettings(next, initial, ops.map((op) => op.path[0]))
          applySaved(next)
          setServerPendingNotice('')
          await delay(450)
          await refreshStatus()
          // The backend or user may have changed: read the library again using latest view/session filter.
          void libraryOps.reloadAfterSave()
          return true
        } catch (error) {
          setSaveState('error')
          setSaveMessage(error.message || t('saveFailed'))
          return false
        }
      }

      const test = async () => {
        // Self-hosted server: test first (without saving), then backfill detected
        // authType and save only when the probe passes. Never overwrites saved
        // settings on failure. Platform / Auto / OSS keep existing behavior.
        if (draft?.backend === 'server') {
          setTestState('testing')
          setServerProbeResult(null)
          const targetUrl = String(draft.baseUrl ?? '').trim() || 'http://127.0.0.1:8888'
          try {
            const probe = await fetchJson(SERVER_PROBE_PATH, {
              method: 'POST',
              retry: false,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                baseUrl: targetUrl,
                ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
                ...(serverAuthManual ? { authType: draft.authType } : {}),
                apiKeyEnv: draft.apiKeyEnv,
                userId: draft.userId,
              }),
            })
            if (!probe?.ok) {
              setServerProbeResult(probe ?? { ok: false, reason: 'unreachable' })
              setTestState('error')
              return
            }
            const nextDraft = {
              ...draft,
              backend: 'server',
              baseUrl: probe.baseUrl || targetUrl,
              authType: probe.authType || draft.authType,
            }
            setDraft(nextDraft)
            setServerAuthManual(false)
            setServerRecheckNotice('')
            let saved = false
            const needsSave = !same(nextDraft, initial) || apiKey.trim().length > 0
            if (needsSave && snapshot.writable) {
              saved = await save(nextDraft)
            } else {
              setServerPendingNotice('')
              if (status.data?.pendingServerSetup) {
                void fetchJson(SETUP_PATH, {
                  method: 'POST',
                  retry: false,
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ action: 'clearPendingServer' }),
                }).catch(() => {})
              }
              await refreshStatus({ translate: false })
            }
            setServerProbeResult({ ...probe, saved })
            setTestState('ok')
          } catch (error) {
            setServerProbeResult({ ok: false, reason: 'unreachable', detail: error.message || '' })
            setTestState('error')
          }
          return
        }
        if (dirty) {
          const saved = await save()
          if (!saved) return
        }
        setTestState('testing')
        try {
          const data = await fetchJson(TEST_PATH, { method: 'POST' })
          setStatus({ phase: 'ready', data, message: '' })
          setTestState(data?.ok ? 'ok' : 'error')
        } catch (error) {
          setStatus({ phase: 'error', data: null, message: error.message })
          setTestState('error')
        }
      }

      const applyProfileResponse = (response) => {
        setProfileDraft(response.profileText ?? '')
        setStatus((current) =>
          current.data
            ? {
                ...current,
                data: {
                  ...current.data,
                  profileText: response.profileText ?? '',
                  maintenance: response.maintenance ?? current.data.maintenance,
                },
              }
            : current,
        )
        setProfileEditing(false)
        setProfileState('saved')
        setProfileMessage(t('profileSaved'))
      }

      const saveProfile = async () => {
        if (!draft?.profileEnabled) return
        setProfileState('saving')
        setProfileMessage('')
        try {
          const response = await fetchJson(PROFILE_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: profileDraft ?? '' }),
          })
          if (!response?.ok) throw new Error(response?.error || t('saveFailed'))
          applyProfileResponse(response)
        } catch (error) {
          setProfileState('error')
          setProfileMessage(error.message || t('profileTooLong'))
        }
      }

      const resetProfile = async () => {
        if (!draft?.profileEnabled) return
        setProfileState('saving')
        setProfileMessage('')
        try {
          const response = await fetchJson(PROFILE_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ reset: true }),
          })
          if (!response?.ok) throw new Error(response?.error || t('saveFailed'))
          applyProfileResponse(response)
        } catch (error) {
          setProfileState('error')
          setProfileMessage(error.message || t('saveFailed'))
        }
      }

      const cancelProfileEdit = () => {
        setProfileDraft(status.data?.profileText ?? '')
        setProfileEditing(false)
        setProfileState('idle')
        setProfileMessage('')
      }

      const applyHygieneResponse = (response) => {
        if (response?.maintenance) {
          setStatus((current) =>
            current.data ? { ...current, data: { ...current.data, maintenance: response.maintenance } } : current,
          )
        }
        if (!response?.ok) throw Object.assign(new Error(response?.error || ''), { reason: response?.reason })
        return response.report ?? {}
      }

      // Preview first (dryRun), then delete only after the user confirms.
      const runHygiene = async () => {
        setHygieneState('previewing')
        setHygieneMessage('')
        try {
          const preview = applyHygieneResponse(
            await fetchJson(HYGIENE_PATH, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ dryRun: true }),
            }),
          )
          const planned = Number(preview.planned ?? 0)
          if (planned > 0 && !window.confirm(template(t('hygieneConfirm'), { planned, merges: Array.isArray(preview.mergePlan) ? preview.mergePlan.length : 0 }))) {
            setHygieneState('cancelled')
            setHygieneMessage(t('hygieneCancelled'))
            return
          }
          setHygieneState('running')
          // Deletes only the previewed plan, once: never resent on a network
          // error or 5xx, and a resend with the same key replays the result.
          const report = applyHygieneResponse(
            await fetchJson(HYGIENE_PATH, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                dryRun: false,
                planId: preview.planId,
                idempotencyKey: newIdempotencyKey(),
              }),
              retry: false,
            }),
          )
          setHygieneState('ok')
          setHygieneMessage(
            planned > 0 ? formatHygieneReport(t, report) : `${t('hygieneNothingToDelete')} ${formatHygieneReport(t, report)}`,
          )
          await refreshStatus()
          void loadTree()
          void reloadLibrary()
        } catch (error) {
          const view = hygieneErrorView(t, { reason: error.reason, message: error.message })
          setHygieneState(view.state)
          setHygieneMessage(view.text)
        }
      }

      const discard = () => {
        setDraft(initial)
        setApiKey('')
        setSaveState('idle')
        setSaveMessage('')
        setSwitchPrompt(null)
      }

      const copyPath = async (path) => {
        try {
          await navigator.clipboard.writeText(path)
          setPathCopied(true)
          setTimeout(() => setPathCopied(false), 1600)
        } catch {
          setPathCopied(false)
        }
      }

      const reportIdsKey = reportMemoryIds(status.data?.maintenance?.lastReport ?? null).join(',')
      useEffect(() => {
        // Stored reports keep ids only: read the current text by id.
        if (!reportIdsKey) {
          setReportTexts(null)
          return undefined
        }
        let cancelled = false
        fetchJson(`${MEMORIES_PATH}?ids=${encodeURIComponent(reportIdsKey)}`)
          .then((data) => {
            if (!cancelled) setReportTexts(data?.ok ? data.texts ?? {} : null)
          })
          .catch(() => {
            if (!cancelled) setReportTexts(null)
          })
        return () => {
          cancelled = true
        }
      }, [reportIdsKey])
      if (snapshot.status === 'unavailable') {
        return h('div', { className: 'mem0-page' }, h('p', { className: 'mem0-empty' }, t('unavailable')))
      }
      if (snapshot.status === 'loading' || !loaded || !draft) {
        return h('div', { className: 'mem0-page' }, h('p', { className: 'mem0-empty' }, t('checking')))
      }

      const data = status.data
      const keyConfigured = data ? Boolean(data.apiKeyConfigured) : apiKeySet
      const profileText = typeof data?.profileText === 'string' ? data.profileText.trim() : ''
      const memoryCount = data?.backend === 'server' && Number.isInteger(data?.memoryCount)
        ? data.memoryCount
        : Number.isFinite(memoryTree?.total)
          ? memoryTree.total
          : Number.isInteger(data?.memoryCount)
            ? data.memoryCount
            : undefined
      // A server that may hold more than it listed: "20+".
      const countIncomplete = data?.backend === 'server' && Number.isInteger(data?.memoryCount) ? data.countCapped === true : memoryTree?.incomplete === true
      // The header shows what is saved; the switch shows the draft.
      const headerView = headerStatusView(t, { phase: status.phase, data, enabled: initial?.enabled !== false, memoryCount, countIncomplete })
      const banners = bannerItems(t, data, { phase: status.phase, message: status.message, enabled: initial?.enabled !== false })
      // Tab dots: the setup wizard lives on Maintenance, failures on Diagnostics.
      const maintenanceIssue = banners.some((item) => item.action === 'wizard')
      const diagnosticsView = diagnosticsMeta(t, { data, banners, phase: status.phase })
      const diagnosticsIssue = diagnosticsView.issue
      const profile = {
        draft: profileDraft,
        editing: profileEditing,
        state: profileState,
        message: profileMessage,
        setDraft: (value) => {
          setProfileDraft(value)
          setProfileState('editing')
          setProfileMessage('')
        },
        edit: () => {
          setProfileEditing(true)
          setProfileState('editing')
          setProfileMessage('')
        },
        save: saveProfile,
        cancel: cancelProfileEdit,
        reset: resetProfile,
      }
      const guideView = data?.unconfigured && initial?.enabled !== false ? guideCardView(t, { probe, data }) : null
      const guideAssist = guideView?.primary?.kind === ASSIST_SWITCH_EMBEDDER ? existingAssist : installAssist
      const onBannerAction = (action, item) => {
        if (action === 'wizard') return openWizard()
        if (action === 'reembed') return void openReembed()
        if (action === 'restore') return void restoreFromBackup(item?.file ?? '')
        if (action === 'dismiss') return void dismissBackup(item?.file ?? '')
        if (action === 'acknowledge') return void acknowledgeFailures(item?.at ?? '')
        if (action === 'diagnostics') {
          setTab('diagnostics')
          setScrollTarget('mem0-diagnostics')
          return undefined
        }
        setTab('settings')
        setScrollTarget('mem0-storage')
        return undefined
      }
      const wizard = wizardOpen
        ? h(
            'div',
            { id: 'mem0-wizard' },
            h(SetupWizard, {
              t,
              ctx,
              backend: initial?.backend,
              onClose: () => {
                setWizardOpen(false)
                setWizardPending(null)
                setWizardJump(null)
                void refreshStatus({ translate: false })
              },
              onEnable: enableLocal,
              onAppliedChange: () => void refreshStatus({ translate: false }),
              onPendingModel: setWizardPending,
              jump: wizardJump,
              // A jump is done once: a wizard mounted again later does not replay it.
              onJumpDone: () => setWizardJump(null),
              draftAt: status.data?.pendingEmbedderDraft?.at ?? null,
            }),
          )
        : null

      let body
      if (tab === 'settings') {
        body = h(SettingsTab, {
          t,
          draft,
          saved: initial,
          setField,
          backend: {
            choose: (id) => void chooseBackend(id),
            switchPrompt,
            openWizard,
            switchAnyway: () => {
              setSwitchPrompt(null)
              setField('backend', 'oss')
            },
          },
          connection: {
            apiKey,
            setApiKey: (value) => {
              setApiKey(value)
              if (draft.backend === 'server') setServerProbeResult(null)
            },
            keyConfigured,
            test: () => void test(),
            testState,
            testDisabled: saveState === 'saving' || testState === 'testing',
            serverProbeResult,
          },
          server: {
            path: serverPath ?? defaultServerPath(draft, data, data?.pendingServerSetup),
            setPath: (next) => {
              serverPathTouchedRef.current = true
              setServerPath(next)
              setServerProbeResult(null)
            },
            onAuthTypeManual: () => setServerAuthManual(true),
            find: serverFind,
            onFindLocal: () => void findLocalServers(),
            onPickCandidate: (url) => {
              setField('baseUrl', url)
              setServerProbeResult(null)
              setServerFind((current) => ({ ...current, message: template(t('srvFindOne'), { url }) }))
            },
            platform: detectBrowserPlatform(),
            checklist: serverChecklist,
            onCheckStep: (step) => void checkServerStep(step),
            onMarkEnvDone: () => setServerChecklist((current) => ({ ...current, envDone: true })),
            onGoConnect: () => {
              serverPathTouchedRef.current = true
              if (!String(draft.baseUrl ?? '').trim()) setField('baseUrl', 'http://127.0.0.1:8888')
              setServerPath('connect')
            },
            onUseOss: () => void chooseBackend('oss'),
            onCopyCmd: (id, cmd) => void copyServerCmd(id, cmd),
            copiedKey: serverCopiedKey,
            assist: serverAssist,
            pendingNotice: serverPendingNotice,
            recheckNotice: serverRecheckNotice,
          },
          storePlaceholder: storePathPlaceholder(initial, status.data),
          family: status.data?.family ?? null,
        })
      } else if (tab === 'maintenance') {
        body = h(MaintenanceTab, {
          t,
          draft,
          setField,
          data,
          hygiene: { run: () => void runHygiene(), state: hygieneState, message: hygieneMessage },
          reportTexts,
          // The newest finished classification run the page has seen, kept while the tab is closed.
          kindDoneRef,
          // A classification run ended or was undone: the library, its counts, and any open drawer are read again.
          onKindsChanged: () => {
            void reloadLibrary()
            void loadTree()
            if (drawerNow.current?.id) void openDrawer(drawerNow.current.id)
          },
          onShowSessions: (state) => {
            setTab('memories')
            showSessionState(state)
            setScrollTarget('mem0-library')
          },
          local: {
            openWizard,
            openReembed: () => void openReembed(),
            wizardOpen,
            wizard,
            copyPath: (path) => void copyPath(path),
            copied: pathCopied,
            // 4d: the wizard holds an unsaved new model: save and migrate there.
            pendingModel: wizardOpen ? wizardPending : null,
            goWizardMigrate: () => {
              openWizard()
              setWizardJump({ step: 'selftest', n: Date.now() })
            },
            importAgain: () => {
              openWizard()
              setWizardJump({ step: 'migrate', again: true, n: Date.now() })
            },
            qdrantAlive: async () => {
              try {
                const res = await fetchJson(SETUP_PATH, { method: 'POST', retry: false, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'qdrantAlive' }) })
                return res?.ok ? res.running === true : null
              } catch {
                return null
              }
            },
          },
        })
      } else if (tab === 'memories' && memoriesTabView(data) === 'setup') {
        // No backend at all: nothing to read yet, no request error in English.
        body = h(Card, { id: 'mem0-library', title: t('tabMemories') }, h('div', { className: 'mem0-diag-empty' }, t('libraryUnconfigured')))
      } else if (tab === 'diagnostics') {
        body = h(DiagnosticsTab, { t, data, status, diagnostics: diagnosticsView, diagnose, onOpenReembed: () => void openReembed(), onDeleteFailure: (failure) => void deleteFailure(failure), onClearFailures: () => void clearFailures() })
      } else {
        body = h(
          React.Fragment,
          null,
          h(ActivityCard, { t, data, onRefresh: () => void refreshStatus(), refreshing: status.phase === 'loading', onJump: (id) => void jumpToMemory(id) }),
          h(MemoryLibrary, {
            t,
            backend: data?.backend,
            unconfigured: data?.unconfigured ?? null,
            tree: memoryTree,
            library: {
              query: memoryQuery,
              filter: libraryFilter,
              project: libraryProject,
              sessions: librarySessions,
              order: libraryOrder,
              state: memoryState,
              facets: libraryFacets,
              drawer,
              missingDismissed,
              selecting,
              selected,
              flash: flashMemory,
              notice: libraryNotice,
              deleting: deleteState.outcome === 'reading' || deleteState.outcome === 'deleting' ? deleteState.id : null,
              busyMemories,
              deleteBusy: singleDeleteBusy,
            },
            actions: libraryActions,
          }),
          h(SummaryCard, { t, maintenance: data?.maintenance ?? null, enabled: draft.profileEnabled, profileText, profile }),
        )
      }

      return h(
        'div',
        { className: 'mem0-page' },
        h(PageHeader, {
          t,
          view: headerView,
          enabled: draft.enabled,
          onToggleEnabled: (value) => setField('enabled', value),
          onCheck: () => {
            if (data?.unconfigured) void localProbe.run({ force: true })
            void refreshStatus()
          },
          checking: status.phase === 'loading',
        }),
        h(Banners, { t, items: banners, onAction: onBannerAction }),
        // The one setup card, above the tabs (the Diagnostics tab has none of its own).
        guideView
          ? h(GuideCard, { t, view: guideView, assist: guideAssist, onAssist: () => void openGuideAssist(guideView), onWizard: openWizard, onOther: () => onBannerAction('settings') })
          : null,
        data?.appliedSetup && !wizardOpen ? h(AppliedSetupBanner, { t, applied: data.appliedSetup, onDismiss: (at) => void dismissApplied(at) }) : null,
        h(TabBar, { t, tab, onSelect: setTab, memoryCount, countIncomplete, maintenanceIssue, diagnosticsIssue }),
        !snapshot.writable ? h('p', { className: 'mem0-error' }, t('readOnly')) : null,
        h('div', { className: 'mem0-tab-body', role: 'tabpanel' }, body),
        h(SaveBar, { t, dirty, saveState, saveMessage, onSave: () => void save(), onDiscard: discard, writable: snapshot.writable }),
        h(DeleteDialog, { t, dialog: deleteDialog, onCancel: () => answerDelete(false), onConfirm: () => answerDelete(true) }),
        h(BatchDialog, { t, dialog: batchDialog, tree: memoryTree, onCancel: () => setBatchDialog(null), onConfirm: () => void runBatch(), onPickProject: (projectId) => setBatchDialog((current) => (current ? { ...current, projectId } : current)) }),
        h(MergeProjectDialog, { t, dialog: mergeDialog, tree: memoryTree, onCancel: () => setMergeDialog(null), onConfirm: () => void runMerge(), onPick: (into) => setMergeDialog((current) => (current ? { ...current, into } : current)) }),
        h(ReembedDialog, { t, dialog: reembedDialog, onConfirm: () => void startReembed(), onCancelJob: () => void cancelReembed(), onRetry: () => void openReembed({ pending: reembedDialog.pending === true }), onClose: closeReembed }),
        h(DiagnoseDialog, { t, dialog: diagnose.dialog, on: diagnose.on }),
        h(AssistDialog, { t, dialog: serverAssist.dialog, on: serverAssist.on }),
        h(AssistDialog, { t, dialog: installAssist.dialog, on: installAssist.on }),
        h(AssistDialog, { t, dialog: existingAssist.dialog, on: existingAssist.on }),
      )
    }

    function apply(ctx) {
      pageCtx = ctx
      const t = ctx.locale.bind(NS)
      ctx.effect(
        () => ctx.locale.register(NS, { en, zh }),
        'dsh-mem0: settings dictionaries',
      )
      ctx.effect(() => {
        const tagId = 'dsh-mem0/settings.css'
        if (typeof document !== 'undefined' && document.querySelector(`style[data-plugin-css=${JSON.stringify(tagId)}]`) === null) {
          const tag = document.createElement('style')
          tag.dataset.plugin = 'dsh-mem0'
          tag.dataset.pluginCss = tagId
          tag.textContent = CSS
          document.head.appendChild(tag)
        }
        return () => {
          if (typeof document !== 'undefined') {
            document.querySelector(`style[data-plugin-css=${JSON.stringify(tagId)}]`)?.remove()
            // dissolve's ThinkingOrb adds its base stylesheet once per document.
            document.getElementById('dissolve-thinking-orb')?.remove()
          }
        }
      }, 'dsh-mem0: settings styles')
      ctx.slots.inject('plugins.bundle.config', () =>
        ctx.slots.register(
          {
            name: 'plugins.bundle.config',
            key: 'dsh-mem0',
            locale: NS,
          },
          () => h(ConfigPage, { t, ctx }),
        ),
      )
      ctx.slots.inject('conversation.composer.dock', () =>
        ctx.slots.register(
          {
            name: 'conversation.composer.dock',
            id: 'dsh-mem0-status',
            order: -1,
            locale: NS,
          },
          // A session-scoped slot: DSH passes the conversation's sessionId.
          (props) => h(MemoryDockStatus, { ctx, t, sessionId: props?.sessionId }),
        ),
      )
    }

    return { inject: ['slots', 'locale', 'configForms'], apply, __test__: { en, zh, jumpNoticeKey, duplicateEntriesText, pageLanguage, dateLocale, activityTime, dockView, dockChip, dockNotices, dockDisplay, createDockFeed, withoutStaleError, clockTime, DockPanel, ScopeChip, MemoryDockStatus, DOCK_DWELL_MS, DOCK_RECENT_MAX, captureWritten, chipState, activityChipSpec, deleteMemoryFlow, deleteErrorText, createLibraryOps, failureSummary, activityDetails, storeLines, formatDuration, emptyWizardDraft, wizardPayload, outDimsValue, storeCheckText, llmAdvice, llmTestView, recallTimingLine, missingLocalSetup, migrationText, wizardServer, storedKeyApplies, wizardError, failureText, probeLineText, probeAutofill, omlxActionText, SuggestedUrl, ConnectionFields, wizardStepName, reportMemoryIds, reportBody, mergeLine, importanceLine, treeEntries, scopeLabel, projectName, sessionLabel, makeGlobalReason, scopeChipView, scopeMenuItems, ScopeAsk, numericDraft, normalise, FIELD_ORDER, FIELD_SPECS, SETTINGS_LAYOUT, visibleFields, headerStatusView, bannerItems, openFailures, diagnosticsMeta, settingsCopyPayload, restoreOps, COPY_FIELDS, Banners, captureView, lastWriteView, captureMetaLine, recallMetaLine, projectOptions, libraryPartitionKey, libraryUrl, libraryView, memoryScopeTag, profileMetaFor, navRows, isCustomKindId, kindLabel, MemoryRow, MemoryDrawer, LibraryNav, findProject, MergeProjectDialog, batchOptions, pickedRow, batchGroups, batchNotice, BatchDialog, BatchActionBar, BatchGroupHead, migrationState, PageHeader, SettingsTab, familyView, FamilyCard, MaintenanceTab, DiagnosticsTab, TabBar, CapturePanel, RecallPanel, ActivityErrorNote, activityErrorText, ActivityCard, MemoryLibrary, SaveBar, DeleteDialog, ReembedDialog, isEmbedderMismatch, formatEmbedderLabel, reembedRetryText, FailureList, failureMessage, storePathPlaceholder, diagnoseAdvice, diagnoseServices, runDiagnosis, permissionOf, diagnosePayload, FailureAdvice, adviceText, timeoutBudgetAdvice, DIAGNOSE_REPEAT_COUNT, DiagnoseDialog, DiagnoseEntry, diagnoseDialogState, diagnoseRowAction, diagnoseWorkspaceOptions, diagnoseModelOptions, diagnosePermission, DIAGNOSE_WORKSPACE, useDiagnose, restoreEnablement, enablementText, createRecheckStore, assistRechecks, runAssistSession, assistDialogState, AssistDialog, useAssist, InstallHelp, ASSIST_LOCAL_EMBEDDER, ASSIST_SELF_HOSTED_SERVER, ASSIST_SWITCH_EMBEDDER, ASSIST_TEXT, SwitchHelp, preferredEmbeddingModel, showInstallHelp, showSwitchHelp, embedderModelLists, embedderModelOptions, runningServiceIds, usableService, elementShown, isAppliedSince, appliedSetupText, AppliedSetupBanner, hasUnsavedWizardDraft, syncWizardDraftOnApplied, SetupWizard, qdrantImportPending, endpointLine, stripEmbedPath, llmOrStoreChanged, saveMigrateMode, hasUnsavedEmbedder, keyAttentionFor, sameLiteralAddress, presetPatch, wizardSteps, wizardStepLabels, embedResultView, EmbedTestResult, WizardDetails, ASSIST_CLOUD_EMBEDDER, assistTitleKey, assistContextChips, cloudAssistContext, dshDraftToLoad, dshDraftEmbedder, dshDraftLine, ModelChangeLine, qdrantImported, QdrantImportFold, defaultServerPath, serverProbeResultView, serverSetupCommands, serverSetupCheckText, ServerSetupChecklist, ServerConnectionView, HygieneReport, kindSelectValue, kindModelLine, decisionOptionLabel, kindRunLine, kindSelectionKey, kindModelUnsaved, validateCategoryForm, categoryErrorText, revertErrorText, resolveSuggestionTargetName, KindModelCard, KindBackfillCard, RecycleBinCard, guideCardView, GuideCard, createLocalProbe, createPageIntents, notConnectedReason, memoriesTabView, libraryEmptyKey, probeOnEnter, libraryLoadAction, libraryReloadRequest, createIntentTicket, assistIntentStillWanted, hygieneErrorView } }
  },
})
