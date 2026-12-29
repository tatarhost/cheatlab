#!/usr/bin/env node
/**
 * CHEATLAB — audit of hard-coded dark surfaces and brutalist overrides.
 * Run from repository root: node scripts/audit-liquid-glass.mjs
 *
 * The report is a review aid: it does not rewrite files or alter runtime code.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const PUBLIC = path.join(ROOT, "public");
const DARK_BACKGROUND = /(?:background(?:-color)?|--(?:paper|bg|surface)[\w-]*)\s*:\s*(?:#(?:000(?:000)?|0[0-9a-f]{5}|1[0-9a-f]{5})\b|rgb\(\s*(?:0|[01]?\d|2[0-5])\s*[, ]\s*(?:0|[01]?\d|2[0-5])\s*[, ]\s*(?:0|[01]?\d|2[0-5])\s*\)|rgba\(\s*(?:0|[01]?\d|2[0-5])\s*[, ]\s*(?:0|[01]?\d|2[0-5])\s*[, ]\s*(?:0|[01]?\d|2[0-5])\s*,\s*(?:1|0?\.8[5-9])\s*\))/i;
const BRUTAL_OVERRIDE = /(?:border-radius\s*:\s*0[^;]*!important|box-shadow\s*:\s*none[^;]*!important|backdrop-filter\s*:\s*none[^;]*!important)/i;

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) files.push(...walk(full));
    else if (/\.(css|html)$/i.test(item.name)) files.push(full);
  }
  return files;
}

const results = [];
for (const file of walk(PUBLIC)) {
  const relative = path.relative(ROOT, file).replaceAll(path.sep, "/");
  if (/liquid-glass(?:-modules)?\.css$/i.test(relative)) continue;
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  const dark = [];
  const brutal = [];
  lines.forEach((line, index) => {
    if (DARK_BACKGROUND.test(line)) dark.push({ line: index + 1, text: line.trim().slice(0, 180) });
    if (BRUTAL_OVERRIDE.test(line)) brutal.push({ line: index + 1, text: line.trim().slice(0, 180) });
  });
  if (dark.length || brutal.length) results.push({ file: relative, darkBackgrounds: dark, brutalOverrides: brutal });
}

console.log(JSON.stringify({ scanned: "public/**/*.css + public/**/*.html", filesWithFindings: results.length, results }, null, 2));
console.log("\nReview each match before changing it; brand tiles, code samples and intentional media backplates may remain dark.");
