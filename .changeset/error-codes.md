---
"@cerios/cerios-builder": minor
---

Every error the builders raise is now a `CeriosBuilderError`, and it says what kind of failure it is in a new `code` property. An error thrown by the class constructor or `construct` is not the builder's own and passes through unchanged.

```ts
try {
	builder.build();
} catch (error) {
	if (error instanceof CeriosBuilderError && error.code === "MISSING_REQUIRED_FIELDS") {
		// ...
	}
}
```

- `code` is one of `"MISSING_REQUIRED_FIELDS"`, `"VALIDATION_FAILED"`, `"INVALID_OPTIONS"`, `"UNSAFE_PROPERTY_KEY"`, `"READ_ONLY_ACCESSOR"`, `"REQUIRED_FIELDS_NOT_CONFIGURED"` and `"BUILDER_SERIALIZED"`. Its type is exported as `CeriosBuilderErrorCode`.
- Invalid constructor options and an unsafe property key (`__proto__`) used to throw a plain `Error`. They throw a `CeriosBuilderError` now, with the same message, so they are still `instanceof Error`.
- The constructor keeps its three arguments; an optional fourth, `{ code, cause }`, sets the code and the cause (type `CeriosBuilderErrorOptions`).
