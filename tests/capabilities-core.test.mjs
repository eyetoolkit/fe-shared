import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAP_CAN_VIBRATE,
  CAP_CAN_FULLSCREEN,
  CAP_PREFERS_REDUCED_MOTION,
  CAP_POINTER_COARSE,
  CAP_DISPLAY_STANDALONE,
  CAP_HAPTICS_STORAGE_KEY,
  CAP_MOTION_STORAGE_KEY,
  detectCanVibrate,
  detectCanFullscreen,
  detectPrefersReducedMotion,
  detectStandaloneSignals,
  parseHapticsEnabled,
  formatHapticsStoredValue,
  clampHapticDurationMs,
  shouldFireHaptic,
  detectCapabilityFlags,
  snapshotCapabilities,
  collectCapabilityEnv,
} from '../shared/capabilities-core.ts';

test('能力位掩码常量互不重叠且为 2 的幂', () => {
  const bits = [CAP_CAN_VIBRATE, CAP_CAN_FULLSCREEN, CAP_PREFERS_REDUCED_MOTION, CAP_POINTER_COARSE, CAP_DISPLAY_STANDALONE];
  assert.deepEqual(bits, [1, 2, 4, 8, 16]);
  assert.equal(CAP_HAPTICS_STORAGE_KEY, 'arena-haptics');
  assert.equal(CAP_MOTION_STORAGE_KEY, 'arena-motion');
});

test('detectCanVibrate 与 detectCanFullscreen 分支与异常安全', () => {
  assert.equal(detectCanVibrate({ vibrate: () => true }), true);
  assert.equal(detectCanVibrate({ vibrate: true }), false);
  assert.equal(detectCanVibrate({}), false);
  assert.equal(detectCanVibrate(null), false);
  assert.equal(detectCanVibrate(undefined), false);
  const evilNav = {};
  Object.defineProperty(evilNav, 'vibrate', { get() { throw new Error('blocked'); } });
  assert.equal(detectCanVibrate(evilNav), false);

  const goodDoc = { documentElement: { requestFullscreen() { return Promise.resolve(); } }, fullscreenEnabled: true };
  assert.equal(detectCanFullscreen(goodDoc), true);
  assert.equal(detectCanFullscreen({ ...goodDoc, fullscreenEnabled: false }), false);
  assert.equal(detectCanFullscreen({ ...goodDoc, fullscreenEnabled: undefined }), true, 'fullscreenEnabled 未定义时默认可用');
  assert.equal(detectCanFullscreen({ documentElement: {} }), false);
  assert.equal(detectCanFullscreen({ documentElement: { requestFullscreen: null } }), false);
  assert.equal(detectCanFullscreen({}), false);
  assert.equal(detectCanFullscreen(null), false);
});

test('detectPrefersReducedMotion 与 detectStandaloneSignals 多信号合并', () => {
  assert.equal(detectPrefersReducedMotion(null), false);
  assert.equal(detectPrefersReducedMotion({}), false);
  assert.equal(detectPrefersReducedMotion({ attrMotion: 'reduced' }), true);
  assert.equal(detectPrefersReducedMotion({ dataMotion: 'reduced' }), true);
  assert.equal(detectPrefersReducedMotion({ lsMotion: 'reduced' }), true);
  assert.equal(detectPrefersReducedMotion({ mediaReduce: true }), true);
  assert.equal(detectPrefersReducedMotion({ attrMotion: 'full', dataMotion: 'full', lsMotion: 'full', mediaReduce: false }), false);

  assert.equal(detectStandaloneSignals({ navStandalone: true }), true);
  assert.equal(detectStandaloneSignals({ mediaStandalone: true }), true);
  assert.equal(detectStandaloneSignals({ navStandalone: false, mediaStandalone: false }), false);
  assert.equal(detectStandaloneSignals(null), false);
});

test('触感开关序列化、时长 clamp（10-15ms）与触发条件真值表', () => {
  assert.equal(parseHapticsEnabled(null), true);
  assert.equal(parseHapticsEnabled('on'), true);
  assert.equal(parseHapticsEnabled('off'), false);
  assert.equal(formatHapticsStoredValue(true), 'on');
  assert.equal(formatHapticsStoredValue(false), 'off');

  assert.equal(clampHapticDurationMs(1), 10);
  assert.equal(clampHapticDurationMs(10), 10);
  assert.equal(clampHapticDurationMs(12), 12);
  assert.equal(clampHapticDurationMs(12.6), 13);
  assert.equal(clampHapticDurationMs(99), 15);
  assert.equal(clampHapticDurationMs(NaN), 12);
  assert.equal(clampHapticDurationMs('bad'), 12);

  assert.equal(shouldFireHaptic({ canVibrate: true, hapticsEnabled: true, reducedMotion: false }), true);
  assert.equal(shouldFireHaptic({ canVibrate: false, hapticsEnabled: true, reducedMotion: false }), false);
  assert.equal(shouldFireHaptic({ canVibrate: true, hapticsEnabled: false, reducedMotion: false }), false);
  assert.equal(shouldFireHaptic({ canVibrate: true, hapticsEnabled: true, reducedMotion: true }), false);
});

test('detectCapabilityFlags 位掩码与 snapshotCapabilities 布尔/displayMode 一致', () => {
  const full = { canVibrate: true, canFullscreen: true, prefersReducedMotion: true, pointerCoarse: true, standalone: true };
  const allFlags = CAP_CAN_VIBRATE | CAP_CAN_FULLSCREEN | CAP_PREFERS_REDUCED_MOTION | CAP_POINTER_COARSE | CAP_DISPLAY_STANDALONE;
  assert.equal(detectCapabilityFlags(full), allFlags);
  const s = snapshotCapabilities(full);
  assert.equal(s.flags, allFlags);
  assert.equal(s.canVibrate && s.canFullscreen && s.prefersReducedMotion && s.pointerCoarse && s.standalone, true);
  assert.equal(s.displayMode, 'standalone');

  const none = { canVibrate: false, canFullscreen: false, prefersReducedMotion: false, pointerCoarse: false, standalone: false };
  assert.equal(detectCapabilityFlags(none), 0);
  const s0 = snapshotCapabilities(none);
  assert.equal(s0.flags, 0);
  assert.equal(s0.displayMode, 'browser');
  assert.equal(detectCapabilityFlags({ ...none, canFullscreen: true }), CAP_CAN_FULLSCREEN);
});

test('collectCapabilityEnv 注入 fake win/doc 全路径采集（含 getAttribute 与 dataset 双通道）', () => {
  const store = new Map([['arena-haptics', 'off']]);
  const win = {
    navigator: { vibrate: () => true, standalone: true },
    localStorage: { getItem: (k) => store.get(k) ?? null },
    matchMedia: (q) => ({ matches: q.includes('pointer: coarse') || q.includes('prefers-reduced-motion') }),
    document: {
      fullscreenEnabled: true,
      documentElement: {
        requestFullscreen() {},
        dataset: { motion: 'reduced' },
        getAttribute: (k) => (k === 'data-motion' ? 'reduced' : null),
      },
    },
  };
  const env = collectCapabilityEnv(win);
  assert.equal(env.canVibrate, true);
  assert.equal(env.canFullscreen, true);
  assert.equal(env.prefersReducedMotion, true);
  assert.equal(env.pointerCoarse, true);
  assert.equal(env.standalone, true);

  const attrOnlyDoc = { documentElement: { getAttribute: (k) => (k === 'data-motion' ? 'reduced' : null) } };
  const env2 = collectCapabilityEnv({ navigator: {}, matchMedia: () => ({ matches: false }), localStorage: { getItem() { throw new Error('priv'); } } }, attrOnlyDoc);
  assert.equal(env2.prefersReducedMotion, true, 'getAttribute 通道单独可用');
  assert.equal(env2.canVibrate, false);
  assert.equal(env2.canFullscreen, false);

  assert.deepEqual(collectCapabilityEnv(null, null), {
    canVibrate: false,
    canFullscreen: false,
    prefersReducedMotion: false,
    pointerCoarse: false,
    standalone: false,
  });
});
