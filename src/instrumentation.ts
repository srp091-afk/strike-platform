export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startTelegramBroadcastTicker } = await import("@/lib/leads/telegram-broadcast-worker");
    startTelegramBroadcastTicker();
  }
}
