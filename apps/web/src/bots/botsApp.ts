import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

/** The Bots app (github.com/ShardulB6/bots-app), which runs the bots and keeps their chats. */
export const BOTS_APP_URL = "http://127.0.0.1:4321";
const RECONNECT_MS = 3000;

const Bot = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  role: Schema.optionalKey(Schema.String),
  avatar: Schema.optionalKey(Schema.NullOr(Schema.String)),
  provider: Schema.String,
  model: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** A group chat's bots. The first one leads. */
  members: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
});
export type Bot = typeof Bot.Type;

const Workspace = Schema.Struct({
  bots: Schema.Array(Bot),
  providers: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
});

const Part = Schema.Union([
  Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("tool"),
    name: Schema.String,
    input: Schema.optionalKey(Schema.Unknown),
  }),
  Schema.Struct({
    type: Schema.Literal("notice"),
    notice: Schema.Literals(["summarized", "recap"]),
  }),
]);
export type BotPart = typeof Part.Type;

const Turn = Schema.Struct({
  id: Schema.Int,
  prompt: Schema.String,
  /** Who sent the prompt, when it was another bot or the schedule. */
  sender: Schema.optionalKey(Schema.String),
  parts: Schema.Array(Part),
  status: Schema.Literals(["running", "done", "stopped", "error"]),
  error: Schema.optionalKey(Schema.String),
  /** Epoch milliseconds. Missing on turns from before the Bots app kept times. */
  startedAt: Schema.optionalKey(Schema.Number),
  finishedAt: Schema.optionalKey(Schema.Number),
});
export type BotTurn = typeof Turn.Type;

const Approval = Schema.Struct({
  id: Schema.String,
  botId: Schema.String,
  bot: Schema.String,
  cwd: Schema.String,
  title: Schema.String,
  input: Schema.optionalKey(Schema.Unknown),
  canAllowForChat: Schema.optionalKey(Schema.Boolean),
  /** From a scheduled run, which waits until it is answered. */
  waits: Schema.optionalKey(Schema.Boolean),
  wording: Schema.optionalKey(Schema.Struct({ heading: Schema.String, confirm: Schema.String })),
});
export type BotApproval = typeof Approval.Type;

const activityFields = {
  running: Schema.Array(Schema.String),
  approvals: Schema.Array(Approval),
};
const Snapshot = Schema.Struct({
  ...activityFields,
  version: Schema.Int,
  history: Schema.Array(Turn),
});
const ChatEvent = Schema.Struct({
  history: Schema.optionalKey(Schema.Array(Turn)),
  turn: Schema.optionalKey(Turn),
  delta: Schema.optionalKey(Schema.Struct({ id: Schema.Int, parts: Schema.Array(Part) })),
});
const LiveUpdate = Schema.Struct({
  version: Schema.Int,
  workspaceChanged: Schema.optionalKey(Schema.Boolean),
  activity: Schema.optionalKey(Schema.Struct(activityFields)),
  botId: Schema.optionalKey(Schema.String),
  event: Schema.optionalKey(ChatEvent),
});
type LiveUpdate = typeof LiveUpdate.Type;

const decodeWorkspace = Schema.decodeUnknownSync(Workspace);
const decodeSnapshot = Schema.decodeUnknownSync(Snapshot);
const decodeUpdate = Schema.decodeUnknownSync(LiveUpdate);
const decodeBot = Schema.decodeUnknownSync(Bot);
const decodeFailure = Schema.decodeUnknownOption(Schema.Struct({ error: Schema.String }));

interface BotsApp {
  readonly status: "connecting" | "offline" | "ready";
  readonly bots: (typeof Workspace.Type)["bots"];
  readonly providers: (typeof Workspace.Type)["providers"];
  /** Bots replying now. */
  readonly running: ReadonlyArray<string>;
  /** What bots are waiting for the user to allow. */
  readonly approvals: ReadonlyArray<BotApproval>;
}

/** One bot's current chat, held while it is on screen. */
interface Chat {
  /** Null until the first snapshot lands. */
  turns: ReadonlyArray<BotTurn> | null;
  version: number;
  /** Updates that arrived while a snapshot was on its way. */
  queue: LiveUpdate[] | null;
  viewers: number;
}

let state: BotsApp = {
  status: "connecting",
  bots: [],
  providers: [],
  running: [],
  approvals: [],
};
const listeners = new Set<() => void>();
const chats = new Map<string, Chat>();
let disconnect: (() => void) | null = null;

function notify() {
  for (const listener of listeners) listener();
}

function update(patch: Partial<BotsApp>) {
  state = { ...state, ...patch };
  notify();
}

/** Posts when given a body. A refusal throws the Bots app's own explanation. */
async function request(path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(
    `${BOTS_APP_URL}/api/${path}`,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const text = await response.text();
  const json: unknown =
    text && response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null;
  if (response.ok) return json;
  const failure = decodeFailure(json);
  throw new Error(failure._tag === "Some" ? failure.value.error : `HTTP ${response.status}`);
}

const chatPath = (botId: string, action: string) => `bots/${encodeURIComponent(botId)}/${action}`;

export const sendToBot = (botId: string, prompt: string) =>
  request(chatPath(botId, "messages"), { prompt });
export const stopBot = (botId: string) => request(chatPath(botId, "stop"), {});
/** Archives the chat in the Bots app and starts an empty one. */
export const startNewChat = (botId: string) => request(chatPath(botId, "new"), {});
export const answerApproval = (id: string, answer: { allow: boolean; forChat?: boolean }) =>
  request(`approvals/${encodeURIComponent(id)}`, answer);
export async function createBot(input: {
  name: string;
  role: string;
  avatar: string;
  provider: string;
}): Promise<Bot> {
  const bot = decodeBot(await request("bots", input));
  // Listed right away, so its chat can open before the Bots app's own update arrives.
  if (!state.bots.some(({ id }) => id === bot.id)) update({ bots: [...state.bots, bot] });
  return bot;
}

/** Consecutive text is one part, however it was split on the way here. */
function appendParts(parts: ReadonlyArray<BotPart>, added: ReadonlyArray<BotPart>): BotPart[] {
  const next = [...parts];
  for (const part of added) {
    const last = next.at(-1);
    if (last?.type === "text" && part.type === "text") {
      next[next.length - 1] = { type: "text", text: last.text + part.text };
    } else {
      next.push(part);
    }
  }
  return next;
}

export function applyChatEvent(
  turns: ReadonlyArray<BotTurn>,
  { history, turn, delta }: typeof ChatEvent.Type,
): ReadonlyArray<BotTurn> {
  if (history) return history;
  const last = turns.at(-1);
  if (turn) return last?.id === turn.id ? [...turns.slice(0, -1), turn] : [...turns, turn];
  if (!delta || last?.id !== delta.id) return turns;
  return [...turns.slice(0, -1), { ...last, parts: appendParts(last.parts, delta.parts) }];
}

function applyToChat(chat: Chat, { version, event }: LiveUpdate) {
  if (chat.turns === null || event === undefined || version <= chat.version) return;
  chat.turns = applyChatEvent(chat.turns, event);
  chat.version = version;
}

async function loadChat(botId: string, chat: Chat) {
  const queue: LiveUpdate[] = [];
  chat.queue = queue;
  try {
    const snapshot = decodeSnapshot(await request(`snapshot?bot=${encodeURIComponent(botId)}`));
    if (chat.queue !== queue) return;
    chat.turns = snapshot.history;
    chat.version = snapshot.version;
    for (const missed of queue) applyToChat(chat, missed);
    chat.queue = null;
    notify();
  } catch {
    // A lost connection loads every open chat again once it is back.
    if (chat.queue === queue) chat.queue = null;
  }
}

function connect() {
  const source = new EventSource(`${BOTS_APP_URL}/api/live`);
  let latestLoad = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const close = () => {
    closed = true;
    clearTimeout(retry);
    source.close();
  };
  const fail = () => {
    if (closed) return;
    close();
    update({ status: "offline", running: [], approvals: [] });
    retry = setTimeout(() => {
      disconnect = connect();
    }, RECONNECT_MS);
  };
  const load = async () => {
    const id = ++latestLoad;
    try {
      const { bots, providers } = decodeWorkspace(await request("bots"));
      if (!closed && id === latestLoad) update({ status: "ready", bots, providers });
    } catch {
      if (id === latestLoad) fail();
    }
  };
  source.onopen = () => {
    void load();
    for (const [botId, chat] of chats) void loadChat(botId, chat);
  };
  source.onerror = fail;
  source.onmessage = (message) => {
    const live = decodeUpdate(JSON.parse(message.data));
    if (live.workspaceChanged) void load();
    if (live.activity) update(live.activity);
    const chat = live.botId === undefined ? undefined : chats.get(live.botId);
    if (!chat) return;
    if (chat.queue) {
      chat.queue.push(live);
    } else {
      applyToChat(chat, live);
      notify();
    }
  };
  return close;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  disconnect ??= connect();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    disconnect?.();
    disconnect = null;
  };
}

/** The Bots app's live state. Every caller shares one connection. */
export const useBotsApp = () => useSyncExternalStore(subscribe, () => state);

/** The bot's current chat, or null while it loads. */
export function useBotTurns(botId: string): ReadonlyArray<BotTurn> | null {
  const subscribeToChat = (listener: () => void) => {
    const unsubscribe = subscribe(listener);
    let chat = chats.get(botId);
    if (!chat) {
      chat = { turns: null, version: 0, queue: null, viewers: 0 };
      chats.set(botId, chat);
      void loadChat(botId, chat);
    }
    chat.viewers += 1;
    return () => {
      chat.viewers -= 1;
      if (chat.viewers === 0) chats.delete(botId);
      unsubscribe();
    };
  };
  return useSyncExternalStore(subscribeToChat, () => chats.get(botId)?.turns ?? null);
}
