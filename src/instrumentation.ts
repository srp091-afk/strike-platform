export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const [
      { startTelegramBroadcastTicker },
      { startTelegramSequenceTicker },
      { startEmailBroadcastTicker },
    ] = await Promise.all([
      import("@/lib/leads/telegram-broadcast-worker"),
      import("@/lib/leads/telegram-sequence-worker"),
      import("@/lib/leads/email-broadcast-worker"),
    ]);
    startTelegramBroadcastTicker();
    startTelegramSequenceTicker();
    startEmailBroadcastTicker();
  }
}
