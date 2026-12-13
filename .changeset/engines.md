---
"@cerios/cerios-builder": major
---

Declare the supported versions: Node.js 20 or later (`"engines": { "node": ">=20" }`) and TypeScript 5.4 or later. 1.x declared neither.

CI now runs the test suite and a smoke test of the built package on Node 20, 22, 24 and 26, and type-checks with TypeScript 5.4, 6 and 7. TypeScript 5.3 and older cannot compile the base-builder function pattern (`AutoBuilderBase` / `BuilderExtension`). npm and pnpm only warn about an unsupported Node version unless `engine-strict` is set; Yarn 1 refuses to install.
