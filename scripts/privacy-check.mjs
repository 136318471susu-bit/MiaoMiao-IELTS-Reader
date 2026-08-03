import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";

const root = resolve(import.meta.dirname, "..");
const forbiddenPath = /(^|\/)(private-data|tmp)(\/|$)|\.pdf$|(^|\/)\.env(?:\.|$)|gemini_key\.env$|(?:backup|progress|learning)\.json$/i;
const secretPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /(?:api[_-]?key|access[_-]?token|secret)\s*[:=]\s*["'][A-Za-z0-9_\-]{16,}/i,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /ghp_[A-Za-z0-9]{30,}/,
];
const ignoredDirs = new Set(["node_modules", ".npm-cache", ".git", "private-data", "tmp", "coverage"]);

function walk(directory) {
  const files = [];
  for (const name of readdirSync(directory)) {
    if (ignoredDirs.has(name)) continue;
    const full = join(directory, name);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(relative(root, full).split(sep).join("/"));
  }
  return files;
}

let publishable = walk(root);
try {
  const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  if (tracked) publishable = tracked.split(/\r?\n/).map((item) => item.replaceAll("\\", "/"));
} catch {
  // A repository is intentionally created only after local checks pass.
}

const failures = [];
for (const path of publishable) {
  if (forbiddenPath.test(path)) failures.push(`禁止发布的路径：${path}`);
  const full = join(root, path);
  if (!existsSync(full) || statSync(full).size > 2_000_000) continue;
  const extension = extname(path).toLowerCase();
  if ([".png", ".jpg", ".jpeg", ".gif", ".ico", ".woff", ".woff2"].includes(extension)) continue;
  const content = readFileSync(full, "utf8");
  for (const pattern of secretPatterns) if (pattern.test(content)) failures.push(`疑似密钥或私钥：${path}`);
}

if (existsSync(join(root, "dist"))) {
  for (const path of walk(join(root, "dist"))) {
    const normalized = `dist/${path}`.replace("dist/dist/", "dist/");
    if (forbiddenPath.test(normalized)) failures.push(`构建目录含隐私文件：${normalized}`);
  }
}

if (failures.length) {
  console.error("隐私检查失败：\n" + failures.map((item) => `- ${item}`).join("\n"));
  process.exit(1);
}
console.log(`隐私检查通过：已检查 ${publishable.length} 个可发布文件，未发现 PDF、private-data、备份、环境变量或密钥。`);
