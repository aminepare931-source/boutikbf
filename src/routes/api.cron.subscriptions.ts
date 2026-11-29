import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/cron/subscriptions")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { handleCronRequest } = await import("@/lib/subscriptions/http.server");
        return handleCronRequest(request);
      },
    },
  },
});
