---
"@cerios/cerios-builder": major
---

On a class builder, the helper types and the removal methods work with the properties a setter can set: the writable data properties, which `build()` checks. The new export `WritableDataProperties<T>` names them.

- `BuilderComposerFromFactory` no longer demands a getter or a `readonly` field, which nothing can set.
- **Breaking:** `BuilderWith<B, S>` and `BuilderWithout<B, S>` reject a method, a getter or a `readonly` field in `S`, and the editor no longer suggests them inside the quotes. `removeRequiredProperty()` and `removeOptionalProperty()` reject a getter or a `readonly` field; removing one left the builder unable to build.
- The record form of `requiredFields` no longer has to list a getter or a `readonly` field. It may still list a `readonly` field to have the runtime check require it. `RequiredFieldsRecord` and `BuilderInit` take an optional last type argument for this, the properties a setter can set.
