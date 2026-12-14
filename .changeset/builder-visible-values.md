---
"@cerios/cerios-builder": major
---

A builder shows the values set so far. A builder had no visible properties, which hid a forgotten `.build()`:

- `.customer(customerBuilder)` built `customer: {}`, losing every value, and `JSON.stringify` printed it without complaint.
- `toEqual`, `toStrictEqual` and `assert.deepStrictEqual` found any two builders of a class equal.
- `console.log(builder)` printed `UserBuilder {}`.

A builder now shows its values under a symbol-keyed property: `console.log` prints them, and deep equality compares them. A builder among the values stays that builder in what is built, so `JSON.stringify` of the built object throws `BUILDER_SERIALIZED`, and `buildDeepFrozen()` leaves the builder unfrozen. No property name is taken: `Object.keys(builder)` stays empty, and the values cannot be changed through that property.

**Breaking:** a test that compared two builders with different values passed by accident and now fails; compare the built objects instead.
