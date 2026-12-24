import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  mcpServerTransportSummary,
  type McpServerProjectOverrides,
  type ServerSettings,
} from "@t3tools/contracts";
import { clearProjectSettingsOverrides } from "@t3tools/shared/projectSettings";
import { T, useGT, useMessages } from "gt-react";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { PlusIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { McpServerIcon } from "~/components/McpServerIcon";
import { useMcpServerDialog } from "~/components/settings/McpServerDialog";
import { McpGatewayOffRow, McpGatewayServerRow } from "~/components/settings/ToolsSettingsPanel";
import {
  configOf,
  gatewayOffImpact,
  projectMcpServerConfigs,
} from "~/components/settings/toolsSettings.logic";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import { toastManager } from "~/components/ui/toast";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import type { Bot } from "./bots";

/** Saves a bot's servers. A project's settings are replaced whole, so each save starts from the last. */
function useSaveBotServers({ environmentId, projectId }: Bot, onSaved: () => void) {
  const gt = useGT();
  const offline = gt`This bot's machine is not connected.`;
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const saved = useRef<{ streamed: ServerSettings | null; settings: ServerSettings } | null>(null);
  const streamedSettings = () =>
    appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId));

  const save = async (
    change: (
      servers: McpServerProjectOverrides,
      settings: ServerSettings,
    ) => McpServerProjectOverrides,
  ) => {
    const streamed = streamedSettings();
    // The reply can arrive before the settings stream catches up with it.
    const settings =
      saved.current !== null && saved.current.streamed === streamed
        ? saved.current.settings
        : streamed;
    if (settings === null) {
      return AsyncResult.failure<ServerSettings, unknown>(Cause.fail(new Error(offline)));
    }
    const current = settings.projectSettingsOverrides[projectId];
    const mcpServers = change(current?.mcpServers ?? {}, settings);
    const result = await update({
      environmentId,
      input: {
        patch: {
          projectSettingsOverrides: {
            [projectId]:
              Object.keys(mcpServers).length === 0
                ? clearProjectSettingsOverrides(settings, projectId, ["mcpServers"])
                : { ...current, mcpServers },
          },
        },
      },
    });
    if (result._tag === "Success") {
      saved.current = { streamed: streamedSettings(), settings: result.value };
      onSaved();
    }
    return result;
  };
  return (change: Parameters<typeof save>[0]) => {
    const next = queue.current.then(() => save(change));
    queue.current = next.catch(() => undefined);
    return next;
  };
}

/** Which MCP servers a bot has: its own, and the ones it shares with every agent on its machine. */
export function BotMcpDialog({
  bot,
  onChanged,
  onClose,
}: {
  bot: Bot;
  onChanged: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, projectId } = bot;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const canManage = useAtomValue(
    serverEnvironment.mcpGatewaySignInStart.permissionAtom(environmentId),
  );
  const canSwitch = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canEdit = canManage && canSwitch && settings !== null;
  const save = useSaveBotServers(bot, onChanged);
  const [switching, setSwitching] = useState<ReadonlySet<string>>(new Set());
  const [signInNext, setSignInNext] = useState<string | null>(null);

  const own = projectMcpServerConfigs(settings, projectId);
  const shared = Object.entries(settings?.mcpServers ?? {})
    .filter(([name]) => !Object.hasOwn(own, name))
    .toSorted(([left], [right]) => left.localeCompare(right));
  const switches = settings?.projectSettingsOverrides[projectId]?.mcpServers ?? {};
  const query = useEnvironmentQuery(
    Object.keys(own).length === 0
      ? null
      : serverEnvironment.mcpGatewayServers({ environmentId, input: { projectId } }),
    m,
  );
  // An older server ignores the project and lists every agent's servers instead.
  const checked = query.data?.projectId === projectId ? query.data : null;
  const offImpact = checked === null ? null : gatewayOffImpact(checked.enabled, checked.servers);

  const form = useMcpServerDialog({
    environmentId,
    names: new Set([...Object.keys(settings?.mcpServers ?? {}), ...Object.keys(own)]),
    project: {
      id: projectId,
      save: (name, config) => save((servers) => ({ ...servers, [name]: config })),
    },
    onAdded: (name, config) => {
      if (config.transport.type === "http") setSignInNext(name);
    },
  });

  const turn = async (name: string, enabled: boolean) => {
    setSwitching((current) => new Set(current).add(name));
    const result = await save((servers, latest) => {
      const entry = Object.hasOwn(servers, name) ? servers[name] : undefined;
      if (entry?.transport !== undefined) return { ...servers, [name]: { ...entry, enabled } };
      const others = Object.fromEntries(
        Object.entries(servers).filter(([other]) => other !== name),
      );
      // Back to what every agent gets: store nothing, so the bot follows later changes to it.
      return configOf(latest.mcpServers, name)?.enabled === enabled
        ? others
        : { ...others, [name]: { enabled } };
    });
    setSwitching((current) => new Set([...current].filter((other) => other !== name)));
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Couldn't change ${{ server: name }}`,
        description: formatEnvironmentQueryError(result.cause, m),
      });
    }
  };
  const serverSwitch = (name: string, enabled: boolean) => (
    <Switch
      checked={enabled}
      disabled={!canSwitch || switching.has(name)}
      aria-label={gt`${{ bot: bot.name }} can use ${{ server: name }}`}
      onCheckedChange={(next) => void turn(name, next)}
    />
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{gt`MCP servers for ${{ bot: bot.name }}`}</DialogTitle>
          <DialogDescription>
            <T>Changes apply from the bot's next message.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {settings === null ? (
            <p className="text-sm text-muted-foreground">
              <T>This bot's machine is not connected.</T>
            </p>
          ) : (
            <div className="flex flex-col gap-6">
              <ServerSection
                title={gt`Only this bot`}
                action={
                  canManage ? (
                    <Button size="sm" variant="outline" disabled={!canEdit} onClick={form.add}>
                      <PlusIcon aria-hidden />
                      <T>Add server</T>
                    </Button>
                  ) : null
                }
              >
                {Object.keys(own).length === 0 ? (
                  <EmptyRow>
                    <T>No servers of its own yet.</T>
                  </EmptyRow>
                ) : checked === null ? (
                  <EmptyRow>
                    {query.error === null ? (
                      <span role="status" className="inline-flex items-center gap-2">
                        <Spinner size="sm" tone="muted" />
                        <T>Checking your MCP servers…</T>
                      </span>
                    ) : (
                      <span role="alert">{query.error}</span>
                    )}
                  </EmptyRow>
                ) : (
                  <>
                    {offImpact === null ? null : (
                      <McpGatewayOffRow environmentId={environmentId} impact={offImpact} />
                    )}
                    {checked.servers.map((server, index) => {
                      const config = configOf(own, server.name);
                      return (
                        <McpGatewayServerRow
                          key={server.name}
                          environmentId={environmentId}
                          project={{ id: projectId, workspaceRoot: bot.name }}
                          server={server}
                          config={config}
                          canManage={canManage}
                          canEdit={canEdit}
                          isRefreshing={query.isPending}
                          divided={index > 0}
                          topRoundedOnNarrow={index === 0 && offImpact === null}
                          lockedReason={undefined}
                          editDisabledReason={undefined}
                          onEdit={form.edit}
                          signInNext={signInNext === server.name}
                          onSignInNextHandled={() => setSignInNext(null)}
                          onRecheck={() => query.refresh()}
                          onRemoved={onChanged}
                          toggle={
                            config === undefined ? null : serverSwitch(server.name, config.enabled)
                          }
                        />
                      );
                    })}
                  </>
                )}
              </ServerSection>
              <ServerSection title={gt`Shared with every agent`}>
                {shared.length === 0 ? (
                  <EmptyRow>
                    <T>None yet. Add shared servers in Settings → Tools.</T>
                  </EmptyRow>
                ) : (
                  shared.map(([name, config]) => (
                    <div
                      key={name}
                      className="flex min-h-10.5 items-center gap-3 border-border/50 px-4 py-2 not-first:border-t"
                    >
                      <McpServerIcon icon={undefined} command={config.transport.type === "stdio"} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm">{name}</div>
                        <div className="truncate font-mono text-xs text-muted-foreground">
                          {mcpServerTransportSummary(config.transport)}
                        </div>
                      </div>
                      {serverSwitch(
                        name,
                        Object.hasOwn(switches, name)
                          ? (switches[name]?.enabled ?? config.enabled)
                          : config.enabled,
                      )}
                    </div>
                  ))
                )}
              </ServerSection>
            </div>
          )}
          {form.dialog}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function ServerSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        {action}
      </div>
      <div className="@container/tools-table rounded-xl border border-border">{children}</div>
    </section>
  );
}

function EmptyRow({ children }: { children: ReactNode }) {
  return <p className="px-4 py-3 text-sm text-muted-foreground">{children}</p>;
}
