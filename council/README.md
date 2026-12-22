# Council

Optional multi-model council plugin (`yash.council`, `"default": "off"`): independent read-only advisors answer a question, challenge each other up to two rounds while they differ, and the Chair synthesizes a final verdict.

- Toggle on/off live in **Settings → Plugins** with zero restart.
- Enforces read-only (`tools: ["read"]`) or chat-only (`tools: []`) on advisors so council runs never mutate files.
