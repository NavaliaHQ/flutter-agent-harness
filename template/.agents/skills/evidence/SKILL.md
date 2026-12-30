---
name: evidence
description: Make the before and after of a change, side by side and labelled, from simulator recordings, screenshots and log lines. Use after fixing a bug somebody can see, after changing how an existing screen looks or behaves, when a log or a request is what proves the change, or when asked for a video, a screenshot or proof.
---

# Evidence

Two separate recordings make the reviewer open one, remember it, and open the other. Side by side, with a label saying what to look at, they see it at once, and it still makes sense when somebody forwards it without your text.

Requires Node 18 or newer, ffmpeg and ImageMagick 7 (`brew install ffmpeg imagemagick`). Run it from the repo root:

```bash
.agents/skills/evidence/scripts/evidence.mjs help
```

## 1. Record both sides

- **Before** is the code without your change, **after** is the code with it. Record the before while you reproduce the bug, so you do not have to build the old code again.
- Same steps, same data, same mock on both. If anything else differs, the picture proves nothing.
- Get to the screen first, then start recording, and stop once the result is on screen.

```bash
mkdir -p build/evidence/raw
xcrun simctl io <udid> recordVideo --codec h264 --force build/evidence/raw/before.mp4
```

Run it in the background and stop it with `kill -INT <pid>`. Any other signal leaves a file that does not open. When a flow walks the steps, use the integration runner's own recording if it has one.

A screenshot is enough when nothing moves.

## 2. Save the log lines, when they are the proof

Copy the few lines that matter into a `.txt` per side: the request and its answer, the error, the event. Copy them, never retype them. Take out tokens, emails and anything else that belongs to a person.

Use them under the clip when they explain what the screen shows, or alone when the change shows nothing on screen.

## 3. Compose

Find the seconds to keep, then join the sides. The simulator writes no frames while the screen is still, so the result of the last tap is often only in the frame the sheet marks `end`. Trim past it and that frame is held:

```bash
evidence.mjs sheet build/evidence/raw/before.mp4 build/evidence/raw/before-sheet.png

evidence.mjs compose build/evidence/bag-total.mp4 \
  --before "the total stays at one latte (a1b2c3d, mock server)" \
    --media build/evidence/raw/before.mp4 --trim 2-6 --log build/evidence/raw/before.txt \
    --look "two lattes, and the total is still \$4.50" \
  --after "the total follows the quantity (d4e5f6a, same mock)" \
    --media build/evidence/raw/after.mp4 --trim 3-7 --log build/evidence/raw/after.txt \
    --look "two lattes, \$9.00"
```

- The title says what happens and on which commit. Name anything that is not real: a mock server, a changed clock, a forced error.
- The `--look` line says what to notice, in words somebody outside the team understands.
- Add `--box x,y,w,h` when the point is small on the screen.
- Add a `--control` column when before and after look the same: a build broken on purpose, to show the check can fail.

The script does the cutting and the labels. Do not write your own ffmpeg command for them.

## 4. Look at it before you hand it back

Open the `.png` the script writes next to the video. Check that the label is true, that the point is visible, and that no real customer data is in it. Never stage one: every column comes from a run that happened.

Put the path in the evidence block. The files stay in `build/evidence/`, out of git. Attaching them to a merge request is up to the person.
