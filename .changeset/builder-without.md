---
"@cerios/cerios-builder": minor
---

Add `BuilderWithout` and `ClassBuilderWithout`, the counterparts of `BuilderWith` / `ClassBuilderWith` for custom methods that remove properties:

```ts
class UserBuilder extends CeriosAutoBuilder<User>() {
	withoutName(): BuilderWithout<this, "name", UserBuilder> {
		return this.removeRequiredProperty("name");
	}
}

UserBuilder.from(validUser).withoutName().buildUnsafe();
```

They take the same arguments as `BuilderWith`: the builder (`this` in an instance method), the keys the method removes, and the builder class so the keys autocomplete. List required and optional keys alike. A removed required key keeps `build()` and the other compile-time-checked build variants unavailable, as `removeRequiredProperty` does. A removed optional key changes nothing at the type level, as `removeOptionalProperty` does. Before this, the return type had to be written as `this & RemovedRequiredProperties<"name">`. That type stays exported and is exactly what `BuilderWithout<this, "name", UserBuilder>` resolves to.

A method that chains several required removals, `this.removeRequiredProperty("id").removeRequiredProperty("name")`, can be annotated `BuilderWithout<this, "id" | "name", UserBuilder>`, and `build()` on its result names both as missing.

Base-builder functions (`AutoBuilderBase` / `ClassAutoBuilderBase`) can now call `removeRequiredProperty()` and `clearOptionalProperties()` in shared methods, and annotate them with `BuilderWithout<this, "postId">`. A removal there counts against every derived builder's build gate. `removeOptionalProperty()` is not available there: a derived type may make an optional base property required, and its builder then no longer accepts that key.

Nothing that compiled before stops compiling, and nothing changes at runtime. The signatures of `removeRequiredProperty`, `removeOptionalProperty` and `clearOptionalProperties` are unchanged, so subclasses that override them keep compiling.
