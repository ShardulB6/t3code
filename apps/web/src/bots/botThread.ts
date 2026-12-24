import {
  GuestMessageId,
  MessageId,
  NodeId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";
import type { TimelineEntry } from "~/session-logic";
import type { Bot, BotPart, BotTurn } from "./botsApp";

/** Stands for "not known": the Bots app kept no times at first, and a projection needs one. */
const UNKNOWN_TIME = DateTime.makeUnsafe(0);
const UNKNOWN_TIME_ISO = DateTime.formatIso(UNKNOWN_TIME);
const PROVIDER = ProviderInstanceId.make("bots-app");

const RUN_STATUS = {
  running: "running",
  done: "completed",
  stopped: "interrupted",
  error: "failed",
} as const satisfies Record<BotTurn["status"], OrchestrationV2Run["status"]>;

const time = (ms: number | undefined) =>
  ms === undefined ? UNKNOWN_TIME : DateTime.makeUnsafe(ms);
/** False for turns from before times were kept, and for replies the Bots app's exit cut off. */
const hasKnownEnd = (turn: BotTurn) => turn.status === "running" || turn.finishedAt !== undefined;
const runId = (turn: BotTurn) => RunId.make(`bot-run-${turn.id}`);

function row(
  threadId: ThreadId,
  turn: BotTurn,
  index: number,
  status: OrchestrationV2TurnItem["status"],
  item: (base: {
    readonly id: TurnItemId;
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly nodeId: null;
    readonly providerThreadId: null;
    readonly providerTurnId: null;
    readonly nativeItemRef: null;
    readonly parentItemId: null;
    readonly ordinal: number;
    readonly status: OrchestrationV2TurnItem["status"];
    readonly title: null;
    readonly startedAt: DateTime.Utc;
    readonly completedAt: DateTime.Utc | null;
    readonly updatedAt: DateTime.Utc;
  }) => OrchestrationV2TurnItem,
): OrchestrationV2ProjectedTurnItem {
  const id = TurnItemId.make(`bot-item-${turn.id}-${index}`);
  // The prompt, row 0, is always from the turn's start.
  const startedAt = time(index === 0 || hasKnownEnd(turn) ? turn.startedAt : undefined);
  const completedAt =
    turn.status === "running" ? null : index === 0 ? startedAt : time(turn.finishedAt);
  return {
    position: index,
    visibility: "local",
    sourceThreadId: threadId,
    sourceItemId: id,
    item: item({
      id,
      threadId,
      runId: runId(turn),
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: index,
      status,
      title: null,
      startedAt,
      completedAt,
      updatedAt: completedAt ?? startedAt,
    }),
  };
}

const promptRow = (threadId: ThreadId, turn: BotTurn) =>
  row(threadId, turn, 0, "completed", (base) => ({
    ...base,
    type: "user_message",
    createdBy: "user",
    creationSource: "web",
    messageId: MessageId.make(base.id),
    inputIntent: "turn_start",
    text: turn.prompt,
    attachments: [],
    // The timeline names a message's sender above it when the sender is not the user.
    ...(turn.sender === undefined
      ? {}
      : {
          context: {
            version: 1,
            guest: {
              guestMessageId: GuestMessageId.make(base.id),
              name: turn.sender,
              text: turn.prompt,
            },
            records: [],
          },
        }),
  }));

/** The shell command of the tools that run one: Claude Code's, then Codex's. */
function shellCommand({ name, input }: Extract<BotPart, { type: "tool" }>): string | null {
  if (name === "Shell" && typeof input === "string") return input;
  if (name !== "Bash" || typeof input !== "object" || input === null) return null;
  return "command" in input && typeof input.command === "string" ? input.command : null;
}

function partRow(
  threadId: ThreadId,
  turn: BotTurn,
  index: number,
  part: BotPart,
  live: boolean,
  resolve: MessageResolver,
) {
  return row(threadId, turn, index, live ? "running" : "completed", (base) => {
    if (part.type === "text") {
      return {
        ...base,
        type: "assistant_message",
        messageId: MessageId.make(base.id),
        text: part.text,
        streaming: live,
      };
    }
    if (part.type === "notice") {
      return {
        ...base,
        type: "system_notice",
        level: "info",
        message:
          part.notice === "summarized"
            ? resolve(msg("Earlier messages were summarized for the bot"))
            : resolve(msg("Started a fresh session from recent messages")),
      };
    }
    const command = shellCommand(part);
    return command === null
      ? { ...base, type: "dynamic_tool", toolName: part.name, input: part.input }
      : { ...base, type: "command_execution", input: command };
  });
}

/**
 * Builds the thread T3 Code's own timeline draws from a bot's chat. Keep one per view: it reuses
 * rows that did not change, so a streaming reply redraws only itself.
 */
export function createBotThreadProjector() {
  const finished = new WeakMap<BotTurn, ReadonlyArray<OrchestrationV2ProjectedTurnItem>>();
  const parts = new WeakMap<BotPart, OrchestrationV2ProjectedTurnItem>();
  let prompt: { readonly turn: BotTurn; readonly row: OrchestrationV2ProjectedTurnItem } | null =
    null;
  let resolvedWith: MessageResolver | null = null;
  let previous: {
    readonly bot: Bot;
    readonly turns: ReadonlyArray<BotTurn>;
    readonly projection: OrchestrationV2ThreadProjection;
  } | null = null;

  const rows = (threadId: ThreadId, turn: BotTurn, resolve: MessageResolver) => {
    const cached = finished.get(turn);
    if (cached && resolvedWith === resolve) return cached;
    const running = turn.status === "running";
    // Each delta makes a new turn object; its prompt stays the same.
    if (!running || prompt?.turn.id !== turn.id || prompt.turn.startedAt !== turn.startedAt) {
      prompt = { turn, row: promptRow(threadId, turn) };
    }
    const result = [prompt.row];
    for (const [index, part] of turn.parts.entries()) {
      const live = running && index === turn.parts.length - 1;
      const reusable = running && !live && resolvedWith === resolve ? parts.get(part) : undefined;
      const next = reusable ?? partRow(threadId, turn, index + 1, part, live, resolve);
      if (running && !live) parts.set(part, next);
      result.push(next);
    }
    const end = turn.parts.length + 1;
    if (turn.status === "stopped") {
      result.push(
        row(threadId, turn, end, "completed", (base) => ({
          ...base,
          type: "run_interrupt_result",
          message: "",
        })),
      );
    } else if (turn.status === "error") {
      result.push(
        row(threadId, turn, end, "failed", (base) => ({
          ...base,
          type: "error",
          failure: {
            class: "unknown",
            message: turn.error ?? resolve(msg("The bot stopped with an error.")),
            code: null,
            retryable: null,
          },
        })),
      );
    }
    if (!running) finished.set(turn, result);
    return result;
  };

  return (
    bot: Bot,
    turns: ReadonlyArray<BotTurn>,
    resolve: MessageResolver,
  ): OrchestrationV2ThreadProjection => {
    if (previous?.bot === bot && previous.turns === turns && resolvedWith === resolve) {
      return previous.projection;
    }
    const threadId = ThreadId.make(`bot-${bot.id}`);
    const items = turns.flatMap((turn) => rows(threadId, turn, resolve));
    resolvedWith = resolve;
    const modelSelection = { instanceId: PROVIDER, model: bot.model || "default" };
    const createdAt = time(turns[0]?.startedAt);
    const updatedAt = time(turns.at(-1)?.finishedAt ?? turns.at(-1)?.startedAt);
    const projection: OrchestrationV2ThreadProjection = {
      thread: {
        id: threadId,
        projectId: ProjectId.make("bots-app"),
        title: bot.name,
        createdBy: "user",
        creationSource: "web",
        providerInstanceId: PROVIDER,
        modelSelection,
        runtimeMode: "approval-required",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        activeProviderThreadId: null,
        lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
        forkedFrom: null,
        createdAt,
        updatedAt,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        lastVisitedAt: null,
        deletedAt: null,
      },
      runs: turns.map((turn, index) => ({
        id: runId(turn),
        threadId,
        ordinal: index + 1,
        providerInstanceId: PROVIDER,
        modelSelection,
        providerThreadId: null,
        userMessageId: MessageId.make(`bot-item-${turn.id}-0`),
        rootNodeId: NodeId.make(`bot-node-${turn.id}`),
        activeAttemptId: null,
        status: RUN_STATUS[turn.status],
        requestedAt: time(turn.startedAt),
        // Without a start the timeline leaves out how long the reply took.
        startedAt: turn.startedAt === undefined || !hasKnownEnd(turn) ? null : time(turn.startedAt),
        completedAt: turn.status === "running" ? null : time(turn.finishedAt ?? turn.startedAt),
        checkpointId: null,
        contextHandoffId: null,
      })),
      attempts: [],
      nodes: [],
      subagents: [],
      providerSessions: [],
      providerThreads: [],
      providerTurns: [],
      runtimeRequests: [],
      messages: [],
      plans: [],
      turnItems: items.map(({ item }) => item),
      checkpointScopes: [],
      checkpoints: [],
      contextHandoffs: [],
      contextTransfers: [],
      visibleTurnItems: items,
      updatedAt,
    };
    previous = { bot, turns, projection };
    return projection;
  };
}

/** Leaves the time blank where it is not known, instead of showing 1970. */
export function createUnknownTimeHider() {
  const hidden = new WeakMap<TimelineEntry, TimelineEntry>();
  let previous: {
    readonly input: ReadonlyArray<TimelineEntry>;
    readonly output: ReadonlyArray<TimelineEntry>;
  } | null = null;
  const hide = (entry: TimelineEntry): TimelineEntry => {
    if (entry.createdAt !== UNKNOWN_TIME_ISO) return entry;
    const cached = hidden.get(entry);
    if (cached) return cached;
    const next: TimelineEntry =
      entry.kind === "message"
        ? {
            ...entry,
            createdAt: "",
            message: { ...entry.message, createdAt: "", updatedAt: "" },
          }
        : entry.kind === "work"
          ? { ...entry, createdAt: "", entry: { ...entry.entry, createdAt: "" } }
          : { ...entry, createdAt: "" };
    hidden.set(entry, next);
    return next;
  };
  return (entries: ReadonlyArray<TimelineEntry>): ReadonlyArray<TimelineEntry> => {
    if (previous?.input !== entries) previous = { input: entries, output: entries.map(hide) };
    return previous.output;
  };
}
