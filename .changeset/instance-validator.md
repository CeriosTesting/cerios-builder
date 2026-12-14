---
"@cerios/cerios-builder": major
---

Add `addInstanceValidator()` to class builders: a validator that runs on the built instance.

A validator added with `addValidator()` runs before the class is instantiated and receives the values collected so far. It cannot call a method, read a getter, or see anything the constructor derives. (Its parameter type no longer lists the methods, see `class-validator-type`, but TypeScript cannot leave out getters.) `addInstanceValidator()` runs afterwards, on the instance the build method is about to return:

```ts
class OrderBuilder extends CeriosClassAutoBuilder(Order) {
	static create() {
		return new OrderBuilder().addInstanceValidator((order) => order.total >= 0 || "Total must not be negative");
	}
}

OrderBuilder.create()
	.lines([{ price: 10 }])
	.discount(25)
	.build();
// CeriosBuilderError: Validation failed: Total must not be negative
```

- It returns the same as any validator: `true`, `false`, or a message, and a failure is a `CeriosBuilderError` with `validationErrors`. The number in `Validator #2 returned false` is the validator's position among all validators added to the builder, of either kind.
- It runs in the build variants that validate at runtime (`build()`, `buildWithoutCompileTimeValidation()`, and the frozen and sealed variants, before the result is frozen or sealed), after the required-field check and the `addValidator()` validators have passed. When a runtime required field is not set on the builder, the class is constructed before those checks, to see whether it supplies the value. `buildUnsafe()`, `buildWithoutRuntimeValidation()` and `buildPartial()` skip it.
- It is carried through setters, `clone()` and the other copy-on-write methods, and is available inside a base-builder function (`ClassAutoBuilderBase`).
- It is available on `CeriosClassAutoBuilder`. A plain-object builder has no instance, so it does not have the method.

Nothing changes for existing validators. **Breaking:** `addInstanceValidator` is now a reserved builder name, so a target type with a property literally named `addInstanceValidator` gets the setter `addInstanceValidatorProp`.
