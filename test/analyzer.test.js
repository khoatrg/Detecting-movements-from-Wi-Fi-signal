import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { analyzeRepository, buildDependencyGraph, rankImpacts } from "../server/analyzer.js";

test("builds local JavaScript and Python dependency edges but ignores package imports", () => {
  const files = new Map([
    ["src/main.js", 'import {\n  run,\n} from "./worker.js";\nconst fs = require("node:fs");'],
    ["src/worker.js", "export function run() {}"],
    ["pkg/__init__.py", ""],
    ["pkg/worker.py", "from pkg import helper\nimport os"],
    ["pkg/helper.py", "VALUE = 1"],
    ["pkg/runner.py", "from . import helper\n"],
  ]);
  const graph = buildDependencyGraph(files);

  assert.deepEqual(graph.get("src/main.js"), ["src/worker.js"]);
  assert.deepEqual(graph.get("pkg/worker.py"), ["pkg/helper.py"]);
  assert.deepEqual(graph.get("pkg/runner.py"), ["pkg/helper.py"]);
});

test("ranks transitive dependents and tests with explicit reasons", () => {
  const files = new Map([
    ["src/base.js", ""],
    ["src/view.js", ""],
    ["tests/view.test.js", ""],
  ]);
  const dependencies = new Map([
    ["src/base.js", []],
    ["src/view.js", ["src/base.js"]],
    ["tests/view.test.js", ["src/view.js"]],
  ]);
  const impacts = rankImpacts(files, dependencies, ["src/base.js"], new Map([["src/base.js", 4]]));

  assert.equal(impacts[0].file, "src/base.js");
  assert.equal(impacts[0].score, 100);
  assert.equal(impacts.find((item) => item.file === "src/view.js").distance, 1);
  const testImpact = impacts.find((item) => item.file === "tests/view.test.js");
  assert.equal(testImpact.isTest, true);
  assert.equal(testImpact.distance, 2);
  assert.ok(testImpact.reasons.some((reason) => reason.includes("test")));
});

test("rejects unknown and excessive selected files", () => {
  const files = new Map([["src/app.js", ""]]);
  const graph = new Map([["src/app.js", []]]);

  assert.throws(() => rankImpacts(files, graph, ["../outside.js"]), TypeError);
  assert.throws(() => rankImpacts(files, graph, Array(21).fill("src/app.js")), /between 1 and 20/);
});

test("analyzes a Git working tree and connects impacted tests", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trace-map-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "src"), { recursive: true });
  await mkdir(path.join(root, "tests"), { recursive: true });
  await writeFile(path.join(root, "src", "base.js"), "export const value = 1;\n");
  await writeFile(path.join(root, "src", "view.js"), 'import { value } from "./base.js";\nexport { value };\n');
  await writeFile(path.join(root, "tests", "view.test.js"), 'import { value } from "../src/view.js";\n');
  execFileSync("git", ["init", "--initial-branch=main"], { cwd: root });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: root });
  execFileSync("git", ["config", "user.name", "Trace Map Test"], { cwd: root });
  execFileSync("git", ["add", "."], { cwd: root });
  execFileSync("git", ["commit", "-m", "Add sample repository"], { cwd: root });
  await writeFile(path.join(root, "src", "base.js"), "export const value = 2;\n");

  const analysis = await analyzeRepository(root);
  assert.equal(analysis.repository, path.basename(root));
  assert.deepEqual(analysis.changedFiles, ["src/base.js"]);
  assert.ok(analysis.edges.some((edge) => edge.from === "src/view.js" && edge.to === "src/base.js"));
  assert.deepEqual(
    analysis.impacts.filter((item) => item.isTest).map((item) => item.file),
    ["tests/view.test.js"],
  );
  assert.ok(analysis.impacts.find((item) => item.file === "tests/view.test.js").score > 0);
});

test("supports a Git repository with no commits yet", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trace-map-empty-git-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "src"), { recursive: true });
  await writeFile(path.join(root, "src", "app.py"), "VALUE = 1\n");
  execFileSync("git", ["init"], { cwd: root });
  execFileSync("git", ["add", "."], { cwd: root });

  const analysis = await analyzeRepository(root);
  assert.deepEqual(analysis.changedFiles, ["src/app.py"]);
  assert.equal(analysis.impacts[0].file, "src/app.py");
});

test("requires the selected repository root", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trace-map-root-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "src"), { recursive: true });
  execFileSync("git", ["init"], { cwd: root });

  await assert.rejects(() => analyzeRepository(path.join(root, "src")), /repository root/);
});
