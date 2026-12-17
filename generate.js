#!/usr/bin/env node
// Generates card.svg — a dot-matrix "activity recorder" card for a GitHub profile README.
//
//   node generate.js                 # real data (needs GH_TOKEN, GH_USER)
//   node generate.js --demo          # fake data, for previewing the design
//
// Env: GH_TOKEN (GitHub token), GH_USER (login), CARD_NAME (optional display name),
//      OUT (output path, default card.svg)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.OUT || path.join(here, "card.svg");

// ───────────────────────── data ─────────────────────────

const LEVELS = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };

async function fetchData(login, token) {
  const query = `query($login:String!){ user(login:$login){ name login
    contributionsCollection{ contributionCalendar{ totalContributions
      weeks{ contributionDays{ date contributionCount contributionLevel weekday } } } } } }`;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-card" },
    body: JSON.stringify({ query, variables: { login } }),
  });
  const json = await res.json();
  if (!res.ok || json.errors || !json.data?.user) {
    throw new Error("GitHub API error: " + JSON.stringify(json.errors || json).slice(0, 400));
  }
  const u = json.data.user;
  const cal = u.contributionsCollection.contributionCalendar;
  return {
    login: u.login,
    name: u.name || u.login,
    total: cal.totalContributions,
    weeks: cal.weeks.map((w) =>
      w.contributionDays.map((d) => ({
        date: d.date,
        count: d.contributionCount,
        level: LEVELS[d.contributionLevel] ?? 0,
        weekday: d.weekday,
      }))
    ),
  };
}

function demoData() {
  // deterministic pseudo-random data so the preview is stable
  let s = 7;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const end = new Date(Date.UTC(2026, 11, 17));
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 52 * 7 - end.getUTCDay());
  const weeks = [];
  const d = new Date(start);
  while (d <= end) {
    const week = [];
    for (let wd = 0; wd < 7 && d <= end; wd++) {
      const r = rnd();
      const level = r < 0.3 ? 0 : r < 0.62 ? 1 : r < 0.82 ? 2 : r < 0.95 ? 3 : 4;
      week.push({ date: d.toISOString().slice(0, 10), count: level * 3, level, weekday: wd });
      d.setUTCDate(d.getUTCDate() + 1);
    }
    weeks.push(week);
  }
  return { login: "payton-ggg", name: "Platon Marynych", total: 1360, weeks, streaks: { current: 7, longest: 18 } };
}

function computeStreaks(weeks) {
  const days = weeks.flat();
  let longest = 0, run = 0;
  for (const d of days) {
    run = d.count > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--; // today may not have contributions yet
  let current = 0;
  for (; i >= 0 && days[i].count > 0; i--) current++;
  return { current, longest };
}

// ───────────────────────── pixel font ─────────────────────────

const G = {
  0: "00100 01010 10001 10001 10001 01010 00100",
  1: "00100 01100 10100 00100 00100 00100 11111",
  2: "01110 10001 00001 00010 00100 01000 11111",
  3: "11111 00001 00010 00110 00001 10001 01110",
  4: "00010 00110 01010 10010 11111 00010 00010",
  5: "11111 10000 11110 00001 00001 10001 01110",
  6: "00110 01000 10000 10110 11001 10001 01110",
  7: "11111 00001 00010 00100 01000 01000 01000",
  8: "01110 10001 10001 01110 10001 10001 01110",
  9: "01110 10001 10011 01101 00001 00010 01100",
  ",": "00000 00000 00000 00000 00000 00110 00100 01000", // 8 rows: the tail hangs below the baseline
};

/** Draws `str` with a 5x7 dot-matrix font. Advance per glyph = 6 columns. */
function pixelText(str, x0, y0, pitch, size, fill) {
  let out = "";
  [...str].forEach((ch, gi) => {
    const rows = (G[ch] || "").split(" ");
    rows.forEach((row, r) => {
      [...row].forEach((bit, c) => {
        if (bit !== "1") return;
        const x = x0 + (gi * 6 + c) * pitch;
        const y = y0 + r * pitch;
        out += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${size}" height="${size}"/>`;
      });
    });
  });
  return `<g fill="${fill}">${out}</g>`;
}

// ───────────────────────── svg ─────────────────────────

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** Text with a fixed advance per character, so layout does not depend on the font actually loading. */
function text(str, { x, y, size, adv, fill, anchor = "start" }) {
  const len = [...str].length * adv;
  const sx = anchor === "end" ? x - len : x;
  return `<text x="${sx.toFixed(1)}" y="${y}" font-size="${size}" fill="${fill}" textLength="${len.toFixed(1)}" lengthAdjust="spacing">${esc(str)}</text>`;
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const monthYear = (iso) => {
  const [y, m] = iso.split("-");
  return `${MONTHS[+m - 1]} ${y}`;
};

function render(data) {
  const INK = "#161614";
  const BG = "#f2eee3";
  const SOFT = "#b3b0a5";
  const LV = ["#dedbd0", "#aeaca4", "#8d8b85", "#5b5a56", "#111111"];

  const weeks = data.weeks.slice(-52);
  const days = data.weeks.flat();
  const streaks = data.streaks || computeStreaks(data.weeks);
  const period = `PERIOD ${monthYear(days[0].date)} - ${monthYear(days[days.length - 1].date)}`;
  const name = (process.env.CARD_NAME || data.name).toUpperCase();
  const handle = "@" + data.login;

  let font = "";
  const fontPath = path.join(here, "fonts", "doto-sub.woff2");
  if (fs.existsSync(fontPath)) {
    const b64 = fs.readFileSync(fontPath).toString("base64");
    font = `@font-face{font-family:"DotoEmbed";src:url(data:font/woff2;base64,${b64}) format("woff2");font-weight:400}`;
  }

  // perforation holes
  let holes = "";
  for (let i = 0; i < 10; i++) {
    const y = 33 + i * 53.2;
    for (const x of [21, 1047]) {
      holes += `<circle cx="${x}" cy="${y.toFixed(1)}" r="9.5" fill="#e3dfd3" stroke="#5a5953" stroke-width="1.4"/>`;
    }
  }

  // big number
  const bigStr = data.total.toLocaleString("en-US");
  const bigCols = bigStr.length * 6 - 1;
  const bigPitch = Math.min(22, 640 / bigCols);
  const bigSize = +(bigPitch * 0.82).toFixed(1);
  const big = pixelText(bigStr, 63, 151, bigPitch, bigSize, INK);

  // streaks
  const small = (n, y) => {
    const s = String(n);
    const p = Math.min(7.2, 92 / (s.length * 6 - 1));
    return pixelText(s, 718, y, p, +(p * 0.62).toFixed(1), "#1c1b19");
  };

  // heatmap
  const hx = 64, hy = 390, cell = 11, px = (1005 - 64 - cell) / 51, py = 15;
  let heat = "";
  weeks.forEach((w, ci) => {
    w.forEach((d) => {
      heat += `<rect x="${(hx + ci * px).toFixed(1)}" y="${hy + d.weekday * py}" width="${cell}" height="${cell}" fill="${LV[d.level]}"/>`;
    });
  });

  let legend = "";
  LV.forEach((c, i) => (legend += `<rect x="${501 + i * 15}" y="511" width="11" height="11" fill="${c}"/>`));

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1065" height="558" viewBox="2 8 1065 558" role="img" aria-label="GitHub activity card for ${esc(data.login)}: ${esc(bigStr)} contributions, current streak ${streaks.current}, longest streak ${streaks.longest}">
<style>${font} text{font-family:"DotoEmbed","Doto","Courier New",monospace;font-weight:400}</style>
<rect x="2.5" y="8.5" width="1064" height="557" rx="15" fill="${BG}"/>
<rect x="5" y="11" width="1059" height="552" rx="13" fill="none" stroke="#cfcbbf" stroke-width="1" stroke-dasharray="1 2.5"/>
${holes}
${text("GITHUBCARD / ACTIVITY RECORDER", { x: 60, y: 51, size: 22, adv: 13.35, fill: "#1f1e1c" })}
${text(period, { x: 814, y: 50, size: 17.5, adv: 10.65, fill: SOFT, anchor: "end" })}
${text(handle, { x: 1005, y: 50, size: 18.5, adv: 11.1, fill: SOFT, anchor: "end" })}
<line x1="60" y1="67" x2="1005" y2="67" stroke="${INK}" stroke-width="1.6"/>
${text(name + " / " + handle, { x: 60, y: 112, size: 27, adv: 16.45, fill: "#262522" })}
<line x1="60" y1="128" x2="1005" y2="128" stroke="#3a3935" stroke-width="1.6" stroke-dasharray="1.6 3"/>
${big}
${small(streaks.current, 140)}
${text("CURRENT STREAK", { x: 813, y: 182, size: 20, adv: 12.15, fill: SOFT })}
<line x1="715" y1="213.5" x2="1008" y2="213.5" stroke="#34332f" stroke-width="1.2"/>
${small(streaks.longest, 245)}
${text("LONGEST STREAK", { x: 813, y: 288, size: 20, adv: 12.15, fill: SOFT })}
<line x1="715" y1="320.5" x2="1008" y2="320.5" stroke="#34332f" stroke-width="1.2"/>
${text("CONTRIBUTIONS / LAST 12 MONTHS", { x: 60, y: 352, size: 24.5, adv: 14.9, fill: "#3a3935" })}
<line x1="60" y1="374" x2="1005" y2="374" stroke="#3a3935" stroke-width="1.6" stroke-dasharray="1.6 3"/>
${heat}
${text("WEEK 01", { x: 60, y: 522, size: 16.5, adv: 10, fill: SOFT })}
${text("LESS", { x: 462, y: 522, size: 14.5, adv: 8.75, fill: SOFT })}
${legend}
${text("MORE", { x: 585, y: 522, size: 14.5, adv: 8, fill: SOFT })}
${text("WEEK 52", { x: 1005, y: 522, size: 16.5, adv: 10, fill: SOFT, anchor: "end" })}
<line x1="60" y1="535.5" x2="1005" y2="535.5" stroke="${INK}" stroke-width="1.6"/>
</svg>
`;
}

// ───────────────────────── main ─────────────────────────

async function main() {
  let data;
  if (process.argv.includes("--demo")) {
    data = demoData();
  } else {
    const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
    const login = process.env.GH_USER;
    if (!token || !login) {
      console.error("Set GH_TOKEN and GH_USER, or pass --demo.");
      process.exit(1);
    }
    data = await fetchData(login, token);
  }
  fs.writeFileSync(OUT, render(data));
  console.log("wrote", OUT);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
