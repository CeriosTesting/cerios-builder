---
"@cerios/cerios-builder": patch
---

Document four behaviours that are by design but were written down nowhere, and pin each with a test. No code change.

- A validator that throws is not caught: the error reaches the caller as it is, not as a `CeriosBuilderError`. Read optional values defensively in a validator (`obj.email?.includes("@")`).
- `JSON.stringify(builder)` shows the builder's internals (`{"_actual":{...},"_requiredFields":{},"_validators":[]}`), not the object being built. A request body that looks like that is missing a `.build()`.
- A runtime `requiredFields` entry counts what was set on the builder, not a default the class supplies. The check runs before the class is instantiated, so a field with a class default is reported as missing until it is set.

- A class builder reads a target constructor whose `length` is 0 as taking no data, and assigns every value after construction. That includes a parameter with a default (`data: Partial<T> = {}`), a rest parameter and a subclass without a constructor of its own, so what such a constructor derived from the data is replaced by the raw value. Declare the parameter without a default (`data?: Partial<T>`), and give such a subclass a constructor that declares it and passes it on. A field whose initializer differs on every construction keeps its value unless the constructor stores the builder's value as it is (`this.id = data?.id ?? crypto.randomUUID()`).

MIGRATION.md's "Behavioral notes" now mention numeric keys, builders keeping their own copy of what they are given, `addInstanceValidator()`, and how a class constructor's data is used.
