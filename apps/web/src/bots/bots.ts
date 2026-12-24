import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, isListedThreadLineage, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { readLocalStorageValue, useLocalStorage } from "~/hooks/useLocalStorage";

/**
 * A bot is a T3 Code project with a face. Its folder's AGENTS.md holds the role, so every agent CLI
 * loads it itself and stock servers need no bot support.
 */
const Bot = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  avatar: Schema.String,
  environmentId: EnvironmentId,
  projectId: ProjectId,
  /** The last chat seen, for when T3 Code stops loading a chat that has been idle for long. */
  threadId: Schema.optionalKey(ThreadId),
  /** Its MCP servers changed, and an agent gets its servers only when its session starts. */
  needsRestart: Schema.optionalKey(Schema.Boolean),
});
export type Bot = typeof Bot.Type;

const Bots = Schema.Array(Bot);
const NO_BOTS: ReadonlyArray<Bot> = [];

const BOTS_KEY = "t3code-bots:bots:v1";

export const useBots = () => useLocalStorage(BOTS_KEY, NO_BOTS, Bots);

/** What this browser really stored: a refused write is only logged. */
export const readBots = () => readLocalStorageValue(BOTS_KEY, NO_BOTS, Bots);

/** A bot has one ongoing chat: the newest thread the user can see in its project. */
export function currentBotChat(
  bot: Pick<Bot, "environmentId" | "projectId">,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): EnvironmentThreadShell | null {
  let current: EnvironmentThreadShell | null = null;
  for (const thread of threads) {
    if (
      thread.environmentId !== bot.environmentId ||
      thread.projectId !== bot.projectId ||
      thread.archivedAt !== null ||
      !isListedThreadLineage(thread.lineage)
    )
      continue;
    if (current === null || Date.parse(thread.createdAt) > Date.parse(current.createdAt))
      current = thread;
  }
  return current;
}

/** The files that tell each agent CLI who it is. Claude Code reads only CLAUDE.md. */
export function botInstructionFiles(name: string, role: string) {
  const you = role === "" ? `You are ${name}.` : `You are ${name}, the user's ${role}.`;
  return [
    { relativePath: "AGENTS.md", contents: `${you} This is your ongoing chat with them.\n` },
    { relativePath: "CLAUDE.md", contents: "@AGENTS.md\n" },
  ];
}
