---
"@cerios/cerios-builder": major
---

A validator that throws is now reported as a failed validation instead of passing the error through.

```ts
builder.addValidator((user) => user.email.includes("@") || "Invalid email").build();
// before: TypeError: Cannot read properties of undefined (reading 'includes')
// now:    CeriosBuilderError: Validation failed: Validator #0 threw: Cannot read properties of undefined (reading 'includes')
```

- The build throws a `CeriosBuilderError` with code `"VALIDATION_FAILED"`. Its message and `validationErrors` name the validator and what it threw.
- The error the validator threw is the `cause` (the first one, when several validators throw).
- The other validators still run, so their messages are in the same error.
- The same applies to `addInstanceValidator()` validators on class builders.

**Breaking:** code that catches the error a validator throws (for example a `TypeError`) receives a `CeriosBuilderError` instead. The original error is its `cause`.
