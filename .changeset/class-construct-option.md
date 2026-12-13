---
"@cerios/cerios-builder": major
---

`CeriosClassAutoBuilder(Class, { construct })` builds a class whose constructor does not take one data object: positional parameters, required arguments or an abstract base class. `construct` receives a copy of the values set so far and returns the instance; nothing is assigned to it afterwards. It runs in every build method except `buildPartial()`, after the runtime checks (or before them, when a runtime required field is not set on the builder), and must return an instance of the class (otherwise `INVALID_OPTIONS`). The base class is memoised per class and per `construct` function. New exported types: `ClassAutoBuilderOptions<T>` and `ClassConstructFunction<T>`.

A second argument to `CeriosClassAutoBuilder` that is not such an options object, or one with an unknown key, throws `INVALID_OPTIONS`; 1.x ignored it.
