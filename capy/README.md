# Capy

Folders, Needs you, Captain chat with its live stream, usage and balance. The paths are those of [docs.capy.ai](https://docs.capy.ai/api-reference/overview).

- **The key** is kept in Pi's vault and goes to Capy's address alone; a new address asks for it again. Without one the app shows demo data, marked so, through the same code.
- **Streams** pass through `GET /x/yash.capy/stream/…`, for the Pi's owner.
- **Only the paths in `contract.ts` pass.** What the service plugins share (the vault, the relay, the chat) is in `shared/service/`.
