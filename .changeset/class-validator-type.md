---
"@cerios/cerios-builder": major
---

Type a class builder's validators without the class's methods. An `addValidator()` validator, and one in the constructor's `validators` option, runs before the class is instantiated and receives the collected values, which never include the methods. Its parameter is now `Partial<DataPropertiesOnly<Person>>` instead of `Partial<Person>`:

```ts
new PersonBuilder().addValidator((p) => p.isAdult?.() ?? "not an adult");
// was accepted and always failed at runtime; now a compile error
```

The same applies to `addValidator()` inside a base-builder function (`ClassAutoBuilderBase`). A validator that calls a method of the class no longer compiles; move that check to `addInstanceValidator()`, which receives the instance. A validator written as a function with a `Partial<Person>` parameter still compiles. `BuilderInit<T, P, Data>` now types its `validators` with `Data`, which is `T` for object builders, so `CeriosAutoBuilder` is not affected.
