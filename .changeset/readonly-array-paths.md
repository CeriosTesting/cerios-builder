---
"@cerios/cerios-builder": major
---

A required-field path into a read-only array or tuple names its elements only. `"lines.0"` and `"pair.1"` compile, where they were rejected although `"lines.0.sku"` was accepted. **Breaking:** `"lines.map"`, `"lines.length"` and the other members of the array no longer compile; they never named a property the builder could check.
