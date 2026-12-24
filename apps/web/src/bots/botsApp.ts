import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

/** The Bots app (github.com/ShardulB6/bots-app), which runs the bots and keeps their chats. */
export const BOTS_APP_URL = "http://127.0.0.1:4321";
const RECONNECT_MS = 3000;

const Bots = Schema.Struct({
  bots: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      avatar: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
});
const LiveUpdate = Schema.Struct({
  workspaceChanged: Schema.optionalKey(Schema.Boolean),
  activity: Schema.optionalKey(
    Schema.Struct({
      running: Schema.Array(Schema.String),
      approvals: Schema.Array(Schema.Struct({ botId: Schema.String })),
    }),
  ),
});
const decodeBots = Schema.decodeUnknownSync(Bots);
const decodeUpdate = Schema.decodeUnknownSync(LiveUpdate);

interface BotsApp {
  readonly status: "connecting" | "offline" | "ready";
  readonly bots: (typeof Bots.Type)["bots"];
  /** Bots replying now. */
  readonly running: ReadonlyArray<string>;
  /** Bots waiting for the user to allow something. */
  readonly waiting: ReadonlyArray<string>;
}

let state: BotsApp = { status: "connecting", bots: [], running: [], waiting: [] };
const listeners = new Set<() => void>();
let disconnect: (() => void) | null = null;

function update(patch: Partial<BotsApp>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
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
    update({ status: "offline", running: [], waiting: [] });
    retry = setTimeout(() => {
      disconnect = connect();
    }, RECONNECT_MS);
  };
  const load = async () => {
    const id = ++latestLoad;
    try {
      const response = await fetch(`${BOTS_APP_URL}/api/bots`);
      const { bots } = decodeBots(await response.json());
      if (!closed && id === latestLoad) update({ status: "ready", bots });
    } catch {
      if (id === latestLoad) fail();
    }
  };
  source.onopen = () => void load();
  source.onerror = fail;
  source.onmessage = (event) => {
    const { workspaceChanged, activity } = decodeUpdate(JSON.parse(event.data));
    if (workspaceChanged) void load();
    if (activity) {
      update({
        running: activity.running,
        waiting: activity.approvals.map((approval) => approval.botId),
      });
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
