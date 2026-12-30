#!/usr/bin/env node
// evidence - put recordings, screenshots and logs side by side, with labels.
//
// Requires ffmpeg and ImageMagick 7: brew install ffmpeg imagemagick
// Labels are drawn by ImageMagick because Homebrew's ffmpeg ships without drawtext.
// The fonts are the ones macOS ships, like the simulator the clips come from.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const usage = `evidence - label recordings, screenshots and logs, side by side

  evidence.mjs sheet <clip> <out.png> [--every <seconds>]
      one frame per second (or per --every) plus the last one, each labelled with its second,
      to find where to trim

  evidence.mjs compose <out.mp4|out.png> <column> [<column>...]
      an .mp4 out also writes its last frame as a .png next to it

A column starts with its kind and title, and takes the options after it:
  --before <title> | --after <title> | --control <title>
      --look <text>          what to notice, required
      --media <file>         a recording or a screenshot
      --trim <start-end>     seconds to keep, from the sheet. Past the end, the last frame is held
      --box <x,y,w,h>        a red box, in pixels of the original file
      --log <file.txt>       the few log or request lines that prove it, drawn under the media
Each column needs --media, --log or both.`;

const kinds = { before: "#b42318", after: "#1a7f37", control: "#57606a" };
const optionNames = ["look", "media", "trim", "box", "log"];
const videoExtensions = [".mp4", ".mov"];
const boldFont = "/System/Library/Fonts/Supplemental/Arial Bold.ttf";
const monospaceFont = "/System/Library/Fonts/Menlo.ttc";
const columnWidth = 520;
const gutter = 16;
const framesPerSecond = 12;
const holdSeconds = 1.5;
const longestClipSeconds = 15;
const mostLogLines = 20;
const mostSheetFrames = 60;

const fail = (message) => {
  console.error(`evidence: ${message}`);
  process.exit(1);
};

const run = (tool, args) => {
  const result = spawnSync(tool, args.map(String), { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error?.code === "ENOENT") fail(`${tool} is not installed. Run: brew install ffmpeg imagemagick`);
  if (result.status !== 0) fail(`${tool} failed\n${(result.stderr ?? "").slice(-800)}`);
  return result.stdout;
};

const temporaryFolder = () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "evidence-"));
  process.on("exit", () => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
};

const requireFile = (file) => {
  if (!fs.existsSync(file)) fail(`no such file: ${file}`);
};

const isVideo = (file) => videoExtensions.includes(path.extname(file).toLowerCase());

const probe = (file) => {
  const { streams, format } = JSON.parse(run("ffprobe", [
    "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation:format=duration", "-of", "json", file,
  ]));
  if (!streams.length) fail(`no picture in ${file}`);
  const { width, height, side_data_list: sideData = [] } = streams[0];
  const isSideways = sideData.some(({ rotation }) => Math.abs(rotation) === 90);
  const size = isSideways ? { width: height, height: width } : { width, height };
  return { ...size, seconds: Number(format?.duration ?? 0) };
};

const numbers = (text, separator, count, shape) => {
  const values = text.split(separator).map(Number);
  if (values.length !== count || values.some((value) => !Number.isFinite(value) || value < 0)) {
    fail(`expected ${shape}, got "${text}"`);
  }
  return values;
};

// --- compose -----------------------------------------------------------------

const parseColumns = (args) => {
  const columns = [];
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index].replace(/^--/, "");
    const value = args[index + 1];
    if (!args[index].startsWith("--") || value === undefined) fail(`expected --name value, got "${args[index]}"`);
    if (Object.hasOwn(kinds, name)) {
      columns.push({ kind: name, title: value });
      continue;
    }
    if (!optionNames.includes(name)) fail(`unknown option --${name}`);
    if (!columns.length) fail(`--${name} comes before any --before, --after or --control`);
    columns.at(-1)[name] = value;
  }
  if (!columns.length) fail(`nothing to compose\n\n${usage}`);
  return columns;
};

// Through a file, not caption:<text>: ImageMagick expands % and a leading @ in the argument,
// and takes the text of a file as it is.
const drawText = (text, { background, ink, font, size, file }) => {
  fs.writeFileSync(`${file}.txt`, text);
  run("magick", [
    "-background", background, "-fill", ink, "-font", font, "-pointsize", size,
    "-size", `${columnWidth - 24}x`, `caption:@${file}.txt`, "-bordercolor", background, "-border", "12x10", file,
  ]);
  return { file, height: probe(file).height };
};

const readLog = (file) => {
  requireFile(file);
  const text = fs.readFileSync(file, "utf8").trimEnd();
  const count = text.split("\n").length;
  if (!text) fail(`${file} is empty`);
  if (count > mostLogLines) fail(`${file} has ${count} lines. Keep the ones that prove it, ${mostLogLines} at most`);
  return text;
};

const layOutMedia = (column, isVideoOut) => {
  requireFile(column.media);
  const video = isVideo(column.media);
  if (video && !isVideoOut) fail(`${column.media} is a recording, so the output has to be an .mp4`);
  if (column.trim && !video) fail(`--trim needs a recording, and ${column.media} is not one`);

  const source = probe(column.media);
  const [start, end] = column.trim ? numbers(column.trim, "-", 2, "--trim start-end") : [0, source.seconds];
  if (video && (end <= start || start >= source.seconds)) {
    fail(`--trim ${column.trim} is outside ${column.media}, which is ${source.seconds.toFixed(1)}s long`);
  }
  const seconds = video ? end - start : 0;
  if (seconds > longestClipSeconds) {
    fail(`${column.media} is ${seconds.toFixed(1)}s. Trim it to ${longestClipSeconds}s or less, use the sheet command to find where`);
  }

  // The sheet names the end with one decimal, so a trim up to that number means the end.
  const reachesEnd = end >= Math.min(source.seconds, Number(source.seconds.toFixed(1)));
  const scale = columnWidth / source.width;
  const box = column.box && numbers(column.box, ",", 4, "--box x,y,w,h").map((value) => Math.round(value * scale));
  return { file: column.media, video, start, seconds, reachesEnd, box, height: Math.round(source.height * scale / 2) * 2 };
};

const layOut = (column, index, folder, isVideoOut) => {
  if (!column.look) fail(`--${column.kind} "${column.title}" has no --look`);
  if (!column.media && !column.log) fail(`--${column.kind} "${column.title}" needs --media or --log`);
  if (!column.media && (column.trim || column.box)) fail(`--${column.kind} "${column.title}" has a --trim or --box and no --media`);
  const file = (part) => path.join(folder, `${index}-${part}.png`);
  return {
    title: drawText(`${column.kind.toUpperCase()}: ${column.title}`, {
      background: kinds[column.kind], ink: "white", font: boldFont, size: 24, file: file("title"),
    }),
    media: column.media ? layOutMedia(column, isVideoOut) : null,
    log: column.log
      ? drawText(readLog(column.log), { background: "#f6f8fa", ink: "#1f2328", font: monospaceFont, size: 14, file: file("log") })
      : null,
    look: drawText(`Look at: ${column.look}`, {
      background: "#fff8c5", ink: "#1f2328", font: boldFont, size: 19, file: file("look"),
    }),
  };
};

const compose = (out, args) => {
  const isVideoOut = out.endsWith(".mp4");
  if (!isVideoOut && !out.endsWith(".png")) fail("the output has to be an .mp4 or a .png");
  const folder = temporaryFolder();

  const columns = parseColumns(args).map((column, index) => layOut(column, index, folder, isVideoOut));
  if (isVideoOut && !columns.some((column) => column.media?.video)) fail("no recording in any column, so the output has to be a .png");

  const rowHeight = (part) => Math.max(...columns.map((column) => column[part]?.height ?? 0));
  const mediaTop = rowHeight("title");
  const logTop = mediaTop + rowHeight("media");
  const lookTop = logTop + rowHeight("log");
  const width = columns.length * columnWidth + (columns.length - 1) * gutter;
  const height = Math.ceil((lookTop + rowHeight("look")) / 2) * 2;
  const left = (index) => index * (columnWidth + gutter);

  const canvas = path.join(folder, "canvas.png");
  const labels = columns.flatMap(({ title, log, look }, index) => [[title, 0], [log, logTop], [look, lookTop]]
    .filter(([label]) => label)
    .flatMap(([label, top]) => [label.file, "-geometry", `+${left(index)}+${top}`, "-composite"]));
  run("magick", ["-size", `${width}x${height}`, "xc:white", ...labels, canvas]);

  // simctl writes a frame only when the screen changes, so a cut by timestamp lands on the
  // wrong frame until the rate is constant. fps comes before trim for that reason. It also drops
  // a last frame shorter than one tick, so that frame is held first, and a trim that reaches the
  // end leaves it running. The second hold makes columns of different lengths end together.
  const longest = Math.max(...columns.map(({ media }) => media?.seconds ?? 0));
  const inputs = ["-i", canvas];
  const filters = [`[0:v]${isVideoOut ? `loop=-1:1,fps=${framesPerSecond}` : "null"}[layer0]`];
  for (const [index, { media }] of columns.entries()) {
    if (!media) continue;
    const input = inputs.length / 2;
    inputs.push("-i", media.file);
    const timing = !isVideoOut ? [] : [
      ...(media.video ? ["tpad=stop_mode=clone:stop=-1"] : []),
      `fps=${framesPerSecond}`,
      ...(media.video ? [media.reachesEnd ? `trim=${media.start}` : `trim=${media.start}:${media.start + media.seconds}`, "setpts=PTS-STARTPTS"] : []),
      "tpad=stop_mode=clone:stop=-1",
    ];
    const [x, y, boxWidth, boxHeight] = media.box ?? [];
    const box = media.box ? [`drawbox=x=${x}:y=${y}:w=${boxWidth}:h=${boxHeight}:color=red:t=5`] : [];
    filters.push(
      `[${input}:v]${[...timing, `scale=${columnWidth}:${media.height}`, ...box].join(",")}[media${input}]`,
      `[layer${input - 1}][media${input}]overlay=${left(index)}:${mediaTop}[layer${input}]`,
    );
  }
  const picture = ["-filter_complex", filters.join(";"), "-map", `[layer${inputs.length / 2 - 1}]`];

  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  if (!isVideoOut) {
    run("ffmpeg", ["-v", "error", "-y", ...inputs, ...picture, "-frames:v", 1, "-update", 1, out]);
    return [out];
  }
  const still = out.replace(/\.mp4$/, ".png");
  run("ffmpeg", [
    "-v", "error", "-y", ...inputs, ...picture, "-t", longest + holdSeconds, "-r", framesPerSecond,
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out,
  ]);
  run("ffmpeg", ["-v", "error", "-y", "-sseof", "-0.5", "-i", out, "-frames:v", 1, "-update", 1, still]);
  return [out, still];
};

// --- sheet -------------------------------------------------------------------

const sheet = (clip, out, args) => {
  requireFile(clip);
  if (args.length && (args[0] !== "--every" || args.length !== 2)) fail(`unknown option ${args[0]}`);
  const every = args.length ? Number(args[1]) : 1;
  if (!(every > 0)) fail(`expected --every seconds, got "${args[1]}"`);
  const step = Math.max(1, Math.round(every * framesPerSecond));
  const { seconds } = probe(clip);
  if (seconds / every > mostSheetFrames) {
    fail(`${clip} is ${seconds.toFixed(0)}s, too many frames to read. Use --every ${Math.ceil(seconds / mostSheetFrames)}`);
  }

  const folder = temporaryFolder();
  run("ffmpeg", [
    "-v", "error", "-y", "-i", clip,
    "-vf", `fps=${framesPerSecond},select='not(mod(n,${step}))',scale=200:-2`,
    "-fps_mode", "passthrough", path.join(folder, "%04d.png"),
  ]);
  // simctl writes no frames while the screen is still, so what the last tap changed can sit
  // in the final instant of the file, after the last whole step.
  run("ffmpeg", ["-v", "error", "-y", "-sseof", "-0.5", "-i", clip, "-vf", "scale=200:-2", "-fps_mode", "passthrough", "-update", 1, path.join(folder, "end.png")]);
  const frames = fs.readdirSync(folder).sort();
  const second = (index) => (index === frames.length - 1 ? `end ${seconds.toFixed(1)}s` : `${Number((index * step / framesPerSecond).toFixed(2))}s`);
  const labelled = frames.flatMap((frame, index) => ["-label", second(index), path.join(folder, frame)]);
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  run("magick", ["montage", "-font", boldFont, "-pointsize", 22, ...labelled, "-tile", `${Math.min(8, frames.length)}x`, "-geometry", "+6+6", out]);
  return [out];
};

// --- entry -------------------------------------------------------------------

const [command, ...args] = process.argv.slice(2);
if (!command || command === "help" || command === "--help") {
  console.log(usage);
} else if (command === "compose" && args.length) {
  report(compose(args[0], args.slice(1)));
} else if (command === "sheet" && args.length >= 2) {
  report(sheet(args[0], args[1], args.slice(2)));
} else {
  fail(`cannot run "${[command, ...args].join(" ")}"\n\n${usage}`);
}

function report(files) {
  for (const file of files) console.log(`${file} ${(fs.statSync(file).size / 1e6).toFixed(1)} MB`);
}
