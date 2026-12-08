## 2026-12-04: try_request --can-get lets the model name things to get that aren't in the hardware bin (no result changed)

`pbe.try_request` has a new `--can-get` flag. With it, the system prompt says the person will "use the hardware listed below or things you tell them to get", and submit_design gains a `to_get` list: each entry gives the item, what it does in the design, the size the design relies on, where to find it, and the params that take their values from it. A submission is sent back if an entry names a param that doesn't exist or reuses a hardware id. Nothing checks the items themselves (they aren't in `catalog/`), and the report says so under its list of things to get.

Why: a request whose safe answer needs something the bin doesn't have (a menorah with live candles needs metal or ceramic holders) could otherwise only log it with report_limitation and design around it.

The eval's own runs are unchanged. `to_get` is dropped from the tool schema and the prompt unless a task's format turns `can_get` on, and only `tasks.from_request(..., can_get=True)` does. `tests/test_prompt_rule.py`'s hashes of every task's opening messages and tools still match, and a submission with nothing to get saves exactly as before. New tests in `tests/test_try_request.py` cover the flag off, the flag on, an unknown param, and the saved file.

Tried on one request, a Hanukkah menorah for real candles, with Claude Opus 5.5 (runs under `results/local/try/`, not committed). Without the flag it used M3 screws as candle spikes over stacks of nuts and washers. With it, it asked for nine aluminum tealight cups filled with salt and a metal tray. Only the general checks graded either design.
