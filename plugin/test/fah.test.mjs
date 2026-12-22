// Everything runs against a local git repo and a local stand-in for github.com.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { apply, describePlan, parseMarker, preview, rollback, status } from "../lib/fah.mjs";

const HARNESS = fileURLToPath(new URL("../..", import.meta.url));
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fah-test-")));
const upstream = path.join(tmp, "upstream");
const sha = {};
let server, requests, broken, n = 0;

const git = (dir, ...args) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" }).trim();
const read = (dir, p) => fs.readFileSync(path.join(dir, p), "utf8");
const write = (dir, p, text) => fs.writeFileSync(path.join(dir, p), text);

function commit(name, edit) {
  edit();
  git(upstream, "add", "-A");
  git(upstream, "commit", "-qm", name);
  sha[name] = git(upstream, "rev-parse", "HEAD");
}

function install(at, { marker } = {}) {
  const dir = path.join(tmp, `app${n++}`);
  fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
  write(dir, "pubspec.yaml", "name: app\n");
  if (at) {
    git(upstream, "checkout", "-q", sha[at]);
    execFileSync("bash", [path.join(upstream, "install.sh"), dir]);
  }
  if (marker) write(dir, ".agents/.harness-version", marker);
  return dir;
}

function tree(dir) {
  const out = {};
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const p = path.join(e.parentPath ?? e.path, e.name);
    if (e.isSymbolicLink()) out[p] = fs.readlinkSync(p);
    else if (e.isFile()) out[p] = `${fs.statSync(p).mode} ${fs.readFileSync(p, "utf8")}`;
  }
  return out;
}

before(async () => {
  fs.mkdirSync(upstream);
  git(upstream, "init", "-q");
  commit("1.0.0", () => {
    fs.cpSync(path.join(HARNESS, "template"), path.join(upstream, "template"), { recursive: true });
    fs.copyFileSync(path.join(HARNESS, "install.sh"), path.join(upstream, "install.sh"));
  });
  commit("1.1.0", () => {
    fs.appendFileSync(path.join(upstream, "template/AGENTS.md"), "\nA new rule.\n");
    fs.appendFileSync(path.join(upstream, "template/.agents/skills/review/SKILL.md"), "\nMore.\n");
    // Fails after everything is written, and only where a test asks for it: the preview's
    // copy of the repo never includes this file.
    fs.appendFileSync(path.join(upstream, "install.sh"), '\n[ ! -e "$DST/.fail-install" ] || exit 1\n[ ! -e "$DST/.hang-install" ] || sleep 30\n');
    // A path this plugin has never heard of, written only when missing, as .mcp.json is.
    fs.appendFileSync(path.join(upstream, "install.sh"), `
if grep -q new-tool "$DST/pubspec.yaml" && [ ! -e "$DST/.newtool/config.json" ]; then
  mkdir -p "$DST/.newtool" && echo theirs > "$DST/.newtool/config.json"
fi
`);
  });
  commit("main", () => write(upstream, "unreleased", "x"));
  git(upstream, "checkout", "-q", sha["1.0.0"]);
  commit("fork", () => write(upstream, "fork", "x"));
  git(upstream, "branch", "fork");
  git(upstream, "tag", "1.0.0", sha["1.0.0"]);
  git(upstream, "tag", "1.1.0", sha["1.1.0"]);

  server = http.createServer((req, res) => {
    requests.push(req.url);
    if (broken === "hang") return;
    if (broken) return res.writeHead(503).end();
    res.writeHead(302, { location: "/releases/tag/1.1.0" }).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  process.env.FAH_WEB = `http://127.0.0.1:${server.address().port}`;
  process.env.FAH_REPO = upstream;
});

beforeEach(() => {
  requests = [];
  broken = null;
  process.env.XDG_CACHE_HOME = path.join(tmp, `cache${n}`);
  process.env.XDG_STATE_HOME = path.join(tmp, `state${n++}`);
});

after(() => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("parses every marker the installer can write, and nothing else", () => {
  assert.deepEqual(parseMarker("43d1bfc"), { ref: "43d1bfc", dirty: false });
  assert.deepEqual(parseMarker("43d1bfc-dirty"), { ref: "43d1bfc", dirty: true });
  assert.deepEqual(parseMarker("1.5.0-3-g43d1bfc"), { ref: "43d1bfc", dirty: false });
  assert.deepEqual(parseMarker("1.5.0"), { ref: "1.5.0", dirty: false });
  for (const bad of ["unknown", "", "../../x", "43d1bfc\x1b[31m", "main"]) assert.equal(parseMarker(bad).ref, null);
});

test("places an install relative to the latest release", async () => {
  for (const [at, state] of [["1.0.0", "behind"], ["1.1.0", "current"], ["main", "ahead"], ["fork", "diverged"]]) {
    assert.equal((await status({ cwd: install(at) })).state, state, at);
  }
  assert.equal((await status({ cwd: install(null) })).state, "absent");
  assert.equal((await status({ cwd: tmp })).state, "none");
});

test("does not claim a version it cannot place", async () => {
  assert.equal((await status({ cwd: install("1.0.0", { marker: "unknown" }) })).state, "unverified");
  assert.equal((await status({ cwd: install("1.0.0", { marker: "deadbee" }) })).state, "unknown");
  assert.equal((await status({ cwd: install("1.1.0", { marker: `${sha["1.1.0"].slice(0, 7)}-dirty` }) })).state, "unverified");
  const clone = install("1.0.0");
  fs.rmSync(path.join(clone, ".agents/.harness-version"));
  assert.equal((await status({ cwd: clone })).state, "unverified");
});

test("finds the install from a subdirectory", async () => {
  const dir = install("1.0.0");
  fs.mkdirSync(path.join(dir, "packages/a"), { recursive: true });
  write(dir, "packages/a/pubspec.yaml", "name: a\n");
  assert.equal((await status({ cwd: path.join(dir, "packages/a") })).root, dir);
});

test("asks the network once, and not at all without an install", async () => {
  await status({ cwd: install(null) });
  assert.equal(requests.length, 0);
  const dir = install("1.0.0");
  await status({ cwd: dir });
  const first = requests.length;
  await status({ cwd: dir });
  assert.equal(requests.length, first);
});

test("offline is its own state, is not retried at once, and keeps a known update", async () => {
  broken = "down";
  const dir = install("1.1.0");
  assert.equal((await status({ cwd: dir })).state, "offline");
  const first = requests.length;
  await status({ cwd: dir });
  assert.equal(requests.length, first);

  broken = null;
  const old = install("1.0.0");
  await status({ cwd: old });
  assert.equal((await status({ cwd: dir, refresh: true })).state, "current");
  broken = "down";
  assert.equal((await status({ cwd: old, refresh: true })).state, "behind");
  assert.equal((await status({ cwd: dir, refresh: true })).state, "offline");
});

test("gives up on a network that hangs", async () => {
  broken = "hang";
  const start = Date.now();
  const s = await status({ cwd: install("1.0.0") });
  assert.equal(s.state, "offline");
  assert.equal(s.error, "timed out");
  assert.ok(Date.now() - start < 5000);
});

test("status and preview leave the repo alone", async () => {
  const dir = install("1.0.0");
  const was = tree(dir);
  await status({ cwd: dir });
  const plan = await preview({ cwd: dir });
  assert.deepEqual(tree(dir), was);
  assert.deepEqual(plan.changes.map((c) => c.path), [".agents/.harness-version", ".agents/skills/review/SKILL.md", "AGENTS.md"]);
  assert.ok(plan.changes.every((c) => !c.edited));
});

test("the preview names local edits that would be lost", async () => {
  const dir = install("1.0.0");
  fs.appendFileSync(path.join(dir, ".agents/skills/review/SKILL.md"), "ours");
  write(dir, ".agents/skills/maestro/notes.md", "ours");
  const edited = (await preview({ cwd: dir })).changes.filter((c) => c.edited).map((c) => [c.kind, c.path]);
  assert.deepEqual(edited, [["remove", ".agents/skills/maestro/notes.md"], ["replace", ".agents/skills/review/SKILL.md"]]);
});

test("apply does what the preview said, and rollback puts it all back", async () => {
  const dir = install("1.0.0");
  write(dir, ".agents/project.md", "ours");
  write(dir, "docs/facts.md", "ours");
  fs.rmSync(path.join(dir, "derry.yaml"));
  const was = tree(dir);

  const plan = await preview({ cwd: dir });
  await apply({ cwd: dir, planId: plan.id });
  assert.equal((await status({ cwd: dir })).state, "current");
  assert.match(read(dir, "AGENTS.md"), /A new rule/);
  assert.equal(read(dir, ".agents/project.md"), "ours");
  assert.equal(read(dir, "docs/facts.md"), "ours");
  assert.ok(fs.existsSync(path.join(dir, "derry.yaml")));

  rollback({ cwd: dir });
  assert.deepEqual(tree(dir), was);
  assert.throws(() => rollback({ cwd: dir }), /no update to roll back/);
});

test("apply refuses a plan the repo has moved on from", async () => {
  const dir = install("1.0.0");
  const plan = await preview({ cwd: dir });
  fs.appendFileSync(path.join(dir, "AGENTS.md"), "edited after the preview");
  const was = tree(dir);
  await assert.rejects(apply({ cwd: dir, planId: plan.id }), /Preview again/);
  assert.deepEqual(tree(dir), was);
});

test("a failed install is put back", async () => {
  const dir = install("1.0.0");
  write(dir, ".fail-install", "");
  const was = tree(dir);
  const plan = await preview({ cwd: dir });
  await assert.rejects(apply({ cwd: dir, planId: plan.id }), /was rolled back/);
  assert.deepEqual(tree(dir), was);
});

test("rollback refuses to drop work done since the update", async () => {
  const dir = install("1.0.0");
  await apply({ cwd: dir, planId: (await preview({ cwd: dir })).id });
  fs.appendFileSync(path.join(dir, "AGENTS.md"), "later work");
  assert.throws(() => rollback({ cwd: dir }), /would lose it: AGENTS.md/);
  assert.match(read(dir, "AGENTS.md"), /later work/);
});

test("refuses installs it should not touch", async () => {
  await assert.rejects(preview({ cwd: install(null) }), /not installed/);
  await assert.rejects(preview({ cwd: install("1.1.0") }), /already on/);
  await assert.rejects(preview({ cwd: install("main") }), /by hand/);
  await assert.rejects(preview({ cwd: install("fork") }), /by hand/);
  const linked = install("1.0.0");
  fs.renameSync(path.join(linked, ".agents/stack.md"), path.join(linked, "stack.md"));
  fs.symlinkSync("../stack.md", path.join(linked, ".agents/stack.md"));
  await assert.rejects(preview({ cwd: linked }), /symlink/);
});

test("a fetch that fails does not hide what the mirror already knows", async () => {
  const dir = install("1.1.0");
  assert.equal((await status({ cwd: dir })).state, "current");
  // Stands in for another agent holding the mirror's ref lock: every fetch fails.
  process.env.FAH_REPO = path.join(tmp, "nowhere");
  try {
    assert.equal((await status({ cwd: dir, refresh: true })).state, "current");
  } finally {
    process.env.FAH_REPO = upstream;
  }
});

test("refuses links the preview's copy could not follow", async () => {
  for (const target of ["../../shared/skill", "/tmp"]) {
    const dir = install("1.0.0");
    fs.mkdirSync(path.join(dir, "shared/skill"), { recursive: true });
    fs.symlinkSync(target, path.join(dir, ".agents/skills/shared"));
    await assert.rejects(preview({ cwd: dir }), /outside what the installer works on/, target);
  }
});

test("an update killed half way can still be rolled back", async () => {
  const dir = install("1.0.0");
  write(dir, ".hang-install", "");
  const was = tree(dir);
  const plan = await preview({ cwd: dir });
  const cli = fileURLToPath(new URL("../lib/fah.mjs", import.meta.url));
  const child = spawn("node", [cli, "apply", plan.id, "--dir", dir], { detached: true, stdio: "ignore" });
  for (let i = 0; i < 100 && !read(dir, "AGENTS.md").includes("A new rule"); i++) await new Promise((r) => setTimeout(r, 100));
  process.kill(-child.pid, "SIGKILL");

  assert.match(read(dir, "AGENTS.md"), /A new rule/);
  assert.match(rollback({ cwd: dir }).from, /unfinished/);
  assert.deepEqual(tree(dir), was);
});

test("previews, applies and rolls back a path this plugin did not know about", async () => {
  const dir = install("1.0.0");
  write(dir, "pubspec.yaml", "name: new-tool\n");
  const was = tree(dir);
  const plan = await preview({ cwd: dir });
  assert.equal(plan.changes.find((c) => c.path === ".newtool/config.json")?.kind, "add");
  await apply({ cwd: dir, planId: plan.id });
  assert.equal(read(dir, ".newtool/config.json"), "theirs\n");
  rollback({ cwd: dir });
  assert.deepEqual(tree(dir), was);
  assert.ok(!fs.existsSync(path.join(dir, ".newtool")));
});

test("shows the installer the repo's own file at a path it did not know about", async () => {
  const dir = install("1.0.0");
  write(dir, "pubspec.yaml", "name: new-tool\n");
  fs.mkdirSync(path.join(dir, ".newtool"));
  write(dir, ".newtool/config.json", "ours");
  const plan = await preview({ cwd: dir });
  assert.ok(!plan.changes.some((c) => c.path.startsWith(".newtool")));
  await apply({ cwd: dir, planId: plan.id });
  assert.equal(read(dir, ".newtool/config.json"), "ours");
});

test("refuses a link at a path it did not know about", async () => {
  const dir = install("1.0.0");
  write(dir, "pubspec.yaml", "name: new-tool\n");
  fs.mkdirSync(path.join(dir, "elsewhere"));
  fs.symlinkSync("elsewhere", path.join(dir, ".newtool"));
  await assert.rejects(preview({ cwd: dir }), /\.newtool is a symlink/);
  assert.deepEqual(fs.readdirSync(path.join(dir, "elsewhere")), []);
});

test("refuses a commit the harness repo does not have, and warns when there is none to check", async () => {
  await assert.rejects(preview({ cwd: install("1.0.0", { marker: "deadbee" }) }), /may be newer than 1.1.0/);
  for (const marker of ["unknown", `${sha["1.0.0"].slice(0, 7)}-dirty`]) {
    assert.match(describePlan(await preview({ cwd: install("1.0.0", { marker }) })), /WARNING: the installed version could not be verified/);
  }
  assert.doesNotMatch(describePlan(await preview({ cwd: install("1.0.0") })), /WARNING/);
});
