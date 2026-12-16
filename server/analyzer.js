import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

const execFile = promisify(execFileCallback);
const SOURCE_EXTENSIONS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".py"]);
const IGNORED_DIRECTORIES = new Set([
  ".git",
  ".next",
  ".venv",
  "build",
  "coverage",
  "dist",
  "node_modules",
  "out",
  "vendor",
  "__pycache__",
]);
const MAX_FILES = 2500;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_CHANGES = 20;
const MAX_GRAPH_EDGES = 20000;

async function git(root, args) {
  const { stdout } = await execFile("git", args, {
    cwd: root,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });
  return stdout;
}

function isTestFile(filePath) {
  const base = path.posix.basename(filePath).toLowerCase();
  return filePath.split("/").some((part) => ["test", "tests", "__tests__"].includes(part.toLowerCase()))
    || /(?:\.test|\.spec)\.[^.]+$/.test(base)
    || /(?:^test_|_test\.py$)/.test(base);
}

async function walkSourceFiles(root) {
  const files = new Map();
  let totalBytes = 0;
  const pending = [root];

  while (pending.length > 0) {
    const directory = pending.pop();
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && !IGNORED_DIRECTORIES.has(entry.name)) {
          pending.push(path.join(directory, entry.name));
        }
        continue;
      }
      if (!entry.isFile() || !SOURCE_EXTENSIONS.has(path.extname(entry.name))) continue;
      if (files.size >= MAX_FILES) {
        throw new Error(`Repository exceeds the ${MAX_FILES}-source-file analysis limit.`);
      }

      const absolutePath = path.join(directory, entry.name);
      const relativePath = path.relative(root, absolutePath).split(path.sep).join("/");
      const fileStat = await stat(absolutePath);
      if (fileStat.size > MAX_FILE_BYTES) continue;
      totalBytes += fileStat.size;
      if (totalBytes > MAX_TOTAL_BYTES) {
        throw new Error("Repository source exceeds the 20 MiB analysis limit.");
      }
      const content = await readFile(absolutePath);
      files.set(relativePath, content.toString("utf8"));
    }
  }
  return files;
}

function importSpecifiers(filePath, content) {
  const found = [];
  const extension = path.posix.extname(filePath);

  if (extension === ".py") {
    const fromPattern = /^\s*from\s+([\w.]+)\s+import\s+([\w*, ]+)/gm;
    const importPattern = /^\s*import\s+([\w.]+)/gm;
    for (const match of content.matchAll(fromPattern)) {
      const importedNames = match[2].split(",").map((name) => name.trim().split(/\s+as\s+/)[0]);
      for (const name of importedNames) {
        const moduleName = match[1].endsWith(".") ? match[1] : `${match[1]}.`;
        found.push(name && name !== "*" ? `${moduleName}${name}` : match[1]);
      }
    }
    for (const match of content.matchAll(importPattern)) found.push(match[1]);
    return found.map((specifier) => ({ specifier, python: true }));
  }

  const patterns = [
    /(?:^|\n)\s*(?:import|export)\s+(?:[\s\S]{0,2048}?\s+from\s+)?["']([^'"\n]+)["']/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) {
      found.push({ specifier: match[1], python: false });
    }
  }
  return found;
}

function resolveImport(fromFile, imported, files) {
  const { specifier, python } = imported;
  if (python) {
    if (specifier.startsWith(".")) {
      const relativeMatch = /^(\.+)(.*)$/.exec(specifier);
      let directory = path.posix.dirname(fromFile);
      for (let level = 1; level < relativeMatch[1].length; level++) {
        directory = path.posix.dirname(directory);
      }
      const suffix = relativeMatch[2].replaceAll(".", "/");
      const candidate = suffix ? path.posix.join(directory, suffix) : directory;
      return [candidate, `${candidate}.py`, `${candidate}/__init__.py`]
        .find((item) => files.has(item)) ?? null;
    }
    const moduleParts = specifier.split(".");
    while (moduleParts.length > 0) {
      const candidate = moduleParts.join("/");
      const matches = [candidate, `${candidate}.py`, `${candidate}/__init__.py`];
      const resolved = matches.find((item) => files.has(item));
      if (resolved) return resolved;
      moduleParts.pop();
    }
    return null;
  }

  if (!specifier.startsWith(".")) return null;
  const basePath = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
  const extension = path.posix.extname(basePath);
  const candidates = extension
    ? [basePath, `${basePath.slice(0, -extension.length)}.js`, `${basePath.slice(0, -extension.length)}.ts`]
    : [
      basePath,
      `${basePath}.js`,
      `${basePath}.jsx`,
      `${basePath}.mjs`,
      `${basePath}.cjs`,
      `${basePath}.ts`,
      `${basePath}.tsx`,
      `${basePath}.py`,
      `${basePath}/index.js`,
      `${basePath}/index.ts`,
      `${basePath}/__init__.py`,
    ];
  return candidates.find((candidate) => files.has(candidate)) ?? null;
}

export function buildDependencyGraph(files) {
  const dependencies = new Map();
  for (const [filePath, content] of files) {
    const targets = new Set();
    for (const imported of importSpecifiers(filePath, content)) {
      const target = resolveImport(filePath, imported, files);
      if (target && target !== filePath) targets.add(target);
    }
    dependencies.set(filePath, [...targets]);
  }
  return dependencies;
}

function parseNullSeparated(output) {
  return output.split("\0").filter(Boolean);
}

function riskLabel(score) {
  if (score >= 75) return "High";
  if (score >= 45) return "Medium";
  return "Low";
}

export function rankImpacts(files, dependencies, selectedFiles, churn = new Map()) {
  if (!Array.isArray(selectedFiles) || selectedFiles.length === 0 || selectedFiles.length > MAX_CHANGES) {
    throw new TypeError(`Select between 1 and ${MAX_CHANGES} files to analyze.`);
  }
  const uniqueChanges = [...new Set(selectedFiles)];
  for (const filePath of uniqueChanges) {
    if (typeof filePath !== "string" || !files.has(filePath)) {
      throw new TypeError("One or more selected files are not supported repository source files.");
    }
  }

  const dependents = new Map([...files.keys()].map((filePath) => [filePath, []]));
  for (const [source, targets] of dependencies) {
    for (const target of targets) dependents.get(target)?.push(source);
  }

  const distances = new Map();
  const origins = new Map();
  const queue = [];
  for (const changedFile of uniqueChanges) {
    distances.set(changedFile, 0);
    origins.set(changedFile, changedFile);
    queue.push(changedFile);
  }

  while (queue.length > 0) {
    const changedOrDependent = queue.shift();
    const nextDistance = distances.get(changedOrDependent) + 1;
    for (const dependent of dependents.get(changedOrDependent) ?? []) {
      if (distances.has(dependent)) continue;
      distances.set(dependent, nextDistance);
      origins.set(dependent, origins.get(changedOrDependent));
      queue.push(dependent);
    }
  }

  const results = [...distances].map(([filePath, distance]) => {
    const isTest = isTestFile(filePath);
    const churnCount = churn.get(filePath) ?? 0;
    const baseScore = distance === 0 ? 100 : Math.max(12, 76 - (distance - 1) * 18);
    const testBonus = isTest && distance > 0 ? 8 : 0;
    const churnBonus = Math.min(12, Math.floor(Math.log2(churnCount + 1) * 3));
    const score = Math.min(100, baseScore + testBonus + churnBonus);
    const reasons = [];

    if (distance === 0) reasons.push("Selected as a changed file");
    else {
      reasons.push(`Imports code reachable from ${origins.get(filePath)} (${distance} dependency step${distance === 1 ? "" : "s"})`);
      if (isTest) reasons.push("Identified as a test by its path or filename");
    }
    if (churnCount > 0) reasons.push(`Changed in ${churnCount} of the recent Git history entries`);

    return {
      file: filePath,
      score,
      risk: riskLabel(score),
      distance,
      isTest,
      churnCount,
      reasons,
    };
  });

  return results.sort((left, right) => (
    right.score - left.score || left.file.localeCompare(right.file)
  ));
}

export async function analyzeRepository(repositoryPath, selectedFiles = null) {
  const root = await realpath(repositoryPath);
  const gitRoot = path.resolve((await git(root, ["rev-parse", "--show-toplevel"])).trim());
  if (path.resolve(root) !== gitRoot) {
    throw new Error("Choose the repository root, not a subdirectory.");
  }

  const files = await walkSourceFiles(root);
  const dependencies = buildDependencyGraph(files);
  let hasHead = true;
  try {
    await git(root, ["rev-parse", "--verify", "HEAD"]);
  } catch {
    hasHead = false;
  }
  const changedTracked = parseNullSeparated(await git(
    root,
    hasHead ? ["diff", "--name-only", "-z", "HEAD", "--"] : ["ls-files", "-z"],
  ));
  const changedUntracked = parseNullSeparated(await git(root, ["ls-files", "--others", "--exclude-standard", "-z"]));
  const changed = [...new Set([...changedTracked, ...changedUntracked])];
  const supportedChanges = changed.filter((filePath) => files.has(filePath));
  const historyPaths = hasHead
    ? parseNullSeparated(await git(root, ["log", "-n", "100", "--format=", "--name-only", "-z", "--"]))
    : [];
  const churn = new Map();
  for (const filePath of historyPaths) churn.set(filePath, (churn.get(filePath) ?? 0) + 1);
  const analysisChanges = selectedFiles ?? supportedChanges;
  const impacts = analysisChanges.length > 0
    ? rankImpacts(files, dependencies, analysisChanges, churn)
    : [];
  const nodes = [...files.keys()].map((filePath) => ({
    file: filePath,
    isTest: isTestFile(filePath),
    changed: supportedChanges.includes(filePath),
  }));
  const edges = [];
  for (const [source, targets] of dependencies) {
    for (const target of targets) {
      if (edges.length >= MAX_GRAPH_EDGES) break;
      edges.push({ from: source, to: target });
    }
    if (edges.length >= MAX_GRAPH_EDGES) break;
  }

  return {
    repository: path.basename(root),
    totalFiles: files.size,
    changedFiles: supportedChanges,
    ignoredChangedFiles: changed.length - supportedChanges.length,
    files: [...files.keys()].sort(),
    nodes,
    edges,
    impacts,
    historyEntries: 100,
    limitations: [
      "Import relationships are heuristically parsed for JavaScript, TypeScript, and Python.",
      "Only the current Git working tree relative to HEAD is analyzed; branch-to-branch comparisons are not included.",
      "Risk scores are explainable prioritization heuristics, not measured failure probabilities or test coverage.",
    ],
  };
}

export { MAX_CHANGES };
