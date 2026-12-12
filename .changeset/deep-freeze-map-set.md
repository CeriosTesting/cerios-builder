---
"@cerios/cerios-builder": patch
---

Fix `buildDeepFrozen()` and `buildDeepSealed()` skipping objects stored inside a `Map` or a `Set`. Those objects stayed fully mutable:

```ts
const catalog = CatalogBuilder.create()
	.byId(new Map([["a", { price: 1 }]]))
	.buildDeepFrozen();

Object.isFrozen(catalog.byId.get("a")); // was false, is now true
```

The keys and values of a `Map` and the values of a `Set` are now frozen or sealed like every other nested object.

`map.set()` and `set.add()` still work on a frozen `Map` or `Set`. JavaScript keeps their entries outside what `Object.freeze` covers, so the builder cannot change that.
