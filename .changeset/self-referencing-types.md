---
"@cerios/cerios-builder": patch
---

Fix self-referencing types failing to compile. A type that refers to itself, such as `interface Category { parent?: Category }`, made the builder class declaration fail with `TS2589: Type instantiation is excessively deep and possibly infinite`, for both `CeriosAutoBuilder` and `CeriosClassAutoBuilder`. `Path<T>` / `ClassPath<T>`, the types behind the array form of `requiredFields`, followed the self-reference without end.

A path now stops at a type it already passed through, so `"parent"` is a valid path for `Category` and `"parent.name"` is not. Types that refer to each other work the same way.

A path also stops at built-in values (`Date`, `RegExp`, `Map`, `Set`, `WeakMap`, `WeakSet`, `Promise`, `ArrayBuffer`, `DataView`, typed arrays) and at functions. It stops at a read-only array or tuple as it does at any array (`"tags.length"` used to be accepted for `tags: readonly string[]`). `Error` is not one of them: a type with just `name` and `message` is assignable to it, and such a type keeps its nested paths. Before, their members were accepted and suggested as paths, for example `setRequiredFields(["createdAt.getTime"])`. Such a path no longer compiles. Paths are followed at most 12 levels deep.
