import { createFileRoute } from "@tanstack/react-router";

import { BotsPage } from "../bots/BotsPage";

export const Route = createFileRoute("/_chat/bots")({
  validateSearch: (raw: Record<string, unknown>): { bot?: string } =>
    typeof raw.bot === "string" ? { bot: raw.bot } : {},
  component: BotsPage,
});
