// Bring the samples' copies of src/shared/*.js (those with the header line
// apps' copies carry) up to date. node scripts/sync-shared.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { copyText, copyOf, matches } from "../server/shared-copies.js";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shared = path.join(repo, "src/shared");
let n = 0;
for (const sample of fs.readdirSync(path.join(repo, "samples"))) {
  const dir = path.join(repo, "samples", sample, "src");
  if (!fs.existsSync(dir)) continue;
  for (const file of fs.readdirSync(shared)) {
    const to = path.join(dir, file);
    if (!fs.existsSync(to)) continue;
    const src = fs.readFileSync(path.join(shared, file), "utf8"), now = fs.readFileSync(to, "utf8");
    // Only the copies that carry the header
    if (copyOf(now) !== file || matches(now, src)) continue;
    // In the source's line endings
    const text = copyText(file, src);
    fs.writeFileSync(to, src.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text);
    console.log(`samples/${sample}/src/${file}`);
    n++;
  }
}
console.log(`${n} updated`);
