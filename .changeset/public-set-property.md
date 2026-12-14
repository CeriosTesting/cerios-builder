---
"@cerios/cerios-builder": minor
---

Expose `setProperty(key, value)` on both auto builders. It is the method every generated setter calls, and it was hidden until now.

Use it for a property that has no generated setter, such as a symbol-keyed property or one named like a `Prop` setter (`buildProp`), or for a key computed in a custom method:

```ts
const entityId = Symbol("entityId");

EntityBuilder.create().setProperty(entityId, "e-1").name("Alice").build(); // compiles
```

It is typed like a generated setter: the value must match the property's type, and the property counts toward `build()`'s compile-time check. A class builder accepts the writable data properties only. When the key is a union of keys, nothing is counted as set. Runtime behaviour is that of the generated setters.

Nothing changes for existing code: `setProperty` was already a reserved name, so no property had a setter with that name.
