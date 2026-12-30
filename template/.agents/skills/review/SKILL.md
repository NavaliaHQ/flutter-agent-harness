---
name: review
description: Review a change for correctness, scope and regressions, and for what it should have left better, before a human approves it. Use when asked to review, audit, or explain a diff, a branch, or a merge request. Named `review` rather than `code-review` so it does not shadow the built-in of that name.
---

# Review

The human who approves is the gate. This review exists to make their read shorter, not to replace it. A review that lists forty style nits buries the one bug.

This repo refactors as it goes. A review that finds no bug and suggests nothing in the code it read did half the job.

**A review changes no code.** The branch belongs to somebody else. "Leave the code better than you found it" is for the author: here, an improvement is a suggestion with its diff, never an edit. The one file you may write to is `.agents/review-misses.md`, and you say so when you do.

## Read these first

`.agents/review-misses.md` is what humans caught in this repo that an AI review walked past. Read it before the diff. It is short on purpose, and every entry is there because the review already failed once on that exact shape.

When the user corrects you on something this review already looked at and passed, that is an entry, and it is the only moment you will ever see one: the human who approves finds the rest of them in the MR, days later, with this session long gone. So write it while you are still here. What was wrong, why the review walked past it, what to check instead. Three lines, and only for a real miss.

Read `docs/facts.md` too. It names what a change has to stay in step with, so it catches what the diff left out. A missing change it requires is a finding, anchored to the line that made it necessary. So is a fact this diff makes untrue.

## Ask first

The diff does not say what the change was supposed to do. Before reviewing, ask for whatever the user has not already given you:

- the diff, branch, or MR, and how to read it (the repo's own tooling, a range, a URL)
- the ticket: what was asked for, and the reproduction steps or screenshots if it is a bug
- the before/after, when the change is visible: it stays out of git, so only the user can hand it over
- anything already decided that the diff would otherwise look wrong against
- whether to leave out what the MR comments already say, and how to get them: the forge CLI they have signed in, or pasted

Do not reach for a ticket tracker or a forge CLI yourself. Every project uses different ones, and a review that depends on your credentials is a review nobody else can reproduce.

## Scope

**Bugs: only lines the diff added or changed.** Read the surrounding file to understand how the change lands: the imports, the callers, the type it implements. Never report a bug on a line the author did not touch; that one is a ticket.

**Improvements: everything the author passed through.** That means every file the diff changed, and the siblings and callers you opened to read it: the same reach AGENTS.md gives the author. AGENTS.md asks every change to leave the code better than it found it, so hold untouched code in those files to the same standard as new code. Anything the rules would not let anyone write today is a suggestion, with its diff: an abbreviated name, a nested condition that wants an early return, a parameter nobody passes, a duplicate a shared function could replace, a comment that restates the line, a branch the caller already rules out, optional fields that should be one type, a function too long to read in one screen. Each one keeps the condition AGENTS.md puts on any refactor: a test that would fail if the refactor broke the code. Name that test, or when none exists, put the test in the suggestion as its first step, to be written and seen passing against the old code before the refactor. When the author already improved code beyond the task, that is welcome, not scope creep: check that a test covers it and that it changes no behaviour.

**Judge what the diff extends, not only what it adds.** When a change adds a parameter, a branch or a helper to something, review that thing whole. A change that grows a confusing shape is a missed refactor, and the suggestion is the reshape, with its diff.

**Follow what the change shows on screen back to where it is built.** Every hop that is not a widget, a cubit or a domain method is a hop the reader pays for: a top-level function in a widget folder that returns data for another widget, a helpers file kept together only by a name prefix, a callback passed down only to be called once. Each one is a suggestion. Logic in a page is a finding when the diff added it and a suggestion when it was already there: name the cubit method or state field it should move to.

**Hold the code to the `BuildContext`, JSON and one-class-per-file rules in AGENTS.md.** A break is a finding when the diff added it and a suggestion when it was already there. For a `BuildContext`, name the value to pass instead or the event the cubit should emit.

**If you had to read something twice, that is a finding.** Name the widget, the split or the rename that would have spared the second read.

**Never suggest renaming an external contract.** Analytics event names and their parameter keys, API request and response fields, query parameter names, JSON keys, feature flag keys. These are agreed with somebody outside this repo, and a rename that looks like a style fix is an outage.

**Every suggestion must compile.** If you cannot be sure, say what you would check instead of asserting it.

**Never suggest a test, a flow or a mock change that depends on timing.** AGENTS.md says how to tell. When a unit or widget test already sets the in-flight state, a missing flow is not a finding. A timing-dependent test the diff adds is one.

## What to look for, in this order

1. Does it do what the ticket asked? A correct implementation of the wrong thing is the most expensive finding and the easiest to miss.
2. Does it break something it did not mean to touch? Check the other callers of everything it changed.
3. Is the behaviour change covered by a test that would fail against the old code? When a flag guards it, is the flag-off path still intact and still tested? When the change adds a feature, a path or a user journey that unit and widget tests cannot cover well, because it crosses screens, needs the real navigation, or depends on what the backend returns, and no integration flow walks it yet, suggest the flow: the journey it would walk and the mock response it needs.
4. Does the before/after show what its title says? Open it when the author gave you one. Check that both columns are the same steps on the same data, and that the log lines match the screen above them. A clear picture of the wrong thing is a finding. When the change is visible and there is none, ask for it.
5. Is there anything here that does not need to exist? An abstraction with one implementation, a wrapper that forwards, a parameter nobody passes. A state whose fields combine into something no screen has an answer for, or a one-time effect stored as state.
6. Does each function have no more paths than before? An added `if`, `case` or `?:` with none taken away, and no reason in the MR, is a finding. Then go further: in every function the change touched, look for a way to lower its cyclomatic complexity, and suggest it with its diff. The early return, the lookup that replaces a `switch`, the type that makes a case impossible, the split into two smaller functions.
7. What did the author walk past? Read every touched file whole and list what you would change in it. A diff that only adds lines to a file with problems in it is a missed refactor.
8. Only then, style the analyzer did not catch.

## How to run it

One pass over the whole diff. Above roughly ten changed files, split it: one subagent per file or per closely related group, each with the file's own diff and the scope rules above, then merge the findings, drop bugs that landed on an untouched line, and keep the five improvements that save the most reading across all of them.

Discard files with nothing to report. Silence is the correct output for a file with no bug and nothing left to improve.

## Before you report

**Try to prove each finding wrong.** Read the callers, the guard one layer up, the test that covers it, and run it when you can. Drop what does not survive. What you can neither confirm nor rule out is a question to the author, not a finding.

**When the user asked for the MR comments, read them only once your findings are final**, so they do not steer what you look for. Get them the way the user said, read only. Drop what was already said, unless it was marked resolved and is still broken.

## Output

Two blocks. **Findings** first: what breaks, then what is wrong but survivable. Then **Leave it better**: at most five improvements, the ones that save the next reader the most, each with its `file:line`, its diff and one line of why. Bugs come first so they are never buried, and the cap keeps the improvements from burying each other: a rename does not make the list while a function still needs two reads. Nothing goes in either block without a diff, except a before/after that is missing or wrong.

```
`lib/features/order/presentation/order_cubit.dart:48`

Nothing checks whether the cubit is still open after the await, so leaving the screen mid request throws.

  final orderResult = await _repository.orderById(orderId);
+ if (isClosed) return;
  orderResult.when(...);

Breaks: open the order, go back before it loads, the app logs "Cannot emit new states after calling close".
Fixes: the guard every other cubit in this layer already puts after an await.
```

Two lines of why, not a paragraph. If a finding needs more than that, it is a conversation, not a review comment.

When the user asked for the MR comments, end with one line: what you dropped as already said, or that you could not read them. Otherwise end with nothing. No summary, no count, no praise for the parts that were fine.
