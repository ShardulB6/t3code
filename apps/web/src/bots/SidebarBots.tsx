import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  resolveThreadListRowStatus,
  resolveThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { ThreadId } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { PlugIcon, PlusIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { SidebarHeaderIconButton } from "~/components/sidebar/SidebarThreadHeader";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { SidebarGroup, useSidebarMobile } from "~/components/ui/sidebar";
import { toastManager } from "~/components/ui/toast";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useThreadRouteTarget } from "~/hooks/useThreadRouteTarget";
import { useProjects, useVisibleThreadShells, waitForProject } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { readUnloadedThreadCount } from "~/state/olderSettledShelf";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { type Bot, currentBotChat, readBots, useBots } from "./bots";
import { BotMcpDialog } from "./BotMcpDialog";
import { BotSprite } from "./BotSprite";
import { type BotMachine, NewBotDialog } from "./NewBotDialog";

/** Machines that are connected and can make a folder for a bot, this one first. */
function useBotMachines(): ReadonlyArray<BotMachine> {
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  return environments
    .filter(
      (environment) =>
        environment.connection.phase === "connected" &&
        environment.serverConfig?.newProjectsRoot != null,
    )
    .sort(
      (left, right) =>
        Number(right.environmentId === primaryEnvironmentId) -
        Number(left.environmentId === primaryEnvironmentId),
    );
}

export function SidebarBots() {
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const [storedBots, setBots] = useBots();
  const rememberChats = useEffectEvent((seen: ReadonlyMap<string, ThreadId>) =>
    setBots((current) =>
      current.map((bot) => {
        const threadId = seen.get(bot.id);
        return threadId === undefined ? bot : { ...bot, threadId };
      }),
    ),
  );
  const [creating, setCreating] = useState(false);
  const [mcpBotId, setMcpBotId] = useState<string | null>(null);

  const machines = useBotMachines();
  const [firstMachine, ...otherMachines] = machines;
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const routeTarget = useThreadRouteTarget();
  const openDraft = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getDraftSession(routeTarget.draftId) : null,
  );
  const handleNewThread = useNewThreadHandler();
  const { isMobile, setOpenMobile } = useSidebarMobile();

  // Deleting a bot's project in T3 Code deletes the bot; an offline machine's bots come back with it.
  const bots = storedBots
    .filter((bot) =>
      projects.some(
        (project) =>
          project.id === bot.projectId &&
          project.environmentId === bot.environmentId &&
          project.archivedAt == null,
      ),
    )
    .map((bot) => ({ bot, chat: currentBotChat(bot, threads) }));

  const mcpBot = bots.find(({ bot }) => bot.id === mcpBotId)?.bot;

  const newlySeenChats = JSON.stringify(
    bots.flatMap(({ bot, chat }) =>
      chat !== null && chat.id !== bot.threadId ? [[bot.id, chat.id]] : [],
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers each bot's chat while it is loaded, because T3 Code later drops idle settled threads from the list
  useEffect(() => {
    const seen = new Map(JSON.parse(newlySeenChats) as Array<[string, ThreadId]>);
    if (seen.size > 0) rememberChats(seen);
  }, [newlySeenChats]);

  const updateBot = (id: string, patch: Partial<Bot>) =>
    setBots((current) => current.map((bot) => (bot.id === id ? { ...bot, ...patch } : bot)));
  const stopSession = useAtomCommand(threadEnvironment.stopSession);
  // Stopping cuts off a turn and anything left running, such as a dev server, so it waits for both.
  // A chat that isn't loaded can't be checked, so it keeps the flag until it loads or is opened.
  const restartable = bots.flatMap(({ bot, chat }) =>
    bot.needsRestart === true &&
    (chat === null
      ? bot.threadId === undefined
      : chat.pendingBackgroundTasks.length === 0 &&
        ["ready", "failed", "limited"].includes(resolveThreadListStatus(chat)))
      ? [bot.id]
      : [],
  );
  const restart = useEffectEvent(async (id: string) => {
    const found = bots.find(({ bot }) => bot.id === id);
    if (found === undefined) return;
    const { bot, chat } = found;
    // The next message starts a new session with the new servers and the same conversation.
    const stopped =
      chat === null || chat.runtime === null
        ? null
        : await stopSession({
            environmentId: bot.environmentId,
            input: { threadId: chat.id },
          });
    if (stopped?._tag !== "Failure") updateBot(id, { needsRestart: false });
  });
  const restartKey = JSON.stringify(restartable);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops the server's agent session once the bot is idle, which can be long after the change that needed it
  useEffect(() => {
    for (const id of JSON.parse(restartKey) as string[]) void restart(id);
  }, [restartKey]);

  const openBot = async (bot: Bot) => {
    if (isMobile) setOpenMobile(false);
    const projectRef = scopeProjectRef(bot.environmentId, bot.projectId);
    const loaded = currentBotChat(bot, threads)?.id;
    const unloaded =
      readUnloadedThreadCount([{ environmentId: bot.environmentId, id: bot.projectId }], []) > 0
        ? bot.threadId
        : undefined;
    const threadId = loaded ?? unloaded;
    // T3 Code stops loading only settled chats, so this one is idle.
    if (loaded === undefined && unloaded !== undefined && bot.needsRestart === true) {
      const stopped = await stopSession({
        environmentId: bot.environmentId,
        input: { threadId: unloaded },
      });
      if (stopped._tag !== "Failure") updateBot(bot.id, { needsRestart: false });
    }
    if (threadId !== undefined) {
      await router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: bot.environmentId, threadId },
      });
      return;
    }
    const draft = useComposerDraftStore.getState().getDraftSessionByProjectRef(projectRef);
    if (draft !== null) {
      await router.navigate({ to: "/draft/$draftId", params: { draftId: draft.draftId } });
      return;
    }
    // Always the bot's own folder: a worktree would not have its uncommitted AGENTS.md.
    await handleNewThread(projectRef, { envMode: "local" });
  };

  const showOpenFailure = (bot: Bot, error: unknown) => {
    toastManager.add({
      type: "error",
      title: gt`Could not open ${{ name: bot.name }}`,
      description: thrownErrorMessage(error, m) ?? gt`Check the connection and try again.`,
    });
  };
  const open = (bot: Bot) => openBot(bot).catch((error: unknown) => showOpenFailure(bot, error));

  const isOpen = (bot: Bot) => {
    if (routeTarget?.kind === "draft") {
      return (
        openDraft?.projectId === bot.projectId && openDraft.environmentId === bot.environmentId
      );
    }
    if (routeTarget?.kind !== "server") return false;
    const { environmentId, threadId } = routeTarget.threadRef;
    return (
      environmentId === bot.environmentId &&
      (threadId === bot.threadId ||
        threads.some(
          (thread) =>
            thread.id === threadId &&
            thread.environmentId === environmentId &&
            thread.projectId === bot.projectId,
        ))
    );
  };

  return (
    <SidebarGroup>
      <div className="flex h-7 items-center justify-between ps-2 text-xs font-medium text-sidebar-muted-foreground">
        <T>Bots</T>
        <SidebarHeaderIconButton
          label={gt`New bot`}
          disabled={firstMachine === undefined}
          onClick={() => setCreating(true)}
        >
          <PlusIcon />
        </SidebarHeaderIconButton>
      </div>
      {bots.length === 0 ? null : (
        <ul aria-label={gt`Bots`} className="grid grid-cols-3 gap-1">
          {bots.map(({ bot, chat }) => {
            const status = chat === null ? "ready" : resolveThreadListRowStatus(chat);
            const needsUser = status === "approval" || status === "input" || status === "action";
            return (
              <li key={bot.id} className="group/bot relative min-w-0">
                <SharedTooltipTrigger
                  label={bot.name}
                  render={
                    <button
                      type="button"
                      aria-current={isOpen(bot) ? "page" : undefined}
                      onClick={() => void open(bot)}
                      className="flex size-full cursor-pointer flex-col items-center gap-1.5 rounded-md px-1 pt-3 pb-2 text-xs font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-sidebar-row-active aria-[current=page]:bg-sidebar-row-selected aria-[current=page]:text-sidebar-foreground"
                    />
                  }
                >
                  <BotSprite
                    bot={bot}
                    working={status === "working" || status === "preparing"}
                    className="size-10"
                  />
                  <span className="max-w-full truncate" dir="auto">
                    {bot.name}
                  </span>
                  {needsUser ? (
                    <span className="max-w-full truncate text-warning-foreground">
                      <T>Needs you</T>
                    </span>
                  ) : status === "failed" || status === "limited" ? (
                    <span className="max-w-full truncate text-destructive-foreground">
                      <T>Failed</T>
                    </span>
                  ) : status === "working" || status === "preparing" ? (
                    <span className="sr-only motion-reduce:not-sr-only">
                      <T>Working</T>
                    </span>
                  ) : null}
                </SharedTooltipTrigger>
                <div className="absolute end-0 top-0 opacity-0 group-focus-within/bot:opacity-100 group-hover/bot:opacity-100 pointer-coarse:opacity-100">
                  <SidebarHeaderIconButton
                    label={gt`MCP servers for ${{ bot: bot.name }}`}
                    onClick={() => setMcpBotId(bot.id)}
                  >
                    <PlugIcon />
                  </SidebarHeaderIconButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {mcpBot === undefined ? null : (
        <BotMcpDialog
          key={mcpBot.id}
          bot={mcpBot}
          waiting={mcpBot.needsRestart === true && !restartable.includes(mcpBot.id)}
          onChanged={() => updateBot(mcpBot.id, { needsRestart: true })}
          onClose={() => setMcpBotId(null)}
        />
      )}
      {creating && firstMachine !== undefined ? (
        <NewBotDialog
          machines={[firstMachine, ...otherMachines]}
          onClose={() => setCreating(false)}
          onCreated={(bot) => {
            setBots((current) => [...current, bot]);
            if (!readBots().some((stored) => stored.id === bot.id)) return false;
            setCreating(false);
            // The new project reaches this client a moment after the server replies.
            void waitForProject(scopeProjectRef(bot.environmentId, bot.projectId)).then(
              () => open(bot),
              (error: unknown) => showOpenFailure(bot, error),
            );
            return true;
          }}
        />
      ) : null}
    </SidebarGroup>
  );
}
