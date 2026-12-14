---
"@cerios/cerios-builder": patch
---

Close three gaps in the `construct` option of `CeriosClassAutoBuilder`:

- The seed data, and `setProperty`, accept a value for a getter-only property, which `construct` receives with the rest: a value object that keeps its state in `#private` fields can be built. Without `construct` such a value still throws `READ_ONLY_ACCESSOR`, because it would be assigned to the instance.
- A class with a `private` or `protected` constructor is accepted; `construct` calls the class's own factory.
- A class passed as `construct` (`construct: Point`) throws `INVALID_OPTIONS` where the builder is declared, instead of a bare `TypeError` at the first build.
