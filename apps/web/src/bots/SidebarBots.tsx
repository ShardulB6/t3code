import { Link, useMatch, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { SidebarHeaderIconButton } from "~/components/sidebar/SidebarThreadHeader";
import { SidebarGroup, useSidebarMobile } from "~/components/ui/sidebar";
import { BotSprite } from "./BotSprite";
import { useBotsApp } from "./botsApp";
import { NewBotDialog } from "./NewBotDialog";

/** The bots from the Bots app. Each one opens its chat in the main pane. */
export function SidebarBots() {
  const gt = useGT();
  const navigate = useNavigate();
  const { status, bots, running, approvals } = useBotsApp();
  const waiting = approvals.map(({ botId }) => botId);
  const [creating, setCreating] = useState(false);
  const openBotId = useMatch({
    from: "/_chat/bots",
    shouldThrow: false,
    select: (match) => match.search.bot,
  });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const closeMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  return (
    <SidebarGroup>
      <div className="flex h-7 items-center justify-between ps-2 text-xs font-medium text-sidebar-muted-foreground">
        <T>Bots</T>
        <SidebarHeaderIconButton
          label={gt`New bot`}
          disabled={status !== "ready"}
          onClick={() => setCreating(true)}
        >
          <PlusIcon />
        </SidebarHeaderIconButton>
      </div>
      {status === "offline" ? (
        <p className="px-2 pb-1 text-xs text-sidebar-muted-foreground">
          <T>The Bots app isn’t running.</T>
        </p>
      ) : bots.length === 0 ? null : (
        <ul aria-label={gt`Bots`} className="grid grid-cols-3 gap-1">
          {bots.map((bot) => (
            <li key={bot.id} className="min-w-0">
              <Link
                to="/bots"
                search={{ bot: bot.id }}
                title={bot.name}
                aria-current={openBotId === bot.id ? "page" : undefined}
                onClick={closeMobile}
                className="flex size-full flex-col items-center gap-1.5 rounded-md px-1 pt-3 pb-2 text-xs font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-sidebar-row-active aria-[current=page]:bg-sidebar-row-selected aria-[current=page]:text-sidebar-foreground"
              >
                <BotSprite
                  bot={{ id: bot.id, avatar: bot.avatar ?? undefined }}
                  working={running.includes(bot.id) && !waiting.includes(bot.id)}
                  className="size-10"
                />
                <span className="max-w-full truncate" dir="auto">
                  {bot.name}
                </span>
                {waiting.includes(bot.id) ? (
                  <span className="max-w-full truncate text-warning-foreground">
                    <T>Needs you</T>
                  </span>
                ) : running.includes(bot.id) ? (
                  <span className="sr-only motion-reduce:not-sr-only">
                    <T>Working</T>
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {creating ? (
        <NewBotDialog
          onClose={() => setCreating(false)}
          onCreated={(bot) => {
            setCreating(false);
            closeMobile();
            void navigate({ to: "/bots", search: { bot: bot.id } });
          }}
        />
      ) : null}
    </SidebarGroup>
  );
}
