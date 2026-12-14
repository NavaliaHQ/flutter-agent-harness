---
name: review
description: Review a change for correctness, scope and regressions before a human approves it. Use when asked to review, audit, or explain a diff, a branch, or a merge request. Named `review` rather than `code-review` so it does not shadow the built-in of that name.
---

# Review

The human who approves is the gate. This review exists to make their read shorter, not to replace it. A review that lists forty style nits buries the one bug.

**A review changes no code.** The branch belongs to somebody else. "Leave the code better than you found it" is for the author: here, an improvement is a finding or it is nothing. The one file you may write to is `.agents/review-misses.md`, and you say so when you do.

## Read these first

`.agents/review-misses.md` is what humans caught in this repo that an AI review walked past. Read it before the diff. It is short on purpose, and every entry is there because the review already failed once on that exact shape.

When the user corrects you on something this review already looked at and passed, that is an entry, and it is the only moment you will ever see one: the human who approves finds the rest of them in the MR, days later, with this session long gone. So write it while you are still here. What was wrong, why the review walked past it, what to check instead. Three lines, and only for a real miss.

Read `docs/facts.md` too. It names what a change has to stay in step with, so it catches what the diff left out. A missing change it requires is a finding, anchored to the line that made it necessary. So is a fact this diff makes untrue.

## Ask first

The diff does not say what the change was supposed to do. Before reviewing, ask for whatever the user has not already given you:

- the diff, branch, or MR, and how to read it (the repo's own tooling, a range, a URL)
- the ticket: what was asked for, and the reproduction steps or screenshots if it is a bug
- anything already decided that the diff would otherwise look wrong against
- whether to leave out what the MR comments already say, and how to get them: the forge CLI they have signed in, or pasted

Do not reach for a ticket tracker or a forge CLI yourself. Every project uses different ones, and a review that depends on your credentials is a review nobody else can reproduce.

## Scope

**Only lines the diff added or changed.** Read the surrounding file to understand how the change lands: the imports, the callers, the type it implements. Never report a finding on a line the author did not touch, however wrong that line is. When the author improved code beyond what the task needed, that is welcome, not scope creep: check that a test covers it and that it changes no behaviour.

**Never suggest renaming an external contract.** Analytics event names and their parameter keys, API request and response fields, query parameter names, JSON keys, feature flag keys. These are agreed with somebody outside this repo, and a rename that looks like a style fix is an outage.

**Every suggestion must compile.** If you cannot be sure, say what you would check instead of asserting it.

## What to look for, in this order

1. Does it do what the ticket asked? A correct implementation of the wrong thing is the most expensive finding and the easiest to miss.
2. Does it break something it did not mean to touch? Check the other callers of everything it changed.
3. Is the behaviour change covered by a test that would fail against the old code? When a flag guards it, is the flag-off path still intact and still tested?
4. Is there anything here that does not need to exist? An abstraction with one implementation, a wrapper that forwards, a parameter nobody passes. A state whose fields combine into something no screen has an answer for, or a one-time effect stored as state.
5. Only then, style the analyzer did not catch.

## How to run it

One pass over the whole diff. Above roughly ten changed files, split it: one subagent per file or per closely related group, each with the file's own diff and the scope rules above, then merge the findings and drop anything that landed on an untouched line.

Discard files with nothing to report. Silence is the correct output for a clean file.

## Before you report

**Try to prove each finding wrong.** Read the callers, the guard one layer up, the test that covers it, and run it when you can. Drop what does not survive. What you can neither confirm nor rule out is a question to the author, not a finding.

**When the user asked for the MR comments, read them only once your findings are final**, so they do not steer what you look for. Get them the way the user said, read only. Drop what was already said, unless it was marked resolved and is still broken.

## Output

Findings ordered: what breaks, then what is wrong but survivable, then suggestions. No finding without a diff.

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
