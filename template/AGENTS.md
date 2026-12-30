# Agent guide

Find the nearest file that already does what you are about to do, and follow it. A sibling page, a sibling cubit, a sibling usecase, the test next to it. The architecture, the error handling, the layer layout and the naming are all visible there, and the analyzer enforces the rest.

No stack is listed in this file, and a library is named only where a rule needs it. A neighbour shows it better and stays current. What the code cannot show you is in `docs/facts.md`, and what this repo runs is in `.agents/project.md`. Read both before designing anything.

## A human approves every line

AI writes code here, and AI reviews it. Neither of those is the gate. A human reads the change and approves it, and that human is not the author and did not watch it being written.

Everything you produce is addressed to that person: the code, the commit, the MR description, the review reply. If it is long enough that they skim, the review did not happen, and a rubber stamp is worse than no review because it looks like one.

So:

- Write so it can be read line by line. Length is the enemy, not difficulty.
- Use plain words. Prefer the short word to the impressive one, the direct sentence to the qualified one.
- Say the thing once. No restating the subject in the body, no summarising the diff in prose, no design essay defending a choice.
- Leave the reviewer able to disagree. State what changed and what stayed the same.

The same applies to the code. An abstraction with one implementation, a wrapper that only forwards, a parameter nobody passes, a layer added for a case that does not exist yet: each one is another thing the reviewer has to hold in their head. Build what the task needs and nothing beyond it.

Write names out in full. `button`, not `btn`. `repository`, not `repo`. `response`, not `res`. The abbreviation saves whoever types it four characters and costs every later reader a guess, and the ones that feel obvious while you are writing them are the domain ones a new reviewer has never seen.

Prefer the obvious construct to the clever one: the early return over the nested condition, the named variable over an expression inlined three levels deep, the plain loop over the chain that has to be unpicked to be read.

**A page's logic lives in its cubit. The page should not have any logic.** Deciding which state the screen is in, filtering, resolving, working out what a text says from domain data: all of it goes in the cubit, and the cubit emits the result in its state. Widgets render that state and forward what the user did. No top-level helper functions next to the components. What stays in the widget is what needs the widget tree: a `switch` from state to widget, a translation lookup, an animation or focus controller. Logic outside the cubit can only be tested through a widget test, and the next page that needs the same rule copies it instead of finding it.

**Model classes use `@JsonSerializable`.** Never write the body of `fromJson` or `toJson` by hand: a mistyped key or a forgotten field compiles, and only fails when the real payload arrives. A model is the data layer class that mirrors a payload. A domain class that never touches JSON does not need the annotation. Regenerate with the codegen command in `.agents/project.md`.

**`BuildContext` is used only inside widgets.** Never pass it to a cubit, a usecase, a repository or a helper, and never keep it in a field. A context belongs to one spot in the widget tree and stops being valid when that spot goes away, so code that holds it breaks once the user leaves the screen, and cannot be tested without building a widget. Read what you need from it in the widget and pass that value on. When a cubit has to cause a navigation or a dialog, it emits an event and the widget does it. Two things outside a widget may touch it: an extension on `BuildContext` that widgets call, and a route builder, which is handed one by the framework.

**Every class and every enum in `lib/` has its own file, named after it.** That includes the small private widget at the bottom of a page: make it public and move it to its own file, never a `part`. A class inside another class's file is one nobody finds by file name, so the next person writes it again. Two things stay together because Dart ties them to one library: a `State` with its `StatefulWidget`, and a sealed class with its subtypes.

**Do not add comments.** Not to explain what a line does, and not to explain why it is written that way. Count the prose comments already in this codebase before you argue with that: the number is near zero, and it is not an accident. A line that needs a comment to be understood needs a better name, a smaller function, or a test whose name says it. When the reason is real and cannot live in the code, it goes in the commit body and the MR, where the reviewer reads it once and git keeps it forever, instead of in a line that drifts out of date with the code under it and misleads the next person. And when it is bigger than this change, something later work has to stay in step with, it goes in `docs/facts.md` as well, dated. The commit body is read by whoever reviews this diff; `docs/facts.md` is read by whoever designs the next one.

Never paste raw AI output into an MR, a review reply, a ticket, or a team conversation. Read it first, cut it, and make it yours.

## Make impossible states impossible

The bugs that cost the most are the ones where you read the state and say "this should not be possible". What fixes those is not a guard. It is a shape that could not have held the value.

Yaron Minsky called it making illegal states unrepresentable. Richard Feldman, at elm-conf 2016, put it shorter: testing is good, impossible is better. A state nobody can construct needs no test, no guard and no review comment.

So, before adding a field, a flag or a nullable:

- Count what the shape can represent, not what you intend to put in it. Two optional values and a boolean is eight combinations, and the ones that mean nothing are branches somebody writes or somebody forgets.
- Optional values that travel together are one thing. When one is only ever set while the other is empty, that is a choice between cases, not a pair of fields.
- Parse at the boundary rather than validating after it. Convert the loose input once, at the edge, into something the rest of the code cannot misuse.
- Treat a bug as a question about the model. Ask whether that state needed to be representable, and remove it, rather than adding the test that catches it coming back.

It stops where the type becomes harder to read than the rule it enforces. Some invariants cost more to encode than they cost to test: write the test, and say which invariant it is holding.

## Verification and evidence

Nothing is done because it looks done. Every claim you hand back is backed by a command that ran in this worktree, or it is named as unchecked.

What each tool proves, and what it does not:

| | proves | does not prove |
|---|---|---|
| analyzer | it compiles and passes the lint rules | that it does the right thing |
| unit test | one unit behaves as specified, in isolation | that it is reachable from the app |
| widget test | the widget renders and reacts, with mocked dependencies | that the real screen ever reaches that state |
| integration flow | the real app, on a real device, through the real screens | anything the flow does not touch |
| simulator session | what is on screen right now | that it survives your next change |

A mocked dependency proves nothing about the dependency.

Write or run an integration flow when:

- the change adds a user journey that has no flow yet. Write it.
- you fixed a bug in an edge case. Add the flow that fails against the old code, so it cannot come back.
- a flow already covers a screen you changed. Run it.

Otherwise run the unit and widget tests, and say which flows you did not run.

A flow is also the best place to reproduce a bug, not only to guard it afterwards. The mock backend is the part that makes it worth the minutes: you can force the exact response that triggers the failure, hold the state still, and replay it as many times as you need, none of which a device in your hand gives you. When you have the flow, prove it twice: it fails with your change reverted, and passes with it in. That pair, both runs quoted, is worth more than any argument in the handback.

Most bugs are reachable that way. Some are not: a race, a rendering that only one device gets wrong, a state only the real backend produces. When yours is one of those, say which and fall back to the simulator or a unit test, rather than bending a flow until it proves something adjacent to the bug.

**Never add or suggest a test that depends on timing.** Ask whether it still passes when the machine stalls between any two steps. A tap that has to land before a mocked delay ends, or an assertion on a screen that shows only for a moment, does not: it passes on your machine and goes red on a busy CI one with nothing broken. When the bug exists only while something is in flight, set that state directly in a unit or widget test, and say that is why there is no flow. The same goes for what tests share: a slower mock response or a changed fixture can break a test you never opened. Green runs on your machine do not prove a test is stable.

The `maestro` skill carries the flow conventions and what the runner hands back. The `simulator` skill drives the running app, so you can read the real accessibility identifier off the screen instead of guessing it from the Dart source. Load them before writing a flow or inventing a selector, not after the run fails.

**A visible change comes back with its before and after, side by side.** That is a bug fix somebody can see, or a change to how an existing screen looks or behaves. A new screen has no before, so it gets one labelled picture. When logs or requests are what prove the change, show those lines too, and when nothing shows on screen, they are the before and after. A refactor that changes neither gets none. The `evidence` skill makes it. When you could not make one, the evidence block says `not checked: before/after, <the reason>`.

Run the checks cheapest first: format, lint, the tests for the files you touched, the full suite, then the flow. **Stop at the first red and report it.** Eight minutes of suite with the analyzer red costs the engineer time to tell them what they already knew. Do not quietly fix what you find on the way, unless fixing it was the task: a failure you repair in silence is a failure nobody knows happened.

**Never `sleep` to wait for a command.** A command you put in the background tells you when it exits, and that notification is the only thing you wait on. There is no case where a timer beats it: guess short and you poll an unfinished run, guess long and you sit idle past the end. A session that spends a third of its minutes sleeping did not run a slow suite, it ran a fast one badly.

So: launch it in the background, then do the next useful thing with the time, reading the files you will need next or preparing the follow-up command. When nothing else can move until that result lands, say so in one line and stop. The notification will wake you.

Every handback ends with this block, in this shape:

```
## Evidence
- `<lint>` -> 0 issues
- `<test> test/features/order/add_item_test.dart` -> 12 passed
- `<integration> --flow integration_test/order/add_item.yaml` -> passed, artifacts in build/.integration/20261016-1130/
- before/after: `build/evidence/add-item-total.mp4`
- not checked: Android, the flag-off path
- learned: the mock needs the feature flag seeded before login, added to `docs/facts.md`
```

A line you did not run does not go in the block. "not checked" is a sentence of the report, not an apology.

The `learned` line is the one you cannot skip by doing less work, so it is the one that goes stale first. Every task teaches something that was not in the files when you started: a command that is not in `.agents/project.md`, a migration half done that is not in `docs/facts.md`, a shape the review walked past that is not in `.agents/review-misses.md`. Write it in the file before you write the line, and let the line say which file. When the session genuinely taught nothing, `learned: nothing` is the honest answer and costs four words.

## Check what you claim

Run the check that would fail if the claim were false, and run it before you write the sentence, not at the end.

- "This is unused" means you grepped for it.
- "These two do the same thing" means you diffed their output.
- "This fixes it" means you reproduced the failure first, then showed it gone.
- "This change is safe" means you ran it and then read `git status` and the diff.

Then say where it came from, so the reader can redo the check without taking your word for it: the `file:line`, the command and what it printed, the URL. "The docs say" with nothing behind it is a guess in a confident voice, and the cost of one landing is not the wrong answer, it is that nobody trusts the right ones afterwards.

Your own memory is not a source, including something you read earlier in the same session. Re-read the file and re-run the command. The details that decay first are the numbers, and those are usually the ones that decide.

When you could not check something, name the unchecked claim instead of softening the words around it. A hedge reads like a weak fact. "I did not run this" reads like what it is.

## Working

1. `git status --short --branch` first. Do not touch pre-existing changes without permission.
2. Ask when the answer would change what you build, and skip it when it would not. A small, direct task with an obvious shape needs no interview, and asking anyway is a toll on someone who already told you enough. A bug is usually not that task: the steps tell you what to press and nothing about what should have happened instead, so a ticket with repro steps is not the same as a ticket with enough. Before the first edit, say what you are assuming and ask for the one or two things that would most reduce the risk of fixing the wrong thing: the screenshot or the video of it happening, the stacktrace, the log line, the device and build, the account. A feature has the mock, the copy, and the state nobody drew. When you truly need nothing, say so in one line along with the assumption you are making, then start on the part that does not depend on an answer rather than waiting for one. When a ticket is involved, read its attachments before its description: the preconditions are usually in the screenshots, not the prose. Once more than two answers are open at the same time, stop asking them one at a time and load the `grill-me` skill: it asks the whole frontier in one round with a recommendation attached to each question, which is the difference between a decision and a rubber stamp.
3. Reproduce a bug before you fix it, and keep what it looked like. The failing test, the log line, the screenshot of the wrong screen: that is the first half of the evidence, and the fix is only worth as much as the failure you can show next to it. When you cannot reproduce it, say so and name what stops you, specifically: the account you do not have, the backend state nobody can set locally, the device nobody has. Then say what you changed and why you believe it, so the reviewer knows they are the one testing it.
4. Read the full affected files and their callers, then fix it at the deepest layer that owns the problem, not the first one where the symptom disappears. Keep going down while the answer to "would this still be wrong if the layer above were correct?" is yes. A guard in the screen that renders stale data is a band-aid when the data was never cleared; a guard in every caller is a band-aid when one shared function could carry it. Say in the handback which layer you fixed at and what you ruled out below it, so the reviewer can disagree with the depth and not just the diff.
5. Search before you write anything. Something here probably already does it, or does most of it: a helper, an extension, a base class, the same problem solved one directory over. Grep for it rather than assuming it does not exist. Then ask whether the simpler thing already in the codebase would do, before reaching for a new abstraction or a new dependency. Code you did not write is code nobody has to review, break, or maintain.
6. Leave the code better than you found it, not only the lines the task needed. The top of this file tells you to copy the neighbour; this is what stops you copying its faults. When you pass through code the rules here would not let you write today, improve it, in the file you are changing or in the sibling or caller you opened to read: the abbreviated name, the nested condition that wants an early return, the parameter nobody passes, the duplicate a shared function could replace, the comment that restates the line. Measure your own change the same way: of two fixes, prefer the one that adds no path through the function, no new `if`, `case` or `?:`. When yours has to add one, look for one to take away in the same function: the condition the caller already guarantees, the branch an early return or a lookup collapses, the case a type could make impossible. Leave the function with no more paths than you found it with, or say in the handback why it needed the extra one. The one condition is to do no harm. Before you change it, make sure a test would fail if you broke it; when none would, write that test first and watch it pass against the old code. Leave external contracts alone: event names, API fields, flag keys, anything someone outside this repo depends on. List each improvement in the handback apart from the task, so the reviewer can tell the fix from the tidy.
7. Every non-trivial behavior change needs the smallest test that would fail if the real code regressed, including the flag-off path when a flag is involved. Test it through the public API.
8. Do not reshape production code to serve a test or a debug screen. Debug freely while you work; what ships has to stand on its own. No member widened so a test can reach it, no parameter that exists for a tool, no second code path taken only by the test build, no method added to a production service so a debug screen can display something. A test that is hard to write is telling you about the design: fix the design, or drive it from the public method that already calls it. When a debug screen needs what production does not expose, that is missing observability: add the log or the metric, which everyone gets, rather than a side door one screen uses. The exception is the obvious one, when the test found a real bug: fix the bug.
9. Stop after three failed attempts. Name the assumption that was wrong and collect one diagnostic instead of guessing again.

Before handing back, run the format, lint and test commands in `.agents/project.md`, or say plainly which you skipped. Never claim a check passed unless its command completed in this worktree.

## Never without being asked

Create or switch branches, stage, commit, push, open or update an MR, post a comment, approve, or create a ticket.

Never expose tokens, credentials, or private customer data outside approved systems.

Never hand-edit generated files or lockfiles. Change the source and regenerate.

## This project

- `.agents/project.md` — the commands, the flavors, how this repo points at its mock server. Read it before you run anything. Add to it when you had to work out a command that was not in it, or when one in it was wrong.
- `docs/facts.md` — what the code cannot tell you: what is being replaced, what is half migrated. Read it before you design anything. Add to it, dated, when you learn something the next task has to stay in step with.
- `.agents/review-misses.md` — what a human caught that an AI review walked past. Read it before reviewing. Add to it when the user corrects you in this session on something you had already looked at and passed.

Updating these three is part of the task, not a change you need permission for, because nothing else carries what a session learned into the next one. Each one states the shape of an entry at the top of itself. Follow it, and edit in place rather than appending a near duplicate: a file nobody can skim is a file nobody reads, and then the next session relearns it.

This file belongs to the harness and is overwritten when it updates. Those three belong to the team and are never touched.
