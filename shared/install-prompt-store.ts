/**
 * install-prompt-store.ts · E4-06 PWA 安装提示「零 DOM 纯逻辑」共享核心
 * - 单一事实源：eyetoolkit/fe-shared/shared/install-prompt-store.ts，各站经标准 sync-shared.mjs 同步
 * - 零顶层 DOM 副作用：所有 window/navigator/location/storage/事件均通过参数注入，可直接 node:test
 * - 吸收 BD #21（beforeinstallprompt 幂等捕获、prompt 单次消费与防重入）与 ND #12（展示判定纯函数化）语义
 */
export const PWA_DISMISS_STORAGE_KEY = 'arena-pwa-install-dismissed-at';
export const PWA_DISMISS_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_PROMPT_QUEUE = 4;

export interface InstallPromptEventLike {
  prompt: () => Promise<unknown> | unknown;
  userChoice?: Promise<unknown>;
  preventDefault?: () => void;
}

export interface InstallDecisionInput {
  standalone: boolean;
  protectedLanding: boolean;
  completedGames: number;
  now: number;
  dismissedAt?: number | null;
  installedThisSession?: boolean;
  windowMs?: number;
}

export interface InstallPromptStoreSnapshot {
  hasDeferred: boolean;
  queueLength: number;
  pendingCount: number;
  busy: boolean;
  installed: boolean;
}

export interface InstallPromptStore {
  capture: (ev: unknown) => boolean;
  peek: () => InstallPromptEventLike | null;
  hasDeferred: () => boolean;
  consume: () => InstallPromptEventLike | null;
  release: () => void;
  markInstalled: () => void;
  clear: () => void;
  snapshot: () => InstallPromptStoreSnapshot;
}

function isObjectLike(v: unknown): v is object {
  return (typeof v === 'object' && v !== null) || typeof v === 'function';
}

function isPromptEventLike(ev: unknown): ev is InstallPromptEventLike {
  return isObjectLike(ev) && typeof (ev as { prompt?: unknown }).prompt === 'function';
}

/** 关闭后 30 天（或自定义 windowMs）冷却判断：非正数/非有限值视为未关闭；未来时间戳视为冷却中 */
export function isDismissedRecently(
  dismissedAt: number | null | undefined,
  now: number,
  windowMs: number = PWA_DISMISS_WINDOW_MS,
): boolean {
  if (typeof dismissedAt !== 'number' || !Number.isFinite(dismissedAt) || dismissedAt <= 0) return false;
  return now - dismissedAt < windowMs;
}

/** 计算冷却截止时间戳；无有效关闭时间戳返回 0 */
export function computeCooldownUntil(
  lastDismissedAt: number | null | undefined,
  windowMs: number = PWA_DISMISS_WINDOW_MS,
): number {
  if (typeof lastDismissedAt !== 'number' || !Number.isFinite(lastDismissedAt) || lastDismissedAt <= 0) return 0;
  return lastDismissedAt + windowMs;
}

/** 统一的安装提示展示判定（吸收三站公共条件，windowMs 可选默认 30 天） */
export function shouldShowInstallPrompt(input: InstallDecisionInput): boolean {
  if (!input) return false;
  if (input.standalone || input.protectedLanding || input.installedThisSession) return false;
  if (!(input.completedGames >= 1)) return false;
  return !isDismissedRecently(input.dismissedAt, input.now, input.windowMs);
}

export function isIosDevice(nav: { userAgent?: string; platform?: string; maxTouchPoints?: number } | null | undefined): boolean {
  try {
    if (!nav) return false;
    if (/iphone|ipad|ipod/i.test(String(nav.userAgent || ''))) return true;
    return String(nav.platform || '') === 'MacIntel' && Number(nav.maxTouchPoints || 0) > 1;
  } catch {
    return false;
  }
}

/** 纯环境注入判断 standalone 展示模式（iOS navigator.standalone 或 display-mode: standalone） */
export function isStandaloneEnv(winLike: unknown): boolean {
  if (!winLike) return false;
  try {
    const w = winLike as { navigator?: { standalone?: unknown } | null; matchMedia?: (q: string) => { matches?: boolean } | null };
    if (w.navigator && w.navigator.standalone === true) return true;
  } catch { /* ignore */ }
  try {
    const w = winLike as { matchMedia?: (q: string) => { matches?: boolean } | null };
    return typeof w.matchMedia === 'function' && Boolean(w.matchMedia('(display-mode: standalone)')?.matches);
  } catch {
    return false;
  }
}

/** 邀请/房间受保护落地页判定：null 保守视为受保护，覆盖 ?room / ?c / /j/ / ?arena=0 */
export function isProtectedInviteLanding(loc: { search?: string; pathname?: string } | null | undefined): boolean {
  if (!loc) return true;
  try {
    const q = new URLSearchParams(String(loc.search || ''));
    if (q.has('room') || q.has('c')) return true;
    if (String(loc.pathname || '').startsWith('/j/')) return true;
    if (q.get('arena') === '0') return true;
    return false;
  } catch {
    return true;
  }
}

/** 将 localStorage 原始字符串解析为正有限关闭时间戳，否则返回 null */
export function parseDismissedAt(raw: unknown): number | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function readDismissedTimestamp(
  storage: { getItem(k: string): string | null } | null | undefined,
  key: string = PWA_DISMISS_STORAGE_KEY,
): number | null {
  try {
    if (!storage) return null;
    return parseDismissedAt(storage.getItem(key));
  } catch {
    return null;
  }
}

export function writeDismissedTimestamp(
  storage: { setItem(k: string, v: string): void } | null | undefined,
  now: number,
  key: string = PWA_DISMISS_STORAGE_KEY,
): void {
  try {
    if (storage) storage.setItem(key, String(now));
  } catch { /* 隐私模式忽略 */ }
}

/**
 * beforeinstallprompt 状态机（纯内存，零 DOM 监听副作用）：
 * - capture：幂等捕获；同一事件重复捕获去重；已消费过的同一事件对象不再入队；不同事件进入有界去重队列
 * - consume：单次消费 + 防重入（busy 期间返回 null），取出的 active 立即出队，绝不重复发出
 * - release：prompt()/userChoice 结束后释放 busy 并按 FIFO 补位下一个排队事件；可幂等重复调用
 */
export function createInstallPromptStore(options?: { maxQueue?: number }): InstallPromptStore {
  const rawMax = options && options.maxQueue !== undefined ? Number(options.maxQueue) : DEFAULT_MAX_PROMPT_QUEUE;
  const maxQueue = Number.isFinite(rawMax) && rawMax >= 0 ? Math.floor(rawMax) : DEFAULT_MAX_PROMPT_QUEUE;

  let active: InstallPromptEventLike | null = null;
  let queue: InstallPromptEventLike[] = [];
  let busy = false;
  let installed = false;
  const consumedSet = new WeakSet<object>();

  return {
    capture(ev: unknown): boolean {
      if (installed || !isPromptEventLike(ev)) return false;
      if (ev === active || queue.indexOf(ev) !== -1) return false;
      if (isObjectLike(ev) && consumedSet.has(ev)) return false;
      if (active === null) {
        active = ev;
        return true;
      }
      if (maxQueue === 0) return false;
      queue.push(ev);
      if (queue.length > maxQueue) queue = queue.slice(queue.length - maxQueue);
      return true;
    },
    peek(): InstallPromptEventLike | null {
      return busy || installed ? null : active;
    },
    hasDeferred(): boolean {
      return !installed && active !== null;
    },
    consume(): InstallPromptEventLike | null {
      if (busy || installed || active === null) return null;
      const ev = active;
      active = null;
      busy = true;
      if (isObjectLike(ev)) consumedSet.add(ev);
      return ev;
    },
    release(): void {
      if (!busy) return;
      busy = false;
      if (!installed && active === null && queue.length > 0) {
        active = queue.shift() || null;
      }
    },
    markInstalled(): void {
      installed = true;
      active = null;
      queue = [];
      busy = false;
    },
    clear(): void {
      active = null;
      queue = [];
    },
    snapshot(): InstallPromptStoreSnapshot {
      const ql = queue.length;
      const has = !installed && active !== null;
      return {
        hasDeferred: has,
        queueLength: ql,
        pendingCount: (has ? 1 : 0) + ql,
        busy,
        installed,
      };
    },
  };
}
