import { describe, expect, test } from 'bun:test';
import {
  AI_FILL_MAX_OUTPUT_TOKENS,
  ENHANCE_MAX_OUTPUT_TOKENS,
  DRAFT_TEMPLATE_MAX_OUTPUT_TOKENS,
  draftListMaxOutputTokens,
  draftListMaxResponseBytes,
  draftTemplateMaxOutputTokens,
  draftTemplateMaxResponseBytes,
  MOTION_ENHANCE_MAX_OUTPUT_TOKENS,
  STORY_PLANNER_MAX_OUTPUT_TOKENS,
  SLOW_PER_ATTEMPT_FLOOR_MS,
  SLOW_REWRITE_FLOOR_MS,
  SLOW_MAX_RESPONSE_BYTES_FLOOR,
  SLOW_STREAM_DRAIN_FLOOR_MS,
  aiFillBatchPerAttemptTimeoutMs,
  aiFillPerAttemptTimeoutMs,
  promptRewriteTimeoutMs,
  AI_FILL_BATCH_PER_ATTEMPT_TIMEOUT_MS,
  AI_FILL_ROUTE_TIMEOUT_MARGIN_MS,
  aiFillBatchRouteTimeoutMs,
  aiFillPolicyEnvelopeMs,
  textMaxResponseBytes,
  textStreamDrainMs,
  textStreamIdleMs,
  brainstormMaxOutputTokens,
  PINNED_EFFORT_MAX_RESPONSE_BYTES,
  pinnedEffortMaxResponseBytes,
  brainstormRouteTimeoutMs,
  brainstormMaxResponseBytes,
  brainstormStreamDrainMs,
  INFER_DIMENSIONS_MAX_OUTPUT_TOKENS,
  KIMI_LOW_REASONING_OVERHEAD_TOKENS,
  RESCUE_ROUTE_TIMEOUT_MS,
  TEXT_ROUTE_TIMEOUT_MARGIN_MS,
  textPerAttemptTimeoutMs,
  textPolicyRouteTimeoutMs,
  draftRouteTimeoutMs,
  rescueRouteTimeoutMs,
} from './textBudgets';
import { testConfig } from '../../test/helpers';
import { LEGACY_SEED } from '../../db/textSeed';

describe('Shared ai-fill budget', () => {
  test('keeps the 36k output budget', () => {
    expect(AI_FILL_MAX_OUTPUT_TOKENS).toBe(36_000);
  });
});

describe('Kimi brainstorm budget', () => {
  test('sizes the budget for K3 content plus low CoT', () => {
    expect(brainstormMaxOutputTokens(4)).toBe(6400);
    expect(brainstormMaxOutputTokens(10)).toBe(10000);
  });
  test('a pinned effort above low widens the CoT headroom on top of the capped content budget', () => {
    expect(brainstormMaxOutputTokens(10, 'none')).toBe(10000);
    expect(brainstormMaxOutputTokens(10, 'max')).toBe(38000);
    expect(brainstormMaxOutputTokens(60, 'low')).toBe(24000);
    expect(brainstormMaxOutputTokens(60, 'high')).toBe(36000);
  });
  test('long concepts get the room their word bands need', () => {
    // A three-subject MOSS concept runs to about 620 field words, some 840 tokens:
    // more than the 600 a prompt the other targets are sized for.
    expect(brainstormMaxOutputTokens(4, 'low', true)).toBe(8400);
    expect(brainstormMaxOutputTokens(12, 'low', true)).toBe(17200);
    expect(brainstormMaxOutputTokens(12, 'low', true)).toBeGreaterThan(brainstormMaxOutputTokens(12));
    // The floor and the pinned-effort headroom are the shared ones.
    expect(brainstormMaxOutputTokens(1, 'low', true)).toBe(brainstormMaxOutputTokens(1));
    expect(brainstormMaxOutputTokens(12, 'high', true) - brainstormMaxOutputTokens(12, 'low', true)).toBe(12000);
    // The cap rises in proportion, so the largest count is not cut back to the short budget.
    expect(brainstormMaxOutputTokens(60, 'low', true)).toBe(44000);
    expect(brainstormMaxOutputTokens(60, 'low', false)).toBe(brainstormMaxOutputTokens(60));
  });
  test('long concepts raise the raw-stream byte cap in the proportion of their token budget', () => {
    const configured = 4 * 1024 * 1024;
    expect(brainstormMaxResponseBytes(configured, false)).toBe(configured);
    expect(brainstormMaxResponseBytes(configured, true)).toBe(Math.ceil(configured * 1100 / 600));
    // The share of the cap one token may take stays what it was at the largest count.
    const perToken = (bytes: number, long: boolean): number => bytes / brainstormMaxOutputTokens(30, 'low', long);
    expect(perToken(brainstormMaxResponseBytes(configured, true), true)).toBeGreaterThanOrEqual(perToken(configured, false));
  });
  test('long concepts get a proportionally longer stream drain on a standard row', () => {
    expect(brainstormStreamDrainMs('standard', 300_000, false)).toBe(300_000);
    expect(brainstormStreamDrainMs('standard', 300_000, true)).toBe(550_000);
    // A slow row already drains for longer than either.
    expect(brainstormStreamDrainMs('slow', 300_000, true)).toBe(SLOW_STREAM_DRAIN_FLOOR_MS);
    expect(brainstormStreamDrainMs('slow', 300_000, false)).toBe(SLOW_STREAM_DRAIN_FLOOR_MS);
  });
});

describe('Kimi generic text budgets', () => {
  test('pins the low-reasoning budgets', () => {
    expect(KIMI_LOW_REASONING_OVERHEAD_TOKENS).toBe(4000);
    expect(ENHANCE_MAX_OUTPUT_TOKENS).toBe(AI_FILL_MAX_OUTPUT_TOKENS);
    expect(MOTION_ENHANCE_MAX_OUTPUT_TOKENS).toBe(36_000);
    expect(STORY_PLANNER_MAX_OUTPUT_TOKENS).toBe(36_000);
    expect(INFER_DIMENSIONS_MAX_OUTPUT_TOKENS).toBe(36000);
    expect(DRAFT_TEMPLATE_MAX_OUTPUT_TOKENS).toBe(5500);
  });
});

describe('draftListMaxOutputTokens', () => {
  const options = [{ value: 'a'.repeat(299) }, { value: '🌅' }];

  test('every mode at low or default effort gets 4000 plus the low-reasoning overhead', () => {
    for (const mode of ['create', 'seed', 'extend'] as const) {
      expect(draftListMaxOutputTokens(mode, options, undefined)).toBe(8000);
      expect(draftListMaxOutputTokens(mode, options, 'low')).toBe(8000);
    }
    expect(draftListMaxOutputTokens('rework', [], null)).toBe(8000);
  });

  test('a rework adds a token per three code points of the options and 40 per option', () => {
    // 300 code points -> 100 tokens; two options -> 80 tokens.
    expect(draftListMaxOutputTokens('rework', options, 'low')).toBe(8000 + 100 + 80);
    expect(draftListMaxOutputTokens('rework', [{ value: 'ab' }], undefined)).toBe(8000 + 1 + 40);
  });

  test('an effort above low gets at least the enhance budget', () => {
    expect(draftListMaxOutputTokens('extend', options, 'high')).toBe(ENHANCE_MAX_OUTPUT_TOKENS);
    const many = Array.from({ length: 2_000 }, () => ({ value: 'x'.repeat(30) }));
    expect(draftListMaxOutputTokens('rework', many, 'medium')).toBe(8000 + 20_000 + 80_000);
  });
});

describe('draftListMaxResponseBytes', () => {
  test('only a rework grows the cap, by its added tokens at the per-token stream rate', () => {
    const options = [{ value: 'a'.repeat(30) }];
    expect(draftListMaxResponseBytes(1024 * 1024, 'extend', options)).toBe(1024 * 1024);
    expect(draftListMaxResponseBytes(1024 * 1024, 'create', [])).toBe(1024 * 1024);
    expect(draftListMaxResponseBytes(1024 * 1024, 'rework', options)).toBe(1024 * 1024 + 50 * 512);
  });
});

describe('draftTemplateMaxOutputTokens', () => {
  test('a fresh draft at low or default effort keeps the base budget', () => {
    expect(draftTemplateMaxOutputTokens('', undefined)).toBe(DRAFT_TEMPLATE_MAX_OUTPUT_TOKENS);
    expect(draftTemplateMaxOutputTokens('', null)).toBe(DRAFT_TEMPLATE_MAX_OUTPUT_TOKENS);
    expect(draftTemplateMaxOutputTokens('', 'low')).toBe(DRAFT_TEMPLATE_MAX_OUTPUT_TOKENS);
  });

  test('a rework adds about one token per three characters of the existing body', () => {
    expect(draftTemplateMaxOutputTokens('a'.repeat(3000), 'low')).toBe(DRAFT_TEMPLATE_MAX_OUTPUT_TOKENS + 1000);
    expect(draftTemplateMaxOutputTokens('ab', undefined)).toBe(DRAFT_TEMPLATE_MAX_OUTPUT_TOKENS + 1);
    // Counted in code points, like the body cap.
    expect(draftTemplateMaxOutputTokens('🌅🌅🌅', 'minimal')).toBe(DRAFT_TEMPLATE_MAX_OUTPUT_TOKENS + 1);
  });

  test('an effort above low reasons through at least the enhance budget', () => {
    expect(draftTemplateMaxOutputTokens('', 'high')).toBe(ENHANCE_MAX_OUTPUT_TOKENS);
    expect(draftTemplateMaxOutputTokens('', 'medium')).toBe(ENHANCE_MAX_OUTPUT_TOKENS);
    const huge = 'a'.repeat(3 * ENHANCE_MAX_OUTPUT_TOKENS);
    expect(draftTemplateMaxOutputTokens(huge, 'max')).toBe(DRAFT_TEMPLATE_MAX_OUTPUT_TOKENS + ENHANCE_MAX_OUTPUT_TOKENS);
  });
});

describe('draftTemplateMaxResponseBytes', () => {
  test('a fresh draft keeps the cap it was given', () => {
    expect(draftTemplateMaxResponseBytes(1024 * 1024, '')).toBe(1024 * 1024);
  });

  test('a rework adds stream room for the body it carries back', () => {
    // 15,000 characters are 5,000 tokens, at 512 raw bytes each.
    expect(draftTemplateMaxResponseBytes(1024 * 1024, 'a'.repeat(15_000))).toBe(1024 * 1024 + 5_000 * 512);
  });
});

describe('brainstormRouteTimeoutMs', () => {
  test('adds both backend groups\' open envelopes to the drain budget', () => {
    // 2 attempts × 45 s + 1 backoff of 8 s per backend, two backends, plus 300 s drain.
    expect(brainstormRouteTimeoutMs(300_000, 45_000, 2, 8_000)).toBe(300_000 + 2 * (90_000 + 8_000));
    expect(brainstormRouteTimeoutMs(300_000, 45_000, 1, 8_000)).toBe(300_000 + 2 * 45_000);
  });
});

describe('budgets by latency profile (spec § 11.2 item 2)', () => {
  test("'slow' applies the legacy GLM floors; 'standard' keeps every configured value", () => {
    expect(aiFillPerAttemptTimeoutMs('standard', 120_000)).toBe(120_000);
    expect(aiFillBatchPerAttemptTimeoutMs('standard')).toBe(150_000);
    expect(textStreamDrainMs('standard', 300_000)).toBe(300_000);
    expect(promptRewriteTimeoutMs('standard', 150_000)).toBe(150_000);
    expect(textMaxResponseBytes('standard', 1024 * 1024)).toBe(1024 * 1024);

    expect(aiFillPerAttemptTimeoutMs('slow', 120_000)).toBe(SLOW_PER_ATTEMPT_FLOOR_MS);
    expect(aiFillBatchPerAttemptTimeoutMs('slow')).toBe(SLOW_PER_ATTEMPT_FLOOR_MS);
    expect(textStreamDrainMs('slow', 300_000)).toBe(SLOW_STREAM_DRAIN_FLOOR_MS);
    expect(promptRewriteTimeoutMs('slow', 150_000)).toBe(SLOW_REWRITE_FLOOR_MS);
    expect(textMaxResponseBytes('slow', 1024 * 1024)).toBe(SLOW_MAX_RESPONSE_BYTES_FLOOR);
    // A configured value above the floor still wins.
    expect(textStreamDrainMs('slow', SLOW_STREAM_DRAIN_FLOOR_MS + 1)).toBe(SLOW_STREAM_DRAIN_FLOOR_MS + 1);
  });

  test('stream idle limit: slow rows get at least 10 min, standard keeps the configured value', () => {
    expect(textStreamIdleMs('standard', 120_000)).toBe(120_000);
    expect(textStreamIdleMs('slow', 120_000)).toBe(600_000);
    expect(textStreamIdleMs('slow', 900_000)).toBe(900_000);
  });

  test('the legacy values: 360 s ai-fill, 420 s queued rewrite, 2,700 s drain, 4 MiB', () => {
    expect(SLOW_PER_ATTEMPT_FLOOR_MS).toBe(360_000);
    expect(SLOW_REWRITE_FLOOR_MS).toBe(420_000);
    expect(SLOW_STREAM_DRAIN_FLOOR_MS).toBe(2_700_000);
    expect(SLOW_MAX_RESPONSE_BYTES_FLOOR).toBe(4 * 1024 * 1024);
  });

  test('the seeded GLM row is the only slow one, matching the legacy backend mapping', () => {
    for (const seed of LEGACY_SEED.models) {
      expect(seed.capabilities.latencyProfile).toBe(seed.legacyKey === 'glm-abliterated' ? 'slow' : 'standard');
    }
  });

  test('the ai-fill batch route deadline budgets each profile\'s attempt length', () => {
    expect(aiFillBatchRouteTimeoutMs('slow', 8_000)).toBe(
      2 * aiFillPolicyEnvelopeMs(SLOW_PER_ATTEMPT_FLOOR_MS, 8_000) + AI_FILL_ROUTE_TIMEOUT_MARGIN_MS,
    );
    expect(aiFillBatchRouteTimeoutMs('standard', 8_000)).toBe(
      2 * aiFillPolicyEnvelopeMs(AI_FILL_BATCH_PER_ATTEMPT_TIMEOUT_MS, 8_000) + AI_FILL_ROUTE_TIMEOUT_MARGIN_MS,
    );
  });
});

describe('GLM deadlines', () => {
  test('cover the slowest measured GLM call of each workload', () => {
    // Measured uncapped at 'high' through the proxy.
    expect(SLOW_PER_ATTEMPT_FLOOR_MS).toBeGreaterThan(197_000);
    expect(SLOW_REWRITE_FLOOR_MS).toBeGreaterThan(248_000);
    expect(SLOW_STREAM_DRAIN_FLOOR_MS).toBeGreaterThan(1_259_000);
    // The full 32,768-token budget at the slowest measured 13 tokens/s.
    expect(SLOW_STREAM_DRAIN_FLOOR_MS).toBeGreaterThanOrEqual((32_768 / 13) * 1000);
    // The full 32,768-token budget at ~55 bytes per token.
    expect(SLOW_MAX_RESPONSE_BYTES_FLOOR).toBeGreaterThan(32_768 * 55);
  });
});

describe('pinned-effort raw-stream cap', () => {
  test('widens only above low, never below the configured cap', () => {
    expect(pinnedEffortMaxResponseBytes(1_048_576, undefined)).toBe(1_048_576);
    expect(pinnedEffortMaxResponseBytes(1_048_576, 'low')).toBe(1_048_576);
    expect(pinnedEffortMaxResponseBytes(1_048_576, 'medium')).toBe(PINNED_EFFORT_MAX_RESPONSE_BYTES);
    expect(pinnedEffortMaxResponseBytes(32 * 1_048_576, 'max')).toBe(32 * 1_048_576);
  });
});

describe('policy-wrapped call deadlines (drafts, rescue)', () => {
  test('per attempt: the configured knob on standard rows, at least the slow floor on slow rows', () => {
    expect(textPerAttemptTimeoutMs('standard', 70_000)).toBe(70_000);
    expect(textPerAttemptTimeoutMs('slow', 70_000)).toBe(SLOW_PER_ATTEMPT_FLOOR_MS);
    expect(textPerAttemptTimeoutMs('slow', 400_000)).toBe(400_000);
  });

  test('standard rows keep today\'s route deadlines exactly', () => {
    // List and template drafts: CLOUD_TIMEOUT_MS; rescue: 90 s.
    expect(textPolicyRouteTimeoutMs('standard', 300_000, { perAttemptTimeoutMs: 70_000, maxAttempts: 2, maxBackoffMs: 8_000 }))
      .toBe(300_000);
    expect(RESCUE_ROUTE_TIMEOUT_MS).toBe(90_000);
    expect(textPolicyRouteTimeoutMs('standard', RESCUE_ROUTE_TIMEOUT_MS, { perAttemptTimeoutMs: 70_000, maxAttempts: 1, maxBackoffMs: 8_000 }))
      .toBe(90_000);
  });

  test('slow rows get a route deadline that covers every slow attempt plus backoff', () => {
    const slowAttempt = SLOW_PER_ATTEMPT_FLOOR_MS;
    expect(textPolicyRouteTimeoutMs('slow', 300_000, { perAttemptTimeoutMs: 70_000, maxAttempts: 2, maxBackoffMs: 8_000 }))
      .toBe(2 * slowAttempt + 8_000 + TEXT_ROUTE_TIMEOUT_MARGIN_MS);
    expect(textPolicyRouteTimeoutMs('slow', RESCUE_ROUTE_TIMEOUT_MS, { perAttemptTimeoutMs: 70_000, maxAttempts: 1, maxBackoffMs: 8_000 }))
      .toBe(slowAttempt + TEXT_ROUTE_TIMEOUT_MARGIN_MS);
    // A longer standard deadline still wins.
    expect(textPolicyRouteTimeoutMs('slow', 3_000_000, { perAttemptTimeoutMs: 70_000, maxAttempts: 2, maxBackoffMs: 8_000 }))
      .toBe(3_000_000);
  });
});

describe('draft and rescue route deadlines', () => {
  test('standard rows: CLOUD_TIMEOUT_MS for drafts and 90 s for rescue, as before', () => {
    const config = testConfig();
    expect(draftRouteTimeoutMs('standard', config)).toBe(config.CLOUD_TIMEOUT_MS);
    expect(rescueRouteTimeoutMs('standard', config)).toBe(90_000);
  });
  test('slow rows cover the slow attempts of their policy', () => {
    const config = testConfig();
    expect(draftRouteTimeoutMs('slow', config)).toBe(Math.max(
      config.CLOUD_TIMEOUT_MS,
      SLOW_PER_ATTEMPT_FLOOR_MS * config.RESILIENT_MAX_ATTEMPTS
        + config.RESILIENT_MAX_BACKOFF_MS * (config.RESILIENT_MAX_ATTEMPTS - 1)
        + TEXT_ROUTE_TIMEOUT_MARGIN_MS,
    ));
    expect(rescueRouteTimeoutMs('slow', config)).toBe(SLOW_PER_ATTEMPT_FLOOR_MS + TEXT_ROUTE_TIMEOUT_MARGIN_MS);
  });
});
