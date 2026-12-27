/**
 * capabilities-core.ts · E4-06 设备能力检测「零 DOM 纯逻辑」共享核心
 * - 单一事实源：eyetoolkit/fe-shared/shared/capabilities-core.ts，各站经标准 sync-shared.mjs 同步
 * - 统一能力位掩码与布尔快照：canVibrate、canFullscreen、prefersReducedMotion、pointerCoarse、displayMode
 * - 纯函数 + 环境注入参数（winLike/docLike 由调用方显式传入，零顶层 DOM 副作用），Node 可直接单测
 */
export const CAP_CAN_VIBRATE = 1;
export const CAP_CAN_FULLSCREEN = 2;
export const CAP_PREFERS_REDUCED_MOTION = 4;
export const CAP_POINTER_COARSE = 8;
export const CAP_DISPLAY_STANDALONE = 16;

export const CAP_HAPTICS_STORAGE_KEY = 'arena-haptics';
export const CAP_MOTION_STORAGE_KEY = 'arena-motion';
export const HAPTICS_TICK_MIN_MS = 10;
export const HAPTICS_TICK_MAX_MS = 15;
export const HAPTICS_TICK_DEFAULT_MS = 12;

export interface CapabilityEnvInput {
  canVibrate: boolean;
  canFullscreen: boolean;
  prefersReducedMotion: boolean;
  pointerCoarse: boolean;
  standalone: boolean;
}

export interface CapabilitySnapshot {
  flags: number;
  canVibrate: boolean;
  canFullscreen: boolean;
  prefersReducedMotion: boolean;
  pointerCoarse: boolean;
  standalone: boolean;
  displayMode: 'standalone' | 'browser';
}

export interface ReducedMotionSignals {
  attrMotion?: string | null;
  dataMotion?: string | null;
  lsMotion?: string | null;
  mediaReduce?: boolean;
}

/** navigator.vibrate 能力位纯判断（参数为 navigator 或注入的 navigator-like 对象） */
export function detectCanVibrate(navLike: unknown): boolean {
  try {
    if (!navLike || (typeof navLike !== 'object' && typeof navLike !== 'function')) return false;
    return 'vibrate' in (navLike as object) && typeof (navLike as { vibrate?: unknown }).vibrate === 'function';
  } catch {
    return false;
  }
}

/** Fullscreen API 能力位纯判断（参数为 document 或注入的 document-like 对象） */
export function detectCanFullscreen(docLike: unknown): boolean {
  try {
    if (!docLike || typeof docLike !== 'object') return false;
    const d = docLike as { documentElement?: unknown; fullscreenEnabled?: unknown };
    const el = d.documentElement as { requestFullscreen?: unknown } | null | undefined;
    if (!el || typeof el !== 'object') return false;
    if (!('requestFullscreen' in el) || typeof el.requestFullscreen !== 'function') return false;
    if (d.fullscreenEnabled === false) return false;
    return true;
  } catch {
    return false;
  }
}

/** 低动效信号合并：DOM data-motion 属性 / dataset / localStorage 偏好 / 系统媒体查询任一命中即视为低动效 */
export function detectPrefersReducedMotion(signals: ReducedMotionSignals | null | undefined): boolean {
  if (!signals) return false;
  return signals.attrMotion === 'reduced'
    || signals.dataMotion === 'reduced'
    || signals.lsMotion === 'reduced'
    || signals.mediaReduce === true;
}

/** standalone 信号合并：iOS navigator.standalone 或 matchMedia('(display-mode: standalone)') */
export function detectStandaloneSignals(signals: { navStandalone?: unknown; mediaStandalone?: boolean } | null | undefined): boolean {
  if (!signals) return false;
  return signals.navStandalone === true || signals.mediaStandalone === true;
}

export function parseHapticsEnabled(raw: string | null | undefined): boolean {
  return raw !== 'off';
}

export function formatHapticsStoredValue(enabled: boolean): string {
  return enabled ? 'on' : 'off';
}

/** 单次轻震时长收敛到 10–15ms 整数；非有限输入回退默认 12ms */
export function clampHapticDurationMs(ms: unknown): number {
  const n = typeof ms === 'number' ? ms : Number(ms);
  if (!Number.isFinite(n)) return HAPTICS_TICK_DEFAULT_MS;
  return Math.min(HAPTICS_TICK_MAX_MS, Math.max(HAPTICS_TICK_MIN_MS, Math.round(n)));
}

export function shouldFireHaptic(signals: { canVibrate: boolean; hapticsEnabled: boolean; reducedMotion: boolean }): boolean {
  return Boolean(signals && signals.canVibrate && signals.hapticsEnabled && !signals.reducedMotion);
}

export function detectCapabilityFlags(input: CapabilityEnvInput): number {
  if (!input) return 0;
  let flags = 0;
  if (input.canVibrate) flags |= CAP_CAN_VIBRATE;
  if (input.canFullscreen) flags |= CAP_CAN_FULLSCREEN;
  if (input.prefersReducedMotion) flags |= CAP_PREFERS_REDUCED_MOTION;
  if (input.pointerCoarse) flags |= CAP_POINTER_COARSE;
  if (input.standalone) flags |= CAP_DISPLAY_STANDALONE;
  return flags;
}

export function snapshotCapabilities(input: CapabilityEnvInput): CapabilitySnapshot {
  const canVibrate = Boolean(input && input.canVibrate);
  const canFullscreen = Boolean(input && input.canFullscreen);
  const prefersReducedMotion = Boolean(input && input.prefersReducedMotion);
  const pointerCoarse = Boolean(input && input.pointerCoarse);
  const standalone = Boolean(input && input.standalone);
  const norm: CapabilityEnvInput = { canVibrate, canFullscreen, prefersReducedMotion, pointerCoarse, standalone };
  return {
    flags: detectCapabilityFlags(norm),
    canVibrate,
    canFullscreen,
    prefersReducedMotion,
    pointerCoarse,
    standalone,
    displayMode: standalone ? 'standalone' : 'browser',
  };
}

function safeMatchMedia(win: unknown, query: string): boolean {
  try {
    const mm = (win as { matchMedia?: (q: string) => { matches?: boolean } | null } | null)?.matchMedia;
    if (typeof mm !== 'function') return false;
    return Boolean(mm.call(win, query)?.matches);
  } catch {
    return false;
  }
}

function safeGetItem(storageLike: unknown, key: string): string | null {
  try {
    if (!storageLike || typeof storageLike !== 'object') return null;
    const fn = (storageLike as { getItem?: unknown }).getItem;
    if (typeof fn !== 'function') return null;
    return fn.call(storageLike, key) as string | null;
  } catch {
    return null;
  }
}

/** 从注入的 winLike/docLike 采集环境信号（纯读取、异常静默），再交给纯快照函数组装 */
export function collectCapabilityEnv(winLike: unknown, docLike?: unknown): CapabilityEnvInput {
  const w = (winLike || null) as {
    navigator?: unknown;
    document?: { documentElement?: unknown } | null;
    localStorage?: unknown;
  } | null;
  const doc: { documentElement?: unknown } | null = ((docLike !== undefined ? docLike : w?.document) || null) as { documentElement?: unknown } | null;
  const nav = w ? w.navigator : null;
  const de = (doc && doc.documentElement) as {
    dataset?: { motion?: string } | undefined;
    getAttribute?: (k: string) => string | null;
  } | undefined;

  let attrMotion: string | null = null;
  try {
    attrMotion = de && typeof de.getAttribute === 'function' ? de.getAttribute('data-motion') : null;
  } catch { attrMotion = null; }
  let dataMotion: string | null = null;
  try {
    dataMotion = de && de.dataset ? String(de.dataset.motion || '') || null : null;
  } catch { dataMotion = null; }
  const lsMotion = safeGetItem(w ? w.localStorage : null, CAP_MOTION_STORAGE_KEY);
  const mediaReduce = safeMatchMedia(w, '(prefers-reduced-motion: reduce)');
  let navStandalone: unknown = false;
  try {
    navStandalone = (nav as { standalone?: unknown } | null | undefined)?.standalone;
  } catch { navStandalone = false; }

  return {
    canVibrate: detectCanVibrate(nav),
    canFullscreen: detectCanFullscreen(doc),
    prefersReducedMotion: detectPrefersReducedMotion({ attrMotion, dataMotion, lsMotion, mediaReduce }),
    pointerCoarse: safeMatchMedia(w, '(pointer: coarse)'),
    standalone: detectStandaloneSignals({ navStandalone, mediaStandalone: safeMatchMedia(w, '(display-mode: standalone)') }),
  };
}
