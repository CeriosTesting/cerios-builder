---
"@cerios/cerios-builder": patch
---

Document three behaviours that are by design but were written down nowhere, and pin each with a test. No code change.

- A validator that throws is not caught: the error reaches the caller as it is, not as a `CeriosBuilderError`. Read optional values defensively in a validator (`obj.email?.includes("@")`).
- `JSON.stringify(builder)` shows the builder's internals (`{"_actual":{...},"_requiredFields":{},"_validators":[]}`), not the object being built. A request body that looks like that is missing a `.build()`.
- A runtime `requiredFields` entry counts what was set on the builder, not a default the class supplies. The check runs before the class is instantiated, so a field with a class default is reported as missing until it is set.

MIGRATION.md's "Behavioral notes" now mention numeric keys, builders keeping their own copy of what they are given, `addInstanceValidator()`, and how a class constructor's data is used.
