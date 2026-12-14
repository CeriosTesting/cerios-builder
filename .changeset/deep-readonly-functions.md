---
"@cerios/cerios-builder": patch
---

Fix functions losing their call signature in `DeepReadonly<T>`, the return type of `buildDeepFrozen()`. Every function with at least one parameter was mapped like an object, so calling it on a deep-frozen result failed with `TS2349: This expression is not callable`:

```ts
const config = ConfigBuilder.createComplete().buildDeepFrozen();

config.format(" x "); // callback property
config.lookup.get("a"); // method of a Map property
person.greet("Hello"); // method of a class built with CeriosClassAutoBuilder
```

All of these compile now. Functions without parameters already worked. Nothing changes at runtime.
