/**
 * tri-sites · 三站共用邀请卡引擎（2026-10-29 建，2027-01-01 纸感改版）
 * ─────────────────────────────────────────────────────────────
 * BoardDuel / MemoryDuel（/api/md/qr）等站的邀请/成绩卡。
 * 曾经是三套独立引擎（identity.js 式「三版修复互不回流」的坑已经
 * 踩过一次：memoryduel 的芯片截断修复不会自动回到 boardduel）。
 * 本模块把「Canvas 600×760 大图 + 弹窗（链接行/复制/保存/分享）」
 * 收敛为一份实现，各站只剩**薄封装**（拼参数 + 取译文）。
 *
 * 三样东西参数化（这正是各站差异的全部）：
 *   1. tone       —— 品牌配色（wood 棋盘琥珀 / indigo 靛蓝 /
 *                    forest 墨绿 / sky 数点蓝）
 *   2. url+qrSrc  —— 链接构造与二维码端点由调用方拼好传入
 *                    （boardduel /api/qr · memoryduel /api/md/qr）
 *   3. texts      —— 弹窗与 Canvas 的全部文案由调用方在**打开那一刻**
 *                    解析完毕传入。Canvas 是像素，i18n 的 MutationObserver
 *                    管不到；缺键烧裸 key 永不修复（铁律：判降级 + 英文兜底）。
 *
 * 2027-01-01 纸感改版（与 NumeriDuel 结果卡同一套纸张语言）：
 *   · 纸底 #F4F5F9 + 淡靛网格 + 柔光；白色圆角纸卡 + 双色顶条；三格白纸数据；
 *     底部深色品牌带（颜色随 tone 走）。卡面永远浅色，不随站点深浅主题翻转。
 *   · 六语定字号：品牌/标语/大数字/数据值都不按语言缩字号，放不下先缩字再省略；
 *     标语走均衡折行（wrapBalanced），列宽按「固定列」算死：
 *       有码 → 文字列 = 品牌带宽度 − 右列二维码预留（150）− 间距；
 *       无码 → 文字列 = 品牌带整宽，行动胶囊落在标语**下方**（不再与标语抢右半边，
 *              根治旧版「胶囊盖住标语词尾」）。
 *   · 二维码按 SVG viewBox 模块数取整数 cell，白盒四周留 3 模块 + SVG 自带 1 模块
 *     = 4 模块静区（旧版 116px 硬缩放得到 3.7px 非整数节距与 2.9 模块静区）。
 *   · 弹窗不再重复画小二维码行（卡面已有白盒码 + 链接行）：76px 小码既解不了码，
 *     又把弹窗撑高一截。
 *
 * 🔴 样式自注入：CSS 由本模块在首次打开时以 <style> 注入，**不存在
 *    独立的 css 文件** —— 根治 boardduel 10-26 那类「样式文件被谁
 *    import 决定弹窗有没有样式」的归属 bug，也免去 css 跨站同步。
 *
 * 消费方式（TS 仓库）：
 *   const m = await import(动态变量);   // 变量传 '/shared/invite-card.mjs'，
 *                                       // vite-ignore 注释让 vite 保留为运行时原生 ESM
 *   public/shared 与 fe-shared/shared 逐字节一致（sync-shared 门禁管）。
 */

/* ───────────────────────── 纸张与品牌配色 ─────────────────────────
   纸张常量与 NumeriDuel 结果卡同源（浅灰蓝作业纸 + 墨色字 + 白纸卡）。
   tone 三件套：band/bandTop = 底部深色品牌带；accent/accent2 = 顶条/下划线/
   行动胶囊/品牌标的双色渐变；chipBg/chipInk = 副标题签；glow = 纸面右上柔光；
   band 同时当「强调底上的墨色」（品牌标字、胶囊字），保证对比度。 */
const PAPER = '#F4F5F9';
const PAPER_GRID = 'rgba(55,48,163,.045)';
const PAPER_GRID_MAJOR = 'rgba(55,48,163,.085)';
const PAPER_COOL = 'rgba(79,70,229,.10)';
const CARD_BG = '#FFFFFF';
const CARD_LINE = '#E3E6F0';
const INK = '#15132E';
const MUTE = '#5B6079';
const SHADOW = 'rgba(30,27,57,.10)';
const BAND_SHADOW = 'rgba(30,27,75,.25)';

const THEME = {
  wood:   { band: '#2A1B0E', bandTop: '#3B2A16', accent: '#F59E0B', accent2: '#FBBF24', glow: 'rgba(245,158,11,.18)', chipBg: 'rgba(245,158,11,.14)', chipInk: '#92400E' },
  indigo: { band: '#1E1B4B', bandTop: '#2A2569', accent: '#818CF8', accent2: '#C7D2FE', glow: 'rgba(99,102,241,.16)', chipBg: 'rgba(79,70,229,.10)',  chipInk: '#3730A3' },
  forest: { band: '#0B2A1C', bandTop: '#123B29', accent: '#34D399', accent2: '#6EE7B7', glow: 'rgba(16,185,129,.15)', chipBg: 'rgba(5,150,105,.10)', chipInk: '#065F46' },
  sky:    { band: '#0B1B31', bandTop: '#10294A', accent: '#38BDF8', accent2: '#7DD3FC', glow: 'rgba(2,132,199,.15)',  chipBg: 'rgba(2,132,199,.10)', chipInk: '#075985' },
};

/* ───────────────────────── 样式（自注入） ─────────────────────────
   660px 盒模型倒推：画布 600 + wrap padding 10×2 + 卡片 padding 18×2
   + border 1×2 = 658 ≈ 660（boardduel 线上实测教训）。
   已删除旧版弹窗内的 76px 重复小二维码行（画布右列已有主码，无需二次扫码）。 */
const CSS = `
.fc-invite-overlay{position:fixed;inset:0;z-index:2147483100;display:none;align-items:center;justify-content:center;padding:16px;background:rgba(30,27,57,.58);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);overflow-y:auto}
.fc-invite-overlay.show{display:flex}
.fc-invite-overlay[hidden]{display:none!important}
body.fc-invite-open{overflow:hidden}
.fc-invite-card{width:100%;max-width:660px;max-height:92vh;overflow-y:auto;background:#FFFFFF;border:1px solid #E3E6F0;border-radius:24px;padding:20px 18px 18px;box-shadow:0 2px 4px rgba(30,27,57,.06),0 24px 60px -20px rgba(30,27,57,.40);animation:fc-invite-in .26s cubic-bezier(.34,1.4,.64,1) both;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
@keyframes fc-invite-in{from{opacity:0;transform:translateY(16px) scale(.95)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.fc-invite-card{animation:none}}
.fc-invite-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px}
.fc-invite-title{margin:0;font-weight:700;font-size:1.1rem;color:#15132E;letter-spacing:-.01em}
.fc-invite-x{border:0;background:#F1F2F7;color:#5B6079;width:34px;height:34px;border-radius:10px;font-size:1rem;line-height:1;cursor:pointer}
.fc-invite-x:hover{background:#E3E6F0;color:#15132E}
.fc-invite-canvas-wrap{display:flex;justify-content:center;margin-bottom:14px;background:#F4F5F9;border-radius:16px;padding:10px}
.fc-invite-canvas{width:100%;max-width:600px;height:auto;border-radius:14px;box-shadow:0 4px 14px rgba(30,27,57,.12)}
.fc-invite-url-row{display:flex;gap:8px;margin-bottom:10px}
.fc-invite-url{flex:1;min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.74rem;color:#5B6079;padding:9px 10px;border-radius:10px;border:1px solid #E3E6F0;background:#F4F5F9;text-overflow:ellipsis}
.fc-invite-btn{border:1px solid #E3E6F0;background:#FFFFFF;color:#15132E;font-size:.82rem;font-weight:600;padding:9px 14px;border-radius:10px;cursor:pointer;white-space:nowrap}
.fc-invite-btn:hover{background:#F1F2F7}
.fc-invite-actions{display:flex;gap:8px}
.fc-invite-actions .fc-invite-btn{flex:1}
.fc-invite-toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%) translateY(8px);background:#1E1B39;color:#F4F5F9;font-size:.82rem;padding:9px 16px;border-radius:999px;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;z-index:2147483200}
.fc-invite-toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
@media (max-width:380px){.fc-invite-card{max-width:100%;padding:18px 14px 16px;border-radius:20px}.fc-invite-canvas{max-width:100%}.fc-invite-actions{flex-wrap:wrap}}
html[data-theme="dark"] .fc-invite-overlay{background:rgba(6,6,18,.72)}
html[data-theme="dark"] .fc-invite-card{background:#1A1B2E;border-color:#2C2E45;box-shadow:0 2px 4px rgba(0,0,0,.35),0 24px 60px -20px rgba(0,0,0,.7)}
html[data-theme="dark"] .fc-invite-title{color:#F4F5F9}
html[data-theme="dark"] .fc-invite-x{background:#24263C;color:#9AA0BE}
html[data-theme="dark"] .fc-invite-x:hover{background:#2F3150;color:#F4F5F9}
html[data-theme="dark"] .fc-invite-canvas-wrap{background:#15162A}
html[data-theme="dark"] .fc-invite-url{background:#15162A;border-color:#2C2E45;color:#9AA0BE}
html[data-theme="dark"] .fc-invite-btn{background:#24263C;border-color:#2C2E45;color:#E0E7FF}
html[data-theme="dark"] .fc-invite-btn:hover{background:#2F3150}
`;

let styleInjected = false;
function ensureStyle() {
  if (styleInjected) return;
  try {
    const st = document.createElement('style');
    st.id = 'fc-invite-style';
    st.textContent = CSS;
    document.head.appendChild(st);
    styleInjected = true;
  } catch { /* 极老浏览器：卡片仍可用，只是无样式 */ }
}

/* ───────────────────────── 绘制工具 ───────────────────────── */

function roundRect(x, X, Y, W, H, R) {
  x.beginPath();
  x.moveTo(X + R, Y);
  x.arcTo(X + W, Y, X + W, Y + H, R);
  x.arcTo(X + W, Y + H, X, Y + H, R);
  x.arcTo(X, Y + H, X, Y, R);
  x.arcTo(X, Y, X + W, Y, R);
  x.closePath();
}

/** 横向双色渐变（顶条 / 荧光笔下划线 / 行动胶囊共用） */
function hGrad(x, x0, x1, c0, c1) {
  const g = x.createLinearGradient(x0, 0, x1, 0);
  g.addColorStop(0, c0);
  g.addColorStop(1, c1);
  return g;
}

/** 载入图片为 HTMLImageElement（失败返回 null，不阻塞整卡渲染） */
function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    if (!/^data:/i.test(src)) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** 站点字体栈：西文用站点 webfont，CJK 回落系统黑体（webfont 只含拉丁子集） */
const DISP = '"Space Grotesk", "Sora", "PingFang SC", "Hiragino Sans", "Microsoft YaHei", "Yu Gothic", system-ui, sans-serif';
const BODY = '"Sora", "PingFang SC", "Hiragino Sans", "Microsoft YaHei", "Yu Gothic", system-ui, sans-serif';

function fontOf(weight, size, family) {
  return `${weight} ${size}px ${family}`;
}

function textWidth(x, text, weight, size, family) {
  x.font = fontOf(weight, size, family);
  return x.measureText(String(text)).width;
}

/** 单行自适应字号：从 size 往下试，直到宽度落进 maxW（下限 min）。 */
function fitSize(x, text, weight, size, family, maxW, min) {
  let s = size;
  x.font = fontOf(weight, s, family);
  while (s > min && x.measureText(String(text)).width > maxW) {
    s = Math.round((s - 1) * 10) / 10;
    x.font = fontOf(weight, s, family);
  }
  return s;
}

/** 单行超宽兜底：缩到下限仍放不下才截断 + 省略号（不再静默 slice 破相） */
function ellipsize(x, text, weight, size, family, maxW) {
  x.font = fontOf(weight, size, family);
  const s = String(text);
  if (x.measureText(s).width <= maxW) return s;
  const chars = Array.from(s);
  while (chars.length > 1 && x.measureText(chars.join('') + '…').width > maxW) chars.pop();
  return chars.join('') + '…';
}

/** 按空格折行；单个词超宽时退化为逐字硬折（CJK 长串无空格时走这条路）。 */
function wrapLines(x, text, weight, size, family, maxW) {
  x.font = fontOf(weight, size, family);
  const words = String(text).split(/\s+/).filter((w) => w.length > 0);
  const lines = [];
  let cur = '';
  const flush = () => { if (cur) { lines.push(cur); cur = ''; } };
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (x.measureText(cand).width <= maxW) { cur = cand; continue; }
    flush();
    if (x.measureText(w).width <= maxW) { cur = w; continue; }
    let piece = '';
    for (const ch of Array.from(w)) {
      if (piece && x.measureText(piece + ch).width > maxW) { lines.push(piece); piece = ''; }
      piece += ch;
    }
    cur = piece;
  }
  flush();
  return lines.length ? lines : [String(text)];
}

/**
 * 均衡折行：先求最少行数，再在同为最少行的断法里挑「最宽行最窄、各行最匀称」的一种。
 * 结尾的箭头（→ / ->）与前一个词粘连，保证箭头永远不会被单独甩到下一行。
 * 整段放得下就原样一行；单词本身超宽（无空格 CJK 长串）回退 wrapLines 逐字硬折。
 */
function wrapBalanced(x, text, weight, size, family, maxW) {
  x.font = fontOf(weight, size, family);
  const raw = String(text).split(/\s+/).filter((w) => w.length > 0);
  if (!raw.length) return [String(text)];
  const tokens = [];
  for (const w of raw) {
    if (tokens.length && (w === '→' || w === '->')) tokens[tokens.length - 1] += ' ' + w;
    else tokens.push(w);
  }
  const n = tokens.length;
  const wToken = (i) => x.measureText(tokens[i]).width;
  const wRange = (i, j) => x.measureText(tokens.slice(i, j + 1).join(' ')).width;
  if (wRange(0, n - 1) <= maxW) return [tokens.join(' ')];

  let minLines = 1;
  let cur = 0;
  for (let i = 0; i < n; i++) {
    const w = wToken(i);
    if (w > maxW) return wrapLines(x, text, weight, size, family, maxW);
    const add = cur === 0 ? w : cur + x.measureText(' ' + tokens[i]).width;
    if (add > maxW) { minLines += 1; cur = w; } else { cur = add; }
  }
  if (n > 16) return wrapLines(x, text, weight, size, family, maxW); // 断点枚举上限保护（CTA 类短句远小于此）

  let bestLines = null;
  let bestScore = Number.POSITIVE_INFINITY;
  const combos = 1 << (n - 1);
  for (let mask = 0; mask < combos; mask++) {
    let bits = 0;
    for (let i = 0; i < n - 1; i++) if (mask & (1 << i)) bits++;
    if (bits + 1 !== minLines) continue;
    const lines = [];
    const widths = [];
    let start = 0;
    let ok = true;
    for (let i = 0; i < n; i++) {
      if (i !== n - 1 && !(mask & (1 << i))) continue;
      const w = wRange(start, i);
      if (w > maxW) { ok = false; break; }
      lines.push(tokens.slice(start, i + 1).join(' '));
      widths.push(w);
      start = i + 1;
    }
    if (!ok) continue;
    const mx = Math.max.apply(null, widths);
    const mn = Math.min.apply(null, widths);
    const score = mx * 4 + (mx - mn);
    if (score < bestScore) { bestScore = score; bestLines = lines; }
  }
  return bestLines || wrapLines(x, text, weight, size, family, maxW);
}

/* ───────────────────────── 二维码 ───────────────────────── */

/**
 * 二维码白盒版式：按 SVG viewBox（= 模块数 + 两侧各 1 模块白边）取整数 cell。
 * 白盒四周再补 3 模块 → 暗模块到白盒边 = 1（SVG 自带）+ 3 = 4 模块静区（规范下限）。
 * 节距 = 整数 cell 像素，每个模块落在整数像素格上，不再被 116/31 这种非整数倍缩放糊边。
 */
function qrBox(vb, maxBox) {
  for (const cell of [4, 3, 2, 1]) {
    const pad = 3 * cell;
    const box = vb * cell + pad * 2;
    if (box <= maxBox) return { cell, pad, box };
  }
  return null;
}

/** 从 SVG 源码解析 viewBox 边长（只接受正方形、整数、合理范围的二维码画布） */
function parseViewBox(text) {
  const m = /viewBox\s*=\s*["']\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(String(text));
  if (!m) return 0;
  const w = parseFloat(m[3]);
  const h = parseFloat(m[4]);
  if (!(w > 20 && w <= 185) || Math.abs(w - h) > 0.01) return 0;
  const r = Math.round(w);
  return Math.abs(w - r) < 0.01 ? r : 0;
}

/**
 * 载入二维码并解析模块数：同源 fetch 取 SVG 文本 → 解析 viewBox → 用 data: URL 载图
 * （memoryduel 的 CSP img-src 不含 blob:，data: 两站都放行）。
 * fetch 被拦/离线/非 SVG → 退回 old 路径直接按图载入（vb=0 → 旧版画法兜底）。
 */
async function loadQr(src) {
  if (!src) return null;
  let vb = 0;
  let img = null;
  try {
    const res = await fetch(src, { credentials: 'same-origin' });
    if (res && res.ok) {
      const txt = await res.text();
      vb = parseViewBox(txt);
      if (vb) img = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(txt));
    }
  } catch { /* fetch 被 CSP/离线拦住 → 走 <img> 直载兜底 */ }
  if (!img) { vb = 0; img = await loadImage(src); }
  return img ? { img, vb } : null;
}

/* ───────────────────────── Canvas 绘制 ───────────────────────── */

/**
 * 把邀请/成绩卡画到 canvas 上。
 * @param {HTMLCanvasElement} canvas 600×760
 * @param {object} cfg 见 openInviteCard。qrSrc 为空或加载失败 → 画行动胶囊，版式不塌。
 */
export async function renderInviteCard(canvas, cfg) {
  const T = THEME[cfg.tone] || THEME.indigo;
  const W = canvas.width;   // 600
  const H = canvas.height;  // 760
  const x = canvas.getContext('2d');
  if (!x) return;

  // 等字体，避免 measureText 拿到 fallback 宽度
  try { await (document).fonts?.ready; } catch { /* noop */ }

  const cx = W / 2;
  x.textAlign = 'left';
  x.textBaseline = 'alphabetic';

  /* ── 1. 纸底：作业纸 + 淡靛网格 + 两处柔光（右上 tone 柔光 / 左下冷靛） ── */
  x.fillStyle = PAPER;
  x.fillRect(0, 0, W, H);

  const glow = x.createRadialGradient(W - 24, 0, 10, W - 24, 0, 330);
  glow.addColorStop(0, T.glow);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = glow;
  x.fillRect(0, 0, W, H);

  const cool = x.createRadialGradient(8, H, 8, 8, H, 300);
  cool.addColorStop(0, PAPER_COOL);
  cool.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = cool;
  x.fillRect(0, 0, W, H);

  x.lineWidth = 1;
  for (let i = 0; i <= W; i += 24) {
    x.strokeStyle = i % 120 === 0 ? PAPER_GRID_MAJOR : PAPER_GRID;
    x.beginPath();
    x.moveTo(i + 0.5, 0);
    x.lineTo(i + 0.5, H);
    x.stroke();
  }
  for (let j = 0; j <= H; j += 24) {
    x.strokeStyle = j % 120 === 0 ? PAPER_GRID_MAJOR : PAPER_GRID;
    x.beginPath();
    x.moveTo(0, j + 0.5);
    x.lineTo(W, j + 0.5);
    x.stroke();
  }

  /* ── 2. 页头：品牌标 + 字标（左）· 场景胶囊 cfg.title（右） ── */
  const headMid = 52;
  const brandTxt = String(cfg.brand || '');
  let headTextX = 34;
  let headBrandW = 0;
  if (brandTxt) {
    const mk = 42;
    const mkX = 34;
    const mkY = headMid - mk / 2;
    x.save();
    x.shadowColor = 'rgba(30,27,57,.22)';
    x.shadowBlur = 10;
    x.shadowOffsetY = 4;
    roundRect(x, mkX, mkY, mk, mk, 12);
    x.fillStyle = hGrad(x, mkX, mkX + mk, T.accent, T.accent2);
    x.fill();
    x.restore();
    const glyph = Array.from(brandTxt.trim())[0] || '·';
    x.fillStyle = T.band;
    x.font = fontOf(800, 24, DISP);
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(glyph.toUpperCase(), mkX + mk / 2, mkY + mk / 2 + 1);
    x.textAlign = 'left';
    x.textBaseline = 'alphabetic';

    headTextX = 88;
    const bs = fitSize(x, brandTxt, 700, 26, DISP, 328, 15);
    headBrandW = textWidth(x, brandTxt, 700, bs, DISP);
    x.fillStyle = INK;
    x.font = fontOf(700, bs, DISP);
    x.fillText(brandTxt, headTextX, headMid + 9);
  }

  const titleTxt = String(cfg.title || '');
  if (titleTxt) {
    const maxW = Math.max(96, 566 - (headTextX + headBrandW + 16) - 36);
    const ts = fitSize(x, titleTxt, 600, 16, BODY, maxW, 11);
    const tShow = ellipsize(x, titleTxt, 600, ts, BODY, maxW);
    const tw = textWidth(x, tShow, 600, ts, BODY);
    const pilW = tw + 36;
    const pilH = 36;
    const px = 566 - pilW;
    const py = headMid - pilH / 2;
    x.save();
    x.shadowColor = SHADOW;
    x.shadowBlur = 8;
    x.shadowOffsetY = 2;
    roundRect(x, px, py, pilW, pilH, pilH / 2);
    x.fillStyle = CARD_BG;
    x.fill();
    x.restore();
    roundRect(x, px, py, pilW, pilH, pilH / 2);
    x.strokeStyle = CARD_LINE;
    x.lineWidth = 1.5;
    x.stroke();
    x.fillStyle = T.chipInk;
    x.font = fontOf(600, ts, BODY);
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(tShow, px + pilW / 2, py + pilH / 2 + 1);
    x.textAlign = 'left';
    x.textBaseline = 'alphabetic';
  }

  /* ── 3. 主纸卡：白卡 + 双色顶条 + 副标题签 + 大数字 + 荧光笔下划线 + 说明标签 ── */
  const PX = 34, PY = 96, PW = 532, PH = 282, PR = 24;
  x.save();
  x.shadowColor = SHADOW;
  x.shadowBlur = 26;
  x.shadowOffsetY = 10;
  roundRect(x, PX, PY, PW, PH, PR);
  x.fillStyle = CARD_BG;
  x.fill();
  x.restore();
  roundRect(x, PX, PY, PW, PH, PR);
  x.strokeStyle = CARD_LINE;
  x.lineWidth = 1.5;
  x.stroke();
  x.save();
  roundRect(x, PX, PY, PW, PH, PR);
  x.clip();
  x.fillStyle = hGrad(x, PX, PX + PW, T.accent, T.accent2);
  x.fillRect(PX, PY, PW, 6);
  x.restore();

  const subTxt = String(cfg.subtitle || '');
  if (subTxt) {
    const ss = fitSize(x, subTxt, 600, 16, BODY, 452 - 34, 11);
    const sShow = ellipsize(x, subTxt, 600, ss, BODY, 452 - 34);
    const sw = textWidth(x, sShow, 600, ss, BODY);
    const chipW = sw + 34;
    const chipH = 32;
    const chX = cx - chipW / 2;
    const chY = PY + 28;
    roundRect(x, chX, chY, chipW, chipH, chipH / 2);
    x.fillStyle = T.chipBg;
    x.fill();
    x.fillStyle = T.chipInk;
    x.font = fontOf(600, ss, BODY);
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(sShow, cx, chY + chipH / 2 + 1);
    x.textAlign = 'left';
    x.textBaseline = 'alphabetic';
  }

  const bigTxt = cfg.big ? String(cfg.big) : '';
  const bigBase = PY + 186;
  if (bigTxt) {
    const bs = fitSize(x, bigTxt, 800, 96, DISP, 452, 40);
    const bw = textWidth(x, bigTxt, 800, bs, DISP);
    x.fillStyle = INK;
    x.font = fontOf(800, bs, DISP);
    x.textAlign = 'center';
    x.fillText(bigTxt, cx, bigBase);
    x.textAlign = 'left';
    // 荧光笔下划线：宽度跟字走（过宽截到内容区）
    const uw = Math.min(452, bw + 24);
    x.fillStyle = hGrad(x, cx - uw / 2, cx + uw / 2, T.accent, T.accent2);
    roundRect(x, cx - uw / 2, bigBase + 14, uw, 7, 3.5);
    x.fill();
  }

  const blTxt = cfg.bigLabel ? String(cfg.bigLabel) : '';
  if (blTxt) {
    const ls = fitSize(x, blTxt, 600, 22, BODY, 452, 13);
    const lShow = ellipsize(x, blTxt, 600, ls, BODY, 452);
    x.fillStyle = MUTE;
    x.font = fontOf(600, ls, BODY);
    x.textAlign = 'center';
    x.fillText(lShow, cx, bigTxt ? bigBase + 62 : PY + 170);
    x.textAlign = 'left';
  }

  /* ── 4. 三格数据：白纸卡（3 等分）── */
  const stats = (cfg.stats || []).slice(0, 3);
  const tileY = 394, tileH = 92, tileW = 170, tileGap = 11;
  stats.forEach((s, i) => {
    const tx = 34 + i * (tileW + tileGap);
    x.save();
    x.shadowColor = SHADOW;
    x.shadowBlur = 14;
    x.shadowOffsetY = 4;
    roundRect(x, tx, tileY, tileW, tileH, 18);
    x.fillStyle = CARD_BG;
    x.fill();
    x.restore();
    roundRect(x, tx, tileY, tileW, tileH, 18);
    x.strokeStyle = CARD_LINE;
    x.lineWidth = 1.5;
    x.stroke();

    const lbl = String(s[0] ?? '');
    const val = String(s[1] ?? '');
    x.textAlign = 'center';
    x.textBaseline = 'alphabetic';
    const ls = fitSize(x, lbl, 600, 15, BODY, tileW - 24, 10);
    const lShow = ellipsize(x, lbl, 600, ls, BODY, tileW - 24);
    x.fillStyle = MUTE;
    x.font = fontOf(600, ls, BODY);
    x.fillText(lShow, tx + tileW / 2, tileY + 34);

    const vs = fitSize(x, val, 700, 32, DISP, tileW - 22, 14);
    const vShow = ellipsize(x, val, 700, vs, DISP, tileW - 22);
    x.fillStyle = INK;
    x.font = fontOf(700, vs, DISP);
    x.fillText(vShow, tx + tileW / 2, tileY + 74);
    x.textAlign = 'left';
  });

  /* ── 5. 底部品牌带：左 = 品牌 + 均衡折行标语（+ 无码态行动胶囊），右 = 二维码 ──
     🔴 二维码先加载、再决定右列：端点拉不到（离线/worker 抖动）→ 无码态。
     列宽按「有码固定预留 150px / 无码整宽」算死，任何语言、任何码版本都不叠字。 */
  const BX = 34, BY = 508, BW = 532, BH = 200, BR = 24;
  const padX = 28;
  const textX = BX + padX;
  const QR_COL = 150;

  let qr = null;
  if (cfg.qrSrc) qr = await loadQr(cfg.qrSrc);
  const showQr = !!(qr && qr.img);
  // 双态标语：有码 → scanText；无码 → noQrText（缺省回落 ctaText / scanText）
  const slogan = String(showQr ? cfg.scanText : (cfg.noQrText || cfg.ctaText || cfg.scanText)) || '';
  const cta = !showQr && cfg.ctaText ? String(cfg.ctaText) : '';

  x.save();
  x.shadowColor = BAND_SHADOW;
  x.shadowBlur = 22;
  x.shadowOffsetY = 10;
  roundRect(x, BX, BY, BW, BH, BR);
  x.fillStyle = T.band;
  x.fill();
  x.restore();
  x.save();
  roundRect(x, BX, BY, BW, BH, BR);
  x.clip();
  const bandG = x.createLinearGradient(BX, BY, BX + BW, BY + BH);
  bandG.addColorStop(0, T.bandTop);
  bandG.addColorStop(1, T.band);
  x.fillStyle = bandG;
  x.fillRect(BX, BY, BW, BH);
  x.restore();

  if (showQr) {
    const lay = qr.vb ? qrBox(qr.vb, QR_COL) : null;
    if (lay) {
      const boxX = BX + BW - 20 - lay.box;
      const boxY = BY + Math.floor((BH - lay.box) / 2);
      x.save();
      x.shadowColor = 'rgba(0,0,0,.28)';
      x.shadowBlur = 14;
      x.shadowOffsetY = 4;
      roundRect(x, boxX, boxY, lay.box, lay.box, 12);
      x.fillStyle = '#FFFFFF';
      x.fill();
      x.restore();
      // 整幅 viewBox 按整数 cell 铺——模块边界落在整数像素，节距 = cell px
      x.drawImage(qr.img, boxX + lay.pad, boxY + lay.pad, qr.vb * lay.cell, qr.vb * lay.cell);
    } else {
      // 拿不到整数 viewBox（端点被拦/异常 SVG）：退回整图 116px + 7px 白边兜底
      const lsize = 116, lbox = lsize + 14;
      const boxX = BX + BW - 20 - lbox;
      const boxY = BY + Math.floor((BH - lbox) / 2);
      roundRect(x, boxX, boxY, lbox, lbox, 12);
      x.fillStyle = '#FFFFFF';
      x.fill();
      x.drawImage(qr.img, boxX + 7, boxY + 7, lsize, lsize);
    }
  }

  // 文字列：有码 = 品牌带右列按最大白盒 150 预留（白色盒小一点（如 123）时断行位置也不变）；
  //         无码 = 整宽，行动胶囊另起一行落在标语下方。
  const textMax = showQr ? (BX + BW - 20 - QR_COL) - 14 - textX : (BX + BW - padX) - textX;
  const BRAND_S = 26, SLOGAN_S = 16, CTA_S = 17;
  const lhBrand = Math.round(BRAND_S * 1.4);
  const lhSlogan = Math.round(SLOGAN_S * 1.5);
  const pillH = 46;

  let brandBand = '';
  let bsBand = BRAND_S;
  if (brandTxt) {
    bsBand = fitSize(x, brandTxt, 800, BRAND_S, DISP, textMax, 16);
    brandBand = ellipsize(x, brandTxt, 800, bsBand, DISP, textMax);
  }
  const slogLines = slogan ? wrapBalanced(x, slogan, 500, SLOGAN_S, BODY, textMax) : [];
  let ctaShow = '';
  let ctaS = CTA_S;
  if (cta) {
    ctaS = fitSize(x, cta, 700, CTA_S, DISP, textMax - 48, 13);
    ctaShow = ellipsize(x, cta, 700, ctaS, DISP, textMax - 48);
  }
  const pillW = ctaShow ? textWidth(x, ctaShow, 700, ctaS, DISP) + 48 : 0;

  const gapBS = brandBand && slogLines.length ? 6 : 0;
  const gapSC = slogLines.length && ctaShow ? 14 : 0;
  const blockH = (brandBand ? lhBrand : 0) + gapBS + slogLines.length * lhSlogan + (ctaShow ? gapSC + pillH : 0);
  let ty = BY + Math.floor((BH - blockH) / 2);

  if (brandBand) {
    x.fillStyle = T.accent2;
    x.font = fontOf(800, bsBand, DISP);
    x.fillText(brandBand, textX, ty + Math.round(lhBrand * 0.78));
    ty += lhBrand + gapBS;
  }
  if (slogLines.length) {
    x.fillStyle = 'rgba(255,255,255,.80)';
    x.font = fontOf(500, SLOGAN_S, BODY);
    for (const line of slogLines) {
      x.fillText(line, textX, ty + Math.round(lhSlogan * 0.74));
      ty += lhSlogan;
    }
  }
  if (ctaShow) {
    ty += gapSC;
    roundRect(x, textX, ty, pillW, pillH, pillH / 2);
    x.fillStyle = hGrad(x, textX, textX + pillW, T.accent, T.accent2);
    x.fill();
    x.fillStyle = T.band;
    x.font = fontOf(700, ctaS, DISP);
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(ctaShow, textX + pillW / 2, ty + pillH / 2 + 1);
    x.textAlign = 'left';
    x.textBaseline = 'alphabetic';
  }

  // 底部出处（卡片自带出处，不依赖弹窗的链接框）
  x.fillStyle = MUTE;
  x.font = fontOf(500, 15, BODY);
  x.textAlign = 'center';
  x.fillText(String(cfg.domain || ''), cx, 738);
  x.textAlign = 'left';
}

/* ───────────────────────── 弹窗 ───────────────────────── */

let root = null;
let current = null;

const $sel = (sel) => document.querySelector(sel);

export function closeInviteCard() {
  if (!root) return;
  root.classList.remove('show');
  root.hidden = true;
  document.body.classList.remove('fc-invite-open');
}

function mount() {
  const el = document.createElement('div');
  el.className = 'fc-invite-overlay';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.hidden = true;
  el.innerHTML = `
    <div class="fc-invite-card">
      <div class="fc-invite-head">
        <h3 class="fc-invite-title"></h3>
        <button type="button" class="fc-invite-x" data-role="x">✕</button>
      </div>

      <div class="fc-invite-canvas-wrap"><canvas class="fc-invite-canvas" width="600" height="760"></canvas></div>

      <div class="fc-invite-url-row">
        <input class="fc-invite-url" readonly>
        <button type="button" class="fc-invite-btn" data-role="copy"></button>
      </div>

      <div class="fc-invite-actions">
        <button type="button" class="fc-invite-btn" data-role="download"></button>
        <button type="button" class="fc-invite-btn" data-role="system"></button>
      </div>
    </div>`;

  document.body.appendChild(el);

  const q = (role) => el.querySelector(`.fc-invite-card [data-role="${role}"]`);

  el.addEventListener('click', (e) => { if (e.target === el) closeInviteCard(); });
  q('x').addEventListener('click', closeInviteCard);
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeInviteCard(); });

  q('copy').addEventListener('click', async () => {
    const v = $sel('.fc-invite-url')?.value || '';
    if (!v) return;
    try { await navigator.clipboard.writeText(v); toastMsg(current?.texts?.copied || 'Link copied'); }
    catch { toastMsg(current?.texts?.copyFailed || 'Copy failed'); }
  });

  q('download').addEventListener('click', () => {
    const c = $sel('.fc-invite-canvas');
    if (!c) return;
    const a = document.createElement('a');
    const slug = String(current?.big || 'share').replace(/[^\w-]/g, '') || 'share';
    a.download = `${current?.fileBase || 'invite'}-${slug}.png`;
    a.href = c.toDataURL('image/png');
    a.click();
    toastMsg(current?.texts?.saved || 'Image saved');
  });

  q('system').addEventListener('click', () => {
    const v = $sel('.fc-invite-url')?.value || '';
    const d = current;
    if (navigator.share) {
      navigator.share({ title: d?.title || d?.brand || '', text: d?.subtitle || '', url: v }).catch(() => {});
    } else {
      navigator.clipboard?.writeText(v).then(
        () => toastMsg(d?.texts?.copied || 'Link copied'),
        () => toastMsg(d?.texts?.copyFailed || 'Copy failed'));
    }
  });

  return el;
}

/** toast：站点传了 cfg.toast 用站点原生，否则用内置胶囊 */
function toastMsg(msg) {
  if (current?.toast) { try { current.toast(msg); } catch { /* noop */ } return; }
  try {
    let el = document.querySelector('.fc-invite-toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'fc-invite-toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 1800);
  } catch { /* noop */ }
}

/**
 * 打开邀请卡弹窗。
 * @param {object} cfg
 *   title/subtitle/big/bigLabel  —— Canvas 大图文案（调用方已解析好译文）
 *   stats                        —— [[label, value]] ×3
 *   url                          —— 邀请链接（复制/系统分享用）
 *   qrSrc                        —— 服务端二维码 URL；null → Canvas 画 CTA 胶囊（判降级，不烧破图）
 *   tone                         —— 'wood' | 'indigo' | 'forest' | 'sky'
 *   brand / domain               —— 页头品牌字标 + 底部域名
 *   scanText / ctaText / noQrText —— 品牌带文案（有码标语 / 行动胶囊 / 无码标语）
 *   fileBase                     —— 下载文件名前缀
 *   texts                        —— { copy, copied, copyFailed, save, saved,
 *                                   share, close, linkAria }（qrMain/qrSub 为历史字段，
 *                                   弹窗已不再画二维码行，传了也不影响）
 *   toast                        —— 可选，站点原生 toast(msg)；缺省用内置
 */
export async function openInviteCard(cfg) {
  current = cfg;
  ensureStyle();
  if (!root) root = mount();

  const canvas = $sel('.fc-invite-canvas');
  const urlInput = $sel('.fc-invite-url');
  const titleEl = $sel('.fc-invite-title');
  const T = cfg.texts || {};

  if (titleEl) titleEl.textContent = cfg.title || '';
  if (urlInput) urlInput.value = cfg.url || '';
  const xBtn = root.querySelector('.fc-invite-x');
  if (xBtn) xBtn.setAttribute('aria-label', T.close || 'Close');
  if (urlInput) urlInput.setAttribute('aria-label', T.linkAria || 'Share link');
  const cBtn = root.querySelector('[data-role="copy"]');
  if (cBtn) cBtn.textContent = `📋 ${T.copy || 'Copy'}`;
  const dBtn = root.querySelector('[data-role="download"]');
  if (dBtn) dBtn.textContent = `⬇ ${T.save || 'Save Image'}`;
  const sBtn = root.querySelector('[data-role="system"]');
  if (sBtn) sBtn.textContent = `💬 ${T.share || 'Share'}`;

  root.hidden = false;
  root.classList.add('show');
  document.body.classList.add('fc-invite-open');
  root.querySelector('.fc-invite-x')?.focus();

  if (canvas) await renderInviteCard(canvas, cfg);
}
