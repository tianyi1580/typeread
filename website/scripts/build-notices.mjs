// Both Vite projects run this after bundling, with their own lockfile as the inventory.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const read = (path) => readFileSync(path, "utf8");
const { packages } = JSON.parse(read("package-lock.json"));
const notices = [];
for (const [directory, entry] of Object.entries(packages)) {
  if (!directory || entry.dev) continue;
  const { name, version } = JSON.parse(read(join(directory, "package.json")));
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((file) => file.isFile() && /^(licen[cs]e|copying|notice)([.-]|$)/i.test(file.name))
    .map((file) => file.name).sort();
  if (!files.length) throw new Error(`Missing license text for ${name}@${version}`);
  notices.push([name + " " + version, ...files.map((file) => read(join(directory, file)))].join("\n"));
}
const output = notices.join("\n\n");
writeFileSync("dist/THIRD-PARTY-NOTICES.txt", output);
if (packages[""].name === "typeread") writeFileSync("src-tauri/licenses/frontend.txt", output);
