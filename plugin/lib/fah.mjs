#!/usr/bin/env node
// The one checker and updater every agent adapter calls. Node 18+, no dependencies.
//
//   fah.mjs status [--json] [--refresh]   read-only, cached
//   fah.mjs preview [--json]              what an update would change, and a plan id
//   fah.mjs apply <plan-id>               runs that exact plan, or refuses
//   fah.mjs rollback                      undoes the last apply in this repo
//
// All take --dir <path>, defaulting to the current directory.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

// Overridable so the tests can run against local fixtures.
const WEB = () => process.env.FAH_WEB || "https://github.com/NavaliaHQ/flutter-agent-harness";
const REPO = () => process.env.FAH_REPO || `${WEB()}.git`;
const CACHE = () => path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "flutter-agent-harness");
const BACKUPS = () =>
  path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"), "flutter-agent-harness", "backups");

const MARKER = ".agents/.harness-version";
const FRESH_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 3000;
const PATIENT_MS = 60_000;
const STABLE = /^v?\d+\.\d+\.\d+$/;

// What install.sh is known to read or write. A release can write more: see runOnCopy.
const TOUCHED = ["AGENTS.md", "AGENTS.md.new", ".agents", ".claude/skills", "docs/facts.md", "derry.yaml"];
const INPUTS = [...TOUCHED, "pubspec.yaml"];
// install.sh writes through these. A link here could lead a scratch run back into real files.
const MUST_NOT_LINK = [
  ...INPUTS, ".claude", "docs", ".agents/skills", ".agents/stack.md", ".agents/project.md",
  ".agents/review-misses.md", MARKER,
];

const exists = (p) => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined;

// ---------------------------------------------------------------- what is installed

// marker is null when the harness is there and its version file is not.
export function findInstall(cwd) {
  let flutterRoot = null;
  for (let dir = fs.realpathSync(cwd); ; dir = path.dirname(dir)) {
    const marker = path.join(dir, MARKER);
    if (exists(marker)) return { root: dir, installed: true, marker: fs.readFileSync(marker, "utf8").trim() };
    // A team can commit the harness and ignore the marker, so a clone has one without the other.
    if (exists(path.join(dir, ".agents/stack.md")) && exists(path.join(dir, ".agents/skills/simulator/scripts/ma.mjs"))) {
      return { root: dir, installed: true, marker: null };
    }
    if (!flutterRoot && exists(path.join(dir, "pubspec.yaml"))) flutterRoot = dir;
    if (exists(path.join(dir, ".git")) || dir === os.homedir() || dir === path.dirname(dir)) break;
  }
  return { root: flutterRoot, installed: false, marker: null };
}

// The marker is `git describe --always --dirty`. It is a file in someone's repo, so nothing
// but a commit or a version gets past here and into a URL or a terminal.
export function parseMarker(marker) {
  if (!marker) return { ref: null, dirty: false };
  const dirty = marker.endsWith("-dirty");
  const text = dirty ? marker.slice(0, -"-dirty".length) : marker;
  const sha = text.match(/(?:^|-g)([0-9a-f]{7,40})$/);
  return { ref: sha ? sha[1] : STABLE.test(text) ? text : null, dirty };
}

// ---------------------------------------------------------------- what is latest

async function exec(cmd, args, opts = {}) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  // Set when an agent was started from a git hook, and would point git at the wrong repo.
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[k];
  return run(cmd, args, { timeout: PATIENT_MS, maxBuffer: 64 * 1024 * 1024, env, ...opts });
}

const mirror = () => path.join(CACHE(), "repo.git");
const git = async (...args) => (await exec("git", ["-C", mirror(), ...args])).stdout.trim();
const gitOr = (fallback, ...args) => git(...args).catch(() => fallback);

const fetchMirror = (signal) =>
  exec("git", ["-C", mirror(), "fetch", "--quiet", "--force", "--tags", REPO(), "+refs/heads/*:refs/heads/*"], { signal });

// Brings the mirror up to the release `tag`.
async function syncMirror(tag, signal) {
  if (exists(mirror())) {
    try {
      await fetchMirror(signal);
    } catch (e) {
      // Two agents opening at once fetch together, and git fails the one that finds the other's
      // ref lock. That fetch is bringing the same refs, so wait for it, then look again.
      if (signal.aborted) throw e;
      await new Promise((r) => setTimeout(r, 1000));
      if (!(await gitOr(null, "rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`))) await fetchMirror(signal);
    }
    return;
  }
  // Cloned aside and renamed, so a clone that is stopped or races another agent leaves nothing
  // half made. A clone killed outright leaves its folder, which a later one removes.
  fs.mkdirSync(CACHE(), { recursive: true });
  for (const name of fs.readdirSync(CACHE())) {
    const old = path.join(CACHE(), name);
    if (name.startsWith("clone-") && Date.now() - fs.statSync(old).mtimeMs > PATIENT_MS) fs.rmSync(old, { recursive: true, force: true });
  }
  const aside = fs.mkdtempSync(path.join(CACHE(), "clone-"));
  try {
    // Not held to the quick check's budget: on a slow network it would be stopped every time
    // and never get far enough to make the next one quick.
    await exec("git", ["clone", "--quiet", "--bare", "--", REPO(), aside], { signal: AbortSignal.timeout(PATIENT_MS) });
    if (!exists(mirror())) fs.renameSync(aside, mirror());
  } finally {
    fs.rmSync(aside, { recursive: true, force: true });
  }
}

// Latest is the newest published release, never a draft, a prerelease or the tip of main.
// This redirect and git, not api.github.com: that allows 60 calls an hour per address, and one
// office shares an address.
async function latestTag(signal) {
  const res = await fetch(`${WEB()}/releases/latest`, { method: "HEAD", redirect: "manual", signal });
  const tag = res.headers.get("location")?.match(/\/releases\/tag\/([^/]+)$/)?.[1];
  if (!tag || !STABLE.test(tag)) throw new Error(`no stable release found (GitHub answered ${res.status})`);
  return tag;
}

async function fetchRemote(ref, patient) {
  const signal = AbortSignal.timeout(patient ? PATIENT_MS : TIMEOUT_MS);
  const tag = await latestTag(signal);
  await syncMirror(tag, signal);
  const latest = { tag, commit: await git("rev-parse", "--verify", `refs/tags/${tag}^{commit}`) };
  const sha = ref && (await gitOr(null, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`));
  if (!sha) return { latest, installed: null, relation: null };

  const tags = (await git("tag", "--points-at", sha)).split("\n");
  const contains = (a, b) => gitOr(false, "merge-base", "--is-ancestor", b, a).then((out) => out !== false);
  const relation =
    sha === latest.commit ? "current"
    : (await contains(latest.commit, sha)) ? "behind"
    : (await contains(sha, latest.commit)) ? "ahead"
    : "diverged";
  return { latest, installed: { commit: sha, tag: tags.find((t) => STABLE.test(t)) ?? null }, relation };
}

async function remoteFor(ref, refresh, patient) {
  const file = path.join(CACHE(), `check-${ref ?? "none"}.json`);
  let cached = null;
  try {
    cached = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {}
  const age = cached ? Date.now() - cached.at : Infinity;
  if (!refresh && age >= 0 && age < (cached?.error ? RETRY_MS : FRESH_MS)) return cached;

  let entry;
  try {
    entry = { at: Date.now(), error: null, remote: await fetchRemote(ref, patient) };
  } catch (e) {
    const timedOut = [e.name, e.cause?.name].some((n) => n === "TimeoutError" || n === "AbortError");
    const error = timedOut ? "timed out" : e.cause?.code || e.message.trim().split("\n").pop();
    entry = { at: Date.now(), error, remote: cached?.remote ?? null };
  }
  try {
    fs.mkdirSync(CACHE(), { recursive: true });
    fs.writeFileSync(`${file}.${process.pid}`, JSON.stringify(entry));
    fs.renameSync(`${file}.${process.pid}`, file);
  } catch {}
  return entry;
}

// ---------------------------------------------------------------- status

// state: none        not a Flutter repo, show nothing
//        absent      a Flutter repo without the harness
//        current | behind | ahead | diverged   relative to the latest release
//        unknown     installed from a commit the harness repo does not have
//        unverified  installed, but the marker is missing, unreadable, or marked as modified
//        offline     installed, and the release could not be looked up
export async function status({ cwd = process.cwd(), refresh = false, patient = false } = {}) {
  const { root, installed, marker } = findInstall(cwd);
  if (!root) return finish({ state: "none", root });
  if (!installed) return finish({ state: "absent", root });

  const { ref, dirty } = parseMarker(marker);
  const { error, remote } = await remoteFor(ref, refresh, patient);
  const base = {
    root, ref, dirty, error,
    mergePending: exists(path.join(root, "AGENTS.md.new")),
    installed: remote?.installed ?? null,
    latest: remote?.latest ?? null,
  };
  // A release is not withdrawn, so a known "behind" survives going offline. "current" does not.
  if (remote?.relation === "behind") return finish({ ...base, state: "behind" });
  if (error) return finish({ ...base, state: "offline" });
  if (ref && !remote.relation) return finish({ ...base, state: "unknown" });
  if (!ref || (dirty && remote.relation === "current")) return finish({ ...base, state: "unverified" });
  return finish({ ...base, state: remote.relation });
}

function finish(s) {
  const version = s.installed?.tag ?? s.installed?.commit.slice(0, 7) ?? s.ref;
  s.version = version ? version + (s.dirty ? "-dirty" : "") : null;
  const name = s.version ? `FAH ${s.version}` : "FAH";
  const text = {
    none: "",
    absent: "FAH · not installed",
    current: `${name} · current`,
    behind: `${name} · update available (${s.latest?.tag})`,
    ahead: `${name} · newer than ${s.latest?.tag}`,
    diverged: `${name} · diverged from ${s.latest?.tag}`,
    unknown: `${name} · not a commit the harness repo has`,
    unverified: `${name} · version unverified`,
    offline: `${name} · could not check for updates`,
  }[s.state];
  s.label = text + (s.mergePending ? " · AGENTS.md.new not merged" : "");
  return s;
}

// ---------------------------------------------------------------- preview

function snapshot(root, paths) {
  const files = {};
  const visit = (rel) => {
    const abs = path.join(root, rel);
    const st = fs.lstatSync(abs, { throwIfNoEntry: false });
    if (!st) return;
    if (st.isSymbolicLink()) files[rel] = `link:${fs.readlinkSync(abs)}`;
    else if (st.isDirectory()) for (const name of fs.readdirSync(abs).sort()) visit(path.join(rel, name));
    else if (st.isFile()) {
      const hash = createHash("sha256").update(fs.readFileSync(abs)).digest("hex");
      files[rel] = `${st.mode & 0o100 ? "exec" : "file"}:${hash}`;
    }
  };
  paths.forEach(visit);
  return files;
}

const contentOf = (entry) => entry?.split(":")[1];

function diff(before, after) {
  const changes = [];
  for (const p of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    if (before[p] === after[p]) continue;
    const kind = !before[p] ? "add" : !after[p] ? "remove" : "replace";
    changes.push({ path: p, kind, before: before[p] ?? null, after: after[p] ?? null });
  }
  return changes;
}

// Runs the release's own installer on a copy. Predicting what install.sh does here would be a
// second installer, and it would drift from the first.
//
// This plugin can be older than the release, so the installer may write a path TOUCHED does not
// have. Those are found by looking at everything it wrote. When the repo has its own file there,
// the installer has to see it to decide what to do with it, so the copy is made again with it.
async function runOnCopy(root, src, tmp) {
  const paths = [...TOUCHED];
  for (let round = 0; round < 5; round++) {
    const scratch = path.join(tmp, `${round}`, "repo");
    fs.mkdirSync(scratch, { recursive: true });
    for (const p of new Set([...INPUTS, ...paths])) {
      if (exists(path.join(root, p))) {
        fs.cpSync(path.join(root, p), path.join(scratch, p), { recursive: true, verbatimSymlinks: true });
      }
    }
    const before = snapshot(scratch, fs.readdirSync(scratch));
    const { stdout } = await exec("bash", [path.join(src, "install.sh"), scratch]);
    const leftover = stdout.match(/ to (\/tmp\/flutter-agent-harness-backup\/repo-[\w-]+)$/m);
    if (leftover) fs.rmSync(leftover[1], { recursive: true, force: true });

    const known = (p) => paths.some((k) => p === k || p.startsWith(k + path.sep));
    const found = diff(before, snapshot(scratch, fs.readdirSync(scratch))).map((c) => c.path).filter((p) => !known(p));
    for (const p of found) {
      for (let up = p; up !== "."; up = path.dirname(up)) refuseLink(root, up);
    }
    paths.push(...found);
    if (!found.some((p) => exists(path.join(root, p)))) return { paths, after: snapshot(scratch, paths) };
  }
  throw new Error("this release's installer writes files this plugin does not know about. Update the plugin, or run install.sh by hand");
}

function refuseLink(root, p) {
  if (fs.lstatSync(path.join(root, p), { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`${p} is a symlink, and the installer would write through it. Run install.sh by hand`);
  }
}

async function withPlan(cwd, refresh, use) {
  const s = await status({ cwd, refresh, patient: true });
  if (s.state === "absent") throw new Error("the harness is not installed here. Run install.sh from a checkout of it first");
  if (s.state === "none") throw new Error("this is not a Flutter repo");
  if (s.state === "current") throw new Error(`already on the latest release, ${s.latest.tag}`);
  if (s.error) throw new Error(`could not look up the latest release: ${s.error}`);
  if (s.state === "ahead" || s.state === "diverged") {
    throw new Error(`${s.label}. Updating would drop commits this repo has, so run install.sh by hand if you mean it`);
  }
  if (s.state === "unknown") {
    throw new Error(`${s.label}. It may be newer than ${s.latest.tag}, so run install.sh by hand if you mean it`);
  }
  for (const p of MUST_NOT_LINK) refuseLink(s.root, p);
  // The preview runs on a copy of INPUTS. A link that leaves them leads nowhere in the copy, or
  // back into this repo, and the installer would then do one thing there and another here.
  const inside = (abs) => INPUTS.some((p) => abs === path.join(s.root, p) || abs.startsWith(path.join(s.root, p) + path.sep));
  for (const [p, entry] of Object.entries(snapshot(s.root, TOUCHED))) {
    if (!entry.startsWith("link:")) continue;
    const target = entry.slice("link:".length);
    if (path.isAbsolute(target) || !inside(path.resolve(path.dirname(path.join(s.root, p)), target))) {
      throw new Error(`${p} links to ${target}, outside what the installer works on. Run install.sh by hand`);
    }
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fah-"));
  try {
    const src = path.join(tmp, "src");
    await exec("git", ["clone", "--quiet", "--", mirror(), src]);
    await exec("git", ["-C", src, "checkout", "--quiet", "--detach", s.latest.commit]);

    const { paths, after } = await runOnCopy(s.root, src, tmp);
    const changes = diff(snapshot(s.root, paths), after);
    const added = new Set(changes.filter((c) => c.kind === "add").map((c) => contentOf(c.after)));
    for (const c of changes) {
      if (c.kind === "add" || c.path === MARKER || c.before.startsWith("link:")) continue;
      if (c.kind === "remove" && added.has(contentOf(c.before))) c.moved = true;
      else c.edited = await wasEdited(s, c);
    }
    const id = createHash("sha256").update(JSON.stringify([s.root, s.latest.commit, changes])).digest("hex").slice(0, 12);
    const unsure = s.state === "unverified" || s.dirty;
    return await use({ id, root: s.root, from: s.version, to: s.latest, unsure, changes }, { src, paths, after });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// true: differs from what its release shipped. null: no known release to compare with.
async function wasEdited(s, change) {
  if (!s.installed) return null;
  try {
    const { stdout } = await exec("git", ["-C", mirror(), "show", `${s.installed.commit}:template/${change.path}`], { encoding: "buffer" });
    return createHash("sha256").update(stdout).digest("hex") !== contentOf(change.before);
  } catch {
    return true;
  }
}

export const preview = ({ cwd = process.cwd() } = {}) => withPlan(cwd, true, (plan) => plan);

export function describePlan(plan) {
  const sign = { add: "+", replace: "~", remove: "-" };
  const lines = [`Flutter Agent Harness ${plan.from ?? "(unknown version)"} -> ${plan.to.tag} (${plan.to.commit.slice(0, 7)})`, ""];
  if (plan.unsure) lines.push("WARNING: the installed version could not be verified, so this may replace newer or edited files.", "");
  for (const c of plan.changes) {
    const note = c.moved ? "  (moved)" : c.edited ? "  (EDITED HERE, the edit will be lost)" : c.edited === null ? "  (cannot tell if edited here)" : "";
    lines.push(`  ${sign[c.kind]} ${c.path}${note}`);
  }
  lines.push("", "Nothing else in the repo changes. The update can be rolled back.");
  if (plan.changes.some((c) => c.path === "AGENTS.md.new" && c.after)) {
    lines.push("Your AGENTS.md is kept. Merge AGENTS.md.new into it and delete the .new afterwards.");
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- apply and rollback

export function apply({ cwd = process.cwd(), planId }) {
  return withPlan(cwd, false, async (plan, { src, paths, after }) => {
    if (plan.id !== planId) throw new Error("the repo or the latest release changed since that preview. Preview again");

    fs.mkdirSync(BACKUPS(), { recursive: true });
    const backup = fs.mkdtempSync(path.join(BACKUPS(), `${Date.now()}-`));
    for (const c of plan.changes) if (c.before) copy(plan.root, path.join(backup, "files"), c.path);
    // Written as unfinished first, so a run killed half way can still be rolled back.
    const manifest = { root: plan.root, from: plan.from, to: plan.to.tag, changes: plan.changes, finished: false };
    const record = () => fs.writeFileSync(path.join(backup, "manifest.json"), JSON.stringify(manifest, null, 2));
    record();

    try {
      await exec("bash", [path.join(src, "install.sh"), plan.root]);
      const unexpected = diff(snapshot(plan.root, paths), after);
      if (unexpected.length) throw new Error(`result differs from the preview: ${unexpected.map((c) => c.path).join(", ")}`);
      manifest.finished = true;
      record();
    } catch (e) {
      restore(plan.root, backup, plan.changes);
      fs.rmSync(backup, { recursive: true, force: true });
      throw new Error(`update failed and was rolled back. ${e.message}`);
    }
    return { ...plan, backup };
  });
}

export function rollback({ cwd = process.cwd() } = {}) {
  const { root } = findInstall(cwd);
  const all = exists(BACKUPS()) ? fs.readdirSync(BACKUPS()).sort().reverse() : [];
  for (const name of all) {
    const backup = path.join(BACKUPS(), name);
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(backup, "manifest.json"), "utf8"));
    } catch {
      continue;
    }
    if (manifest.root !== root) continue;
    const now = snapshot(root, manifest.changes.map((c) => c.path));
    const touched = manifest.changes.filter((c) => (now[c.path] ?? null) !== c.after).map((c) => c.path);
    // An update that never finished left its files half way, so they are expected to differ.
    if (touched.length && manifest.finished !== false) {
      throw new Error(`changed since the update, so rolling back would lose it: ${touched.join(", ")}. The old files are in ${backup}/files`);
    }
    restore(root, backup, manifest.changes);
    fs.rmSync(backup, { recursive: true, force: true });
    return { root, from: manifest.finished === false ? `${manifest.to} (unfinished)` : manifest.to, to: manifest.from };
  }
  throw new Error("no update to roll back in this repo");
}

function copy(from, to, rel) {
  fs.mkdirSync(path.dirname(path.join(to, rel)), { recursive: true });
  fs.cpSync(path.join(from, rel), path.join(to, rel), { verbatimSymlinks: true });
}

function restore(root, backup, changes) {
  for (const c of changes) {
    fs.rmSync(path.join(root, c.path), { recursive: true, force: true });
    if (c.before) copy(path.join(backup, "files"), root, c.path);
    else {
      for (let dir = path.dirname(path.join(root, c.path)); dir !== root; dir = path.dirname(dir)) {
        try {
          fs.rmdirSync(dir);
        } catch {
          break;
        }
      }
    }
  }
}

// ---------------------------------------------------------------- command line

async function main(argv) {
  const flag = (name) => argv.includes(name) && argv.splice(argv.indexOf(name), 1).length > 0;
  const json = flag("--json");
  const refresh = flag("--refresh");
  const at = argv.indexOf("--dir");
  const cwd = at < 0 ? process.cwd() : argv.splice(at, 2)[1];
  const [command = "status", planId] = argv;
  const print = (value, text) => console.log(json ? JSON.stringify(value, null, 2) : text);

  if (command === "status") {
    const s = await status({ cwd, refresh });
    print(s, s.label || "not a Flutter repo");
  } else if (command === "preview") {
    const plan = await preview({ cwd });
    print({ ...plan, text: describePlan(plan) }, `${describePlan(plan)}\n\nplan: ${plan.id}`);
  } else if (command === "apply" && planId) {
    const done = await apply({ cwd, planId });
    print(done, `Updated to ${done.to.tag}. The files match the preview. Start a new session to load them.`);
  } else if (command === "rollback") {
    const r = rollback({ cwd });
    print(r, `Rolled back from ${r.from} to ${r.to ?? "the previous files"}.`);
  } else {
    throw new Error("usage: fah.mjs status [--json] [--refresh] | preview [--json] | apply <plan-id> | rollback   [--dir <path>]");
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`fah: ${e.message}`);
    process.exitCode = 1;
  });
}
