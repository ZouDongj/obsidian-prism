import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { buildRendererRpcExpression, normalizeRendererQuotaSummary } from '../vendor/pulse-dashboard/sidecars/panel/renderer-rpc-adapter.mjs';
import { quotaMetrics } from '../vendor/pulse-dashboard/sidecars/panel/metrics.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const usageCore = require(path.join(ROOT, 'usage-core.js'));
const inlineMod = require(path.join(ROOT, 'vendor', 'pulse-dashboard', 'inline-fallback.js'));

test('PR #386: renderer quota uses paired core.cloudCodeService with WeakMap cache, strict boolean arg, remote/foreign rejection, and nonTransport fallback', async () => {
  const now = Date.parse('2026-12-09T03:00:00Z');
  const resetTime = { seconds: BigInt(now / 1000 + 6 * 86400), nanos: 0 };
  const calls = [];
  const service = {
    async retrieveUserQuotaSummary(forceRefresh) {
      assert.equal(this, service);
      assert.equal(typeof forceRefresh, 'boolean', 'core.cloudCodeService expects strict boolean forceRefresh');
      calls.push(forceRefresh);
      return {
        response: {
          groups: [
            {
              displayName: 'Gemini Models',
              buckets: [
                { bucketId: 'gemini-5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.74 } },
                { bucketId: 'gemini-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.38 }, resetTime },
              ],
            },
          ],
        },
      };
    },
  };
  let unrelatedReads = 0;
  const unrelatedProvider = {
    memoizedProps: {
      value: {
        core: {
          get cloudCodeService() {
            unrelatedReads += 1;
            return {
              retrieveUserQuotaSummary() {
                assert.fail('An unrelated quota provider must never be called');
              },
            };
          },
        },
      },
    },
  };
  const legacy = { getUserStatus() {}, getCascadeTrajectory() {} };
  let pairedReads = 0;
  const pairedProps = {
    value: {
      core: {
        get cloudCodeService() {
          pairedReads += 1;
          return service;
        },
      },
    },
  };
  const lsProvider = { memoizedProps: { value: legacy } };
  const pairedFiber = { return: lsProvider, memoizedProps: pairedProps };
  lsProvider.child = pairedFiber;
  unrelatedProvider.sibling = lsProvider;
  const root = { '__reactContainer$test': { child: unrelatedProvider } };
  const context = vm.createContext({
    document: { getElementById: () => root },
    WeakMap,
    WeakRef: globalThis.WeakRef,
    Set,
    Map,
    Date,
    Object,
    Array,
    Number,
    String,
    Boolean,
    JSON,
    Promise,
  });
  context.window = context;
  context.globalThis = context;
  const retrieve = (body = {}) => vm.runInContext(buildRendererRpcExpression('RetrieveUserQuotaSummary', body), context);

  // 1) Initial call locates paired core.cloudCodeService via Fiber, passes false, and returns 5h + weekly buckets
  const result = await retrieve();
  assert.equal(result.ok, true, result.error);
  const [group] = quotaMetrics(normalizeRendererQuotaSummary(result.data), now);
  assert.equal(group.windows['5h'].remaining, 0.74);
  assert.equal(group.windows.weekly.remaining, 0.38);
  assert.equal(group.windows.weekly.resetAt, '2026-12-15T03:00:00.000Z');
  const unrelatedAfterScan = unrelatedReads;

  // 2) Second call uses WeakMap cache (0 re-scans of unrelatedProvider) and passes strict boolean true
  assert.equal((await retrieve({ forceRefresh: true })).ok, true);
  assert.equal(unrelatedReads, unrelatedAfterScan, 'WeakMap cache must avoid scanning unrelated Fiber nodes on repeat polls');
  assert.ok(pairedReads >= 2);
  assert.deepEqual(calls, [false, true]);

  // 3) Remote SSH context must not borrow local core.cloudCodeService and keeps nonTransport unavailable error
  const remote = await retrieve({ remote: true, forceRefresh: true });
  assert.equal(remote.ok, false);
  assert.equal(remote.error, 'renderer_quota_summary_unavailable');
  assert.equal(remote.nonTransport, true);

  // 4) Detaching paired child invalidates WeakMap cache and cleanly falls back to renderer_quota_summary_unavailable
  lsProvider.child = null;
  const unavailable = await retrieve();
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.error, 'renderer_quota_summary_unavailable');
  assert.equal(unavailable.nonTransport, true);
  assert.deepEqual(calls, [false, true]);
});

const UNIFIED_GEMINI_POOL = {
  id: 'gemini',
  name: 'Gemini Models',
  description:
    'Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Argon, Gemini 4 Hydrogen, Orchestrator (Neon), Orchestrator (Carbon), Orchestrator (Argon), Gemini 3.8 Flash',
  windows: {
    '5h': { available: true, id: 'gemini-5h', remaining: 0.78, resetAt: '2026-11-28T18:00:00.000Z' },
    weekly: { available: true, id: 'gemini-weekly', remaining: 0.64, resetAt: '2026-12-03T00:00:00.000Z' },
  },
};

const DEDICATED_ARGON_POOL = {
  id: 'gemini-argon-wtu',
  name: 'Gemini (Argon)',
  description: 'Models within this group: Gemini 4 Argon',
  windows: {
    '5h': { available: false },
    weekly: { available: true, id: 'gemini-argon-wtu-weekly', remaining: 0.35, resetAt: '2026-12-03T00:00:00.000Z' },
  },
};

const CLAUDE_POOL = {
  id: 'claude',
  name: 'Claude / GPT',
  description: 'Models within this group: Claude Opus 4.6, Claude Sonnet 4.6, GPT-OSS',
  windows: {
    '5h': { available: true, id: 'claude-5h', remaining: 0.91, resetAt: '2026-11-28T18:00:00.000Z' },
    weekly: { available: true, id: 'claude-weekly', remaining: 0.88, resetAt: '2026-12-03T00:00:00.000Z' },
  },
};

test('quotaGroupKind & qKind classify Antigravity v2.35.2 unified Gemini Models pool as gemini despite Argon in description', () => {
  assert.equal(usageCore.quotaGroupKind(UNIFIED_GEMINI_POOL), 'gemini');
  assert.equal(usageCore.quotaGroupLabel(UNIFIED_GEMINI_POOL, 'en'), 'Gemini');
  assert.equal(usageCore.quotaGroupLabel(UNIFIED_GEMINI_POOL, 'zh-CN'), 'Gemini');
  assert.equal(inlineMod.qKind(UNIFIED_GEMINI_POOL), 'gemini');

  // Split Gemini Pro / Gemini Flash pools whose descriptions mention Argon remain gemini
  const geminiPro = {
    id: 'gemini-pro',
    name: 'Gemini Pro',
    description: 'Models within this group: Gemini 4 Carbon, Gemini 4 Argon',
    windows: { '5h': { available: true, id: 'gemini-pro-5h', remaining: 0.5 } },
  };
  const geminiFlash = {
    groupId: 'gemini-flash',
    label: 'Gemini Flash',
    description: 'Models within this group: Gemini 3.8 Flash',
    fiveHour: { available: true, id: 'gemini-flash-5h', remaining: 0.9 },
  };
  assert.equal(usageCore.quotaGroupKind(geminiPro), 'gemini');
  assert.equal(usageCore.quotaGroupLabel(geminiPro, 'en'), 'Gemini');
  assert.equal(inlineMod.qKind(geminiPro), 'gemini');
  assert.equal(usageCore.quotaGroupKind(geminiFlash), 'gemini');
  assert.equal(inlineMod.qKind(geminiFlash), 'gemini');
});

test('quotaGroupKind & qKind preserve dedicated Argon/WTU and Claude pools across id/groupId/name/label/window.id variants', () => {
  assert.equal(usageCore.quotaGroupKind(DEDICATED_ARGON_POOL), 'gemini-argon');
  assert.equal(usageCore.quotaGroupLabel(DEDICATED_ARGON_POOL, 'en'), 'Gemini (Argon)');
  assert.equal(inlineMod.qKind(DEDICATED_ARGON_POOL), 'argon');

  assert.equal(usageCore.quotaGroupKind(CLAUDE_POOL), 'claude');
  assert.equal(usageCore.quotaGroupLabel(CLAUDE_POOL, 'en'), 'Claude / GPT');
  assert.equal(inlineMod.qKind(CLAUDE_POOL), 'claude');

  // Explicit identification via groupId / label / displayName / fiveHour.id / weekly.id
  const argonByWindow = {
    id: 'group-2',
    name: 'Quota Group 3',
    windows: { weekly: { available: true, id: 'gemini-argon-wtu-weekly', remaining: 0.4 } },
  };
  const argonByLabel = {
    groupId: 'pool-a',
    label: 'Gemini (Argon)',
    fiveHour: { available: true, id: 'pool-a-5h', remaining: 0.6 },
  };
  const claudeByDisplayName = {
    id: 'pool-b',
    displayName: 'Anthropic Claude',
  };
  assert.equal(usageCore.quotaGroupKind(argonByWindow), 'gemini-argon');
  assert.equal(inlineMod.qKind(argonByWindow), 'argon');
  assert.equal(usageCore.quotaGroupKind(argonByLabel), 'gemini-argon');
  assert.equal(inlineMod.qKind(argonByLabel), 'argon');
  assert.equal(usageCore.quotaGroupKind(claudeByDisplayName), 'claude');
  assert.equal(inlineMod.qKind(claudeByDisplayName), 'claude');
});

test('quotaGroupKind & qKind fall back to description only when explicit identifiers are missing or generic', () => {
  // Generic group with unified Gemini+Argon roster in description resolves to gemini (not gemini-argon)
  const genericUnified = {
    id: 'group-0',
    name: 'Quota Group 1',
    description: 'Models within this group: Gemini 4 Carbon, Gemini 4 Argon, Gemini 3.8 Flash',
  };
  assert.equal(usageCore.quotaGroupKind(genericUnified), 'gemini');
  assert.equal(usageCore.quotaGroupLabel(genericUnified, 'en'), 'Gemini');
  assert.equal(inlineMod.qKind(genericUnified), 'gemini');

  // Generic 3P pool identified only through description resolves to claude
  const generic3p = {
    id: '3p',
    name: 'Third-party Models',
    description: 'Models within this group: Claude Sonnet 4.6, GPT-5.2',
  };
  assert.equal(usageCore.quotaGroupKind(generic3p), 'claude');
  assert.equal(inlineMod.qKind(generic3p), 'claude');

  // Generic pool with Argon-only WTU description still resolves to gemini-argon / argon
  const genericArgonOnly = {
    id: 'group-9',
    name: 'Special Pool',
    description: 'Weekly WTU allowance for Argon preview',
  };
  assert.equal(usageCore.quotaGroupKind(genericArgonOnly), 'gemini-argon');
  assert.equal(inlineMod.qKind(genericArgonOnly), 'argon');

  // Empty / non-object inputs stay safe and return other
  assert.equal(usageCore.quotaGroupKind(null), 'other');
  assert.equal(usageCore.quotaGroupKind({ id: 'custom-pool', name: 'Custom Pool' }), 'other');
  assert.equal(inlineMod.qKind(null), 'other');
  assert.equal(inlineMod.qKind({ id: 'custom-pool', name: 'Custom Pool' }), 'other');
});

test('chooseQuotaGroup & chooseQuotaGroupFallback select unified Gemini or dedicated Argon pool accurately', () => {
  // 1) Unified Gemini Models + Claude (Antigravity v2.35.2 layout)
  const unifiedGroups = [CLAUDE_POOL, UNIFIED_GEMINI_POOL];
  assert.equal(usageCore.chooseQuotaGroup(unifiedGroups, 'Gemini 4 Carbon (High)')?.id, 'gemini');
  assert.equal(usageCore.chooseQuotaGroup(unifiedGroups, 'Gemini 4 Argon (High)')?.id, 'gemini');
  assert.equal(usageCore.chooseQuotaGroup(unifiedGroups, 'Claude Opus 4.6')?.id, 'claude');
  assert.equal(inlineMod.chooseQuotaGroupFallback(unifiedGroups, 'Gemini 4 Carbon (High)')?.id, 'gemini');
  assert.equal(inlineMod.chooseQuotaGroupFallback(unifiedGroups, 'Gemini 4 Argon (High)')?.id, 'gemini');
  assert.equal(inlineMod.chooseQuotaGroupFallback(unifiedGroups, 'Claude Opus 4.6')?.id, 'claude');

  // 2) Legacy split layout: dedicated Argon + unified/standard Gemini (even if Gemini description mentions Argon) + Claude
  const splitGroups = [DEDICATED_ARGON_POOL, UNIFIED_GEMINI_POOL, CLAUDE_POOL];
  assert.equal(usageCore.chooseQuotaGroup(splitGroups, 'Gemini 4 Carbon (High)')?.id, 'gemini');
  assert.equal(usageCore.chooseQuotaGroup(splitGroups, 'Gemini 4 Argon (High)')?.id, 'gemini-argon-wtu');
  assert.equal(usageCore.chooseQuotaGroup(splitGroups, 'Claude Sonnet 4.6')?.id, 'claude');
  assert.equal(inlineMod.chooseQuotaGroupFallback(splitGroups, 'Gemini 4 Carbon (High)')?.id, 'gemini');
  assert.equal(inlineMod.chooseQuotaGroupFallback(splitGroups, 'Gemini 4 Argon (High)')?.id, 'gemini-argon-wtu');
  assert.equal(inlineMod.chooseQuotaGroupFallback(splitGroups, 'Claude Sonnet 4.6')?.id, 'claude');
});

test('inline-fallback preserves Wave P3-D delta cache markers alongside quota classification fix', () => {
  const src = fs.readFileSync(path.join(ROOT, 'vendor', 'pulse-dashboard', 'inline-fallback.js'), 'utf8');
  assert.ok(src.includes('__agPrismMetricsLast'), 'Wave P3-D __agPrismMetricsLast delta cache must remain intact');
  assert.ok(src.includes('unchanged'), 'Wave P3-D unchanged short-circuit must remain intact');
  assert.equal(/\.\s*innerHTML\s*=/.test(src), false, 'inline-fallback.js must keep 0 innerHTML writes');
  assert.equal(/:has\(/.test(src), false, 'inline-fallback.js must keep 0 :has() selectors');
});

test('usageCore.quotaRemaining & chooseQuotaGroup handle expired resetAt and Neon/Orchestrator models', () => {
  const now = Date.parse('2026-12-06T02:00:00.000Z');
  assert.equal(
    usageCore.quotaRemaining({ available: true, remaining: 0.42, expired: false, resetAt: '2026-12-06T01:55:00.000Z' }, now),
    1,
    'Expired ISO resetAt must resolve remaining quota to 1 even when stale snapshot had expired:false'
  );
  assert.equal(
    usageCore.quotaRemaining({ available: true, remaining: 0.42, expired: false, resetAt: now - 5000 }, now),
    1,
    'Expired epoch resetAt must resolve remaining quota to 1'
  );
  assert.equal(
    usageCore.quotaRemaining({ available: true, remaining: 0.64, expired: false, resetAt: '2026-12-06T05:00:00.000Z' }, now),
    0.64
  );

  const unifiedGroups = [CLAUDE_POOL, UNIFIED_GEMINI_POOL];
  assert.equal(usageCore.chooseQuotaGroup(unifiedGroups, 'Gemini 4 Neon (High)')?.id, 'gemini');
  assert.equal(usageCore.chooseQuotaGroup(unifiedGroups, 'Orchestrator (Neon)')?.id, 'gemini');
  assert.equal(usageCore.chooseQuotaGroup(unifiedGroups, 'Orchestrator (Carbon)')?.id, 'gemini');
  assert.equal(inlineMod.chooseQuotaGroupFallback(unifiedGroups, 'Orchestrator (Neon)')?.id, 'gemini');

  const splitGroups = [CLAUDE_POOL, DEDICATED_ARGON_POOL, UNIFIED_GEMINI_POOL];
  assert.equal(usageCore.chooseQuotaGroup(splitGroups, 'Orchestrator (Argon)')?.id, 'gemini-argon-wtu');
  assert.equal(usageCore.chooseQuotaGroup(splitGroups, 'Orchestrator (Neon)')?.id, 'gemini');
});

test('MetricsStore.refreshQuota passes forceRefresh:true on live/expired fetches, reflects live expiration inside TTL, and enforces 60s resetDue anti-hammering cooldown', async (t) => {
  const { MetricsStore } = await import('../vendor/pulse-dashboard/sidecars/panel/store.mjs');
  const calls = [];
  const realNow = Date.now;
  let clock = Date.parse('2026-12-06T01:00:00.000Z');
  Date.now = () => clock;
  t.after(() => { Date.now = realNow; });

  let phase = 'beforeReset';
  const store = new MetricsStore({
    async discover() { return { pid: 1 }; },
    async call(method, body) {
      if (method === 'GetUserStatus') return { userStatus: { email: 'quota-sync@example.test' } };
      if (method === 'RetrieveUserQuotaSummary') {
        calls.push(body || {});
        if (phase === 'beforeReset') {
          return {
            response: {
              groups: [{
                displayName: 'Gemini Models',
                buckets: [{
                  bucketId: 'gemini-weekly',
                  window: 'weekly',
                  remainingFraction: 0.48,
                  resetTime: '2026-12-06T01:00:30.000Z',
                }],
              }],
            },
          };
        }
        if (phase === 'staleAfterReset') {
          return {
            fetchedAt: Date.parse('2026-12-06T01:00:10.000Z'),
            response: {
              groups: [{
                displayName: 'Gemini Models',
                buckets: [{
                  bucketId: 'gemini-weekly',
                  window: 'weekly',
                  remainingFraction: 0.48,
                  resetTime: '2026-12-06T01:00:30.000Z',
                }],
              }],
            },
          };
        }
        return {
          response: {
            groups: [{
              displayName: 'Gemini Models',
              buckets: [{
                bucketId: 'gemini-weekly',
                window: 'weekly',
                remainingFraction: 1,
                resetTime: '2026-12-13T01:00:30.000Z',
              }],
            }],
          },
        };
      }
      return {};
    },
  }, { background: null, transcripts: null });
  t.after(() => store.dispose());

  // 1) Initial fetch sends { forceRefresh: true }
  await store.refreshQuota(false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].forceRefresh, true);
  assert.equal(store.quota[0].windows.weekly.remaining, 0.48);
  assert.equal(store.quota[0].windows.weekly.expired, false);

  // 2) Inside 60s TTL & before resetAt -> 0 extra RPCs
  clock += 10_000;
  await store.refreshQuota(false);
  assert.equal(calls.length, 1);

  // 3) Advance past resetAt (within 60s TTL!) -> bypasses TTL once because quotaAt < resetAt
  phase = 'staleAfterReset';
  clock += 25_000; // 01:00:35Z > 01:00:30Z
  await store.refreshQuota(false);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].forceRefresh, true);

  // 4) Even if upstream returned stale fetchedAt < resetAt, subsequent polls inside 60s cooldown must NOT hammer RPCs and must mark expired locally
  clock += 5_000;
  await store.refreshQuota(false);
  assert.equal(calls.length, 2, 'resetDue cooldown must prevent repeated RetrieveUserQuotaSummary hammering inside 60s');
  assert.equal(store.quota[0].windows.weekly.expired, true, 'Live TTL check must mark elapsed resetAt as expired');

  // 5) Once 60s cooldown passes, fresh resetDue succeeds cleanly
  phase = 'afterReset';
  clock += 60_000;
  await store.refreshQuota(false);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].forceRefresh, true);
  assert.equal(store.quota[0].windows.weekly.remaining, 1);
  assert.equal(store.quota[0].windows.weekly.expired, false);

  // 6) Inside 60s TTL when quotaAt >= resetAt -> live expiry flips expired:true without hammering
  store.quota[0].windows.weekly.resetAt = new Date(clock + 5000).toISOString();
  store.quota[0].windows.weekly.remaining = 0.52;
  store.quotaAt = clock + 6000;
  clock += 6000;
  await store.refreshQuota(false);
  assert.equal(calls.length, 3, 'Already-post-reset TTL still prevents hammering');
  assert.equal(store.quota[0].windows.weekly.expired, true, 'Live TTL check must mark elapsed resetAt as expired');
});

test('MetricsStore.refreshQuota backs off on GetUserStatus failures without hammering, while allowing force=true recovery', async (t) => {
  const { MetricsStore } = await import('../vendor/pulse-dashboard/sidecars/panel/store.mjs');
  const realNow = Date.now;
  let clock = Date.parse('2026-12-06T02:00:00.000Z');
  Date.now = () => clock;
  t.after(() => { Date.now = realNow; });

  let statusCalls = 0;
  let shouldFail = true;
  const store = new MetricsStore({
    async discover() { return { pid: 1 }; },
    async call(method) {
      if (method === 'GetUserStatus') {
        statusCalls += 1;
        if (shouldFail) throw new Error('upstream_unavailable');
        return { userStatus: { email: 'backoff@example.test' } };
      }
      if (method === 'RetrieveUserQuotaSummary') {
        return { response: { groups: [] } };
      }
      return {};
    },
  }, { background: null, transcripts: null });
  t.after(() => store.dispose());

  await assert.rejects(() => store.refreshQuota(false), /upstream_unavailable/);
  assert.equal(statusCalls, 1);

  // Inside 5s initial backoff: non-forced calls must not hit GetUserStatus
  clock += 2_000;
  await assert.rejects(() => store.refreshQuota(false), /upstream_unavailable/);
  assert.equal(statusCalls, 1, 'Non-forced refresh inside failure cooldown must not hammer GetUserStatus');

  // After 5s backoff expires: non-forced call retries and recovers cleanly
  shouldFail = false;
  clock += 3_500;
  await store.refreshQuota(false);
  assert.equal(statusCalls, 2, 'After cooldown elapses, GetUserStatus must retry and recover');
});

test('#443 6h weekly reset boundary, v2.40.0 modelId/choice.value extraction, renderer ts(Date)/GM RPC & >50MB heavy trajectory circuit', async () => {
  const { fallbackQuotaFromUserStatus } = await import('../vendor/pulse-dashboard/sidecars/panel/store.mjs');
  const { isHeavyTrajectory, HEAVY_TRAJECTORY_DB_BYTES } = await import('../src/daemon/telemetry-scope.mjs');
  const os = await import('node:os');

  // 1) #443: 8h resetTime without window must classify as weekly (NOT overwrite real 4.5h 5h quota),
  //    v2.40.0 cfg.modelId & modelOrAlias.choice.value must resolve families, and phantom remainingFraction=0 must skip.
  const now = Date.parse('2026-12-15T00:00:00.000Z');
  const groups = fallbackQuotaFromUserStatus({
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: [
          {
            modelId: 'MODEL_CLAUDE_OPUS',
            quotaInfo: { remainingFraction: 0.9, resetTime: new Date(now + 4.5 * 3600 * 1000).toISOString() },
          },
          {
            modelOrAlias: { choice: { value: 'claude-sonnet-4-6' } },
            quotaInfo: { remainingFraction: 0.25, resetTime: new Date(now + 8 * 3600 * 1000).toISOString() },
          },
          {
            modelId: 'MODEL_NEON_HIGH',
            quotaInfo: { remainingFraction: 0.72, resetTime: new Date(now + 3 * 3600 * 1000).toISOString() },
          },
          {
            label: 'Phantom Zero Pool',
            modelId: 'MODEL_NEON_MEDIUM',
            quotaInfo: { remainingFraction: 0 },
          },
        ],
      },
    },
  }, now);

  const claude = groups.find((g) => g.id === 'claude');
  assert.ok(claude, 'claude group must be resolved from modelId & choice.value');
  assert.equal(claude.windows['5h']?.remaining, 0.9, 'Real 4.5h 5h quota must NOT be overwritten by 8h weekly reset');
  assert.equal(claude.windows.weekly?.remaining, 0.25, '#443: >6h (8h) resetTime without explicit window must classify as weekly');

  const gemini = groups.find((g) => g.id === 'gemini');
  assert.ok(gemini, 'gemini group must be resolved from MODEL_NEON_HIGH');
  assert.equal(gemini.windows['5h']?.remaining, 0.72, 'Phantom zero bucket without resetTime/remainingAmount must be skipped');

  // 2) renderer-rpc-adapter ts(Date) & GetCascadeTrajectoryGeneratorMetadata allowlist + dispatch
  const cid = '22222222-3333-4444-8555-666666666666';
  const ls = {
    getUserStatus: async () => ({}),
    getCascadeTrajectory: async () => ({}),
    getCascadeTrajectoryGeneratorMetadata: async (req) => {
      assert.equal(req.cascadeId, cid);
      assert.equal(req.generatorMetadataOffset, 0);
      assert.equal(req.includeMessages, false);
      return {
        numTotalGeneratorMetadata: 1,
        numTotalSteps: 4,
        generatorMetadata: [{
          stepIndices: [1],
          chatModel: {
            model: 100,
            usage: { model: 100, inputTokens: '12', outputTokens: '8' },
            chatStartMetadata: { createdAt: new Date('2026-12-15T00:00:00.000Z'), startStepIndex: 0 },
          },
        }],
      };
    },
  };
  const domRoot = {
    __reactContainer$gm1: { child: { memoizedProps: { value: ls }, child: null, sibling: null }, sibling: null },
  };
  const sandbox = vm.createContext({
    document: { getElementById: (id) => (id === 'root' ? domRoot : null), body: domRoot },
    WeakRef: globalThis.WeakRef,
    Promise,
  });
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const gmRes = await vm.runInContext(
    buildRendererRpcExpression('GetCascadeTrajectoryGeneratorMetadata', { cascadeId: cid, generatorMetadataOffset: 0 }),
    sandbox
  );
  assert.equal(gmRes?.ok, true);
  assert.equal(gmRes?.data?.generatorMetadata?.[0]?.chatModel?.chatStartMetadata?.createdAt, '2026-12-15T00:00:00.000Z');

  // 3) isHeavyTrajectory >50MB circuit-breaker handles both dbSize hint and >50MB .pb/.db files on disk
  const tel = { _heavyTrajectoryIds: new Set() };
  const tmpConv = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-heavy-'));
  try {
    assert.equal(isHeavyTrajectory(tel, cid, { conversationsDir: tmpConv }), false);
    assert.equal(isHeavyTrajectory(tel, cid, { dbSize: HEAVY_TRAJECTORY_DB_BYTES + 1024, conversationsDir: tmpConv }), true);
    const pbCid = '33333333-4444-4555-8666-777777777777';
    const pbPath = path.join(tmpConv, `${pbCid}.pb`);
    fs.writeFileSync(pbPath, '');
    fs.truncateSync(pbPath, HEAVY_TRAJECTORY_DB_BYTES + 4096);
    const tel2 = {};
    assert.equal(isHeavyTrajectory(tel2, pbCid, { conversationsDir: tmpConv }), true, '>50MB .pb file must open heavy trajectory circuit');
  } finally {
    fs.rmSync(tmpConv, { recursive: true, force: true });
  }
});
