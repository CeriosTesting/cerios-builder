---
"@cerios/cerios-builder": patch
---

A class builder's seed data or `from()` input with an own `__proto__` key, as `JSON.parse` makes from untrusted input, throws `UNSAFE_PROPERTY_KEY`, like a setter for that key. The data was handed to the class's constructor, where `Object.assign(this, data)` re-parented the built instance: it was no longer an instance of the class and inherited the input's properties.
