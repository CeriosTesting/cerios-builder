---
"@cerios/cerios-builder": patch
---

`BuilderWith<this>`, without keys, compiles in an instance method that sets every required property, on both auto builders. It never compiled, so the rename of 1.x's `ClassBuilderWith<this>` to `BuilderWith<this>` failed. Without keys, `BuilderWith` now means what `build()` checks; on a class builder it no longer demands a `readonly` field or a getter, which have no setter.
