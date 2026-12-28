export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const [{ startTelegramBroadcastTicker }, { startTelegramSequenceTicker }] = await Promise.all([
      import("@/lib/leads/telegram-broadcast-worker"),
      import("@/lib/leads/telegram-sequence-worker"),
    ]);
    startTelegramBroadcastTicker();
    startTelegramSequenceTicker();
  }
}
