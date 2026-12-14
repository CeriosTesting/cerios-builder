---
"@cerios/cerios-builder": patch
---

Document a behaviour that is by design but was written down nowhere, and pin it with a test. No code change.

- A class builder reads a target constructor whose `length` is 0 as taking no data, and assigns every value after construction. That includes a parameter with a default (`data: Partial<T> = {}`), a rest parameter and a subclass without a constructor of its own, so what such a constructor derived from the data is replaced by the raw value. Declare the parameter without a default (`data?: Partial<T>`), and give such a subclass a constructor that declares it and passes it on. A field whose initializer differs on every construction keeps its value unless the constructor stores the builder's value as it is (`this.id = data?.id ?? crypto.randomUUID()`).

MIGRATION.md's "Behavioral notes" now mention numeric keys, builders keeping their own copy of what they are given, `addInstanceValidator()`, and how a class constructor's data is used.
