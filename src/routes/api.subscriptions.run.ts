import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/subscriptions/run")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleAdminRunRequest } = await import("@/lib/subscriptions/http.server");
        return handleAdminRunRequest(request);
      },
    },
  },
});
