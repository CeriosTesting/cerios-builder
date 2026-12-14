---
"@cerios/cerios-builder": patch
---

Inputs that failed with a bare `TypeError`, far from the mistake, now throw a `CeriosBuilderError` where the mistake is made:

- A value for a getter-only accessor under a symbol key throws `READ_ONLY_ACCESSOR`, like one under a string key, instead of failing at build.
- A validator that is not a function throws `INVALID_OPTIONS` when it is passed to the constructor, `addValidator()` or `addInstanceValidator()`, instead of at the first build.
- `CeriosClassAutoBuilder(undefined)` throws `INVALID_OPTIONS`, naming a circular import as the likely cause. Any other value that is not a class is rejected too.
- `CeriosClassAutoBuilder` options that are not a plain object (`new Map()`) throw `INVALID_OPTIONS`.
