---
"@cerios/cerios-builder": patch
---

`CeriosClassAutoBuilder(Box)` with a generic class (`class Box<T>`) whose constructor takes data mentioning `T` is now a compile error, and the message says to pass the class type: `CeriosClassAutoBuilder<Box<number>>(Box)`. Before, TypeScript inferred the class type as `object`, and the builder silently had no setters.
