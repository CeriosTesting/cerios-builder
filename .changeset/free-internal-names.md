---
"@cerios/cerios-builder": major
---

Stop reserving the names of the builder's internal members. A builder's state now lives outside the builder and its helpers are module functions, so a builder has no internal members at runtime and a property named like a 1.x internal gets a setter under its own name:

```ts
type Doc = { snapshot: string; _actual: string };

new DocBuilder().snapshot("v1")._actual("x").build();
// 1.x: snapshotProp("v1")._actualProp("x")
```

This applies to `createBuilder`, `instantiateBuilder`, `getClassConstructor`, `validateRequiredFields`, `runValidators`, `assertValid`, `instantiate`, `snapshot`, `_actual`, `_requiredFields`, `_validators` and `_classConstructor`. TypeScript reports every `<name>Prop()` call that no longer exists. Code that read a builder's internal fields at runtime (`(builder as any)._actual`) no longer finds them; use `buildPartial()`. A builder method detached from its builder (`const { build } = builder; build()`) throws a `TypeError` that says so.

Setters and builds are slightly faster: a copy-on-write step copies fewer properties.
