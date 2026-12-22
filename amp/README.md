# Amp

Threads, a thread's messages kept live, and a follow-up. The paths are those of [ampcode.com/api/v2](https://ampcode.com/api/v2/openapi.json). Amp's personal tokens can't stream one thread, so Pi's server asks for its messages every two seconds (with the ETag, so an unchanged thread costs no body) and streams the changes.

- **The key** is kept in Pi's vault and goes to Amp's address alone; a new address asks for it again. Without one the app shows demo data, marked so, through the same code.
- **Streams** pass through `GET /x/yash.amp/stream/…`, for the Pi's owner.
- **Only the paths in `contract.ts` pass.** What the service plugins share (the vault, the relay, the chat) is in `shared/service/`.
