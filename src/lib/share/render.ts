/**
 * @file render.ts
 * @description Deterministic Canvas 2D renderer for TypeRead share cards.
 *
 * We intentionally avoid DOM-to-image libraries: the app relies on color-mix(), backdrop-filter and
 * liquid-glass styles which those libraries cannot reproduce. Drawing directly gives crisp, themed,
 * offline output that is identical across macOS (WKWebView) and Windows (WebView2).
 */

import type { ThemeDefinition } from "../../theme";
import type { KeyAccuracy, KeyboardLayoutDefinition, WpmSample } from "../../types";
import {
  SHARE_SITE_URL,
  formatHours,
  type AchievementSharePayload,
  type BookSharePayload,
  type PassportSharePayload,
  type SessionSharePayload,
  type ShareCardPayload,
  type ShareOptions,
} from "./payloads";

export const SHARE_CARD_SIZES = {
  landscape: { width: 1200, height: 675 },
  square: { width: 1080, height: 1080 },
} as const;

export const SHARE_CARD_SCALE = 2;

const UI_FONT = '"Inter Variable", "Inter", system-ui, -apple-system, sans-serif';
const DEFAULT_MONO_FONT = '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace';

export interface RenderContext {
  theme: ThemeDefinition;
  options: ShareOptions;
  /** CSS font stack for numbers (defaults to JetBrains Mono). */
  monoFont?: string;
  /** Pre-loaded cover image for book cards. */
  coverImage?: CanvasImageSource | null;
}

interface Palette {
  bg: string;
  panel: string;
  panelSoft: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  accentFg: string;
  accentSoft: string;
  success: string;
  danger: string;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Ctx = CanvasRenderingContext2D;

// ---------------------------------------------------------------------------
// Color helpers
// ---------------------------------------------------------------------------

type RGBA = [number, number, number, number];

export function parseColor(color: string): RGBA | null {
  const value = color.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(value);
  if (hex) {
    let raw = hex[1];
    if (raw.length === 3 || raw.length === 4) raw = raw.split("").map((c) => c + c).join("");
    if (raw.length !== 6 && raw.length !== 8) return null;
    const a = raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1;
    return [parseInt(raw.slice(0, 2), 16), parseInt(raw.slice(2, 4), 16), parseInt(raw.slice(4, 6), 16), a];
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(value);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  }
  return null;
}

function toCss([r, g, b, a]: RGBA): string {
  const round = (n: number) => Math.round(Math.max(0, Math.min(255, n)));
  return a >= 1 ? `rgb(${round(r)}, ${round(g)}, ${round(b)})` : `rgba(${round(r)}, ${round(g)}, ${round(b)}, ${a.toFixed(3)})`;
}

/** Composites a (possibly translucent) color over an opaque base, returning an opaque color. */
export function solidify(color: string, base: string): string {
  const fg = parseColor(color);
  const bg = parseColor(base) ?? [12, 12, 13, 1];
  if (!fg) return color;
  const a = fg[3];
  return toCss([fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1]);
}

/** Returns the color with a new alpha. */
export function withAlpha(color: string, alpha: number): string {
  const c = parseColor(color);
  if (!c) return color;
  return toCss([c[0], c[1], c[2], alpha]);
}

function mix(a: string, b: string, t: number): string {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca || !cb) return a;
  return toCss([ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, ca[2] + (cb[2] - ca[2]) * t, 1]);
}

export function buildPalette(theme: ThemeDefinition): Palette {
  const bg = solidify(theme.background, "#0c0c0d");
  return {
    bg,
    panel: solidify(theme.panel, bg),
    panelSoft: solidify(theme.panelSoft, bg),
    border: solidify(theme.border, bg),
    text: solidify(theme.text, bg),
    muted: solidify(theme.textMuted, bg),
    accent: solidify(theme.accent, bg),
    accentFg: solidify(theme.accentForeground, bg),
    accentSoft: theme.accentSoft,
    success: solidify(theme.success, bg),
    danger: solidify(theme.danger, bg),
  };
}

// ---------------------------------------------------------------------------
// Drawing primitives
// ---------------------------------------------------------------------------

function setFont(ctx: Ctx, weight: number, size: number, family: string) {
  ctx.font = `${weight} ${size}px ${family}`;
}

function setTracking(ctx: Ctx, px: number) {
  // letterSpacing is supported in Safari 17+/Chromium 99+; silently ignore elsewhere.
  if ("letterSpacing" in ctx) {
    (ctx as Ctx & { letterSpacing: string }).letterSpacing = `${px}px`;
  }
}

function roundRect(ctx: Ctx, r: Rect, radius: number) {
  const rad = Math.min(radius, r.w / 2, r.h / 2);
  ctx.beginPath();
  ctx.moveTo(r.x + rad, r.y);
  ctx.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, rad);
  ctx.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, rad);
  ctx.arcTo(r.x, r.y + r.h, r.x, r.y, rad);
  ctx.arcTo(r.x, r.y, r.x + r.w, r.y, rad);
  ctx.closePath();
}

function fillPanel(ctx: Ctx, r: Rect, p: Palette, radius = 22, fill = p.panelSoft) {
  roundRect(ctx, r, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = p.border;
  ctx.stroke();
}

/** Truncates text with an ellipsis to fit `maxWidth`. */
export function ellipsize(ctx: Pick<Ctx, "measureText">, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(chars.slice(0, mid).join("").trimEnd() + "…").width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join("").trimEnd() + "…";
}

/** Word-wraps text into at most `maxLines` lines, ellipsizing the final line if needed. */
export function wrapText(
  ctx: Pick<Ctx, "measureText">,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const paragraphs = text.replace(/\r/g, "").split("\n");
  const lines: string[] = [];
  let truncated = false;
  outer: for (let pi = 0; pi < paragraphs.length; pi++) {
    const words = paragraphs[pi].split(/\s+/).filter(Boolean);
    let line = "";
    for (let wi = 0; wi < words.length; wi++) {
      const word = words[wi];
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth || !line) {
        line = candidate;
        continue;
      }
      lines.push(line);
      if (lines.length >= maxLines) {
        truncated = true;
        break outer;
      }
      line = word;
    }
    if (line) {
      lines.push(line);
      if (lines.length >= maxLines && (pi < paragraphs.length - 1)) {
        truncated = paragraphs.slice(pi + 1).some((pp) => pp.trim().length > 0);
        break;
      }
    }
    if (lines.length >= maxLines) break;
  }
  const result = lines.slice(0, maxLines).map((l) => (ctx.measureText(l).width > maxWidth ? ellipsize(ctx, l, maxWidth) : l));
  if (truncated && result.length > 0) {
    const last = result.length - 1;
    result[last] = ellipsize(ctx, `${result[last]}…`, maxWidth);
    if (!result[last].endsWith("…")) result[last] += "…";
  }
  return result;
}

function drawBackground(ctx: Ctx, w: number, h: number, p: Palette) {
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, w, h);

  const glowA = ctx.createRadialGradient(w * 0.92, h * 0.05, 0, w * 0.92, h * 0.05, Math.max(w, h) * 0.75);
  glowA.addColorStop(0, withAlpha(p.accent, 0.28));
  glowA.addColorStop(1, withAlpha(p.accent, 0));
  ctx.fillStyle = glowA;
  ctx.fillRect(0, 0, w, h);

  const glowB = ctx.createRadialGradient(w * 0.02, h * 1.0, 0, w * 0.02, h * 1.0, Math.max(w, h) * 0.6);
  glowB.addColorStop(0, withAlpha(p.accent, 0.14));
  glowB.addColorStop(1, withAlpha(p.accent, 0));
  ctx.fillStyle = glowB;
  ctx.fillRect(0, 0, w, h);

  // Subtle dot grid for texture.
  ctx.fillStyle = withAlpha(p.text, 0.05);
  for (let y = 24; y < h; y += 28) {
    for (let x = 24; x < w; x += 28) {
      ctx.fillRect(x, y, 2, 2);
    }
  }
}

function drawEyebrow(ctx: Ctx, text: string, x: number, y: number, color: string) {
  setFont(ctx, 700, 18, UI_FONT);
  setTracking(ctx, 4);
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text.toUpperCase(), x, y);
  setTracking(ctx, 0);
}

function drawFooter(ctx: Ctx, w: number, h: number, pad: number, p: Palette) {
  const y = h - pad + 6;
  // Logo mark: rounded square with a caret.
  const mark: Rect = { x: pad, y: y - 26, w: 32, h: 32 };
  roundRect(ctx, mark, 9);
  ctx.fillStyle = p.accent;
  ctx.fill();
  ctx.fillStyle = p.accentFg;
  setFont(ctx, 800, 20, UI_FONT);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("T", mark.x + mark.w / 2, mark.y + mark.h / 2 + 1);

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = p.text;
  setFont(ctx, 700, 22, UI_FONT);
  ctx.fillText("TypeRead", pad + 44, y - 3);

  ctx.textAlign = "right";
  ctx.fillStyle = p.muted;
  setFont(ctx, 600, 18, UI_FONT);
  ctx.fillText(SHARE_SITE_URL, w - pad, y - 3);
  ctx.textAlign = "left";
}

function drawStatTile(ctx: Ctx, r: Rect, label: string, value: string, p: Palette, mono: string, highlight = false) {
  fillPanel(ctx, r, p, 20, highlight ? mix(p.panelSoft, p.accent, 0.18) : p.panelSoft);
  if (highlight) {
    roundRect(ctx, r, 20);
    ctx.strokeStyle = p.accent;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  const innerPad = Math.round(Math.min(20, Math.max(12, r.h * 0.16)));
  const labelSize = r.h < 100 ? 12 : 14;
  setFont(ctx, 700, labelSize, UI_FONT);
  setTracking(ctx, r.h < 100 ? 2 : 2.5);
  ctx.fillStyle = p.muted;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(ellipsize(ctx, label.toUpperCase(), r.w - innerPad * 2), r.x + innerPad, r.y + innerPad + labelSize);
  setTracking(ctx, 0);

  // Value fills the space below the label, capped for large tiles.
  const valueSize = Math.max(18, Math.min(40, r.h - innerPad * 2 - labelSize - 10));
  setFont(ctx, 700, valueSize, mono);
  ctx.fillStyle = p.text;
  ctx.fillText(ellipsize(ctx, value, r.w - innerPad * 2), r.x + innerPad, r.y + r.h - innerPad);
}

function drawStatGrid(
  ctx: Ctx,
  r: Rect,
  stats: { label: string; value: string; highlight?: boolean }[],
  cols: number,
  p: Palette,
  mono: string,
  gap = 16,
) {
  const rows = Math.ceil(stats.length / cols);
  const tileW = (r.w - gap * (cols - 1)) / cols;
  const tileH = (r.h - gap * (rows - 1)) / rows;
  stats.forEach((s, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    drawStatTile(
      ctx,
      { x: r.x + col * (tileW + gap), y: r.y + row * (tileH + gap), w: tileW, h: tileH },
      s.label,
      s.value,
      p,
      mono,
      s.highlight,
    );
  });
}

function drawChips(ctx: Ctx, chips: { text: string; filled?: boolean }[], x: number, y: number, maxWidth: number, p: Palette) {
  setFont(ctx, 700, 16, UI_FONT);
  let cx = x;
  const h = 34;
  for (const chip of chips) {
    const label = ellipsize(ctx, chip.text, maxWidth - 32);
    const w = ctx.measureText(label).width + 32;
    if (cx + w > x + maxWidth) break;
    roundRect(ctx, { x: cx, y, w, h }, h / 2);
    ctx.fillStyle = chip.filled ? p.accent : p.panelSoft;
    ctx.fill();
    ctx.strokeStyle = p.accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = chip.filled ? p.accentFg : p.text;
    ctx.textBaseline = "middle";
    ctx.fillText(label, cx + 16, y + h / 2 + 1);
    ctx.textBaseline = "alphabetic";
    cx += w + 10;
  }
}

function drawSparkline(ctx: Ctx, r: Rect, samples: WpmSample[], p: Palette, mono: string) {
  fillPanel(ctx, r, p, 24, p.panel);
  const innerPad = 24;
  setFont(ctx, 700, 14, UI_FONT);
  setTracking(ctx, 2.5);
  ctx.fillStyle = p.muted;
  ctx.fillText("SPEED OVER TIME", r.x + innerPad, r.y + innerPad + 12);
  setTracking(ctx, 0);

  const plot: Rect = { x: r.x + innerPad, y: r.y + innerPad + 34, w: r.w - innerPad * 2, h: r.h - innerPad * 2 - 34 };
  const points = samples.filter((s) => Number.isFinite(s.at) && Number.isFinite(s.value));
  if (points.length < 2) {
    setFont(ctx, 600, 16, UI_FONT);
    ctx.fillStyle = p.muted;
    ctx.textAlign = "center";
    ctx.fillText("Not enough samples for a curve", plot.x + plot.w / 2, plot.y + plot.h / 2);
    ctx.textAlign = "left";
    return;
  }
  const minAt = points[0].at;
  const maxAt = points[points.length - 1].at;
  const maxVal = Math.max(60, ...points.map((s) => s.value)) * 1.08;
  const toX = (at: number) => plot.x + ((at - minAt) / Math.max(1, maxAt - minAt)) * plot.w;
  const toY = (v: number) => plot.y + plot.h - (Math.max(0, v) / maxVal) * plot.h;

  // Grid lines
  ctx.strokeStyle = withAlpha(p.border, 0.8);
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 6]);
  for (const t of [0, 0.5, 1]) {
    const y = plot.y + plot.h * (1 - t);
    ctx.beginPath();
    ctx.moveTo(plot.x, y);
    ctx.lineTo(plot.x + plot.w, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Area
  const area = ctx.createLinearGradient(0, plot.y, 0, plot.y + plot.h);
  area.addColorStop(0, withAlpha(p.accent, 0.35));
  area.addColorStop(1, withAlpha(p.accent, 0));
  ctx.beginPath();
  ctx.moveTo(toX(points[0].at), plot.y + plot.h);
  points.forEach((s) => ctx.lineTo(toX(s.at), toY(s.value)));
  ctx.lineTo(toX(points[points.length - 1].at), plot.y + plot.h);
  ctx.closePath();
  ctx.fillStyle = area;
  ctx.fill();

  // Line
  ctx.beginPath();
  points.forEach((s, i) => (i === 0 ? ctx.moveTo(toX(s.at), toY(s.value)) : ctx.lineTo(toX(s.at), toY(s.value))));
  ctx.strokeStyle = p.accent;
  ctx.lineWidth = 4;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();

  // Peak label
  const peak = points.reduce((best, s) => (s.value > best.value ? s : best), points[0]);
  ctx.beginPath();
  ctx.arc(toX(peak.at), toY(peak.value), 6, 0, Math.PI * 2);
  ctx.fillStyle = p.accent;
  ctx.fill();
  setFont(ctx, 700, 14, mono);
  ctx.fillStyle = p.text;
  ctx.textAlign = toX(peak.at) > plot.x + plot.w - 80 ? "right" : "left";
  ctx.fillText(`peak ${peak.value.toFixed(0)}`, toX(peak.at) + (ctx.textAlign === "right" ? -10 : 10), Math.max(plot.y + 14, toY(peak.value) - 10));
  ctx.textAlign = "left";
}

function drawHeatmap(ctx: Ctx, r: Rect, layout: KeyboardLayoutDefinition, accuracies: KeyAccuracy[], p: Palette, mono: string) {
  const map = new Map<string, KeyAccuracy>();
  for (const acc of accuracies) {
    const k = acc.key.toLowerCase();
    const prior = map.get(k);
    map.set(k, {
      key: k,
      correct: (prior?.correct ?? 0) + acc.correct,
      total: (prior?.total ?? 0) + acc.total,
    });
  }
  const rows = layout.rows.slice(0, 4).map((row) => Array.from(row));
  const gap = Math.max(3, Math.min(6, r.w / 120));
  const stagger = 0.3;
  // Solve key size so the widest (staggered) row fits horizontally and all rows fit vertically.
  const keyByWidth = Math.min(
    ...rows.map((keys, ri) => (r.w - gap * Math.max(0, keys.length - 1)) / (keys.length + ri * stagger)),
  );
  const keyByHeight = (r.h - gap * (rows.length - 1)) / rows.length;
  const keySize = Math.max(8, Math.min(keyByWidth, keyByHeight, 56));
  const rowWidth = (keys: string[], ri: number) => ri * stagger * keySize + keys.length * keySize + (keys.length - 1) * gap;
  const blockW = Math.max(...rows.map((keys, ri) => rowWidth(keys, ri)));
  const startX = r.x + (r.w - blockW) / 2;
  const totalH = rows.length * keySize + (rows.length - 1) * gap;
  let y = r.y + (r.h - totalH) / 2;
  rows.forEach((keys, ri) => {
    let x = startX + ri * stagger * keySize;
    for (const key of keys) {
      const acc = map.get(key.toLowerCase());
      const ratio = acc && acc.total > 0 ? acc.correct / acc.total : null;
      let fill = p.panelSoft;
      if (ratio !== null) {
        // 85% or worse = danger, 100% = success
        const t = Math.max(0, Math.min(1, (ratio - 0.85) / 0.15));
        fill = mix(p.danger, p.success, t);
        fill = mix(p.panelSoft, fill, 0.85);
      }
      roundRect(ctx, { x, y, w: keySize, h: keySize }, Math.max(4, keySize * 0.18));
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = p.border;
      ctx.lineWidth = 1;
      ctx.stroke();
      setFont(ctx, 700, Math.max(10, keySize * 0.38), mono);
      ctx.fillStyle = ratio !== null ? p.text : p.muted;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(key, x + keySize / 2, y + keySize / 2 + 1);
      x += keySize + gap;
    }
    y += keySize + gap;
  });
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
}

function drawTrophy(ctx: Ctx, cx: number, cy: number, size: number, p: Palette) {
  // Glow disc
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, size);
  glow.addColorStop(0, withAlpha(p.accent, 0.4));
  glow.addColorStop(1, withAlpha(p.accent, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, size, 0, Math.PI * 2);
  ctx.fill();

  const s = size * 0.5;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = p.accent;
  ctx.fillStyle = mix(p.bg, p.accent, 0.25);
  ctx.lineWidth = Math.max(4, s * 0.09);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  // Cup
  ctx.beginPath();
  ctx.moveTo(-s * 0.55, -s * 0.7);
  ctx.lineTo(s * 0.55, -s * 0.7);
  ctx.lineTo(s * 0.5, -s * 0.05);
  ctx.quadraticCurveTo(s * 0.4, s * 0.3, 0, s * 0.32);
  ctx.quadraticCurveTo(-s * 0.4, s * 0.3, -s * 0.5, -s * 0.05);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Handles
  ctx.beginPath();
  ctx.moveTo(-s * 0.55, -s * 0.55);
  ctx.quadraticCurveTo(-s * 0.95, -s * 0.5, -s * 0.85, -s * 0.2);
  ctx.quadraticCurveTo(-s * 0.75, s * 0.02, -s * 0.47, s * 0.02);
  ctx.moveTo(s * 0.55, -s * 0.55);
  ctx.quadraticCurveTo(s * 0.95, -s * 0.5, s * 0.85, -s * 0.2);
  ctx.quadraticCurveTo(s * 0.75, s * 0.02, s * 0.47, s * 0.02);
  ctx.stroke();
  // Stem and base
  ctx.beginPath();
  ctx.moveTo(0, s * 0.32);
  ctx.lineTo(0, s * 0.62);
  ctx.moveTo(-s * 0.35, s * 0.72);
  ctx.lineTo(s * 0.35, s * 0.72);
  ctx.stroke();
  ctx.restore();
}

function formatDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return Math.round(n).toLocaleString("en-US");
}

/** Draws a giant hero number with a unit label to its right; returns the bottom y. */
function drawHeroNumber(ctx: Ctx, value: string, unit: string, x: number, baseline: number, size: number, p: Palette, mono: string) {
  setFont(ctx, 800, size, mono);
  ctx.fillStyle = p.text;
  ctx.textAlign = "left";
  ctx.fillText(value, x, baseline);
  const w = ctx.measureText(value).width;
  setFont(ctx, 700, Math.round(size * 0.24), UI_FONT);
  setTracking(ctx, 3);
  ctx.fillStyle = p.accent;
  ctx.fillText(unit, x + w + 16, baseline);
  setTracking(ctx, 0);
}

// ---------------------------------------------------------------------------
// Card layouts
// ---------------------------------------------------------------------------

function sessionEyebrow(payload: SessionSharePayload): string {
  if (payload.versus) {
    return payload.versus.won ? "Versus · Victory" : payload.versus.tied ? "Versus · Dead Heat" : "Versus · Race Report";
  }
  if (payload.source === "type-test") return "Practice Session";
  return payload.levelUp ? `Level ${payload.levelUp} Reached` : "Session Complete";
}

function layoutSession(ctx: Ctx, w: number, h: number, pad: number, payload: SessionSharePayload, p: Palette, rc: RenderContext) {
  const mono = rc.monoFont ?? DEFAULT_MONO_FONT;
  const square = rc.options.ratio === "square";
  const showChart = rc.options.showChart && payload.curve.length >= 2;

  drawEyebrow(ctx, sessionEyebrow(payload), pad, pad + 18, p.accent);
  setFont(ctx, 600, 18, UI_FONT);
  ctx.fillStyle = p.muted;
  ctx.textAlign = "right";
  ctx.fillText(formatDate(payload.date), w - pad, pad + 18);
  ctx.textAlign = "left";

  let title: string;
  if (payload.versus) {
    const delta = payload.versus.wordDelta;
    title = `vs. ${payload.versus.botWpm} WPM pace bot · ${delta >= 0 ? `+${delta}` : delta} words`;
  } else if (payload.source === "type-test") {
    title = `${formatClock(payload.seconds)} timed session`;
  } else {
    title = !rc.options.hideTitle && payload.title ? payload.title : "Typing through a book";
  }
  setFont(ctx, 800, square ? 46 : 42, UI_FONT);
  ctx.fillStyle = p.text;
  const leftW = showChart && !square ? w * 0.48 - pad : w - pad * 2;
  ctx.fillText(ellipsize(ctx, title, square ? w - pad * 2 : w - pad * 2), pad, pad + 76);

  const heroBaseline = pad + (square ? 230 : 210);
  drawHeroNumber(ctx, payload.wpm.toFixed(0), "WPM", pad, heroBaseline, square ? 150 : 130, p, mono);

  const chips: { text: string; filled?: boolean }[] = [];
  if (payload.levelUp && !payload.versus) chips.push({ text: `Level ${payload.levelUp}`, filled: true });
  if (payload.versus?.won) chips.push({ text: "Beat the bot", filled: true });
  if (payload.accuracy >= 99.95) chips.push({ text: "Flawless", filled: true });
  payload.achievements.forEach((a) => chips.push({ text: `🏆 ${a}` }));

  const stats = [
    { label: "Accuracy", value: `${payload.accuracy.toFixed(1)}%`, highlight: payload.accuracy >= 98 },
    { label: "Words", value: payload.words.toLocaleString("en-US") },
    { label: "Time", value: formatClock(payload.seconds) },
    { label: payload.source === "type-test" ? "Chars/min" : "XP Earned", value: payload.source === "type-test" ? (payload.wpm * 5).toFixed(0) : `+${compact(payload.xp)}` },
  ];

  const footerTop = h - pad - 40;
  if (square) {
    const chipsY = heroBaseline + 28;
    if (chips.length) drawChips(ctx, chips, pad, chipsY, w - pad * 2, p);
    const gridTop = heroBaseline + (chips.length ? 86 : 44);
    const gridH = showChart ? 230 : 300;
    drawStatGrid(ctx, { x: pad, y: gridTop, w: w - pad * 2, h: gridH }, stats, 2, p, mono);
    if (showChart) {
      const chartTop = gridTop + gridH + 20;
      drawSparkline(ctx, { x: pad, y: chartTop, w: w - pad * 2, h: footerTop - chartTop - 24 }, payload.curve, p, mono);
    }
  } else {
    if (chips.length) drawChips(ctx, chips, pad, heroBaseline + 24, leftW, p);
    const gridTop = heroBaseline + (chips.length ? 78 : 40);
    const gridH = footerTop - gridTop - 28;
    if (showChart) {
      drawStatGrid(ctx, { x: pad, y: gridTop, w: leftW, h: gridH }, stats, 2, p, mono, 14);
      const chartX = pad + leftW + 28;
      drawSparkline(ctx, { x: chartX, y: pad + 120, w: w - pad - chartX, h: footerTop - pad - 148 }, payload.curve, p, mono);
    } else {
      drawStatGrid(ctx, { x: pad, y: gridTop, w: w - pad * 2, h: Math.min(gridH, 130) }, stats, 4, p, mono);
    }
  }
}

function layoutBook(ctx: Ctx, w: number, h: number, pad: number, payload: BookSharePayload, p: Palette, rc: RenderContext) {
  const mono = rc.monoFont ?? DEFAULT_MONO_FONT;
  const square = rc.options.ratio === "square";
  const footerTop = h - pad - 40;

  drawEyebrow(ctx, "Book Finished", pad, pad + 18, p.accent);
  setFont(ctx, 600, 18, UI_FONT);
  ctx.fillStyle = p.muted;
  ctx.textAlign = "right";
  ctx.fillText(formatDate(payload.date), w - pad, pad + 18);
  ctx.textAlign = "left";

  const coverH = square ? 400 : footerTop - pad - 70;
  const coverW = Math.round(coverH * 0.66);
  const cover: Rect = { x: pad, y: pad + 50, w: coverW, h: coverH };
  const hideCover = rc.options.hideTitle;

  // Cover (or accent tile)
  ctx.save();
  roundRect(ctx, cover, 18);
  ctx.clip();
  if (rc.coverImage && !hideCover) {
    const img = rc.coverImage as HTMLImageElement;
    const iw = img.naturalWidth || img.width || coverW;
    const ih = img.naturalHeight || img.height || coverH;
    const scale = Math.max(coverW / iw, coverH / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(rc.coverImage, cover.x + (coverW - dw) / 2, cover.y + (coverH - dh) / 2, dw, dh);
  } else {
    const grad = ctx.createLinearGradient(cover.x, cover.y, cover.x + coverW, cover.y + coverH);
    grad.addColorStop(0, p.accent);
    grad.addColorStop(1, mix(p.accent, p.bg, 0.6));
    ctx.fillStyle = grad;
    ctx.fillRect(cover.x, cover.y, coverW, coverH);
    setFont(ctx, 800, 26, UI_FONT);
    ctx.fillStyle = p.accentFg;
    const lines = wrapText(ctx, hideCover ? "A whole book" : payload.title, coverW - 40, 5);
    lines.forEach((line, i) => ctx.fillText(line, cover.x + 20, cover.y + 50 + i * 34));
  }
  ctx.restore();
  roundRect(ctx, cover, 18);
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Text column
  const textX = square ? pad + coverW + 36 : pad + coverW + 44;
  const textW = w - pad - textX;
  setFont(ctx, 600, 22, UI_FONT);
  ctx.fillStyle = p.muted;
  ctx.fillText("I finished typing", textX, cover.y + 34);
  setFont(ctx, 800, square ? 44 : 48, UI_FONT);
  ctx.fillStyle = p.text;
  const titleLines = wrapText(ctx, hideCover ? "an entire book" : payload.title, textW, square ? 4 : 3);
  const lineH = square ? 52 : 56;
  titleLines.forEach((line, i) => ctx.fillText(line, textX, cover.y + 92 + i * lineH));
  let cursor = cover.y + 92 + (titleLines.length - 1) * lineH;
  if (payload.author && !hideCover) {
    setFont(ctx, 600, 24, UI_FONT);
    ctx.fillStyle = p.accent;
    ctx.fillText(ellipsize(ctx, `by ${payload.author}`, textW), textX, cursor + 44);
    cursor += 44;
  }

  const stats = [
    { label: "Words Typed", value: compact(payload.words) },
    { label: "Avg Speed", value: `${payload.avgWpm.toFixed(0)} WPM` },
    { label: "Time", value: payload.totalSeconds > 0 ? formatHours(payload.totalSeconds) : "n/a" },
    { label: "Sessions", value: payload.sessions.toLocaleString("en-US") },
  ];
  if (square) {
    const gridTop = cover.y + coverH + 32;
    drawStatGrid(ctx, { x: pad, y: gridTop, w: w - pad * 2, h: footerTop - gridTop - 28 }, stats, 2, p, mono);
  } else {
    const gridTop = Math.max(cursor + 40, cover.y + coverH - 236);
    drawStatGrid(ctx, { x: textX, y: gridTop, w: textW, h: cover.y + coverH - gridTop }, stats, 2, p, mono, 14);
  }
}

function layoutAchievement(ctx: Ctx, w: number, h: number, pad: number, payload: AchievementSharePayload, p: Palette, rc: RenderContext) {
  const mono = rc.monoFont ?? DEFAULT_MONO_FONT;
  const square = rc.options.ratio === "square";
  const footerTop = h - pad - 40;

  drawEyebrow(ctx, payload.isProgress ? "Trophy Case" : "Achievement Unlocked", pad, pad + 18, p.accent);
  if (payload.earnedAt) {
    setFont(ctx, 600, 18, UI_FONT);
    ctx.fillStyle = p.muted;
    ctx.textAlign = "right";
    ctx.fillText(`Earned ${formatDate(payload.earnedAt)}`, w - pad, pad + 18);
    ctx.textAlign = "left";
  }

  const trophySize = square ? 210 : 170;
  const trophyCx = square ? w / 2 : pad + trophySize;
  const trophyCy = square ? pad + 190 + trophySize * 0.9 : (pad + footerTop) / 2 + 10;
  drawTrophy(ctx, trophyCx, trophyCy, trophySize, p);

  const textX = square ? pad : pad + trophySize * 2 + 30;
  const textW = w - pad - textX;
  let y = square ? trophyCy + trophySize + 40 : pad + 150;

  setFont(ctx, 700, 16, UI_FONT);
  setTracking(ctx, 3);
  ctx.fillStyle = p.muted;
  ctx.textAlign = square ? "center" : "left";
  const anchorX = square ? w / 2 : textX;
  ctx.fillText(payload.isProgress ? "MILESTONES" : payload.category.toUpperCase(), anchorX, y);
  setTracking(ctx, 0);

  setFont(ctx, 800, square ? 68 : 64, UI_FONT);
  ctx.fillStyle = p.text;
  const nameLines = wrapText(ctx, payload.name, textW, 2);
  nameLines.forEach((line, i) => ctx.fillText(line, anchorX, y + 70 + i * 72));
  y += 70 + (nameLines.length - 1) * 72;

  setFont(ctx, 500, 24, UI_FONT);
  ctx.fillStyle = p.muted;
  const descLines = wrapText(ctx, payload.description, textW, 2);
  descLines.forEach((line, i) => ctx.fillText(line, anchorX, y + 48 + i * 34));
  y += 48 + (descLines.length - 1) * 34;
  ctx.textAlign = "left";

  // Progress bar
  const barY = Math.min(y + 50, footerTop - 70);
  const barX = square ? pad : textX;
  const barW = square ? w - pad * 2 : textW;
  setFont(ctx, 700, 18, mono);
  ctx.fillStyle = p.text;
  ctx.fillText(`${payload.earnedCount} / ${payload.totalCount} earned`, barX, barY);
  const pct = payload.totalCount > 0 ? payload.earnedCount / payload.totalCount : 0;
  ctx.textAlign = "right";
  ctx.fillStyle = p.accent;
  ctx.fillText(`${Math.round(pct * 100)}%`, barX + barW, barY);
  ctx.textAlign = "left";
  const track: Rect = { x: barX, y: barY + 16, w: barW, h: 14 };
  roundRect(ctx, track, 7);
  ctx.fillStyle = p.panelSoft;
  ctx.fill();
  if (pct > 0) {
    roundRect(ctx, { ...track, w: Math.max(14, track.w * pct) }, 7);
    ctx.fillStyle = p.accent;
    ctx.fill();
  }
}

function layoutPassport(ctx: Ctx, w: number, h: number, pad: number, payload: PassportSharePayload, p: Palette, rc: RenderContext) {
  const mono = rc.monoFont ?? DEFAULT_MONO_FONT;
  const square = rc.options.ratio === "square";
  const footerTop = h - pad - 40;
  const showHeatmap = rc.options.showHeatmap && payload.layout !== null && payload.heatmap.length > 0;
  const bio = rc.options.showBio ? payload.bio : "";

  drawEyebrow(ctx, "Typing Passport", pad, pad + 18, p.accent);
  setFont(ctx, 700, 18, mono);
  ctx.fillStyle = p.muted;
  ctx.textAlign = "right";
  ctx.fillText(`${payload.streakDays}-day streak 🔥`, w - pad, pad + 18);
  ctx.textAlign = "left";

  // Avatar monogram
  const avatar = 84;
  const ax = pad;
  const ay = pad + 44;
  ctx.beginPath();
  ctx.arc(ax + avatar / 2, ay + avatar / 2, avatar / 2, 0, Math.PI * 2);
  const ag = ctx.createLinearGradient(ax, ay, ax + avatar, ay + avatar);
  ag.addColorStop(0, p.accent);
  ag.addColorStop(1, mix(p.accent, p.bg, 0.5));
  ctx.fillStyle = ag;
  ctx.fill();
  const initial = Array.from(payload.username || payload.title || "T")[0]?.toUpperCase() ?? "T";
  setFont(ctx, 800, 40, UI_FONT);
  ctx.fillStyle = p.accentFg;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(initial, ax + avatar / 2, ay + avatar / 2 + 2);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  const nameX = ax + avatar + 24;
  const nameW = w - pad - nameX;
  setFont(ctx, 800, 44, UI_FONT);
  ctx.fillStyle = p.text;
  ctx.fillText(ellipsize(ctx, payload.username || "Anonymous Typist", nameW), nameX, ay + 42);
  setFont(ctx, 700, 22, UI_FONT);
  ctx.fillStyle = p.accent;
  ctx.fillText(ellipsize(ctx, `Level ${payload.level} · ${payload.title}`, nameW), nameX, ay + 78);

  let y = ay + avatar + 34;
  const leftW = square || !showHeatmap ? w - pad * 2 : w * 0.56 - pad;

  if (bio) {
    // Pull-quote style bio (works for quotes or plain bios).
    const bioBox: Rect = { x: pad, y, w: leftW, h: 0 };
    setFont(ctx, 500, square ? 28 : 24, UI_FONT);
    const lines = wrapText(ctx, bio, leftW - 56, square ? 4 : 3);
    const lineH = square ? 40 : 33;
    bioBox.h = lines.length * lineH + (square ? 36 : 22);
    ctx.fillStyle = p.accent;
    roundRect(ctx, { x: pad, y, w: 5, h: bioBox.h }, 3);
    ctx.fill();
    ctx.fillStyle = p.text;
    lines.forEach((line, i) => ctx.fillText(line, pad + 32, y + (square ? 32 : 26) + i * lineH));
    y += bioBox.h + (square ? 26 : 20);
  }

  const stats = [
    { label: "Words Typed", value: compact(payload.totalWords) },
    { label: "Avg WPM", value: payload.avgWpm.toFixed(0) },
    { label: "Best WPM", value: payload.bestWpm.toFixed(0), highlight: true },
    { label: "Sessions", value: payload.sessions.toLocaleString("en-US") },
    { label: "Time Typing", value: formatHours(payload.totalSeconds) },
    { label: "Milestones", value: `${payload.achievementsEarned}/${payload.achievementsTotal}` },
  ];

  if (square) {
    const heatH = showHeatmap ? 210 : 0;
    const gridH = Math.max(180, footerTop - y - 24 - (showHeatmap ? heatH + 20 : 0));
    drawStatGrid(ctx, { x: pad, y, w: w - pad * 2, h: Math.min(gridH, 300) }, stats, 3, p, mono, 14);
    if (showHeatmap && payload.layout) {
      const hy = y + Math.min(gridH, 300) + 20;
      fillPanel(ctx, { x: pad, y: hy, w: w - pad * 2, h: footerTop - hy - 24 }, p, 24, p.panel);
      drawHeatmap(ctx, { x: pad + 24, y: hy + 18, w: w - pad * 2 - 48, h: footerTop - hy - 60 }, payload.layout, payload.heatmap, p, mono);
    }
  } else {
    const gridH = footerTop - y - 28;
    drawStatGrid(ctx, { x: pad, y, w: leftW, h: gridH }, stats, 3, p, mono, 14);
    if (showHeatmap && payload.layout) {
      const hx = pad + leftW + 28;
      const panel: Rect = { x: hx, y: ay + avatar + 34, w: w - pad - hx, h: footerTop - (ay + avatar + 34) - 28 };
      fillPanel(ctx, panel, p, 24, p.panel);
      setFont(ctx, 700, 14, UI_FONT);
      setTracking(ctx, 2.5);
      ctx.fillStyle = p.muted;
      ctx.fillText("KEY ACCURACY", panel.x + 22, panel.y + 34);
      setTracking(ctx, 0);
      drawHeatmap(ctx, { x: panel.x + 18, y: panel.y + 50, w: panel.w - 36, h: panel.h - 70 }, payload.layout, payload.heatmap, p, mono);
    }
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Ensures fonts used by the card are loaded before drawing (no-op where unsupported).
 */
export async function ensureShareFontsLoaded(monoFont = DEFAULT_MONO_FONT): Promise<void> {
  if (typeof document === "undefined" || !document.fonts?.load) return;
  const specs = [
    `500 24px ${UI_FONT}`,
    `700 24px ${UI_FONT}`,
    `800 24px ${UI_FONT}`,
    `700 24px ${monoFont}`,
    `800 24px ${monoFont}`,
  ];
  await Promise.all(specs.map((spec) => document.fonts.load(spec).catch(() => undefined)));
}

/**
 * Renders a share card into the given canvas at 2x resolution.
 */
export function renderShareCard(canvas: HTMLCanvasElement, payload: ShareCardPayload, rc: RenderContext): void {
  const { width, height } = SHARE_CARD_SIZES[rc.options.ratio];
  canvas.width = width * SHARE_CARD_SCALE;
  canvas.height = height * SHARE_CARD_SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context is unavailable.");
  ctx.setTransform(SHARE_CARD_SCALE, 0, 0, SHARE_CARD_SCALE, 0, 0);
  ctx.imageSmoothingQuality = "high";

  const p = buildPalette(rc.theme);
  const pad = rc.options.ratio === "square" ? 64 : 56;
  drawBackground(ctx, width, height, p);

  switch (payload.kind) {
    case "session":
      layoutSession(ctx, width, height, pad, payload, p, rc);
      break;
    case "book":
      layoutBook(ctx, width, height, pad, payload, p, rc);
      break;
    case "achievement":
      layoutAchievement(ctx, width, height, pad, payload, p, rc);
      break;
    case "passport":
      layoutPassport(ctx, width, height, pad, payload, p, rc);
      break;
  }

  drawFooter(ctx, width, height, pad, p);
}

/**
 * Encodes the canvas as PNG bytes.
 */
export function canvasToPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        reject(new Error("Failed to encode share image."));
        return;
      }
      try {
        resolve(new Uint8Array(await blob.arrayBuffer()));
      } catch (error) {
        reject(error);
      }
    }, "image/png");
  });
}

/**
 * Loads an image (data URL) for drawing onto the canvas. Resolves null on failure.
 */
export function loadImage(src: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
