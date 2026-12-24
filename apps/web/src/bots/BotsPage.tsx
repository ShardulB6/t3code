import { useSearch } from "@tanstack/react-router";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { T, useGT, useMessages } from "gt-react";
import { SquarePenIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { SidebarInset } from "~/components/ui/sidebar";
import { toastManager } from "~/components/ui/toast";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { BotChat } from "./BotChat";
import { type Bot, BOTS_APP_URL, startNewChat, useBotsApp, useBotTurns } from "./botsApp";

/** One bot's chat, or a hint when none is open. */
export function BotsPage() {
  const { bot: openBotId } = useSearch({ from: "/_chat/bots" });
  const { status, bots } = useBotsApp();
  const bot = bots.find(({ id }) => id === openBotId);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col">
        <WorkspacePageHeader electron={isElectron}>
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium" dir="auto">
            {bot?.name ?? <T>Bots</T>}
          </h1>
          {bot && status === "ready" ? <NewChatButton key={bot.id} bot={bot} /> : null}
          <a
            href={BOTS_APP_URL}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
          >
            <T>Open Bots app</T>
          </a>
        </WorkspacePageHeader>
        {status === "ready" ? (
          bot ? (
            <BotChat key={bot.id} bot={bot} />
          ) : (
            <Hint>
              {openBotId === undefined ? (
                <T>Pick a bot in the sidebar to chat with it.</T>
              ) : (
                <T>This bot is no longer in the Bots app.</T>
              )}
            </Hint>
          )
        ) : status === "offline" ? (
          <Hint>
            <T>
              The Bots app isn’t running. Start it with <code>pnpm dev</code> in its folder and it
              will show up here.
            </T>
          </Hint>
        ) : null}
      </div>
    </SidebarInset>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return (
    <p className="m-auto max-w-sm p-6 text-center text-sm text-muted-foreground" role="status">
      {children}
    </p>
  );
}

function NewChatButton({ bot }: { bot: Bot }) {
  const gt = useGT();
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const turns = useBotTurns(bot.id);
  const start = async () => {
    setBusy(true);
    try {
      await startNewChat(bot.id);
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Could not start a new chat`,
        description: thrownErrorMessage(cause, m) ?? gt`The Bots app did not answer. Try again.`,
      });
    }
    setBusy(false);
  };
  return (
    <Button
      size="xs"
      variant="ghost"
      title={gt`Archive this chat and start a new one`}
      disabled={busy || !turns?.length || turns.at(-1)?.status === "running"}
      onClick={() => void start()}
    >
      <SquarePenIcon aria-hidden />
      <T>New chat</T>
    </Button>
  );
}
