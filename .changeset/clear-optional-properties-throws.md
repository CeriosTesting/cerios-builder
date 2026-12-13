---
"@cerios/cerios-builder": major
---

`clearOptionalProperties()` throws a `CeriosBuilderError` with the new code `REQUIRED_FIELDS_NOT_CONFIGURED` when the builder has no configured `requiredFields`.

It keeps the properties listed in the runtime `requiredFields`, because types do not exist at runtime. Without that list it used to remove every property, while `build()` still compiled, so a builder typed as complete built an empty object:

```ts
class UserBuilder extends CeriosAutoBuilder<User>() {} // no requiredFields

UserBuilder.create().id("1").name("Alice").clearOptionalProperties().build();
// was {} typed as User, now throws
```

Configure the required fields, preferably in the record form that the compiler checks against the type: `super(data, { requiredFields: { id: true, name: true } })`. To keep clearing every property, configure an empty list: `requiredFields: []`.

`JSON.stringify(builder)` no longer shows `"_requiredFields":{}` for a builder without required fields.
