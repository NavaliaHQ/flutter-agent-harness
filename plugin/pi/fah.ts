import fs from "node:fs";
import path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { apply, describePlan, preview, rollback, status } from "../lib/fah.mjs";

type Status = Awaited<ReturnType<typeof status>>;

// The files being on disk does not mean the agent read them: pi can run without context files.
function isLoaded(ctx: ExtensionContext, root: string) {
  try {
    return ctx.getSystemPrompt().includes(fs.readFileSync(path.join(root, "AGENTS.md"), "utf8").trim());
  } catch {
    return false;
  }
}

function describe(ctx: ExtensionContext, s: Status) {
  const installed = s.state !== "none" && s.state !== "absent";
  return installed && !isLoaded(ctx, s.root!) ? `${s.label} · installed, not loaded` : s.label;
}

export default function (pi: ExtensionAPI) {
  async function refresh(ctx: ExtensionContext, force = false) {
    const s = await status({ cwd: ctx.cwd, refresh: force });
    const cta = s.state === "behind" ? " · /fah-update" : "";
    const color = s.state === "behind" || s.mergePending ? "warning" : "dim";
    ctx.ui.setStatus("fah", s.label ? ctx.ui.theme.fg(color, describe(ctx, s) + cta) : undefined);
    return s;
  }

  // Not awaited, so a slow network never holds up a session. The check caches, so running it
  // after each turn costs a file read and lets a long session notice a new release.
  const background = (ctx: ExtensionContext) => {
    if (ctx.hasUI) refresh(ctx).catch(() => {});
  };
  pi.on("session_start", (_event, ctx) => background(ctx));
  pi.on("agent_settled", (_event, ctx) => background(ctx));

  pi.registerCommand("fah", {
    description: "Show the Flutter Agent Harness version and check for a new one",
    handler: async (_args, ctx) => {
      const s = await refresh(ctx, true);
      const lines = [describe(ctx, s) || "Not a Flutter repo"];
      if (s.error) lines.push(`Last check failed: ${s.error}`);
      if (s.state === "behind") lines.push("Run /fah-update to see what would change");
      ctx.ui.notify(lines.join("\n"), s.state === "behind" ? "warning" : "info");
    },
  });

  pi.registerCommand("fah-update", {
    description: "Preview a Flutter Agent Harness update, then apply it if you approve",
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) return;
      await ctx.waitForIdle();
      try {
        ctx.ui.notify("Preparing the preview...", "info");
        const plan = await preview({ cwd: ctx.cwd });
        if (!(await ctx.ui.confirm(`Update the harness to ${plan.to.tag}?`, describePlan(plan)))) {
          ctx.ui.notify("Nothing changed", "info");
          return;
        }
        const done = await apply({ cwd: ctx.cwd, planId: plan.id });
        ctx.ui.notify(`Harness updated to ${done.to.tag}. /fah-rollback undoes it`, "info");
      } catch (e) {
        ctx.ui.notify((e as Error).message, "error");
        return;
      }
      await ctx.reload();
    },
  });

  pi.registerCommand("fah-rollback", {
    description: "Undo the last Flutter Agent Harness update in this repo",
    handler: async (_args, ctx) => {
      await ctx.waitForIdle();
      try {
        const r = rollback({ cwd: ctx.cwd });
        ctx.ui.notify(`Harness rolled back from ${r.from} to ${r.to ?? "the previous files"}`, "info");
      } catch (e) {
        ctx.ui.notify((e as Error).message, "error");
        return;
      }
      await ctx.reload();
    },
  });
}
