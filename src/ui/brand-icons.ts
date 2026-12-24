/**
 * Canonical Icon, Project Logo, ATS Brand, and Tech-Stack Badge Registry.
 *
 * Single source of truth used by:
 * - SSR pages (`/`, `/lists`, `/lists/:slug`, `/agents.html`, `/og-image.svg`)
 * - Client-side dashboard cards via compact `window.__ORJ_ICONS__`
 * - Public Open Data JSON API (`GET /api/brand-icons` & `data/registry/project-icons.json`)
 *
 * Zero external icon CDN dependencies, WCAG 2.1 AA decorative SVG semantics,
 * and strict XSS/domain escaping for all dynamic company and skill inputs.
 */

export interface VectorElementDef {
  tag: "path" | "circle" | "rect" | "line" | "polyline" | "polygon";
  attrs: Record<string, string | number>;
}

export interface ProjectLogoDef {
  id: string;
  label: string;
  category: "platform" | "stack" | "open_data" | "community";
  accentColor: string;
  bgTint: string;
  viewBox: string;
  elements: VectorElementDef[];
  url?: string;
}

export interface AtsBrandDef {
  id:
    | "greenhouse"
    | "lever"
    | "ashby"
    | "workable"
    | "teamtailor"
    | "smartrecruiters"
    | "rippling"
    | "yc"
    | "remotive"
    | "arbeitnow"
    | "direct";
  label: string;
  hosts: string[];
  accentColor: string;
  bgTint: string;
  viewBox: string;
  elements: VectorElementDef[];
}

export interface TechBrandDef {
  id: string;
  label: string;
  aliases: string[];
  accentColor: string;
  bgTint: string;
  viewBox: string;
  elements: VectorElementDef[];
}

export interface UiMicroIconDef {
  key: string;
  label: string;
  viewBox: string;
  filled?: boolean;
  elements: VectorElementDef[];
}

export interface CompanyLogoData {
  domain: string | null;
  logoUrl: string | null;
  monogram: string;
  accentColor: string;
  bgTint: string;
}

const STRICT_DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

const AVATAR_PALETTE: ReadonlyArray<{ accent: string; bg: string }> = [
  { accent: "#7dd3fc", bg: "rgba(56, 189, 248, 0.16)" },
  { accent: "#c4b5fd", bg: "rgba(168, 85, 247, 0.16)" },
  { accent: "#6ee7b7", bg: "rgba(16, 185, 129, 0.16)" },
  { accent: "#fcd34d", bg: "rgba(245, 158, 11, 0.16)" },
  { accent: "#fda4af", bg: "rgba(244, 63, 94, 0.16)" },
  { accent: "#67e8f9", bg: "rgba(6, 182, 212, 0.16)" },
  { accent: "#a5b4fc", bg: "rgba(99, 102, 241, 0.16)" },
  { accent: "#f9a8d4", bg: "rgba(236, 72, 153, 0.16)" },
];

export function escapeSvgText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderElements(elements: readonly VectorElementDef[]): string {
  return elements
    .map((el) => {
      const attrs = Object.entries(el.attrs)
        .map(([k, v]) => `${k}="${escapeSvgText(String(v))}"`)
        .join(" ");
      return `<${el.tag} ${attrs}/>`;
    })
    .join("");
}

// -----------------------------------------------------------------------------
// 1. UI MICRO-ICONS (38 crisp 14px-16px Lucide-style stroke icons)
// -----------------------------------------------------------------------------

export const UI_MICRO_ICONS: Readonly<Record<string, UiMicroIconDef>> = {
  radar: {
    key: "radar",
    label: "Radar",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 9 } },
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 5 } },
      { tag: "path", attrs: { d: "M12 12l5.5-5.5" } },
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" } },
    ],
  },
  "shield-check": {
    key: "shield-check",
    label: "Verified",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M12 3l7 3v5c0 4.8-3 8.8-7 10-4-1.2-7-5.2-7-10V6l7-3z" } },
      { tag: "path", attrs: { d: "M9 12l2 2 4-4" } },
    ],
  },
  globe: {
    key: "globe",
    label: "Worldwide",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 9 } },
      { tag: "path", attrs: { d: "M3 12h18" } },
      { tag: "path", attrs: { d: "M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z" } },
    ],
  },
  "map-pin": {
    key: "map-pin",
    label: "Location",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" } },
      { tag: "circle", attrs: { cx: 12, cy: 9.5, r: 2.5 } },
    ],
  },
  compass: {
    key: "compass",
    label: "Region",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 9 } },
      { tag: "polygon", attrs: { points: "16 8 14 14 8 16 10 10 16 8" } },
    ],
  },
  "home-wifi": {
    key: "home-wifi",
    label: "Remote",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M3 10.5L12 3l9 7.5" } },
      { tag: "path", attrs: { d: "M5 9.5V20h14V9.5" } },
      { tag: "path", attrs: { d: "M9 15a4 4 0 0 1 6 0" } },
      { tag: "circle", attrs: { cx: 12, cy: 17.5, r: 0.9, fill: "currentColor", stroke: "none" } },
    ],
  },
  building: {
    key: "building",
    label: "Office / Company",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "rect", attrs: { x: 4, y: 3, width: 16, height: 18, rx: 2 } },
      { tag: "path", attrs: { d: "M9 7h2M13 7h2M9 11h2M13 11h2M9 15h6v6H9z" } },
    ],
  },
  briefcase: {
    key: "briefcase",
    label: "Job",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "rect", attrs: { x: 3, y: 7, width: 18, height: 13, rx: 2 } },
      { tag: "path", attrs: { d: "M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" } },
      { tag: "path", attrs: { d: "M3 12h18" } },
    ],
  },
  "file-contract": {
    key: "file-contract",
    label: "Contract",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" } },
      { tag: "path", attrs: { d: "M14 3v5h5M9 13h6M9 17h4" } },
    ],
  },
  clock: {
    key: "clock",
    label: "Async / Time",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 9 } },
      { tag: "path", attrs: { d: "M12 7v5l3 2" } },
    ],
  },
  "graduation-cap": {
    key: "graduation-cap",
    label: "New Grad",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M2 9l10-5 10 5-10 5-10-5z" } },
      { tag: "path", attrs: { d: "M6 11v5c0 1.8 2.7 3.5 6 3.5s6-1.7 6-3.5v-5" } },
      { tag: "path", attrs: { d: "M22 9v6" } },
    ],
  },
  sparkles: {
    key: "sparkles",
    label: "AI / Highlights",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" } },
      { tag: "path", attrs: { d: "M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" } },
    ],
  },
  server: {
    key: "server",
    label: "Backend / Systems",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "rect", attrs: { x: 3, y: 4, width: 18, height: 6, rx: 1.5 } },
      { tag: "rect", attrs: { x: 3, y: 14, width: 18, height: 6, rx: 1.5 } },
      { tag: "circle", attrs: { cx: 7, cy: 7, r: 1, fill: "currentColor", stroke: "none" } },
      { tag: "circle", attrs: { cx: 7, cy: 17, r: 1, fill: "currentColor", stroke: "none" } },
    ],
  },
  layers: {
    key: "layers",
    label: "Curated Lists / Stack",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M12 3l9 5-9 5-9-5 9-5z" } },
      { tag: "path", attrs: { d: "M3 13l9 5 9-5" } },
      { tag: "path", attrs: { d: "M3 17.5l9 4.5 9-4.5" } },
    ],
  },
  layout: {
    key: "layout",
    label: "Frontend / UI",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "rect", attrs: { x: 3, y: 4, width: 18, height: 16, rx: 2 } },
      { tag: "path", attrs: { d: "M3 9h18M9 9v11" } },
    ],
  },
  cloud: {
    key: "cloud",
    label: "Cloud / DevOps",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M7 18h10a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.2 8.7 4 4 0 0 0 7 18z" } },
    ],
  },
  palette: {
    key: "palette",
    label: "Design",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M12 3a9 9 0 1 0 0 18h1.5a2.5 2.5 0 0 0 0-5H12a1 1 0 0 1-1-1 3 3 0 0 1 3-3h3a4 4 0 0 0 4-4c0-2.8-4-5-9-5z" } },
      { tag: "circle", attrs: { cx: 8, cy: 10, r: 1, fill: "currentColor", stroke: "none" } },
      { tag: "circle", attrs: { cx: 11, cy: 7, r: 1, fill: "currentColor", stroke: "none" } },
    ],
  },
  cpu: {
    key: "cpu",
    label: "Compute / WASM",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "rect", attrs: { x: 6, y: 6, width: 12, height: 12, rx: 2 } },
      { tag: "rect", attrs: { x: 9.5, y: 9.5, width: 5, height: 5, rx: 1 } },
      { tag: "path", attrs: { d: "M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" } },
    ],
  },
  dollar: {
    key: "dollar",
    label: "Salary",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M12 2v20" } },
      { tag: "path", attrs: { d: "M17 6.5c0-1.9-2.2-3.2-5-3.2s-5 1.3-5 3.2 2.2 2.8 5 3.5 5 1.6 5 3.7-2.2 3.5-5 3.5-5-1.5-5-3.5" } },
    ],
  },
  "arrow-up-right": {
    key: "arrow-up-right",
    label: "Open",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M7 17L17 7" } },
      { tag: "path", attrs: { d: "M8 7h9v9" } },
    ],
  },
  rss: {
    key: "rss",
    label: "RSS Feed",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M4 11a9 9 0 0 1 9 9" } },
      { tag: "path", attrs: { d: "M4 4a16 16 0 0 1 16 16" } },
      { tag: "circle", attrs: { cx: 5.5, cy: 18.5, r: 1.5, fill: "currentColor", stroke: "none" } },
    ],
  },
  terminal: {
    key: "terminal",
    label: "MCP / CLI",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "polyline", attrs: { points: "4 17 10 11 4 5" } },
      { tag: "line", attrs: { x1: 12, y1: 19, x2: 20, y2: 19 } },
    ],
  },
  database: {
    key: "database",
    label: "Open Data",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M4 6c0 1.7 3.6 3 8 3s8-1.3 8-3-3.6-3-8-3-8 1.3-8 3z" } },
      { tag: "path", attrs: { d: "M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6" } },
      { tag: "path", attrs: { d: "M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" } },
    ],
  },
  search: {
    key: "search",
    label: "Search",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "circle", attrs: { cx: 11, cy: 11, r: 7 } },
      { tag: "path", attrs: { d: "M20 20l-3.8-3.8" } },
    ],
  },
  filter: {
    key: "filter",
    label: "Filter",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "polygon", attrs: { points: "3 4 21 4 14 12.5 14 19 10 21 10 12.5 3 4" } },
    ],
  },
  sliders: {
    key: "sliders",
    label: "Controls",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" } },
      { tag: "circle", attrs: { cx: 16, cy: 6, r: 2 } },
      { tag: "circle", attrs: { cx: 10, cy: 12, r: 2 } },
      { tag: "circle", attrs: { cx: 18, cy: 18, r: 2 } },
    ],
  },
  bookmark: {
    key: "bookmark",
    label: "Save",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M6 4h12a1 1 0 0 1 1 1v16l-7-4-7 4V5a1 1 0 0 1 1-1z" } },
    ],
  },
  copy: {
    key: "copy",
    label: "Copy",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "rect", attrs: { x: 9, y: 9, width: 11, height: 11, rx: 2 } },
      { tag: "path", attrs: { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" } },
    ],
  },
  check: {
    key: "check",
    label: "Done",
    viewBox: "0 0 24 24",
    elements: [{ tag: "polyline", attrs: { points: "20 6 9 17 4 12" } }],
  },
  code: {
    key: "code",
    label: "Code / API",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "polyline", attrs: { points: "8 6 2 12 8 18" } },
      { tag: "polyline", attrs: { points: "16 6 22 12 16 18" } },
      { tag: "line", attrs: { x1: 14, y1: 4, x2: 10, y2: 20 } },
    ],
  },
  users: {
    key: "users",
    label: "Team",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "circle", attrs: { cx: 9, cy: 8, r: 3.5 } },
      { tag: "path", attrs: { d: "M2.5 19a6.5 6.5 0 0 1 13 0" } },
      { tag: "path", attrs: { d: "M16 5.2a3.2 3.2 0 0 1 0 5.6M18 14a5 5 0 0 1 3.5 4.8" } },
    ],
  },
  flame: {
    key: "flame",
    label: "Hot / Featured",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M12 3c1 3 5 5.2 5 10a5 5 0 1 1-10 0c0-2.5 1.3-4.2 2.5-5.5 0 1.8 1 2.8 2 2.8 1.4 0 1-4.3.5-7.3z" } },
    ],
  },
  link: {
    key: "link",
    label: "Direct Link",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M10 13a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.5 1.5" } },
      { tag: "path", attrs: { d: "M14 11a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.5-1.5" } },
    ],
  },
  settings: {
    key: "settings",
    label: "Admin",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 3 } },
      { tag: "path", attrs: { d: "M19.4 15a1.65 1.65 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.65 1.65 0 0 0-1.8-.3 1.65 1.65 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.65 1.65 0 0 0-1-1.5 1.65 1.65 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.65 1.65 0 0 0 .3-1.8 1.65 1.65 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.65 1.65 0 0 0 1.5-1 1.65 1.65 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.65 1.65 0 0 0 1.8.3h.1a1.65 1.65 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.65 1.65 0 0 0 1 1.5 1.65 1.65 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.65 1.65 0 0 0-.3 1.8v.1a1.65 1.65 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.65 1.65 0 0 0-1.5 1z" } },
    ],
  },
  "book-open": {
    key: "book-open",
    label: "Docs",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M2 5.5A2.5 2.5 0 0 1 4.5 3H12v17H4.5A2.5 2.5 0 0 0 2 22V5.5z" } },
      { tag: "path", attrs: { d: "M22 5.5A2.5 2.5 0 0 0 19.5 3H12v17h7.5a2.5 2.5 0 0 1 2.5 2V5.5z" } },
    ],
  },
  "external-link": {
    key: "external-link",
    label: "External",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M14 4h6v6" } },
      { tag: "path", attrs: { d: "M10 14L20 4" } },
      { tag: "path", attrs: { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" } },
    ],
  },
  "git-branch": {
    key: "git-branch",
    label: "Open Source",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "circle", attrs: { cx: 6, cy: 6, r: 2.5 } },
      { tag: "circle", attrs: { cx: 6, cy: 18, r: 2.5 } },
      { tag: "circle", attrs: { cx: 18, cy: 8, r: 2.5 } },
      { tag: "path", attrs: { d: "M6 8.5v7M18 10.5c0 4-6 3-12 5" } },
    ],
  },
  zap: {
    key: "zap",
    label: "Realtime",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "polygon", attrs: { points: "13 2 3 14 12 14 11 22 21 10 12 10 13 2" } },
    ],
  },
  plus: {
    key: "plus",
    label: "Add",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "line", attrs: { x1: 12, y1: 5, x2: 12, y2: 19 } },
      { tag: "line", attrs: { x1: 5, y1: 12, x2: 19, y2: 12 } },
    ],
  },
  github: {
    key: "github",
    label: "GitHub",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M9 19c-4.5 1.4-4.5-2.4-6-3m12 6v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" } },
    ],
  },
  linkedin: {
    key: "linkedin",
    label: "LinkedIn",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "rect", attrs: { x: 3, y: 3, width: 18, height: 18, rx: 3 } },
      { tag: "path", attrs: { d: "M8 11v5M8 8v.01M12 16v-5M12 13a2.5 2.5 0 0 1 5 0v3" } },
    ],
  },
  twitter: {
    key: "twitter",
    label: "X / Twitter",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M4 4l16 16M20 4L4 20" } },
    ],
  },
};

// -----------------------------------------------------------------------------
// 2. PROJECT & OPEN-DATA ECOSYSTEM LOGOS (20 entries matching sources.json)
// -----------------------------------------------------------------------------

export const PROJECT_LOGOS: ReadonlyArray<ProjectLogoDef> = [
  // Core Platform & Stack (8)
  {
    id: "offradarjob",
    label: "OffRadarJob",
    category: "platform",
    accentColor: "#38bdf8",
    bgTint: "rgba(56, 189, 248, 0.16)",
    viewBox: "0 0 24 24",
    url: "https://jobs.ai-kit.net",
    elements: [
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 9 } },
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 5 } },
      { tag: "path", attrs: { d: "M12 12l5.5-5.5" } },
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 1.6, fill: "#38bdf8", stroke: "none" } },
    ],
  },
  {
    id: "rul-sqlite",
    label: "rul-sqlite v0.3.0",
    category: "stack",
    accentColor: "#a855f7",
    bgTint: "rgba(168, 85, 247, 0.16)",
    viewBox: "0 0 24 24",
    url: "https://github.com/AIKitLLC/rul-sqlite",
    elements: [
      { tag: "path", attrs: { d: "M4 6c0 1.7 3.6 3 8 3s8-1.3 8-3-3.6-3-8-3-8 1.3-8 3z" } },
      { tag: "path", attrs: { d: "M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6" } },
      { tag: "path", attrs: { d: "M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" } },
    ],
  },
  {
    id: "cloudflare-workers",
    label: "Cloudflare Workers",
    category: "stack",
    accentColor: "#f59e0b",
    bgTint: "rgba(245, 158, 11, 0.16)",
    viewBox: "0 0 24 24",
    url: "https://workers.cloudflare.com",
    elements: [
      { tag: "path", attrs: { d: "M7 18h10a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.2 8.7 4 4 0 0 0 7 18z" } },
      { tag: "path", attrs: { d: "M12 11l-1.5 3h3L12 17" } },
    ],
  },
  {
    id: "mcp",
    label: "MCP 2026-07-28",
    category: "stack",
    accentColor: "#22d3ee",
    bgTint: "rgba(34, 211, 238, 0.16)",
    viewBox: "0 0 24 24",
    url: "https://jobs.ai-kit.net/agents.html",
    elements: [
      { tag: "polyline", attrs: { points: "4 17 10 11 4 5" } },
      { tag: "line", attrs: { x1: 12, y1: 19, x2: 20, y2: 19 } },
    ],
  },
  {
    id: "github",
    label: "GitHub OSS",
    category: "community",
    accentColor: "#e2e8f0",
    bgTint: "rgba(148, 163, 184, 0.16)",
    viewBox: "0 0 24 24",
    url: "https://github.com/AIKitLLC/OffRadarJob",
    elements: [
      { tag: "path", attrs: { d: "M9 19c-4.5 1.4-4.5-2.4-6-3m12 6v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" } },
    ],
  },
  {
    id: "open-data-cc0",
    label: "CC0 / MIT Data",
    category: "open_data",
    accentColor: "#10b981",
    bgTint: "rgba(16, 185, 129, 0.16)",
    viewBox: "0 0 24 24",
    url: "https://jobs.ai-kit.net/api/public-data/manifest",
    elements: [
      { tag: "path", attrs: { d: "M12 3l7 3v5c0 4.8-3 8.8-7 10-4-1.2-7-5.2-7-10V6l7-3z" } },
      { tag: "path", attrs: { d: "M9 12l2 2 4-4" } },
    ],
  },
  {
    id: "rss",
    label: "RSS 2.0 Feeds",
    category: "platform",
    accentColor: "#fb923c",
    bgTint: "rgba(251, 146, 60, 0.16)",
    viewBox: "0 0 24 24",
    url: "https://jobs.ai-kit.net/lists",
    elements: [
      { tag: "path", attrs: { d: "M4 11a9 9 0 0 1 9 9" } },
      { tag: "path", attrs: { d: "M4 4a16 16 0 0 1 16 16" } },
      { tag: "circle", attrs: { cx: 5.5, cy: 18.5, r: 1.5, fill: "#fb923c", stroke: "none" } },
    ],
  },
  {
    id: "telegram",
    label: "Telegram Alerts",
    category: "community",
    accentColor: "#38bdf8",
    bgTint: "rgba(56, 189, 248, 0.16)",
    viewBox: "0 0 24 24",
    url: "https://t.me/OffRadarJobBot",
    elements: [
      { tag: "path", attrs: { d: "M21 4L3 11l6.5 2.5L18 7l-6.5 8 1 5 3.5-3.5 4 2.5L21 4z" } },
    ],
  },
  // Open-Data Source Projects (12 exact matches to data/registry/sources.json)
  {
    id: "awesome-remote-job",
    label: "awesome-remote-job",
    category: "open_data",
    accentColor: "#10b981",
    bgTint: "rgba(16, 185, 129, 0.14)",
    viewBox: "0 0 24 24",
    url: "https://github.com/lukasz-madon/awesome-remote-job",
    elements: [
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 9 } },
      { tag: "path", attrs: { d: "M3 12h18M12 3a14 14 0 0 1 0 18" } },
    ],
  },
  {
    id: "hiring-without-whiteboards",
    label: "No Whiteboards",
    category: "open_data",
    accentColor: "#a78bfa",
    bgTint: "rgba(167, 139, 250, 0.14)",
    viewBox: "0 0 24 24",
    url: "https://github.com/poteto/hiring-without-whiteboards",
    elements: [
      { tag: "rect", attrs: { x: 3, y: 4, width: 18, height: 14, rx: 2 } },
      { tag: "path", attrs: { d: "M8 11l3 3 5-5" } },
    ],
  },
  {
    id: "awesome-italia-remote",
    label: "Italia Remote",
    category: "open_data",
    accentColor: "#34d399",
    bgTint: "rgba(52, 211, 153, 0.14)",
    viewBox: "0 0 24 24",
    url: "https://github.com/italiaremote/awesome-italia-remote",
    elements: [
      { tag: "path", attrs: { d: "M5 5h4v14H5zM10 5h4v14h-4zM15 5h4v14h-4z" } },
    ],
  },
  {
    id: "remote-jobs-germany",
    label: "Remote Germany",
    category: "open_data",
    accentColor: "#fbbf24",
    bgTint: "rgba(251, 191, 36, 0.14)",
    viewBox: "0 0 24 24",
    url: "https://github.com/danielbayerlein/remote-jobs-germany",
    elements: [
      { tag: "path", attrs: { d: "M4 6h16M4 12h16M4 18h16" } },
    ],
  },
  {
    id: "dreamworkhq-open-internships-2027",
    label: "Open Internships 2027",
    category: "open_data",
    accentColor: "#60a5fa",
    bgTint: "rgba(96, 165, 250, 0.14)",
    viewBox: "0 0 24 24",
    url: "https://github.com/dreamworkhq/Open-Tech-Internships-2027",
    elements: [
      { tag: "path", attrs: { d: "M2 9l10-5 10 5-10 5-10-5zM6 11v5c0 1.8 2.7 3.5 6 3.5s6-1.7 6-3.5v-5" } },
    ],
  },
  {
    id: "ricsign-new-grad-2027",
    label: "Ricsign New Grad 2027",
    category: "open_data",
    accentColor: "#38bdf8",
    bgTint: "rgba(56, 189, 248, 0.14)",
    viewBox: "0 0 24 24",
    url: "https://github.com/ricsign/Ricsign-New-Grads-Jobs-2027",
    elements: [
      { tag: "path", attrs: { d: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" } },
    ],
  },
  {
    id: "zshah101-internships-2027",
    label: "Auto Internships 2027",
    category: "open_data",
    accentColor: "#2dd4bf",
    bgTint: "rgba(45, 212, 191, 0.14)",
    viewBox: "0 0 24 24",
    url: "https://github.com/zshah101/Automated-List-Of-Summer-2027-and-Fall-2026-Tech-Internships",
    elements: [
      { tag: "polygon", attrs: { points: "13 2 3 14 12 14 11 22 21 10 12 10 13 2" } },
    ],
  },
  {
    id: "backend-br-vagas",
    label: "backend-br/vagas",
    category: "open_data",
    accentColor: "#818cf8",
    bgTint: "rgba(129, 140, 248, 0.14)",
    viewBox: "0 0 24 24",
    url: "https://github.com/backend-br/vagas",
    elements: [
      { tag: "rect", attrs: { x: 3, y: 4, width: 18, height: 6, rx: 1.5 } },
      { tag: "rect", attrs: { x: 3, y: 14, width: 18, height: 6, rx: 1.5 } },
    ],
  },
  {
    id: "frontendbr-vagas",
    label: "frontendbr/vagas",
    category: "open_data",
    accentColor: "#f472b6",
    bgTint: "rgba(244, 114, 182, 0.14)",
    viewBox: "0 0 24 24",
    url: "https://github.com/frontendbr/vagas",
    elements: [
      { tag: "rect", attrs: { x: 3, y: 4, width: 18, height: 16, rx: 2 } },
      { tag: "path", attrs: { d: "M3 9h18M9 9v11" } },
    ],
  },
  {
    id: "devops-brasil-vagas",
    label: "DevOps-Brasil/Vagas",
    category: "open_data",
    accentColor: "#38bdf8",
    bgTint: "rgba(56, 189, 248, 0.14)",
    viewBox: "0 0 24 24",
    url: "https://github.com/DevOps-Brasil/Vagas",
    elements: [
      { tag: "path", attrs: { d: "M7 18h10a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.2 8.7 4 4 0 0 0 7 18z" } },
    ],
  },
  {
    id: "dotnetdevbr-vagas",
    label: "dotnetdevbr/vagas",
    category: "open_data",
    accentColor: "#a855f7",
    bgTint: "rgba(168, 85, 247, 0.14)",
    viewBox: "0 0 24 24",
    url: "https://github.com/dotnetdevbr/vagas",
    elements: [
      { tag: "polygon", attrs: { points: "12 2 21 7 21 17 12 22 3 17 3 7 12 2" } },
    ],
  },
  {
    id: "offradarjob-live-api",
    label: "OffRadarJob Live API",
    category: "open_data",
    accentColor: "#0ea5e9",
    bgTint: "rgba(14, 165, 233, 0.16)",
    viewBox: "0 0 24 24",
    url: "https://jobs.ai-kit.net/api/public-data/manifest",
    elements: [
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 9 } },
      { tag: "path", attrs: { d: "M8 12h8M12 8l4 4-4 4" } },
    ],
  },
];

// -----------------------------------------------------------------------------
// 3. ATS & JOB FEED BRANDS (11 entries)
// -----------------------------------------------------------------------------

export const ATS_BRANDS: ReadonlyArray<AtsBrandDef> = [
  {
    id: "greenhouse",
    label: "Greenhouse",
    hosts: ["greenhouse.io", "grnh.se"],
    accentColor: "#34d399",
    bgTint: "rgba(16, 185, 129, 0.14)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M12 3L4 9v12h16V9l-8-6z" } },
      { tag: "circle", attrs: { cx: 12, cy: 13, r: 2.5 } },
    ],
  },
  {
    id: "lever",
    label: "Lever",
    hosts: ["lever.co"],
    accentColor: "#cbd5e1",
    bgTint: "rgba(148, 163, 184, 0.16)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M7 4v12a4 4 0 0 0 4 4h6" } },
      { tag: "circle", attrs: { cx: 17, cy: 20, r: 1.5, fill: "#cbd5e1", stroke: "none" } },
    ],
  },
  {
    id: "ashby",
    label: "Ashby",
    hosts: ["ashbyhq.com"],
    accentColor: "#a78bfa",
    bgTint: "rgba(139, 92, 246, 0.16)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M12 3l8 17H4L12 3z" } },
      { tag: "path", attrs: { d: "M8.5 14h7" } },
    ],
  },
  {
    id: "workable",
    label: "Workable",
    hosts: ["workable.com"],
    accentColor: "#2dd4bf",
    bgTint: "rgba(20, 184, 166, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M4 6l4 12 4-8 4 8 4-12" } },
    ],
  },
  {
    id: "teamtailor",
    label: "Teamtailor",
    hosts: ["teamtailor.com"],
    accentColor: "#f472b6",
    bgTint: "rgba(244, 114, 182, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M5 6h14M12 6v12" } },
      { tag: "circle", attrs: { cx: 12, cy: 19, r: 1.5, fill: "#f472b6", stroke: "none" } },
    ],
  },
  {
    id: "smartrecruiters",
    label: "SmartRecruiters",
    hosts: ["smartrecruiters.com"],
    accentColor: "#4ade80",
    bgTint: "rgba(74, 222, 128, 0.14)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M16 7a4 4 0 0 0-8 0c0 4 8 3 8 8a4 4 0 0 1-8 0" } },
    ],
  },
  {
    id: "rippling",
    label: "Rippling",
    hosts: ["rippling.com"],
    accentColor: "#fbbf24",
    bgTint: "rgba(245, 158, 11, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M4 8c4-2 8 2 16 0M4 12c4-2 8 2 16 0M4 16c4-2 8 2 16 0" } },
    ],
  },
  {
    id: "yc",
    label: "Y Combinator",
    hosts: ["ycombinator.com", "workatastartup.com"],
    accentColor: "#fb923c",
    bgTint: "rgba(249, 115, 22, 0.16)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "rect", attrs: { x: 3, y: 3, width: 18, height: 18, rx: 3 } },
      { tag: "path", attrs: { d: "M8 7l4 6 4-6M12 13v5" } },
    ],
  },
  {
    id: "remotive",
    label: "Remotive",
    hosts: ["remotive.com"],
    accentColor: "#60a5fa",
    bgTint: "rgba(59, 130, 246, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 9 } },
      { tag: "path", attrs: { d: "M9 17V7h4a3 3 0 0 1 0 6H9l5 4" } },
    ],
  },
  {
    id: "arbeitnow",
    label: "Arbeitnow",
    hosts: ["arbeitnow.com"],
    accentColor: "#38bdf8",
    bgTint: "rgba(56, 189, 248, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M5 19L12 5l7 14M8 14h8" } },
    ],
  },
  {
    id: "direct",
    label: "Direct Career",
    hosts: [],
    accentColor: "#7dd3fc",
    bgTint: "rgba(56, 189, 248, 0.12)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M10 13a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.5 1.5" } },
      { tag: "path", attrs: { d: "M14 11a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.5-1.5" } },
    ],
  },
];

// -----------------------------------------------------------------------------
// 4. TECH STACK BRANDS (23 entries with alias matching)
// -----------------------------------------------------------------------------

export const TECH_BRANDS: ReadonlyArray<TechBrandDef> = [
  {
    id: "typescript",
    label: "TypeScript",
    aliases: ["typescript", "ts"],
    accentColor: "#60a5fa",
    bgTint: "rgba(59, 130, 246, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "rect", attrs: { x: 3, y: 3, width: 18, height: 18, rx: 3 } },
      { tag: "path", attrs: { d: "M7 10h6M10 10v7M15.5 12c-1 0-1.8.6-1.8 1.4 0 1.8 3.6 1.2 3.6 3 0 .8-.8 1.4-1.8 1.4-.9 0-1.6-.4-1.9-1" } },
    ],
  },
  {
    id: "javascript",
    label: "JavaScript",
    aliases: ["javascript", "js", "es6", "ecmascript"],
    accentColor: "#fde047",
    bgTint: "rgba(250, 204, 21, 0.14)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "rect", attrs: { x: 3, y: 3, width: 18, height: 18, rx: 3 } },
      { tag: "path", attrs: { d: "M10 10v5.5a1.5 1.5 0 0 1-3 0M15.5 11.5c-1 0-1.6.5-1.6 1.2 0 1.6 3.2 1.2 3.2 2.8 0 .8-.8 1.4-1.7 1.4-.8 0-1.5-.3-1.8-.9" } },
    ],
  },
  {
    id: "python",
    label: "Python",
    aliases: ["python", "py", "fastapi", "django", "flask"],
    accentColor: "#93c5fd",
    bgTint: "rgba(96, 165, 250, 0.14)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M12 3c-3 0-4 1.3-4 3.5V9h8v1H6.5C4.5 10 3 11.5 3 14s1.5 4 3.5 4H8v-2.5C8 13.5 9.5 12 12 12h4c2 0 3.5-1.5 3.5-3.5V6.5C19.5 4.3 15 3 12 3z" } },
      { tag: "circle", attrs: { cx: 10, cy: 6.2, r: 0.9, fill: "#fde047", stroke: "none" } },
    ],
  },
  {
    id: "rust",
    label: "Rust",
    aliases: ["rust", "cargo", "tokio", "wasm", "webassembly"],
    accentColor: "#fb923c",
    bgTint: "rgba(251, 146, 60, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 7 } },
      { tag: "path", attrs: { d: "M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" } },
    ],
  },
  {
    id: "go",
    label: "Go",
    aliases: ["go", "golang"],
    accentColor: "#22d3ee",
    bgTint: "rgba(34, 211, 238, 0.14)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M11 8H7a4 4 0 1 0 0 8h4v-4H9" } },
      { tag: "circle", attrs: { cx: 17, cy: 12, r: 3.5 } },
    ],
  },
  {
    id: "java",
    label: "Java",
    aliases: ["java", "jvm", "spring", "netty"],
    accentColor: "#f87171",
    bgTint: "rgba(248, 113, 113, 0.14)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M5 10h11v4a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5v-4zM16 11h2a2 2 0 0 1 0 4h-2" } },
      { tag: "path", attrs: { d: "M9 6c0-1 1-1.5 1-2.5M12.5 6c0-1 1-1.5 1-2.5" } },
    ],
  },
  {
    id: "kotlin",
    label: "Kotlin",
    aliases: ["kotlin", "android"],
    accentColor: "#c084fc",
    bgTint: "rgba(192, 132, 252, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "polygon", attrs: { points: "4 4 20 4 12 12 20 20 4 20 4 4" } },
    ],
  },
  {
    id: "swift",
    label: "Swift",
    aliases: ["swift", "ios", "swiftui"],
    accentColor: "#fb923c",
    bgTint: "rgba(251, 146, 60, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M4 17c4 2 10 2 15-4-2.5 0-5-1.5-8-5 2 3 3 5 3 5-4-2-7-5-7-5 2 4 4 6 4 6-3-1-5-2-7-3" } },
    ],
  },
  {
    id: "cpp",
    label: "C++",
    aliases: ["c++", "cpp", "cuda", "embedded"],
    accentColor: "#60a5fa",
    bgTint: "rgba(96, 165, 250, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "polygon", attrs: { points: "12 2 21 7 21 17 12 22 3 17 3 7 12 2" } },
      { tag: "path", attrs: { d: "M10.5 9.5a3 3 0 1 0 0 5M14 12h4M16 10v4" } },
    ],
  },
  {
    id: "csharp",
    label: "C# / .NET",
    aliases: ["c#", "csharp", ".net", "dotnet", "asp.net"],
    accentColor: "#a78bfa",
    bgTint: "rgba(167, 139, 250, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "polygon", attrs: { points: "12 2 21 7 21 17 12 22 3 17 3 7 12 2" } },
      { tag: "path", attrs: { d: "M10 9.5a3 3 0 1 0 0 5M14.5 9.5l-1 5M17 9.5l-1 5M13.2 11h4.6M12.9 13h4.6" } },
    ],
  },
  {
    id: "react",
    label: "React",
    aliases: ["react", "reactjs", "react native", "remix"],
    accentColor: "#38bdf8",
    bgTint: "rgba(56, 189, 248, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 1.8, fill: "#38bdf8", stroke: "none" } },
      { tag: "path", attrs: { d: "M12 7c5 0 9 2.2 9 5s-4 5-9 5-9-2.2-9-5 4-5 9-5z" } },
      { tag: "path", attrs: { d: "M7.7 9.5c2.5-4.3 6.5-6.7 8.8-5.3 2.4 1.4 2.2 6-.3 10.3-2.5 4.3-6.5 6.7-8.8 5.3-2.4-1.4-2.2-6 .3-10.3z" } },
    ],
  },
  {
    id: "vue",
    label: "Vue",
    aliases: ["vue", "vuejs", "nuxt"],
    accentColor: "#4ade80",
    bgTint: "rgba(74, 222, 128, 0.14)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M3 5l9 15L21 5h-4l-5 8.5L7 5H3z" } },
    ],
  },
  {
    id: "nextjs",
    label: "Next.js",
    aliases: ["next.js", "nextjs", "vercel"],
    accentColor: "#f8fafc",
    bgTint: "rgba(148, 163, 184, 0.18)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 9 } },
      { tag: "path", attrs: { d: "M9 16V8l7 9M15 8v4" } },
    ],
  },
  {
    id: "nodejs",
    label: "Node.js",
    aliases: ["node.js", "nodejs", "node", "deno", "bun"],
    accentColor: "#4ade80",
    bgTint: "rgba(74, 222, 128, 0.14)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "polygon", attrs: { points: "12 2.5 20.5 7.5 20.5 16.5 12 21.5 3.5 16.5 3.5 7.5 12 2.5" } },
      { tag: "path", attrs: { d: "M9 14.5V9.5l6 5V9.5" } },
    ],
  },
  {
    id: "sqlite",
    label: "SQLite / D1",
    aliases: ["sqlite", "rul-sqlite", "d1", "libsql", "turso"],
    accentColor: "#7dd3fc",
    bgTint: "rgba(56, 189, 248, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M4 6c0 1.7 3.6 3 8 3s8-1.3 8-3-3.6-3-8-3-8 1.3-8 3z" } },
      { tag: "path", attrs: { d: "M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6" } },
      { tag: "path", attrs: { d: "M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" } },
    ],
  },
  {
    id: "postgres",
    label: "PostgreSQL",
    aliases: ["postgres", "postgresql", "psql", "sql", "supabase"],
    accentColor: "#60a5fa",
    bgTint: "rgba(59, 130, 246, 0.14)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M4 7c0 1.5 3.6 2.8 8 2.8s8-1.3 8-2.8-3.6-2.8-8-2.8S4 5.5 4 7z" } },
      { tag: "path", attrs: { d: "M4 7v10c0 1.5 3.6 2.8 8 2.8s8-1.3 8-2.8V7" } },
    ],
  },
  {
    id: "docker",
    label: "Docker",
    aliases: ["docker", "containers"],
    accentColor: "#38bdf8",
    bgTint: "rgba(56, 189, 248, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "rect", attrs: { x: 4, y: 10, width: 4, height: 4 } },
      { tag: "rect", attrs: { x: 9, y: 10, width: 4, height: 4 } },
      { tag: "rect", attrs: { x: 14, y: 10, width: 4, height: 4 } },
      { tag: "rect", attrs: { x: 9, y: 5, width: 4, height: 4 } },
      { tag: "path", attrs: { d: "M3 15h17c-.5 3-3 5-8 5s-8.5-2-9-5z" } },
    ],
  },
  {
    id: "kubernetes",
    label: "Kubernetes",
    aliases: ["kubernetes", "k8s", "helm", "devops"],
    accentColor: "#818cf8",
    bgTint: "rgba(99, 102, 241, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "polygon", attrs: { points: "12 2.5 20.5 7 20.5 17 12 21.5 3.5 17 3.5 7 12 2.5" } },
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 3.5 } },
    ],
  },
  {
    id: "aws",
    label: "AWS",
    aliases: ["aws", "amazon web services", "lambda", "s3", "ec2"],
    accentColor: "#fbbf24",
    bgTint: "rgba(245, 158, 11, 0.14)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M4 15c4 3 12 3 16 0" } },
      { tag: "path", attrs: { d: "M17 14l3 1-1 3M7 11l2-5 2 5M13 6l2 5 2-5" } },
    ],
  },
  {
    id: "gcp",
    label: "GCP",
    aliases: ["gcp", "google cloud", "bigquery", "spanner"],
    accentColor: "#60a5fa",
    bgTint: "rgba(59, 130, 246, 0.14)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M7 18h10a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.2 8.7 4 4 0 0 0 7 18z" } },
    ],
  },
  {
    id: "cloudflare",
    label: "Cloudflare",
    aliases: ["cloudflare", "workers", "wrangler", "edge"],
    accentColor: "#fb923c",
    bgTint: "rgba(249, 115, 22, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M7 18h10a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.2 8.7 4 4 0 0 0 7 18z" } },
      { tag: "path", attrs: { d: "M12 11l-1.5 3h3L12 17" } },
    ],
  },
  {
    id: "ai_ml",
    label: "AI / LLM",
    aliases: ["ai", "ml", "llm", "llms", "pytorch", "tensorflow", "openai", "nlp", "rag", "machine learning"],
    accentColor: "#c084fc",
    bgTint: "rgba(168, 85, 247, 0.16)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "path", attrs: { d: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" } },
      { tag: "path", attrs: { d: "M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" } },
    ],
  },
  {
    id: "graphql",
    label: "GraphQL",
    aliases: ["graphql", "apollo", "grpc", "rest"],
    accentColor: "#f472b6",
    bgTint: "rgba(236, 72, 153, 0.15)",
    viewBox: "0 0 24 24",
    elements: [
      { tag: "polygon", attrs: { points: "12 3 20 7.5 20 16.5 12 21 4 16.5 4 7.5 12 3" } },
      { tag: "polygon", attrs: { points: "12 3 20 16.5 4 16.5 12 3" } },
    ],
  },
];

const PROJECT_LOGO_MAP = new Map<string, ProjectLogoDef>(
  PROJECT_LOGOS.map((p) => [p.id, p])
);

const TECH_ALIAS_MAP = new Map<string, TechBrandDef>();
for (const brand of TECH_BRANDS) {
  TECH_ALIAS_MAP.set(brand.id.toLowerCase(), brand);
  TECH_ALIAS_MAP.set(brand.label.toLowerCase(), brand);
  for (const alias of brand.aliases) {
    TECH_ALIAS_MAP.set(alias.toLowerCase(), brand);
  }
}

const DIRECT_ATS_BRAND = ATS_BRANDS.find((b) => b.id === "direct")!;

// -----------------------------------------------------------------------------
// 5. LOOKUP & RENDER HELPERS
// -----------------------------------------------------------------------------

export function detectAtsBrand(applyTarget: string | null | undefined): AtsBrandDef {
  if (!applyTarget) return DIRECT_ATS_BRAND;
  let host = "";
  try {
    host = new URL(applyTarget).hostname.toLowerCase();
  } catch {
    return DIRECT_ATS_BRAND;
  }
  for (const brand of ATS_BRANDS) {
    if (brand.hosts.some((h) => host === h || host.endsWith(`.${h}`))) {
      return brand;
    }
  }
  return DIRECT_ATS_BRAND;
}

export function matchTechBrand(skill: string | null | undefined): TechBrandDef | null {
  const normalized = (skill ?? "").trim().toLowerCase();
  if (!normalized) return null;
  return TECH_ALIAS_MAP.get(normalized) ?? null;
}

export function getCuratedListIconKey(slug: string): string {
  switch (slug) {
    case "midwest-gems":
      return "compass";
    case "visa-friendly-smbs":
      return "shield-check";
    case "new-grad-off-radar":
      return "graduation-cap";
    case "direct-career-pages":
      return "link";
    case "worldwide-remote":
      return "globe";
    case "all-remote":
      return "home-wifi";
    case "async-contract":
      return "clock";
    default:
      return "layers";
  }
}

export function renderUiIcon(
  key: string,
  opts?: { size?: number; color?: string; className?: string; strokeWidth?: number }
): string {
  const icon = UI_MICRO_ICONS[key] ?? UI_MICRO_ICONS["sparkles"]!;
  const size = Math.max(10, Math.min(48, Math.round(opts?.size ?? 14)));
  const color = opts?.color ?? "currentColor";
  const strokeWidth = opts?.strokeWidth ?? 1.8;
  const cls = opts?.className ? ` class="${escapeSvgText(opts.className)}"` : "";
  return `<svg${cls} width="${size}" height="${size}" viewBox="${escapeSvgText(icon.viewBox)}" fill="none" stroke="${escapeSvgText(color)}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${renderElements(icon.elements)}</svg>`;
}

export function renderProjectLogo(
  id: string,
  opts?: { size?: number; className?: string }
): string {
  const logo = PROJECT_LOGO_MAP.get(id) ?? PROJECT_LOGO_MAP.get("offradarjob")!;
  const size = Math.max(12, Math.min(48, Math.round(opts?.size ?? 18)));
  const cls = opts?.className ? ` class="${escapeSvgText(opts.className)}"` : "";
  return `<svg${cls} width="${size}" height="${size}" viewBox="${escapeSvgText(logo.viewBox)}" fill="none" stroke="${escapeSvgText(logo.accentColor)}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${renderElements(logo.elements)}</svg>`;
}

export function renderAtsBadgeHtml(applyTarget: string | null | undefined): string {
  const brand = detectAtsBrand(applyTarget);
  const svg = `<svg width="12" height="12" viewBox="${escapeSvgText(brand.viewBox)}" fill="none" stroke="${escapeSvgText(brand.accentColor)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${renderElements(brand.elements)}</svg>`;
  return `<span class="ats-pill" style="color:${escapeSvgText(brand.accentColor)};background:${escapeSvgText(brand.bgTint)};border-color:${escapeSvgText(brand.accentColor)}44;">${svg}<span>${escapeSvgText(brand.label)}</span></span>`;
}

export function renderTechBadgeHtml(
  skill: string,
  escapeFn: (val: string) => string = escapeSvgText
): string {
  const brand = matchTechBrand(skill);
  if (!brand) {
    return `<span class="tag skill-chip">${escapeFn(skill)}</span>`;
  }
  const svg = `<svg width="12" height="12" viewBox="${escapeSvgText(brand.viewBox)}" fill="none" stroke="${escapeSvgText(brand.accentColor)}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${renderElements(brand.elements)}</svg>`;
  return `<span class="tag skill-chip" style="border-color:${escapeSvgText(brand.accentColor)}44;background:${escapeSvgText(brand.bgTint)};color:${escapeSvgText(brand.accentColor)};">${svg}<span>${escapeFn(skill)}</span></span>`;
}

function extractValidDomain(domainOrUrl: string | null | undefined): string | null {
  if (!domainOrUrl) return null;
  const trimmed = domainOrUrl.trim();
  if (!trimmed) return null;
  let host = trimmed;
  if (/^[a-z]+:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
      host = parsed.hostname;
    } catch {
      return null;
    }
  } else if (trimmed.includes("/")) {
    host = trimmed.split("/")[0] ?? "";
  }
  host = host.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  if (!host || host === "localhost" || IPV4_RE.test(host) || !STRICT_DOMAIN_RE.test(host)) {
    return null;
  }
  return host;
}

function safeHttpsLogoUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:") return null;
    const h = parsed.hostname.toLowerCase();
    if (!h || h === "localhost" || IPV4_RE.test(h)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function computeMonogram(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (cleaned.length === 0) return "OR";
  if (cleaned.length === 1) return cleaned[0]!.slice(0, 2).toUpperCase();
  return `${cleaned[0]![0] ?? ""}${cleaned[1]![0] ?? ""}`.toUpperCase();
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

export function resolveCompanyLogoData(
  companyName: string,
  domainOrUrl?: string | null,
  explicitLogoUrl?: string | null
): CompanyLogoData {
  const domain = extractValidDomain(domainOrUrl);
  const safeExplicit = safeHttpsLogoUrl(explicitLogoUrl);
  const logoUrl =
    safeExplicit ??
    (domain
      ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`
      : null);
  const palette = AVATAR_PALETTE[hashString((companyName || domain || "orj").toLowerCase()) % AVATAR_PALETTE.length]!;
  return {
    domain,
    logoUrl,
    monogram: computeMonogram(companyName || domain || "OR"),
    accentColor: palette.accent,
    bgTint: palette.bg,
  };
}

export function renderCompanyAvatarHtml(
  companyName: string,
  domainOrUrl?: string | null,
  explicitLogoUrl?: string | null,
  size: number = 36
): string {
  const clamped = Math.max(24, Math.min(64, Math.round(size)));
  const data = resolveCompanyLogoData(companyName, domainOrUrl, explicitLogoUrl);
  const fontSize = Math.max(10, Math.round(clamped * 0.36));
  const imgTag = data.logoUrl
    ? `<img src="${escapeSvgText(data.logoUrl)}" alt="" width="${clamped}" height="${clamped}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">`
    : "";
  return `<span class="co-avatar" aria-hidden="true" style="width:${clamped}px;height:${clamped}px;font-size:${fontSize}px;color:${escapeSvgText(data.accentColor)};background:${escapeSvgText(data.bgTint)};border-color:${escapeSvgText(data.accentColor)}44;"><span>${escapeSvgText(data.monogram)}</span>${imgTag}</span>`;
}

export function renderProjectStripHtml(opts?: { limit?: number; includeStack?: boolean; includeSources?: boolean }): string {
  const includeStack = opts?.includeStack ?? true;
  const includeSources = opts?.includeSources ?? true;
  const filtered = PROJECT_LOGOS.filter((p) => {
    if (p.category === "open_data" && !includeSources) return false;
    if ((p.category === "platform" || p.category === "stack" || p.category === "community") && !includeStack) return false;
    return true;
  });
  const list = opts?.limit ? filtered.slice(0, opts.limit) : filtered;
  return list
    .map((p) => {
      const logoSvg = renderProjectLogo(p.id, { size: 15 });
      const style = `border-color:${escapeSvgText(p.accentColor)}3d;background:${escapeSvgText(p.bgTint)};`;
      if (p.url) {
        const external = p.url.startsWith("https://") && !p.url.startsWith("https://jobs.ai-kit.net");
        const relAttr = external ? ' target="_blank" rel="noopener noreferrer"' : "";
        return `<a class="project-pill" href="${escapeSvgText(p.url)}"${relAttr} style="${style}">${logoSvg}<span>${escapeSvgText(p.label)}</span></a>`;
      }
      return `<span class="project-pill" style="${style}">${logoSvg}<span>${escapeSvgText(p.label)}</span></span>`;
    })
    .join("");
}

// -----------------------------------------------------------------------------
// 6. API & CLIENT BUNDLE SERIALIZERS
// -----------------------------------------------------------------------------

export interface BrandIconsCatalogPayload {
  schemaVersion: 1;
  totalIcons: number;
  counts: {
    projects: number;
    ats: number;
    tech: number;
    ui: number;
  };
  projects: ReadonlyArray<ProjectLogoDef>;
  ats: ReadonlyArray<AtsBrandDef>;
  tech: ReadonlyArray<TechBrandDef>;
  ui: ReadonlyArray<UiMicroIconDef>;
}

export function buildBrandIconsCatalogPayload(): BrandIconsCatalogPayload {
  const uiList = Object.values(UI_MICRO_ICONS);
  return {
    schemaVersion: 1,
    totalIcons: PROJECT_LOGOS.length + ATS_BRANDS.length + TECH_BRANDS.length + uiList.length,
    counts: {
      projects: PROJECT_LOGOS.length,
      ats: ATS_BRANDS.length,
      tech: TECH_BRANDS.length,
      ui: uiList.length,
    },
    projects: PROJECT_LOGOS,
    ats: ATS_BRANDS,
    tech: TECH_BRANDS,
    ui: uiList,
  };
}

export function buildClientIconBundle(): {
  ui: Record<string, { v: string; e: VectorElementDef[] }>;
  ats: Array<{ id: string; l: string; h: string[]; c: string; b: string; v: string; e: VectorElementDef[] }>;
  tech: Array<{ id: string; l: string; a: string[]; c: string; b: string; v: string; e: VectorElementDef[] }>;
} {
  const ui: Record<string, { v: string; e: VectorElementDef[] }> = {};
  for (const [k, def] of Object.entries(UI_MICRO_ICONS)) {
    ui[k] = { v: def.viewBox, e: def.elements };
  }
  return {
    ui,
    ats: ATS_BRANDS.map((b) => ({
      id: b.id,
      l: b.label,
      h: b.hosts,
      c: b.accentColor,
      b: b.bgTint,
      v: b.viewBox,
      e: b.elements,
    })),
    tech: TECH_BRANDS.map((t) => ({
      id: t.id,
      l: t.label,
      a: t.aliases,
      c: t.accentColor,
      b: t.bgTint,
      v: t.viewBox,
      e: t.elements,
    })),
  };
}
