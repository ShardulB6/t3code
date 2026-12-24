import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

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
import { BotSprite } from "./BotSprite";
import { type Bot, createBot, useBotsApp } from "./botsApp";
import { BOT_SPRITES } from "./sprites";

export function NewBotDialog({
  onCreated,
  onClose,
}: {
  onCreated: (bot: Bot) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const { providers } = useBotsApp();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [avatar, setAvatar] = useState<string>(BOT_SPRITES[0]?.name ?? "");
  const [provider, setProvider] = useState(providers[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    const botName = name.trim();
    if (busy || botName === "") return;
    setBusy(true);
    setError(null);
    try {
      onCreated(await createBot({ name: botName, role: role.trim(), avatar, provider }));
    } catch (cause) {
      setError(thrownErrorMessage(cause, m) ?? gt`The Bots app did not answer. Try again.`);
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
              {providers.length > 1 ? (
                <div className="flex flex-col gap-1.5">
                  <Label id={`${id}-provider`} render={<span />}>
                    <T>Runs on</T>
                  </Label>
                  <Select
                    value={provider}
                    disabled={busy}
                    items={providers.map((item) => ({ value: item.id, label: item.name }))}
                    onValueChange={(value) => {
                      if (value !== null) setProvider(value);
                    }}
                  >
                    <SelectButton aria-labelledby={`${id}-provider`}>
                      <SelectValue />
                    </SelectButton>
                    <SelectPopup>
                      {providers.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.name}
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
