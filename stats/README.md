# Stats

Records every provider response of every session (tokens, cache, cost, response time, time to first token, tool time) and shows it live: a speed chip in a session's composer (Pi shows context and cost beside it), a breakdown drawer with a table per turn, and the full-page Stats app with charts across sessions.

- **Counted once.** A row is written by the hook that ran for the response, so history a fork inherits is never counted again.
- **Time to first token is approximate.** The worker sees streamed text as Durable commits it, a step after it arrives.
- **Tokens a second** is output tokens over the whole response time, the wait for the first token included.
- **Who sees it.** A session's figures: whoever may read the session. The Stats app: the owner.
