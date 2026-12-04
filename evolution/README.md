# Evolution history

`history.jsonl` gets one line for every signal-window decision made by `npm run evolve`, `npm run propose` or `npm run rollback`. Each line records:

- who proposed the change (`auto`, `cordis`, `manual` or `rollback`);
- whether the gate accepted it, and why;
- the dev-split scores for the old and new window;
- SHA-256 hashes of the fixtures and the code at that moment.

Use `npm run history` to read it.
