---
"@cerios/cerios-builder": minor
---

Shared methods in a base-builder function can now call `setProperty()`. This lets them set a base property that has no generated setter: a symbol-keyed property, or one named after a builder method (such as `build`). The call counts toward the build gate the same way the generated setter for that key does. In a `ClassAutoBuilderBase` view it accepts only the writable data properties.
