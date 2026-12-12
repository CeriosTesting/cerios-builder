---
"@cerios/cerios-builder": patch
---

Correct the documentation of `clearOptionalProperties()`. It was described as keeping "the required ones", without saying which those are. It keeps the properties listed in the builder's runtime `requiredFields` (constructor options, `setRequiredFields()` or the static template) and removes the rest. Types do not exist at runtime, so without that list it removes every property, and `build()` still compiles afterwards because the compile-time check cannot see the clearing.

The README and the JSDoc now say so. The behaviour is unchanged.
