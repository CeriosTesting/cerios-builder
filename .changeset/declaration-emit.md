---
"@cerios/cerios-builder": patch
---

Code that uses the builders compiles with `declaration: true`, which project references and published libraries need. The base-builder function pattern (`AutoBuilderBase` / `ClassAutoBuilderBase` with `BuilderExtension`) failed with TS4058 and TS4020, because a declaration file had to spell out the builder's type-only members, which were keyed by symbols the package does not export. Those members now have string keys, `~target` and `~settable`, which show up at the end of a builder's completion list and do not exist at run time.
