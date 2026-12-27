# Fuse

Pay a Stellar address from several balances in one atomic transaction. The recipient specifies an exact amount. The sender reviews estimated and maximum spending for each asset before signing in their wallet.

**Planning stage.** No application or live payment service yet. See [the architecture and release checklist](PLAN.md).

The consumer app and third-party clients will use the same API. Fuse never takes custody of funds or asks for private keys.
