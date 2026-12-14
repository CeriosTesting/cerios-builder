---
"@cerios/cerios-builder": patch
---

An entry of the record form of `requiredFields` that may be left out can be given the value `undefined` under `exactOptionalPropertyTypes` too, as in the README's `middleName: strict ? true : undefined`. The runtime already treated `undefined` as leaving it out.
