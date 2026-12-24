import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useId, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Select, SelectButton, SelectItem, SelectPopup, SelectValue } from "~/components/ui/select";
import { randomUUID } from "~/lib/utils";
import { projectEnvironment } from "~/state/projects";
import { useAtomCommand } from "~/state/use-atom-command";
import { type Bot, botInstructionFiles } from "./bots";
import { BotSprite } from "./BotSprite";
import { BOT_SPRITES } from "./sprites";

export interface BotMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

export function NewBotDialog({
  machines,
  onCreated,
  onClose,
}: {
  machines: readonly [BotMachine, ...BotMachine[]];
  /** False when this browser could not store the bot. */
  onCreated: (bot: Bot) => boolean;
  onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [avatar, setAvatar] = useState<string>(BOT_SPRITES[0]?.name ?? "");
  const [environmentId, setEnvironmentId] = useState(machines[0].environmentId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A retry after a failed file write reuses the folder instead of making a second one.
  const folder = useRef<{ key: string; projectId: ProjectId; workspaceRoot: string } | null>(null);
  const createProject = useAtomCommand(projectEnvironment.createNew, { reportFailure: false });
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });

  const fail = (cause: unknown) => {
    setError(thrownErrorMessage(cause, m) ?? gt`Check the connection and try again.`);
    setBusy(false);
  };

  const create = async () => {
    const botName = name.trim();
    if (busy || botName === "") return;
    setBusy(true);
    setError(null);
    const key = JSON.stringify([environmentId, botName]);
    if (folder.current?.key !== key) {
      const created = await createProject({ environmentId, input: { name: botName } });
      if (created._tag === "Failure") return fail(squashAtomCommandFailure(created));
      folder.current = { key, ...created.value };
    }
    const { projectId, workspaceRoot } = folder.current;
    for (const file of botInstructionFiles(botName, role.trim())) {
      const written = await writeFile({ environmentId, input: { cwd: workspaceRoot, ...file } });
      if (written._tag === "Failure") return fail(squashAtomCommandFailure(written));
    }
    if (!onCreated({ id: randomUUID(), name: botName, avatar, environmentId, projectId })) {
      setError(gt`This browser's storage is full or blocked, so the bot could not be saved.`);
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>New bot</T>
            </DialogTitle>
            <DialogDescription>
              <T>Each bot gets its own folder and one ongoing chat.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-name`}>
                  <T>Name</T>
                </Label>
                <Input
                  id={`${id}-name`}
                  autoFocus
                  dir="auto"
                  value={name}
                  maxLength={80}
                  disabled={busy}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-role`}>
                  <T>Role</T>
                </Label>
                <Input
                  id={`${id}-role`}
                  dir="auto"
                  placeholder={gt`backend engineer`}
                  value={role}
                  maxLength={500}
                  disabled={busy}
                  onChange={(event) => setRole(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label id={`${id}-avatar`} render={<span />}>
                  <T>Avatar</T>
                </Label>
                <div
                  role="group"
                  aria-labelledby={`${id}-avatar`}
                  className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1"
                >
                  {BOT_SPRITES.map((sprite) => (
                    <button
                      key={sprite.name}
                      type="button"
                      aria-label={sprite.name}
                      aria-pressed={sprite.name === avatar}
                      disabled={busy}
                      onClick={() => setAvatar(sprite.name)}
                      className="flex h-11 cursor-pointer items-center justify-center rounded-md hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-ring"
                    >
                      <BotSprite
                        bot={{ id: sprite.name, avatar: sprite.name }}
                        className="size-7"
                      />
                    </button>
                  ))}
                </div>
              </div>
              {machines.length > 1 ? (
                <div className="flex flex-col gap-1.5">
                  <Label id={`${id}-machine`} render={<span />}>
                    <T>Runs on</T>
                  </Label>
                  <Select
                    value={environmentId}
                    disabled={busy}
                    items={machines.map((machine) => ({
                      value: machine.environmentId,
                      label: machine.label,
                    }))}
                    onValueChange={(value) => {
                      if (value !== null) setEnvironmentId(value);
                    }}
                  >
                    <SelectButton aria-labelledby={`${id}-machine`}>
                      <SelectValue />
                    </SelectButton>
                    <SelectPopup>
                      {machines.map((machine) => (
                        <SelectItem key={machine.environmentId} value={machine.environmentId}>
                          {machine.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              ) : null}
              {error === null ? null : (
                <p role="alert" className="text-destructive-foreground text-sm">
                  {error}
                </p>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy || name.trim() === ""}>
              {busy ? gt`Creating…` : gt`Create bot`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
