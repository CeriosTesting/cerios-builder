---
"@cerios/cerios-builder": patch
---

Fix builders sharing references with the values they are given. A builder kept a reference to every value passed to it, so changing that value afterwards changed what the builder built:

```ts
const tags = ["a"];
const builder = UserBuilder.create().name("Alice").tags(tags);
tags.push("b");

builder.build().tags; // was ["a", "b"], is now ["a"]
```

A builder now takes its own copy of:

- a value passed to a setter (and to `setProperty`, `setProperties`, `setNestedProperty` and `addToArrayProperty` on the deprecated builders),
- the seed object passed to an auto builder's constructor, as `from()` already did,
- the object handed to a validator, so a validator that changes its argument (sorting an array in place is enough) no longer changes the builder.

What this changes for existing code: changing an object after handing it to a builder no longer reaches the builder. Two properties set to the same object are built as two equal objects, no longer as one shared object. Each setter call makes one extra deep copy of its value.
