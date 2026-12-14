---
"@cerios/cerios-builder": minor
---

Symbol-keyed properties are now carried through wherever a builder copies data. Before, a value under a symbol key was silently dropped from nested values passed to a setter, from seed data, from `from()`, from `clone()` and from every build:

```ts
const traceId = Symbol("traceId");

const message = MessageBuilder.create()
	.body("hello")
	.meta({ [traceId]: "abc", source: "test" })
	.build();

message.meta[traceId]; // was undefined, is now "abc"
```

This covers enumerable symbol keys, the ones object spread and `Object.assign` copy, on both auto builders. A class builder assigns a seeded symbol-keyed value to the instance when the class constructor does not take it over itself. `buildDeepFrozen()` and `buildDeepSealed()` reach a value under a symbol key as well.

Symbol keys still get no generated setter. The builder forwards every symbol to itself so that `Symbol.iterator`, `Symbol.toPrimitive` and the like keep working, and cannot tell those apart from a symbol that is a property of the type being built. Set a top-level symbol-keyed property with `setProperty(key, value)`.
