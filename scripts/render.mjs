// Renders design/*.html to assets/*.webp
//   node scripts/render.mjs activity            -> fetches live data (needs GH_TOKEN, GH_USER) and renders assets/activity.webp
//   node scripts/render.mjs activity data.json  -> renders from a saved JSON file instead of calling the API
//   node scripts/render.mjs hero                -> renders assets/hero.webp (static design, rarely changes)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import sharp from "sharp";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const [target = "activity", dataFile] = process.argv.slice(2);
const SIZES = { activity: [1600, 400], hero: [1600, 640] };
if (!SIZES[target]) throw new Error(`unknown target: ${target}`);

const LEVELS = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };

async function fetchData(login, token) {
  const query = `query($login:String!){ user(login:$login){ login contributionsCollection{ contributionCalendar{
    totalContributions weeks{ contributionDays{ date contributionCount contributionLevel weekday } } } } } }`;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-card" },
    body: JSON.stringify({ query, variables: { login } }),
  });
  const json = await res.json();
  if (!res.ok || json.errors || !json.data?.user) throw new Error("GitHub API error: " + JSON.stringify(json.errors || json).slice(0, 400));
  const cal = json.data.user.contributionsCollection.contributionCalendar;
  const all = cal.weeks.map((w) =>
    w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount, level: LEVELS[d.contributionLevel] ?? 0, weekday: d.weekday }))
  );
  const days = all.flat();
  let longest = 0, run = 0;
  for (const d of days) { run = d.count > 0 ? run + 1 : 0; longest = Math.max(longest, run); }
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--; // today may still be empty
  let current = 0;
  for (; i >= 0 && days[i].count > 0; i--) current++;
  return { login: json.data.user.login, total: cal.totalContributions, current, longest, weeks: all.slice(-52) };
}

let inject = "";
if (target === "activity") {
  const data = dataFile
    ? JSON.parse(fs.readFileSync(dataFile, "utf8"))
    : await fetchData(process.env.GH_USER, process.env.GH_TOKEN || process.env.GITHUB_TOKEN);
  inject = `<script>window.DATA=${JSON.stringify(data)}</script>`;
}

const [w, h] = SIZES[target];
const html = fs.readFileSync(path.join(root, "design", `${target}.html`), "utf8").replace("<script>", inject + "<script>");
const tmp = path.join(root, "design", `.${target}.tmp.html`);
fs.writeFileSync(tmp, html);

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ["--no-sandbox"] } : {});
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
await page.goto("file://" + tmp);
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(400);
const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } });
await browser.close();
fs.rmSync(tmp);

fs.mkdirSync(path.join(root, "assets"), { recursive: true });
await sharp(png).webp({ quality: 90, effort: 6 }).toFile(path.join(root, "assets", `${target}.webp`));
console.log("wrote", `assets/${target}.webp`);
