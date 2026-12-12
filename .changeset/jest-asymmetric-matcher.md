---
"@cerios/cerios-builder": patch
---

Fix a builder being treated as an asymmetric matcher by Jest. An auto builder turns every unknown property name into a setter, including `asymmetricMatch`, which Jest, Playwright and Jasmine use to recognise matchers such as `expect.anything()`. A builder passed to a matcher by mistake, typically a forgotten `.build()`, was therefore called as a matcher and its truthy result read as "equal":

```ts
const expected = UserBuilder.create().id("1").name("Alice"); // .build() forgotten

expect({ a: { b: 1 } }).toMatchObject({ a: expected }); // passed
expect([1]).toContainEqual(expected); // passed
expect({ id: "999" }).toEqual(expected); // "Unexpected return from a matcher function."
```

`asymmetricMatch` is now a reserved builder name, like `then` and `toJSON`: reading it from a builder gives `undefined`, so these assertions fail with the framework's normal "not equal" message. Vitest was not affected.

A property literally named `asymmetricMatch` on the type being built is now set with `asymmetricMatchProp`, like every other property named after a builder member.
