import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PWA_DISMISS_STORAGE_KEY,
  PWA_DISMISS_WINDOW_MS,
  DEFAULT_MAX_PROMPT_QUEUE,
  isDismissedRecently,
  computeCooldownUntil,
  shouldShowInstallPrompt,
  isIosDevice,
  isStandaloneEnv,
  isProtectedInviteLanding,
  parseDismissedAt,
  readDismissedTimestamp,
  writeDismissedTimestamp,
  createInstallPromptStore,
} from '../shared/install-prompt-store.ts';

const NOW = 1_700_000_000_000;

function makeEv(tag) {
  let calls = 0;
  return {
    tag,
    preventDefault() {},
    prompt() { calls += 1; return Promise.resolve(); },
    userChoice: Promise.resolve({ outcome: 'accepted' }),
    calls: () => calls,
  };
}

test('常量与 30 天窗口毫秒数精确', () => {
  assert.equal(PWA_DISMISS_STORAGE_KEY, 'arena-pwa-install-dismissed-at');
  assert.equal(PWA_DISMISS_WINDOW_MS, 2_592_000_000);
  assert.equal(DEFAULT_MAX_PROMPT_QUEUE, 4);
});

test('isDismissedRecently：0/null/NaN/Infinity/负数不冷却，29 天冷却内、30 天边界外、未来时间戳与自定义窗口', () => {
  for (const bad of [0, null, undefined, NaN, Infinity, -Infinity, -100, '123']) {
    assert.equal(isDismissedRecently(bad, NOW), false, `bad=${String(bad)}`);
  }
  assert.equal(isDismissedRecently(NOW - 1000, NOW), true);
  assert.equal(isDismissedRecently(NOW - 29 * 86400_000, NOW), true);
  assert.equal(isDismissedRecently(NOW - PWA_DISMISS_WINDOW_MS + 1, NOW), true);
  assert.equal(isDismissedRecently(NOW - PWA_DISMISS_WINDOW_MS, NOW), false, '恰好 30 天不再冷却');
  assert.equal(isDismissedRecently(NOW - PWA_DISMISS_WINDOW_MS - 1, NOW), false);
  assert.equal(isDismissedRecently(NOW + 60_000, NOW), true, '时钟回拨未来时间戳保守视为冷却中');
  assert.equal(isDismissedRecently(NOW - 5000, NOW, 1000), false, '自定义 windowMs 生效');
  assert.equal(isDismissedRecently(NOW - 500, NOW, 1000), true);
});

test('computeCooldownUntil 与 shouldShowInstallPrompt 全部分支（含 ND #12 完成局数语义）', () => {
  assert.equal(computeCooldownUntil(null), 0);
  assert.equal(computeCooldownUntil(0), 0);
  assert.equal(computeCooldownUntil(NaN), 0);
  assert.equal(computeCooldownUntil(NOW), NOW + PWA_DISMISS_WINDOW_MS);

  const base = { standalone: false, protectedLanding: false, completedGames: 1, now: NOW, dismissedAt: 0 };
  assert.equal(shouldShowInstallPrompt(base), true);
  assert.equal(shouldShowInstallPrompt({ ...base, standalone: true }), false);
  assert.equal(shouldShowInstallPrompt({ ...base, protectedLanding: true }), false);
  assert.equal(shouldShowInstallPrompt({ ...base, installedThisSession: true }), false);
  assert.equal(shouldShowInstallPrompt({ ...base, completedGames: 0 }), false);
  assert.equal(shouldShowInstallPrompt({ ...base, completedGames: -2 }), false);
  assert.equal(shouldShowInstallPrompt({ ...base, completedGames: NaN }), false);
  assert.equal(shouldShowInstallPrompt({ ...base, completedGames: 3 }), true);
  assert.equal(shouldShowInstallPrompt({ ...base, completedGames: 0 }) , false);
  assert.equal(shouldShowInstallPrompt({ ...base, completedGames: Math.max(0, 1) }), true, 'ND #12 命中结算节点后 completedGames 0->1 即可展示');
  assert.equal(shouldShowInstallPrompt({ ...base, dismissedAt: NOW - 29 * 86400_000 }), false);
  assert.equal(shouldShowInstallPrompt({ ...base, dismissedAt: NOW - PWA_DISMISS_WINDOW_MS - 1 }), true);
  assert.equal(shouldShowInstallPrompt({ ...base, dismissedAt: NOW - 1000, windowMs: 10 }), true);
  assert.equal(shouldShowInstallPrompt({ ...base, dismissedAt: null }), true);
});

test('isIosDevice / isStandaloneEnv / isProtectedInviteLanding 环境注入纯判断', () => {
  assert.equal(isIosDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' }), true);
  assert.equal(isIosDevice({ userAgent: 'iPad', platform: 'iPad', maxTouchPoints: 0 }), true);
  assert.equal(isIosDevice({ userAgent: 'Mozilla', platform: 'MacIntel', maxTouchPoints: 5 }), true);
  assert.equal(isIosDevice({ userAgent: 'Mozilla', platform: 'MacIntel', maxTouchPoints: 0 }), false);
  assert.equal(isIosDevice({ userAgent: 'Android' }), false);
  assert.equal(isIosDevice(null), false);

  assert.equal(isStandaloneEnv({ navigator: { standalone: true } }), true);
  assert.equal(isStandaloneEnv({ navigator: {}, matchMedia: (q) => ({ matches: q.includes('standalone') }) }), true);
  assert.equal(isStandaloneEnv({ navigator: {}, matchMedia: () => ({ matches: false }) }), false);
  assert.equal(isStandaloneEnv({ matchMedia() { throw new Error('denied'); } }), false);
  assert.equal(isStandaloneEnv(null), false);

  assert.equal(isProtectedInviteLanding(null), true);
  assert.equal(isProtectedInviteLanding({ search: '?room=ABC', pathname: '/train' }), true);
  assert.equal(isProtectedInviteLanding({ search: '?c=XYZ', pathname: '/' }), true);
  assert.equal(isProtectedInviteLanding({ search: '', pathname: '/j/ABC' }), true);
  assert.equal(isProtectedInviteLanding({ search: '?arena=0', pathname: '/' }), true);
  assert.equal(isProtectedInviteLanding({ search: '?lang=de&arena=1', pathname: '/games/' }), false);
});

test('parse/read/write 关闭时间戳存储纯函数异常静默', () => {
  assert.equal(parseDismissedAt('1700000000000'), 1_700_000_000_000);
  assert.equal(parseDismissedAt('0'), null);
  assert.equal(parseDismissedAt('-5'), null);
  assert.equal(parseDismissedAt('abc'), null);
  assert.equal(parseDismissedAt(''), null);
  assert.equal(parseDismissedAt(null), null);
  const map = new Map();
  const storage = { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, v) };
  assert.equal(readDismissedTimestamp(storage), null);
  writeDismissedTimestamp(storage, NOW);
  assert.equal(map.get(PWA_DISMISS_STORAGE_KEY), String(NOW));
  assert.equal(readDismissedTimestamp(storage), NOW);
  const badStorage = { getItem() { throw new Error('priv'); }, setItem() { throw new Error('priv'); } };
  assert.equal(readDismissedTimestamp(badStorage), null);
  assert.doesNotThrow(() => writeDismissedTimestamp(badStorage, NOW));
  assert.equal(readDismissedTimestamp(null), null);
});

test('install store：幂等捕获、去重队列、单次消费防重入、release 顺序补位', () => {
  const s = createInstallPromptStore();
  assert.deepEqual(s.snapshot(), { hasDeferred: false, queueLength: 0, pendingCount: 0, busy: false, installed: false });
  assert.equal(s.consume(), null);
  assert.equal(s.hasDeferred(), false);

  assert.equal(s.capture(null), false);
  assert.equal(s.capture({}), false);
  assert.equal(s.capture({ prompt: 'not-fn' }), false);
  assert.equal(s.snapshot().pendingCount, 0);

  const a = makeEv('a');
  const b = makeEv('b');
  const c = makeEv('c');
  assert.equal(s.capture(a), true);
  assert.equal(s.capture(a), false, '同一事件重复捕获幂等去重');
  assert.equal(s.capture(b), true, '不同 BIP 进入去重队列');
  assert.equal(s.capture(b), false, '队列中的重复事件被去重');
  assert.equal(s.capture(c), true);
  assert.deepEqual(s.snapshot(), { hasDeferred: true, queueLength: 2, pendingCount: 3, busy: false, installed: false });
  assert.equal(s.peek(), a, 'active 不被后到事件直接覆盖');

  const first = s.consume();
  assert.equal(first, a);
  assert.equal(s.consume(), null, 'busy 期间重复 consume 返回 null（单次消费）');
  assert.equal(s.capture(a), false, '已消费过的同一事件对象不可再次捕获');
  assert.equal(s.peek(), null);
  assert.equal(s.hasDeferred(), false);
  assert.equal(s.snapshot().busy, true);

  s.release();
  s.release();
  assert.equal(s.snapshot().busy, false);
  assert.equal(s.snapshot().queueLength, 1);
  assert.equal(s.peek(), b, 'release 后 FIFO 补位队列首个事件');
  const second = s.consume();
  assert.equal(second, b);
  s.release();
  assert.equal(s.peek(), c);
  s.consume();
  s.release();
  assert.equal(s.hasDeferred(), false);
  assert.equal(s.snapshot().pendingCount, 0);
});

test('install store：maxQueue 有界队列与 clear / markInstalled 语义', () => {
  const s = createInstallPromptStore({ maxQueue: 1 });
  const evs = [makeEv('1'), makeEv('2'), makeEv('3')];
  for (const e of evs) s.capture(e);
  assert.equal(s.snapshot().queueLength, 1, '超出 maxQueue 时保留最新排队事件');
  assert.equal(s.consume(), evs[0]);
  s.release();
  assert.equal(s.peek(), evs[2], '最旧溢出事件被丢弃，保留最新事件 evs[2]');
  s.release();

  const s0 = createInstallPromptStore({ maxQueue: 0 });
  assert.equal(s0.capture(makeEv('a')), true);
  assert.equal(s0.capture(makeEv('b')), false, 'maxQueue=0 时额外事件直接拒绝入队');

  s0.clear();
  assert.equal(s0.hasDeferred(), false);
  const d = makeEv('d');
  assert.equal(s0.capture(d), true, 'clear 不影响 installed 状态');
  s0.markInstalled();
  assert.equal(s0.hasDeferred(), false);
  assert.equal(s0.snapshot().installed, true);
  assert.equal(s0.capture(makeEv('e')), false, 'installed 后不再捕获 BIP');
  assert.equal(s0.consume(), null);
});

test('install store：prompt 集成单次调用真实 Promise 流程（模拟 BD #21 点击一次只调一次）', async () => {
  const s = createInstallPromptStore();
  const ev = makeEv('native');
  s.capture(ev);
  s.capture(ev);
  const runInstall = async () => {
    const taken = s.consume();
    if (!taken) return false;
    try {
      await taken.prompt();
      if (taken.userChoice) await taken.userChoice;
    } finally {
      s.release();
    }
    return true;
  };
  const results = await Promise.all([runInstall(), runInstall(), runInstall()]);
  assert.equal(results.filter(Boolean).length, 1, '并发触发仅一次拿到 prompt 执行权');
  assert.equal(ev.calls(), 1, 'prompt() 只被调用一次');
  assert.equal(s.hasDeferred(), false);
});
