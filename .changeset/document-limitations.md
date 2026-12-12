---
"@cerios/cerios-builder": patch
---

Document five limitations in the README that were only discoverable by running into them: a union type as the target, validators on a class builder receiving plain values instead of an instance, a property literally named `<builder member>Prop`, a class field with a default value still having to be set, and classes with `#private` state needing `builderClone`. Each entry says what happens and how to work with it. No code change.
