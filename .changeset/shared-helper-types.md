---
"@cerios/cerios-builder": minor
---

`BuilderWith`, `BuilderWithout`, `BuilderWithProperty` and `BuilderComposerFromFactory` work on class builders too, so one set of helper types serves both auto builders. On a class builder the keys are its data properties, and `BuilderWith<PersonBuilder>` means every data property. `ClassBuilderWith`, `ClassBuilderWithout`, `ClassBuilderWithProperty` and `ClassBuilderComposerFromFactory` give the same types and are kept, not deprecated.

To make this work, `InternalClassBrand<T>` is now the same type as `InternalBuilderBrand<T>`: the class builders' brand no longer has a `__classBuilderBrand` property.
