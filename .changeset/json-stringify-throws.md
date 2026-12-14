---
"@cerios/cerios-builder": major
---

`JSON.stringify(builder)` throws a `CeriosBuilderError` with the new code `BUILDER_SERIALIZED`, instead of serialising the builder's internal fields.

A builder reaching `JSON.stringify` is almost always a forgotten `.build()`: a request body or log line built from it used to go out as `{"_actual":{...},"_validators":[]}` without any error.

```ts
await request.post("/users", { data: UserBuilder.create().id("1") }); // throws now, .build() is missing
```

Serialise `builder.build()`, or `builder.buildPartial()` for what has been set so far. A `toJSON()` method your builder subclass declares itself is still used. Vitest, Jest, Playwright and Jasmine do not call `toJSON` when they print a failing value, so assertion messages are unchanged.
