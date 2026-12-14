---
"@cerios/cerios-builder": major
---

One set of helper types for both auto builders. `BuilderWith`, `BuilderWithout`, `BuilderWithProperty` and `BuilderComposerFromFactory` work on class builders, and class builders' setters return `BuilderWithProperty`. On a class builder the keys are its data properties, and `BuilderWith<PersonBuilder>` means every data property.

**Breaking:** the `Class` variants are removed. Rename, keeping the type arguments: `ClassBuilderWith` → `BuilderWith`, `ClassBuilderComposerFromFactory` → `BuilderComposerFromFactory`, `InternalClassBrand` → `InternalBuilderBrand`. The class brand no longer has a `__classBuilderBrand` property, and a conditional type testing for `InternalBuilderBrand` now matches class builders too.

`ClassAutoBuilderBase`, `ClassAutoBuilderApi`, `ClassAutoBuilderConstructor` and `ClassAutoSetters` stay: they take the type being built, not a builder, and a class type cannot be told apart from an object type.
