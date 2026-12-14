---
"@cerios/cerios-builder": major
---

A builder given to a test matcher matches only an equal builder. Vitest, Jest, Playwright and Jasmine call `asymmetricMatch` on the expected value to recognise matchers such as `expect.anything()`. An auto builder answered that name with a generated setter, whose truthy result read as "equal", and Vitest's `toMatchObject` compared none of a builder's keys. A builder passed to a matcher by mistake, typically a forgotten `.build()`, therefore matched anything:

```ts
const expected = UserBuilder.create().id("1").name("Alice"); // .build() forgotten

expect({ a: { b: 1 } }).toMatchObject({ a: expected }); // passed
expect([1]).toContainEqual(expected); // passed in Jest
expect({ id: "999" }).toEqual(expected); // "Unexpected return from a matcher function." in Jest
```

These now fail with the framework's normal "not equal" message. **Breaking:** `expect(builder).toEqual(expect.any(UserBuilder))` fails too, because the frameworks compare two matchers structurally; use `toBeInstanceOf(UserBuilder)`.

`asymmetricMatch` is a reserved builder name, like `then` and `toJSON`: a property literally named `asymmetricMatch` on the type being built is set with `asymmetricMatchProp`, like every other property named after a builder member. An `asymmetricMatch` method your builder subclass declares itself is still used.
