import { useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { SidebarInset } from "~/components/ui/sidebar";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { BOTS_APP_URL, useBotsApp } from "./botsApp";

/** One bot's chat, or the new bot form, shown by the Bots app's own page. */
export function BotsPage() {
  const gt = useGT();
  const { bot } = useSearch({ from: "/_chat/bots" });
  const theme = useRenderedAppearance();
  const { status, bots } = useBotsApp();
  const name = bots.find(({ id }) => id === bot)?.name;
  const view = bot === undefined ? "new" : `bot=${encodeURIComponent(bot)}`;
  const src = `${BOTS_APP_URL}/?embed&theme=${theme}&${view}`;

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col">
        <WorkspacePageHeader electron={isElectron}>
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium" dir="auto">
            {name ?? <T>Bots</T>}
          </h1>
          <a
            href={BOTS_APP_URL}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
          >
            <T>Open Bots app</T>
          </a>
        </WorkspacePageHeader>
        {status === "offline" ? (
          <p
            className="m-auto max-w-sm p-6 text-center text-sm text-muted-foreground"
            role="status"
          >
            <T>
              The Bots app isn’t running. Start it with <code>pnpm dev</code> in its folder and it
              will show up here.
            </T>
          </p>
        ) : status === "ready" ? (
          // A new frame per view: changing the address of a loaded one would add a Back step.
          <iframe
            key={src}
            src={src}
            title={name ?? gt`Bots`}
            allow="clipboard-write"
            // oxlint-disable-next-line react/iframe-missing-sandbox -- the Bots app is another origin, so it cannot reach this page or lift the sandbox
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
            className="min-h-0 w-full flex-1 border-0"
          />
        ) : null}
      </div>
    </SidebarInset>
  );
}
