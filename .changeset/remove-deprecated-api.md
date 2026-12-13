---
"@cerios/cerios-builder": major
---

Remove the API that 1.x deprecated. MIGRATION.md has a before/after for each item.

- `CeriosBuilder` and `CeriosClassBuilder`, the hand-written builder base classes, are no longer exported. Extend `CeriosAutoBuilder<T>()` or `CeriosClassAutoBuilder(Class)` instead. With them go `setProperties`, `setNestedProperty`, `addToArrayProperty`, `getRequiredTemplate` and `CeriosClassBuilder.from(Class, instance)`.
- A builder that declares or inherits `static requiredTemplate` or `static requiredDataProperties` now throws a `CeriosBuilderError` (code `INVALID_OPTIONS`) when it is constructed, instead of being honoured. Pass the fields to the constructor: `super(data, { requiredFields: [...] })`.
- The internal constructor shapes are refused with the same error: required fields as the second argument (`new Builder(data, ["id"])`) and a class as the first argument of a class builder (`new Builder(Person, data)`).
- These helper types are removed: `BuilderStep`, `ClassBuilderStep`, `BuilderPreset`, `ClassBuilderPreset`, `BuilderComposer`, `ClassBuilderComposer`, `BuildGate`, `ClassBuildGate`, `InternalBuilderStep`, `InternalClassBuilderStep`, `RequiredFieldsTemplate`, `CeriosBrand`, `CeriosClassBrand`, `BuilderType`, `PathValue` and `ClassPathValue`.
- A property named `setProperties`, `setNestedProperty`, `addToArrayProperty` or `getRequiredTemplate` now gets a setter under its own name. In 1.x it got `setPropertiesProp` and so on.
