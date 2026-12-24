import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { T, useGT, useMessages } from "gt-react";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { useRef, useState } from "react";

import { ApprovalText } from "~/components/chat/ApprovalText";
import { ComposerPrimaryActions } from "~/components/chat/ComposerPrimaryActions";
import { ComposerSurface } from "~/components/chat/ComposerSurface";
import { ReadOnlyThreadTimeline } from "~/components/chat/ReadOnlyThreadTimeline";
import type { TurnItemSource } from "~/components/chat/timelineRowContext";
import { Button } from "~/components/ui/button";
import { markdownProseDirection } from "~/textDirection";
import { BotSprite } from "./BotSprite";
import { createBotThreadProjector, createUnknownTimeHider } from "./botThread";
import {
  answerApproval,
  type Bot,
  type BotApproval,
  type BotTurn,
  sendToBot,
  stopBot,
  useBotsApp,
  useBotTurns,
} from "./botsApp";

/** Unsent messages, so switching bots does not lose one. */
const drafts = new Map<string, string>();

const NO_ATTACHMENT_URLS: ReadonlyMap<string, string> = new Map();
const noAttachmentUrls = () => NO_ATTACHMENT_URLS;
const ignore = () => {};
const renderNothing = () => null;
// Rows already hold all the Bots app keeps, so an expanded row never asks for more.
const NO_DETAIL = Atom.make(AsyncResult.failure<never, Error>(Cause.fail(new Error("No detail"))));
const turnItemSource: TurnItemSource = { detail: () => NO_DETAIL };

/** One bot's chat in T3 Code's own chat view. Key it by the bot's id. */
export function BotChat({ bot }: { bot: Bot }) {
  const m = useMessages();
  const turns = useBotTurns(bot.id);
  const { approvals } = useBotsApp();
  const [project] = useState(createBotThreadProjector);
  const [hideUnknownTimes] = useState(createUnknownTimeHider);
  const pending = approvals.filter(({ botId }) => botId === bot.id);
  if (turns === null) return null;
  const composer = (scrollToEnd: () => void) => (
    <div className="chat-composer-lane shrink-0 pt-1.5 pb-4 sm:pt-2 sm:pb-5">
      <div className="mx-auto w-full max-w-(--chat-content-max-width)">
        {pending.length === 0 ? null : (
          <div className="mb-2 flex max-h-[50dvh] flex-col gap-2 overflow-auto">
            {pending.map((approval) => (
              <ApprovalCard key={approval.id} approval={approval} />
            ))}
          </div>
        )}
        <BotComposer bot={bot} turns={turns} onSent={scrollToEnd} />
      </div>
    </div>
  );

  return (
    // `data-chat-canvas` gives the timeline the side gutters it has in a thread's own chat.
    <div
      data-chat-canvas
      className="flex min-h-0 flex-1 flex-col [--chat-lane-inset-end:0px] [--chat-lane-inset-start:0px] [--chat-timeline-gutter:0px]"
    >
      {turns.length === 0 ? (
        <>
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-auto scrollbar-gutter-both p-6 text-center">
            <BotSprite bot={{ id: bot.id, avatar: bot.avatar ?? undefined }} className="size-16" />
            <h2 className="max-w-lg text-xl font-medium wrap-anywhere" dir="auto">
              {bot.name}
            </h2>
            {bot.role ? (
              <p
                className="line-clamp-3 max-w-lg text-sm text-muted-foreground wrap-anywhere"
                dir="auto"
              >
                {bot.role}
              </p>
            ) : null}
          </div>
          {composer(ignore)}
        </>
      ) : (
        <ReadOnlyThreadTimeline
          // No ":" so the timeline finds no environment thread behind the key.
          threadKey={`bot-${encodeURIComponent(bot.id)}`}
          projection={project(bot, turns, m)}
          prepareEntries={hideUnknownTimes}
          historyControls={undefined}
          turnItemSource={turnItemSource}
          attachmentUrls={noAttachmentUrls}
          onImageExpand={ignore}
          onFileOpen={ignore}
          renderHtmlRender={renderNothing}
        >
          {({ scrollToEnd }) => composer(scrollToEnd)}
        </ReadOnlyThreadTimeline>
      )}
    </div>
  );
}

function BotComposer({
  bot,
  turns,
  onSent,
}: {
  bot: Bot;
  turns: ReadonlyArray<BotTurn>;
  onSent: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const formRef = useRef<HTMLFormElement>(null);
  const { bots, providers } = useBotsApp();
  const [draft, setDraft] = useState(() => drafts.get(bot.id) ?? "");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = turns.at(-1)?.status === "running";
  // A group answers with its first member's provider.
  const speaker = bots.find(({ id }) => id === bot.members?.[0]) ?? bot;
  const provider = providers.find(({ id }) => id === speaker.provider)?.name;

  const write = (text: string) => {
    if (text) drafts.set(bot.id, text);
    else drafts.delete(bot.id);
    setDraft(text);
  };
  const attempt = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      return true;
    } catch (cause) {
      setError(thrownErrorMessage(cause, m) ?? gt`The Bots app did not answer. Try again.`);
      return false;
    }
  };
  const send = async () => {
    const prompt = draft.trim();
    if (sending || running || prompt === "") return;
    setSending(true);
    if (await attempt(() => sendToBot(bot.id, prompt))) {
      write("");
      onSent();
    }
    setSending(false);
  };

  return (
    <>
      {error === null ? null : (
        <p role="alert" className="px-3.5 pb-2 text-sm text-destructive-foreground">
          {error}
        </p>
      )}
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <form
            ref={formRef}
            className="relative z-10 flex flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <textarea
              // The composer is what the user opened the chat for.
              autoFocus
              rows={2}
              dir={markdownProseDirection(draft)}
              className="field-sizing-content max-h-64 min-h-[calc(2lh+1rem)] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-base text-foreground outline-none wrap-anywhere placeholder:text-muted-foreground/70 sm:pt-4 sm:text-sm"
              aria-label={gt`Message ${{ name: bot.name }}`}
              placeholder={gt`Message ${{ name: bot.name }}`}
              value={draft}
              // A sent message clears the box, so what is typed meanwhile would be lost.
              readOnly={sending}
              onChange={(event) => write(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key !== "Enter" || event.shiftKey) return;
                event.preventDefault();
                formRef.current?.requestSubmit();
              }}
            />
            <div className="flex min-w-0 items-center justify-between gap-2 px-2 pb-2">
              <span className="min-w-0 truncate ps-2 text-xs text-muted-foreground" dir="auto">
                {[provider, speaker.model].filter(Boolean).join(" · ")}
              </span>
              <div className="flex shrink-0 items-center gap-2">
                <ComposerPrimaryActions
                  compact={false}
                  canOperateThread
                  pendingAction={null}
                  isRunning={running}
                  canInterrupt={running}
                  canSteer={false}
                  runId={running ? String(turns.at(-1)?.id) : null}
                  isSendBusy={sending}
                  sendDisabledReason={running ? gt`${{ name: bot.name }} is still replying` : null}
                  isEnvironmentUnavailable={false}
                  isPreparingWorktree={false}
                  // Nothing can be sent during a reply, so Stop stays in reach of a typed draft.
                  hasSendableContent={!running && draft.trim() !== ""}
                  onPreviousPendingQuestion={ignore}
                  onInterrupt={() => void attempt(() => stopBot(bot.id))}
                />
              </div>
            </div>
          </form>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </>
  );
}

function ApprovalCard({ approval }: { approval: BotApproval }) {
  const gt = useGT();
  const m = useMessages();
  const [answering, setAnswering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { wording } = approval;
  const heading =
    wording?.heading ?? gt`${{ name: approval.bot }} wants to use ${{ tool: approval.title }}`;
  const answer = async (allow: boolean, forChat = false) => {
    setAnswering(true);
    setError(null);
    try {
      // The card leaves once the Bots app says the request is answered.
      await answerApproval(approval.id, { allow, forChat });
    } catch (cause) {
      setError(thrownErrorMessage(cause, m) ?? gt`The Bots app did not answer. Try again.`);
      setAnswering(false);
    }
  };

  return (
    <section
      aria-label={gt`Permission request`}
      className="rounded-lg border border-border bg-background p-3 text-xs"
    >
      <p className="font-medium wrap-anywhere">{heading}</p>
      <p className="mb-2 text-muted-foreground wrap-anywhere">{approval.cwd}</p>
      <ApprovalText
        label={heading}
        text={
          wording
            ? String(approval.input)
            : // An email is easier to check with its real line breaks.
              (JSON.stringify(approval.input, null, 2) ?? "").replace(/(?<!\\)\\n/g, "\n")
        }
      />
      <p className="mt-2 text-muted-foreground">
        {approval.canAllowForChat ? (
          <>
            <T>
              Access applies only to this chat and resets if you change the server, provider,
              working folder or group lead. Disable the server in the Bots app’s Market to revoke
              it.
            </T>{" "}
          </>
        ) : null}
        {approval.waits ? (
          <T>This is a scheduled run. Nothing happens until you answer.</T>
        ) : (
          <T>Unanswered requests are denied after five minutes.</T>
        )}
      </p>
      {error === null ? null : (
        <p role="alert" className="mt-2 text-destructive">
          {error}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          size="sm-multiline"
          variant="outline"
          disabled={answering}
          onClick={() => void answer(false)}
        >
          <T>Deny</T>
        </Button>
        <Button size="sm-multiline" disabled={answering} onClick={() => void answer(true)}>
          {wording?.confirm ?? gt`Allow once`}
        </Button>
        {approval.canAllowForChat ? (
          <Button
            size="sm-multiline"
            variant="outline"
            disabled={answering}
            onClick={() => void answer(true, true)}
          >
            <T>Allow for this chat</T>
          </Button>
        ) : null}
      </div>
    </section>
  );
}
