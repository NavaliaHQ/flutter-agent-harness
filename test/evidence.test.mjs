import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../template/.agents/skills/evidence/scripts/evidence.mjs", import.meta.url));
const hasTools = ["ffmpeg", "magick"].every((tool) => !spawnSync(tool, ["-version"]).error);
const options = { skip: hasTools ? false : "needs ffmpeg and ImageMagick" };

let folder;
const file = (name) => path.join(folder, name);
const evidence = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
const refuses = (pattern, ...args) => {
  const result = evidence(...args);
  assert.equal(result.status, 1);
  assert.match(result.stderr, pattern);
};
const pixel = (image, x, y) => {
  const { stdout } = spawnSync("magick", [image, "-format", `%[fx:int(255*p{${x},${y}}.r)] %[fx:int(255*p{${x},${y}}.g)] %[fx:int(255*p{${x},${y}}.b)]`, "info:"], { encoding: "utf8" });
  const [red, green, blue] = stdout.split(" ").map(Number);
  return { red, green, blue };
};
const probe = (media) => {
  const { stdout } = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height:format=duration", "-of", "json", media], { encoding: "utf8" });
  const { streams: [{ width, height }], format } = JSON.parse(stdout);
  return { width, height, seconds: Number(format.duration) };
};

before(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "evidence-test-"));
  fs.writeFileSync(file("short.txt"), "PUT /bag\n  200 100% ok\n");
  fs.writeFileSync(file("long.txt"), "line\n".repeat(21));
  if (!hasTools) return;
  spawnSync("ffmpeg", [
    "-f", "lavfi", "-i", "color=red:s=400x800:d=2:r=30", "-f", "lavfi", "-i", "color=blue:s=400x800:d=18:r=30",
    "-filter_complex", "[0][1]concat=n=2:v=1,format=yuv420p", file("red-then-blue.mp4"),
  ]);
  spawnSync("magick", ["-size", "400x800", "xc:blue", file("blue.png")]);
});

after(() => fs.rmSync(folder, { recursive: true, force: true }));

test("a video keeps only the trimmed part of each recording, next to each other", options, () => {
  const out = file("out/pair.mp4");
  const result = evidence("compose", out,
    "--before", "red", "--media", file("red-then-blue.mp4"), "--trim", "0-1.5", "--look", "red",
    "--after", "blue", "--media", file("red-then-blue.mp4"), "--trim", "2.5-5.5", "--look", "blue");
  assert.equal(result.status, 0, result.stderr);

  const { width, seconds } = probe(out);
  assert.equal(width, 1056);
  assert.ok(Math.abs(seconds - 4.5) < 0.2, `${seconds}s`);

  const still = file("out/pair.png");
  const left = pixel(still, 260, 500);
  const right = pixel(still, 796, 500);
  assert.ok(left.red > 200 && left.blue < 60, JSON.stringify(left));
  assert.ok(right.blue > 200 && right.red < 60, JSON.stringify(right));
});

test("the box lands where it was on the original picture", options, () => {
  const out = file("box.png");
  const result = evidence("compose", out, "--after", "box", "--media", file("blue.png"), "--box", "100,200,200,100", "--look", "box");
  assert.equal(result.status, 0, result.stderr);
  const isRed = ({ red, blue }) => red > 200 && blue < 60;
  const height = probe(out).height;
  const column = spawnSync("magick", [out, "-crop", `1x${height}+260+0`, "-depth", "8", "rgb:-"], { maxBuffer: 1e7 }).stdout;
  const rows = Array.from({ length: height }, (_, row) => ({ red: column[row * 3], blue: column[row * 3 + 2] }));
  const mediaTop = rows.findIndex(({ red, blue }) => blue > 200 && red < 60);
  const redRows = rows.flatMap((row, index) => (isRed(row) ? [index - mediaTop] : []));
  assert.ok(Math.abs(redRows[0] - 260) <= 2 && Math.abs(redRows.at(-1) - 390) <= 2, `${redRows[0]} to ${redRows.at(-1)}`);
});

test("logs alone make a picture", options, () => {
  const result = evidence("compose", file("logs.png"),
    "--before", "a", "--log", file("short.txt"), "--look", "a", "--after", "b", "--log", file("short.txt"), "--look", "b");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(probe(file("logs.png")).width, 1056);
});

test("a sheet has one labelled frame per step, and the last one", options, () => {
  const result = evidence("sheet", file("red-then-blue.mp4"), file("sheet.png"), "--every", "5");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(probe(file("sheet.png")).width, 5 * 212);
});

test("a change in the last instant of a recording is in the sheet and in the video", options, () => {
  const clip = file("late-change.mp4");
  spawnSync("ffmpeg", [
    "-f", "lavfi", "-i", "color=red:s=400x800:d=2.05:r=60", "-f", "lavfi", "-i", "color=blue:s=400x800:d=0.017:r=60",
    "-filter_complex", "[0][1]concat=n=2:v=1,format=yuv420p", clip,
  ]);
  assert.equal(evidence("sheet", clip, file("late.png")).status, 0);
  const { width } = probe(file("late.png"));
  assert.ok(pixel(file("late.png"), width - 106, 200).blue > 200);

  for (const trim of [["--trim", "1-4"], ["--trim", "1-2.1"], []]) {
    const result = evidence("compose", file("late.mp4"), "--after", "blue", "--media", clip, ...trim, "--look", "blue");
    assert.equal(result.status, 0, result.stderr);
    assert.ok(pixel(file("late.png"), 260, 500).blue > 200, trim.join(" "));
  }
});

test("a trim that starts at the end shows the last frame", options, () => {
  const clip = file("just-past.mp4");
  spawnSync("ffmpeg", ["-f", "lavfi", "-i", "color=red:s=400x800:d=4.03:r=100", "-pix_fmt", "yuv420p", clip]);
  const result = evidence("compose", file("just-past-out.mp4"), "--after", "red", "--media", clip, "--trim", "4-6", "--look", "red");
  assert.equal(result.status, 0, result.stderr);
  const { red, blue } = pixel(file("just-past-out.png"), 260, 500);
  assert.ok(red > 200 && blue < 60);
});

test("a clip recorded sideways keeps its shape", options, () => {
  spawnSync("ffmpeg", ["-f", "lavfi", "-i", "color=red:s=800x400:d=1:r=30", "-pix_fmt", "yuv420p", file("flat.mp4")]);
  spawnSync("ffmpeg", ["-display_rotation", "90", "-i", file("flat.mp4"), "-c", "copy", file("sideways.mp4")]);
  const result = evidence("compose", file("sideways-out.mp4"), "--after", "red", "--media", file("sideways.mp4"), "--look", "red");
  assert.equal(result.status, 0, result.stderr);
  assert.ok(probe(file("sideways-out.mp4")).height > 1040);
});

test("refuses what would make the evidence unreadable", options, () => {
  const clip = file("red-then-blue.mp4");
  refuses(/is 20\.0s\. Trim it to 15s or less/, "compose", file("x.mp4"), "--before", "a", "--media", clip, "--look", "a");
  refuses(/is outside/, "compose", file("x.mp4"), "--before", "a", "--media", clip, "--trim", "30-32", "--look", "a");
  refuses(/output has to be an \.mp4/, "compose", file("x.png"), "--before", "a", "--media", clip, "--trim", "0-1", "--look", "a");
  refuses(/has 21 lines/, "compose", file("x.png"), "--before", "a", "--log", file("long.txt"), "--look", "a");
  assert.ok(!fs.existsSync(file("x.mp4")) && !fs.existsSync(file("x.png")));
});

test("refuses a column that does not say what to look at, or shows nothing", () => {
  refuses(/has no --look/, "compose", file("x.png"), "--before", "a", "--log", file("short.txt"));
  refuses(/needs --media or --log/, "compose", file("x.png"), "--before", "a", "--look", "a");
  refuses(/unknown option --title/, "compose", file("x.png"), "--before", "a", "--title", "a");
  refuses(/comes before any/, "compose", file("x.png"), "--look", "a");
});
