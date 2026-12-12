---
"@cerios/cerios-builder": patch
---

Fix properties with a numeric key getting no setter. The generated setters only covered string keys, while `build()` still demanded the numeric ones, so a type with a required numeric key could never pass the compile-time check through setters:

```ts
interface Counts {
	[Priority.Low]: number;
	[Priority.High]: number;
}

CountsBuilder.create()[Priority.Low](1)[Priority.High](2).build(); // now compiles
```

A numeric key gets a setter under its own name, reached with bracket access like any key that is not a valid identifier. The setter already existed at runtime; only the type was missing. This applies to `CeriosAutoBuilder` and `CeriosClassAutoBuilder`.
